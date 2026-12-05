'use strict';
/* =========================================================
   BukuKas — server API + file statis
   Jalankan: node server/server.js   (env: PORT, DB_FILE, COOKIE_SECURE)
   ========================================================= */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const { open, tx, COLLECTIONS, UNIQUE_NUMBER, POSTING } = require('./db');
const A = require('./auth');
const mail = require('./mail');
const R = require('./render');

const ROOT = path.resolve(__dirname, '..');
const ROLES = ['admin', 'standard', 'viewer'];
const ROLE_LABEL = { admin: 'Admin', standard: 'Standar', viewer: 'Hanya lihat' };
const QUIET_AUDIT = new Set(['bankLines']); // terlalu banyak; diringkas lewat audit 'bulk'
const MAX_BODY = 25 * 1024 * 1024;
const now = () => new Date().toISOString();
const MAX_FILE = 10 * 1024 * 1024;
const RAW = Symbol('raw');
const raw = (status, headers, body) => ({ [RAW]: true, status, headers, body });
const SHAREABLE = new Set(['invoices', 'estimates', 'creditMemos', 'salesReceipts']);
const EMAILABLE = new Set(['invoices', 'estimates', 'creditMemos', 'salesReceipts', 'purchaseOrders']);
const KEEP_AUTO_SNAPSHOTS = 14, KEEP_SNAPSHOTS = 60;

class HttpError extends Error { constructor(status, msg, extra) { super(msg); this.status = status; this.extra = extra; } }
const bad = msg => new HttpError(400, msg);

function createApp({ dbFile = process.env.DB_FILE || path.join(ROOT, 'data', 'bukukas.db'), cookieSecure = process.env.COOKIE_SECURE === '1', publicUrl = process.env.PUBLIC_URL || '', timers = true } = {}) {
  const db = open(dbFile);
  A.purgeExpired(db);
  const purgeTimer = setInterval(() => A.purgeExpired(db), 3600000);
  purgeTimer.unref();
  /* Tugas latar per jam: cadangan otomatis harian + pengingat faktur otomatis */
  const hourly = timers ? setInterval(() => { try { autoSnapshots(); } catch (e) { console.error(e); } runAutoReminders().catch(e => console.error(e)); }, 3600000) : null;
  if (hourly) hourly.unref();
  const bootTimer = timers ? setTimeout(() => { try { autoSnapshots(); } catch (e) { console.error(e); } }, 5000) : null;
  if (bootTimer) bootTimer.unref();

  /* ---------- helper ---------- */
  const publicUser = u => ({ id: u.id, name: u.name, email: u.email, role: u.role, active: !!u.active, created_at: u.created_at, last_login: u.last_login });
  const getCompany = id => db.prepare('SELECT * FROM companies WHERE id = ?').get(id);
  const companyOut = c => ({ id: c.id, name: c.name, settings: JSON.parse(c.settings), rev: c.rev, epoch: c.epoch, hasClosePass: !!c.close_hash });
  const settingsOf = cid => JSON.parse(getCompany(cid).settings || '{}');
  const kvGet = (cid, k) => { const r = db.prepare('SELECT v FROM company_kv WHERE company_id = ? AND k = ?').get(cid, k); return r ? JSON.parse(r.v) : null; };
  const kvSet = (cid, k, v) => db.prepare('INSERT INTO company_kv (company_id, k, v) VALUES (?,?,?) ON CONFLICT(company_id, k) DO UPDATE SET v = excluded.v').run(cid, k, JSON.stringify(v));
  const getRec = (cid, coll, id) => { const r = db.prepare('SELECT data FROM records WHERE company_id = ? AND coll = ? AND id = ? AND deleted = 0').get(cid, coll, id); return r ? JSON.parse(r.data) : null; };
  const listRecs = (cid, coll) => db.prepare('SELECT data FROM records WHERE company_id = ? AND coll = ? AND deleted = 0').all(cid, coll).map(r => JSON.parse(r.data));
  const bumpRev = cid => { db.prepare('UPDATE companies SET rev = rev + 1 WHERE id = ?').run(cid); return getCompany(cid).rev; };
  const audit = (u, action, coll, recId, summary) => db.prepare('INSERT INTO audit (company_id, user_id, user_name, at, action, coll, rec_id, summary) VALUES (?,?,?,?,?,?,?,?)')
    .run(u.company_id, u.id, u.name, now(), action, coll || null, recId || null, summary ? String(summary).slice(0, 300) : null);
  const summarize = (coll, d) => {
    const label = d.number || d.name || (d.contains ? `Aturan "${d.contains}"` : '') || (d.statementDate ? `Rekonsiliasi per ${d.statementDate}` : '') || d.id;
    return d.code ? `${d.code} · ${label}` : String(label);
  };
  const needRole = (u, ...roles) => { if (!roles.includes(u.role)) throw new HttpError(403, 'Anda tidak memiliki izin untuk tindakan ini'); };
  const validEmail = e => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(e || ''));
  const validPassword = p => typeof p === 'string' && p.length >= 8;

  function nextFreeNumber(cid, coll, number) {
    const prefix = String(number).replace(/\d+$/, '');
    const rows = db.prepare(`SELECT json_extract(data, '$.number') AS n FROM records WHERE company_id = ? AND coll = ? AND deleted = 0`).all(cid, coll);
    let max = 1000;
    for (const r of rows) {
      const s = String(r.n || '');
      if (s.startsWith(prefix)) { const m = s.slice(prefix.length).match(/^(\d+)$/); if (m) max = Math.max(max, +m[1]); }
    }
    return prefix + (max + 1);
  }
  function isReferenced(cid, coll, id) {
    const map = { invoices: ['payments', 'creditMemos'], bills: ['billPayments', 'vendorCredits'] };
    for (const src of map[coll] || []) {
      if (db.prepare(`SELECT 1 FROM records r, json_each(json_extract(r.data, '$.applied')) j
        WHERE r.company_id = ? AND r.coll = ? AND r.deleted = 0 AND json_extract(j.value, '$.docId') = ? LIMIT 1`).get(cid, src, id)) return true;
    }
    return false;
  }
  /* Tutup buku: transaksi bertanggal <= closeDate hanya boleh diubah admin dengan konfirmasi/password */
  function checkClosed(user, ctx, dates) {
    const c = getCompany(user.company_id);
    const cd = JSON.parse(c.settings || '{}').closeDate || '';
    if (!cd || !dates.some(d => d && String(d).slice(0, 10) <= cd)) return;
    if (user.role !== 'admin') throw new HttpError(423, `Buku sudah ditutup per ${R.dateLong(cd)}. Hanya admin yang dapat mengubah transaksi di periode ini.`, { closed: true });
    if (ctx && ctx.closeOk) return;
    const ov = ctx && ctx.override;
    if (!ov) throw new HttpError(423, `Buku sudah ditutup per ${R.dateLong(cd)}. Konfirmasi diperlukan untuk mengubah periode tertutup.`, { closed: true });
    if (c.close_hash && !A.verifyPassword(ov, c.close_hash)) throw new HttpError(423, 'Password tutup buku salah', { closed: true, badPassword: true });
    ctx.closeOk = true;
  }

  /* ---------- handler API ---------- */
  const routes = [];
  const on = (method, pattern, auth, fn) => routes.push({ method, re: new RegExp('^' + pattern.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$'), auth, fn });

  on('GET', '/api/health', false, () => ({ ok: true, app: 'bukukas' }));

  on('POST', '/api/auth/register', false, ({ body, res }) => {
    const { companyName, name, email, password } = body;
    if (!String(companyName || '').trim()) throw bad('Nama perusahaan wajib diisi');
    if (!String(name || '').trim()) throw bad('Nama wajib diisi');
    if (!validEmail(email)) throw bad('Email tidak valid');
    if (!validPassword(password)) throw bad('Password minimal 8 karakter');
    if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) throw new HttpError(409, 'Email sudah terdaftar');
    const cid = A.newId(), uid = A.newId();
    tx(db, () => {
      db.prepare('INSERT INTO companies (id, name, settings, created_at) VALUES (?,?,?,?)').run(cid, companyName.trim(), JSON.stringify({ name: companyName.trim() }), now());
      db.prepare('INSERT INTO users (id, company_id, email, name, pass_hash, role, created_at, last_login) VALUES (?,?,?,?,?,?,?,?)')
        .run(uid, cid, email.trim(), name.trim(), A.hashPassword(password), 'admin', now(), now());
    });
    const u = db.prepare('SELECT * FROM users WHERE id = ?').get(uid);
    audit(u, 'register', null, null, 'Perusahaan dibuat');
    const s = A.createSession(db, uid);
    res.setHeader('Set-Cookie', A.sessionCookie(s.token, s.expires, cookieSecure));
    return { user: publicUser(u), company: companyOut(getCompany(cid)) };
  });

  on('POST', '/api/auth/login', false, ({ body, res, ip }) => {
    const email = String(body.email || '').trim(), key = ip + '|' + email.toLowerCase();
    if (A.loginBlocked(key)) throw new HttpError(429, 'Terlalu banyak percobaan login. Coba lagi dalam 15 menit.');
    const u = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
    if (!u || !A.verifyPassword(String(body.password || ''), u.pass_hash)) { A.loginFailed(key); throw new HttpError(401, 'Email atau password salah'); }
    if (!u.active) throw new HttpError(403, 'Akun Anda dinonaktifkan. Hubungi admin perusahaan.');
    A.loginOk(key);
    db.prepare('UPDATE users SET last_login = ? WHERE id = ?').run(now(), u.id);
    audit(u, 'login');
    const s = A.createSession(db, u.id);
    res.setHeader('Set-Cookie', A.sessionCookie(s.token, s.expires, cookieSecure));
    return { user: publicUser(u), company: companyOut(getCompany(u.company_id)) };
  });

  on('POST', '/api/auth/logout', false, ({ token, res }) => {
    A.destroySession(db, token);
    res.setHeader('Set-Cookie', A.sessionCookie('', 0, cookieSecure));
    return { ok: true };
  });

  on('GET', '/api/me', true, ({ user }) => ({ user: publicUser(user), company: companyOut(getCompany(user.company_id)) }));

  on('POST', '/api/me/password', true, ({ user, body }) => {
    if (!A.verifyPassword(String(body.current || ''), user.pass_hash)) throw bad('Password saat ini salah');
    if (!validPassword(body.next)) throw bad('Password baru minimal 8 karakter');
    db.prepare('UPDATE users SET pass_hash = ? WHERE id = ?').run(A.hashPassword(body.next), user.id);
    audit(user, 'password', 'users', user.id, 'Mengubah password sendiri');
    return { ok: true };
  });

  on('GET', '/api/data', true, ({ user }) => {
    const c = getCompany(user.company_id);
    const collections = Object.fromEntries(COLLECTIONS.map(k => [k, []]));
    const revs = {};
    for (const r of db.prepare('SELECT coll, id, data, rev FROM records WHERE company_id = ? AND deleted = 0').all(user.company_id)) {
      if (!collections[r.coll]) continue;
      collections[r.coll].push(JSON.parse(r.data));
      revs[r.coll + ':' + r.id] = r.rev;
    }
    return { company: companyOut(c), collections, revs };
  });

  on('GET', '/api/sync', true, ({ user, query }) => {
    const since = parseInt(query.get('since') || '0', 10) || 0;
    const c = getCompany(user.company_id);
    const rows = db.prepare('SELECT coll, id, data, rev, deleted, updated_by FROM records WHERE company_id = ? AND rev > ? ORDER BY rev LIMIT 5000').all(user.company_id, since);
    return {
      company: companyOut(c),
      changes: rows.map(r => ({ coll: r.coll, id: r.id, rev: r.rev, deleted: !!r.deleted, data: r.deleted ? null : JSON.parse(r.data), by: r.updated_by })),
    };
  });

  /* Tulis / hapus satu catatan (dipanggil di dalam transaksi) */
  function writeRecord(user, coll, id, data, baseRev, ctx) {
    if (!COLLECTIONS.includes(coll)) throw bad('Koleksi tidak dikenal');
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw bad('Data tidak valid');
    if (data.id !== id) throw bad('ID tidak cocok');
    baseRev = Number(baseRev) || 0;
    const cur = db.prepare('SELECT * FROM records WHERE company_id = ? AND coll = ? AND id = ?').get(user.company_id, coll, id);
    if (cur && !cur.deleted && cur.rev > baseRev) {
      const by = cur.updated_by ? db.prepare('SELECT name FROM users WHERE id = ?').get(cur.updated_by)?.name : null;
      throw new HttpError(409, `Data ini sudah diubah oleh ${by || 'pengguna lain'}. Perubahan terbaru telah dimuat; silakan ulangi.`, { coll, id, record: JSON.parse(cur.data), rev: cur.rev });
    }
    if (cur && cur.deleted && baseRev > 0) throw new HttpError(409, 'Data ini sudah dihapus oleh pengguna lain.', { coll, id, deleted: true });
    if (POSTING.has(coll)) checkClosed(user, ctx, [data.date, cur && !cur.deleted ? JSON.parse(cur.data).date : null]);
    if (coll === 'accounts' && cur && !cur.deleted) {
      const old = JSON.parse(cur.data);
      if (old.sys && data.sys !== old.sys) throw bad('Akun sistem tidak dapat diubah tipenya');
    }
    let renumbered = null;
    if (UNIQUE_NUMBER.has(coll) && data.number) {
      const dup = db.prepare(`SELECT 1 FROM records WHERE company_id = ? AND coll = ? AND deleted = 0 AND id <> ? AND json_extract(data, '$.number') = ?`).get(user.company_id, coll, id, String(data.number));
      if (dup) {
        if (cur && !cur.deleted) throw new HttpError(409, `Nomor ${data.number} sudah dipakai transaksi lain`);
        renumbered = data.number;
        data.number = nextFreeNumber(user.company_id, coll, data.number);
      }
    }
    const rev = bumpRev(user.company_id);
    db.prepare(`INSERT INTO records (company_id, coll, id, data, rev, deleted, updated_at, updated_by) VALUES (?,?,?,?,?,0,?,?)
      ON CONFLICT(company_id, coll, id) DO UPDATE SET data = excluded.data, rev = excluded.rev, deleted = 0, updated_at = excluded.updated_at, updated_by = excluded.updated_by`)
      .run(user.company_id, coll, id, JSON.stringify(data), rev, now(), user.id);
    if (!QUIET_AUDIT.has(coll)) audit(user, cur && !cur.deleted ? 'update' : 'create', coll, id, summarize(coll, data));
    return { coll, record: data, rev, renumberedFrom: renumbered };
  }
  function deleteRecord(user, coll, id, baseRev, ctx) {
    if (!COLLECTIONS.includes(coll)) throw bad('Koleksi tidak dikenal');
    baseRev = Number(baseRev) || 0;
    const cur = db.prepare('SELECT * FROM records WHERE company_id = ? AND coll = ? AND id = ? AND deleted = 0').get(user.company_id, coll, id);
    if (!cur) return { coll, id, ok: true };
    if (cur.rev > baseRev) throw new HttpError(409, 'Data ini sudah diubah oleh pengguna lain. Muat ulang lalu coba lagi.', { coll, id, record: JSON.parse(cur.data), rev: cur.rev });
    const d = JSON.parse(cur.data);
    if (coll === 'accounts' && d.sys) throw bad('Akun sistem tidak dapat dihapus');
    if (isReferenced(user.company_id, coll, id)) throw new HttpError(409, 'Tidak bisa dihapus: masih ada pembayaran atau kredit yang terkait.');
    if (POSTING.has(coll)) checkClosed(user, ctx, [d.date]);
    const rev = bumpRev(user.company_id);
    db.prepare('UPDATE records SET deleted = 1, rev = ?, updated_at = ?, updated_by = ? WHERE company_id = ? AND coll = ? AND id = ?').run(rev, now(), user.id, user.company_id, coll, id);
    if (!QUIET_AUDIT.has(coll)) audit(user, 'delete', coll, id, summarize(coll, d));
    return { coll, id, ok: true, rev, deleted: true };
  }

  on('PUT', '/api/records/:coll/:id', true, ({ user, params, body, ctx }) => {
    needRole(user, 'admin', 'standard');
    return tx(db, () => writeRecord(user, params.coll, params.id, body.data, body.baseRev, ctx));
  });
  on('DELETE', '/api/records/:coll/:id', true, ({ user, params, query, ctx }) => {
    needRole(user, 'admin', 'standard');
    return tx(db, () => deleteRecord(user, params.coll, params.id, query.get('baseRev'), ctx));
  });
  /* Banyak operasi sekaligus secara atomik (impor mutasi, kategorikan massal) */
  on('POST', '/api/records/bulk', true, ({ user, body, ctx }) => {
    needRole(user, 'admin', 'standard');
    const ops = body.ops;
    if (!Array.isArray(ops) || !ops.length) throw bad('Tidak ada operasi');
    if (ops.length > 5000) throw bad('Terlalu banyak operasi (maks. 5000)');
    const results = tx(db, () => ops.map(op => op.delete
      ? deleteRecord(user, op.coll, String(op.id), op.baseRev, ctx)
      : writeRecord(user, op.coll, String(op.data?.id), op.data, op.baseRev, ctx)));
    if (body.summary) audit(user, 'bulk', null, null, body.summary);
    return { results };
  });

  on('PUT', '/api/company', true, ({ user, body }) => {
    needRole(user, 'admin');
    const s = body.settings;
    if (!s || typeof s !== 'object') throw bad('Pengaturan tidak valid');
    const name = String(s.name || '').trim() || getCompany(user.company_id).name;
    const clean = { ...s, name, closeDate: settingsOf(user.company_id).closeDate || '' };
    delete clean.closeHash;
    tx(db, () => {
      db.prepare('UPDATE companies SET name = ?, settings = ?, rev = rev + 1 WHERE id = ?').run(name, JSON.stringify(clean), user.company_id);
      audit(user, 'settings', null, null, 'Mengubah pengaturan perusahaan');
    });
    return { company: companyOut(getCompany(user.company_id)) };
  });

  /* ---------- Cadangan (snapshot) ---------- */
  function exportData(cid) {
    const c = getCompany(cid);
    const out = { version: 1, company: { ...JSON.parse(c.settings || '{}'), name: c.name } };
    for (const coll of COLLECTIONS) out[coll] = [];
    for (const r of db.prepare('SELECT coll, data FROM records WHERE company_id = ? AND deleted = 0').all(cid)) if (out[r.coll]) out[r.coll].push(JSON.parse(r.data));
    out.seq = {};
    return out;
  }
  function createSnapshot(cid, userName, kind, note) {
    const c = getCompany(cid);
    const data = exportData(cid);
    const records = COLLECTIONS.reduce((a, k) => a + data[k].length, 0);
    const json = JSON.stringify(data);
    const gz = zlib.gzipSync(Buffer.from(json, 'utf8'));
    const r = db.prepare('INSERT INTO snapshots (company_id, created_at, created_by, kind, note, rev, records, size, data) VALUES (?,?,?,?,?,?,?,?,?)')
      .run(cid, now(), userName || null, kind, note ? String(note).slice(0, 200) : null, c.rev, records, json.length, gz);
    // batasi jumlah cadangan
    const keep = kind === 'auto' ? KEEP_AUTO_SNAPSHOTS : KEEP_SNAPSHOTS;
    const kindSql = kind === 'auto' ? "kind = 'auto'" : "kind <> 'auto'";
    db.prepare(`DELETE FROM snapshots WHERE company_id = ? AND ${kindSql} AND id NOT IN (SELECT id FROM snapshots WHERE company_id = ? AND ${kindSql} ORDER BY id DESC LIMIT ?)`).run(cid, cid, keep);
    return Number(r.lastInsertRowid);
  }
  function autoSnapshots() {
    const dayAgo = new Date(Date.now() - 24 * 3600000).toISOString();
    for (const c of db.prepare('SELECT id, rev FROM companies').all()) {
      const last = db.prepare('SELECT rev FROM snapshots WHERE company_id = ? ORDER BY id DESC LIMIT 1').get(c.id);
      const lastAuto = db.prepare("SELECT created_at FROM snapshots WHERE company_id = ? AND kind = 'auto' ORDER BY id DESC LIMIT 1").get(c.id);
      if ((last && last.rev === c.rev) || (lastAuto && lastAuto.created_at > dayAgo)) continue;
      if (!db.prepare('SELECT 1 FROM records WHERE company_id = ? LIMIT 1').get(c.id)) continue;
      createSnapshot(c.id, 'Sistem', 'auto', 'Cadangan harian otomatis');
    }
  }
  /* Ganti seluruh data perusahaan (dipanggil di dalam transaksi) */
  function importData(user, company, collections, reason) {
    if (!collections || typeof collections !== 'object' || !Array.isArray(collections.accounts)) throw bad('Format data tidak dikenal');
    const cid = user.company_id;
    db.prepare('DELETE FROM records WHERE company_id = ?').run(cid);
    const c = getCompany(cid);
    const prev = JSON.parse(c.settings || '{}');
    const settings = company && typeof company === 'object' ? { ...company } : prev;
    delete settings.closeHash;
    settings.name = String(settings.name || c.name).trim() || c.name;
    let rev = c.rev;
    const ins = db.prepare('INSERT INTO records (company_id, coll, id, data, rev, deleted, updated_at, updated_by) VALUES (?,?,?,?,?,0,?,?)');
    const ts = now();
    for (const coll of COLLECTIONS) {
      for (const rec of collections[coll] || []) {
        if (!rec || typeof rec !== 'object' || !rec.id) continue;
        ins.run(cid, coll, String(rec.id), JSON.stringify(rec), ++rev, ts, user.id);
      }
    }
    db.prepare('UPDATE companies SET name = ?, settings = ?, rev = ?, epoch = epoch + 1 WHERE id = ?').run(settings.name, JSON.stringify(settings), rev + 1, cid);
    audit(user, 'import', null, null, reason || 'Mengganti seluruh data perusahaan');
  }

  /* Ganti seluruh data perusahaan (impor cadangan / data contoh / mulai baru) */
  on('POST', '/api/company/import', true, ({ user, body }) => {
    needRole(user, 'admin');
    const { company, collections } = body;
    if (!collections || typeof collections !== 'object' || !Array.isArray(collections.accounts)) throw bad('Format data tidak dikenal');
    tx(db, () => {
      if (db.prepare('SELECT 1 FROM records WHERE company_id = ? LIMIT 1').get(user.company_id)) createSnapshot(user.company_id, user.name, 'pre_import', 'Otomatis sebelum: ' + (body.reason || 'impor data'));
      importData(user, company, collections, body.reason);
    });
    return { company: companyOut(getCompany(user.company_id)) };
  });

  on('GET', '/api/backups', true, ({ user }) => {
    needRole(user, 'admin');
    return { snapshots: db.prepare('SELECT id, created_at, kind, created_by, note, rev, records, size FROM snapshots WHERE company_id = ? ORDER BY id DESC').all(user.company_id) };
  });
  on('POST', '/api/backups', true, ({ user, body }) => {
    needRole(user, 'admin');
    const id = createSnapshot(user.company_id, user.name, 'manual', String(body.note || '').trim());
    audit(user, 'backup', null, null, 'Membuat cadangan #' + id);
    return { id };
  });
  const getSnap = (user, id) => {
    const s = db.prepare('SELECT * FROM snapshots WHERE id = ? AND company_id = ?').get(Number(id) || 0, user.company_id);
    if (!s) throw new HttpError(404, 'Cadangan tidak ditemukan');
    return s;
  };
  on('GET', '/api/backups/:id/download', true, ({ user, params }) => {
    needRole(user, 'admin');
    const s = getSnap(user, params.id);
    const json = zlib.gunzipSync(Buffer.from(s.data));
    const fname = `bukukas-cadangan-${s.created_at.slice(0, 10)}-${s.id}.json`;
    return raw(200, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': `attachment; filename="${fname}"`, 'Cache-Control': 'no-store' }, json);
  });
  on('POST', '/api/backups/:id/restore', true, ({ user, params }) => {
    needRole(user, 'admin');
    const s = getSnap(user, params.id);
    const data = JSON.parse(zlib.gunzipSync(Buffer.from(s.data)).toString('utf8'));
    const collections = Object.fromEntries(COLLECTIONS.map(k => [k, data[k] || []]));
    tx(db, () => {
      createSnapshot(user.company_id, user.name, 'pre_restore', `Otomatis sebelum memulihkan cadangan #${s.id}`);
      importData(user, data.company, collections, `Memulihkan cadangan #${s.id} (${s.created_at.slice(0, 16).replace('T', ' ')})`);
    });
    return { company: companyOut(getCompany(user.company_id)) };
  });
  on('DELETE', '/api/backups/:id', true, ({ user, params }) => {
    needRole(user, 'admin');
    const s = getSnap(user, params.id);
    db.prepare('DELETE FROM snapshots WHERE id = ?').run(s.id);
    audit(user, 'backup_delete', null, null, 'Menghapus cadangan #' + s.id);
    return { ok: true };
  });

  /* ---------- Tutup buku ---------- */
  on('PUT', '/api/company/closing', true, ({ user, body }) => {
    needRole(user, 'admin');
    const cd = String(body.closeDate || '');
    if (cd && !/^\d{4}-\d{2}-\d{2}$/.test(cd)) throw bad('Tanggal tutup buku tidak valid');
    if (body.password && String(body.password).length < 4) throw bad('Password tutup buku minimal 4 karakter');
    tx(db, () => {
      const c = getCompany(user.company_id);
      const settings = { ...JSON.parse(c.settings || '{}'), closeDate: cd };
      let hash = c.close_hash;
      if (body.clearPassword) hash = null;
      if (body.password) hash = A.hashPassword(String(body.password));
      db.prepare('UPDATE companies SET settings = ?, close_hash = ?, rev = rev + 1 WHERE id = ?').run(JSON.stringify(settings), hash, user.company_id);
      const what = [cd ? `Tutup buku per ${cd}` : 'Tutup buku dibuka'];
      if (body.password) what.push('password diatur');
      else if (body.clearPassword && c.close_hash) what.push('password dihapus');
      audit(user, 'closing', null, null, what.join(', '));
    });
    return { company: companyOut(getCompany(user.company_id)) };
  });

  /* ---------- Lampiran ---------- */
  on('POST', '/api/files', true, ({ user, body }) => {
    needRole(user, 'admin', 'standard');
    const name = String(body.name || '').replace(/[\r\n"\\/]/g, '_').trim().slice(0, 200) || 'lampiran';
    const mime = /^[\w.+-]+\/[\w.+-]+$/.test(String(body.mime || '')) ? String(body.mime) : 'application/octet-stream';
    if (typeof body.data !== 'string' || !body.data) throw bad('File kosong');
    const buf = Buffer.from(body.data, 'base64');
    if (!buf.length) throw bad('File kosong');
    if (buf.length > MAX_FILE) throw new HttpError(413, 'Ukuran file melebihi 10 MB');
    const id = A.newId();
    db.prepare('INSERT INTO files (id, company_id, name, mime, size, data, created_at, created_by) VALUES (?,?,?,?,?,?,?,?)').run(id, user.company_id, name, mime, buf.length, buf, now(), user.id);
    return { file: { id, name, size: buf.length, mime } };
  });
  const INLINE_SAFE = /^(image\/(png|jpe?g|gif|webp)|application\/pdf|text\/plain|text\/csv)$/;
  on('GET', '/api/files/:id', true, ({ user, params, query }) => {
    const f = db.prepare('SELECT * FROM files WHERE id = ? AND company_id = ?').get(params.id, user.company_id);
    if (!f) throw new HttpError(404, 'File tidak ditemukan');
    const inline = INLINE_SAFE.test(f.mime) && query.get('download') !== '1';
    const type = inline ? f.mime : 'application/octet-stream';
    const ascii = f.name.replace(/[^\x20-\x7e]/g, '_');
    return raw(200, {
      'Content-Type': type, 'Content-Length': f.size,
      'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(f.name)}`,
      'Content-Security-Policy': "sandbox; default-src 'none'; img-src 'self'; style-src 'unsafe-inline'", 'Cache-Control': 'private, max-age=3600',
    }, Buffer.from(f.data));
  });

  /* ---------- Tautan publik (lihat & bayar faktur) ---------- */
  function shareToken(user, coll, id) {
    const ex = db.prepare('SELECT token FROM share_links WHERE company_id = ? AND coll = ? AND rec_id = ?').get(user.company_id, coll, id);
    if (ex) return ex.token;
    const token = crypto.randomBytes(18).toString('base64url');
    db.prepare('INSERT INTO share_links (token, company_id, coll, rec_id, created_at, created_by) VALUES (?,?,?,?,?,?)').run(token, user.company_id, coll, id, now(), user.id);
    return token;
  }
  const baseUrlFor = (cid, req) => {
    if (publicUrl) return publicUrl.replace(/\/+$/, '');
    if (req) {
      const proto = String(req.headers['x-forwarded-proto'] || (req.socket.encrypted ? 'https' : 'http')).split(',')[0].trim();
      const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
      if (/^[\w.-]+(:\d+)?$/.test(host)) { const u = `${proto === 'https' ? 'https' : 'http'}://${host}`; kvSet(cid, 'base_url', u); return u; }
    }
    return kvGet(cid, 'base_url') || '';
  };
  on('POST', '/api/share', true, ({ user, body }) => {
    const coll = String(body.coll || ''), id = String(body.id || '');
    if (!SHAREABLE.has(coll)) throw bad('Dokumen ini tidak dapat dibagikan');
    if (!getRec(user.company_id, coll, id)) throw new HttpError(404, 'Dokumen tidak ditemukan');
    return { url: '/p/' + shareToken(user, coll, id) };
  });
  function docViewFor(cid, coll, d) {
    const co = settingsOf(cid);
    const party = coll === 'purchaseOrders' ? getRec(cid, 'vendors', d.vendorId) : getRec(cid, 'customers', d.customerId);
    const recs = coll === 'invoices' ? { payments: listRecs(cid, 'payments'), creditMemos: listRecs(cid, 'creditMemos') } : {};
    return R.docView(coll, d, co, party, recs);
  }
  function publicDoc(req, res, token) {
    const html = (status, body) => { res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:" }); res.end(body); };
    const link = /^[\w-]{10,64}$/.test(token) ? db.prepare('SELECT * FROM share_links WHERE token = ?').get(token) : null;
    const d = link && getRec(link.company_id, link.coll, link.rec_id);
    if (!d) return html(404, R.simplePage('Dokumen tidak ditemukan', 'Tautan ini tidak berlaku lagi atau dokumen telah dihapus. Hubungi pengirim untuk tautan baru.'));
    db.prepare('UPDATE share_links SET views = views + 1, last_view = ? WHERE token = ?').run(now(), token);
    html(200, R.publicPage(docViewFor(link.company_id, link.coll, d), { nsfp: link.coll === 'invoices' ? d.fpNumber : '' }));
  }

  /* ---------- Email ---------- */
  const SMTP_FIELDS = ['host', 'port', 'secure', 'user', 'fromName', 'fromEmail', 'replyTo', 'autoRemind', 'remindDays'];
  on('GET', '/api/email/settings', true, ({ user }) => {
    needRole(user, 'admin');
    const s = kvGet(user.company_id, 'smtp') || {};
    const out = Object.fromEntries(SMTP_FIELDS.map(k => [k, s[k] ?? (k === 'secure' ? 'starttls' : k === 'remindDays' ? [] : k === 'autoRemind' ? false : '')]));
    return { settings: { ...out, hasPass: !!s.pass } };
  });
  on('PUT', '/api/email/settings', true, ({ user, body, req }) => {
    needRole(user, 'admin');
    const prev = kvGet(user.company_id, 'smtp') || {};
    const host = String(body.host || '').trim();
    if (host && !/^[A-Za-z0-9.-]+$/.test(host)) throw bad('Host SMTP tidak valid');
    const port = Number(body.port) || 0;
    if (port && (port < 1 || port > 65535)) throw bad('Port tidak valid');
    const next = {
      host, port, secure: ['starttls', 'ssl', 'none'].includes(body.secure) ? body.secure : 'starttls',
      user: String(body.user || '').trim(), pass: body.pass ? String(body.pass) : prev.pass || '',
      fromName: String(body.fromName || '').replace(/[\r\n]/g, ' ').trim().slice(0, 100),
      fromEmail: String(body.fromEmail || '').trim(), replyTo: String(body.replyTo || '').trim(),
      autoRemind: !!body.autoRemind && body.autoRemind !== 'false',
      remindDays: (Array.isArray(body.remindDays) ? body.remindDays : []).map(Number).filter(n => Number.isInteger(n) && n > 0 && n <= 365).slice(0, 10),
    };
    if (next.fromEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(next.fromEmail)) throw bad('Email pengirim tidak valid');
    kvSet(user.company_id, 'smtp', next);
    baseUrlFor(user.company_id, req);
    audit(user, 'email_settings', null, null, 'Mengubah pengaturan email');
    return { ok: true };
  });
  const smtpCfg = cid => {
    const s = kvGet(cid, 'smtp');
    if (!s || !s.host) throw bad('Server email (SMTP) belum diatur. Buka Pengaturan › Email.');
    return { ...s, fromName: s.fromName || getCompany(cid).name };
  };
  const logMail = (cid, userName, kind, coll, docId, tag, to, subject, err) => db.prepare('INSERT INTO email_log (company_id, at, user_name, kind, coll, doc_id, tag, to_addr, subject, status, error) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
    .run(cid, now(), userName || null, kind, coll || null, docId || null, tag || null, String(to).slice(0, 500), subject ? String(subject).slice(0, 300) : null, err ? 'failed' : 'sent', err ? String(err.message || err).slice(0, 300) : null);

  on('POST', '/api/email/test', true, async ({ user, body }) => {
    needRole(user, 'admin');
    const cfg = smtpCfg(user.company_id);
    const subject = 'Email uji dari BukuKas';
    try {
      await mail.sendMail(cfg, { to: body.to, subject, text: 'Pengaturan email BukuKas berhasil. Faktur dan pengingat dapat dikirim dari aplikasi.', html: '<p>Pengaturan email <b>BukuKas</b> berhasil. Faktur dan pengingat dapat dikirim dari aplikasi.</p>' });
      logMail(user.company_id, user.name, 'test', null, null, null, body.to, subject);
    } catch (e) { logMail(user.company_id, user.name, 'test', null, null, null, body.to || '', subject, e); throw new HttpError(502, e.message); }
    return { ok: true };
  });

  async function sendDocEmail(cid, userName, { coll, id, to, cc, subject, message, kind, tag, base }) {
    const d = getRec(cid, coll, id);
    if (!d) throw new HttpError(404, 'Dokumen tidak ditemukan');
    const cfg = smtpCfg(cid);
    const view = docViewFor(cid, coll, d);
    let link = '';
    if (SHAREABLE.has(coll) && base) link = base + '/p/' + shareToken({ company_id: cid, id: null }, coll, id);
    const msg = { to, cc, subject, text: R.emailText({ message, view, link }), html: R.emailHTML({ message, view, link }) };
    try { await mail.sendMail(cfg, msg); logMail(cid, userName, kind, coll, id, tag, [to, cc].filter(Boolean).join(', '), subject); }
    catch (e) { logMail(cid, userName, kind, coll, id, tag, [to, cc].filter(Boolean).join(', '), subject, e); throw new HttpError(502, 'Email gagal dikirim: ' + e.message); }
  }
  on('POST', '/api/email/send', true, async ({ user, body, req }) => {
    needRole(user, 'admin', 'standard');
    const coll = String(body.coll || '');
    if (!EMAILABLE.has(coll)) throw bad('Dokumen ini tidak dapat dikirim lewat email');
    if (!String(body.to || '').trim()) throw bad('Alamat email tujuan wajib diisi');
    await sendDocEmail(user.company_id, user.name, { coll, id: String(body.id || ''), to: body.to, cc: body.cc, subject: String(body.subject || '').slice(0, 250), message: String(body.message || '').slice(0, 10000), kind: body.kind === 'reminder' ? 'reminder' : 'send', base: baseUrlFor(user.company_id, req) });
    audit(user, 'email', coll, body.id, `Mengirim ${R.NOUN[coll] || 'dokumen'} ke ${String(body.to).slice(0, 100)}`);
    return { ok: true };
  });

  const reminderText = (co, d, cust, view) => ({
    subject: `Pengingat: Faktur ${d.number} dari ${co.name} telah jatuh tempo`,
    message: `Yth. ${cust?.name || 'Bapak/Ibu'},\n\nKami ingin mengingatkan bahwa faktur ${d.number} sebesar ${R.money(view.balance, view.cur)} telah jatuh tempo pada ${R.dateLong(d.dueDate)}. Mohon abaikan pesan ini jika pembayaran sudah dilakukan.\n\nTerima kasih,\n${co.name}`,
  });
  async function sendReminder(cid, userName, d, kind, tag, base) {
    const co = { ...settingsOf(cid), name: getCompany(cid).name };
    const cust = getRec(cid, 'customers', d.customerId);
    const to = d.email || cust?.email;
    if (!to) return 'skipped';
    const view = docViewFor(cid, 'invoices', d);
    if (view.balance <= 0) return 'skipped';
    const t = reminderText(co, d, cust, view);
    try { await sendDocEmail(cid, userName, { coll: 'invoices', id: d.id, to, subject: t.subject, message: t.message, kind, tag, base }); return 'sent'; }
    catch (_) { return 'failed'; }
  }
  on('POST', '/api/email/reminders', true, async ({ user, body, req }) => {
    needRole(user, 'admin', 'standard');
    const ids = Array.isArray(body.ids) ? body.ids.map(String).slice(0, 200) : [];
    smtpCfg(user.company_id);
    const base = baseUrlFor(user.company_id, req);
    const out = { sent: 0, failed: 0, skipped: 0 };
    for (const id of ids) {
      const d = getRec(user.company_id, 'invoices', id);
      out[d ? await sendReminder(user.company_id, user.name, d, 'reminder', null, base) : 'skipped']++;
    }
    if (out.sent) audit(user, 'email', 'invoices', null, `Mengirim ${out.sent} pengingat faktur jatuh tempo`);
    return out;
  });
  on('GET', '/api/email/log', true, ({ user, query }) => {
    needRole(user, 'admin', 'standard');
    const docId = query.get('docId');
    const sql = 'SELECT id, at, user_name, kind, coll, doc_id, to_addr, subject, status, error FROM email_log WHERE company_id = ?' + (docId ? ' AND doc_id = ?' : '') + ' ORDER BY id DESC LIMIT 200';
    return { entries: docId ? db.prepare(sql).all(user.company_id, docId) : db.prepare(sql).all(user.company_id) };
  });

  /* Pengingat otomatis: kirim sekali per faktur untuk tiap hari-ke-N setelah jatuh tempo */
  async function runAutoReminders(today = new Date().toISOString().slice(0, 10)) {
    const out = { sent: 0, failed: 0, skipped: 0 };
    for (const row of db.prepare("SELECT company_id, v FROM company_kv WHERE k = 'smtp'").all()) {
      const s = JSON.parse(row.v);
      if (!s.autoRemind || !s.host || !(s.remindDays || []).length) continue;
      const cid = row.company_id, base = kvGet(cid, 'base_url') || publicUrl || '';
      const days = [...s.remindDays].sort((a, b) => b - a);
      for (const d of listRecs(cid, 'invoices')) {
        if (!d.dueDate || d.dueDate >= today) continue;
        const late = Math.round((Date.parse(today) - Date.parse(d.dueDate)) / 86400000);
        const step = days.find(n => late >= n);
        if (!step) continue;
        const tag = 'auto:' + step;
        const prior = db.prepare("SELECT SUM(status = 'sent') AS ok, SUM(status = 'failed') AS bad FROM email_log WHERE company_id = ? AND doc_id = ? AND tag = ?").get(cid, d.id, tag);
        if (prior.ok || prior.bad >= 3) continue;
        out[await sendReminder(cid, 'Otomatis', d, 'auto', tag, base)]++;
      }
    }
    return out;
  }

  /* ---------- Pengguna ---------- */
  on('GET', '/api/users', true, ({ user }) => {
    needRole(user, 'admin');
    return { users: db.prepare('SELECT * FROM users WHERE company_id = ? ORDER BY created_at').all(user.company_id).map(publicUser) };
  });
  on('POST', '/api/users', true, ({ user, body }) => {
    needRole(user, 'admin');
    const { name, email, password, role } = body;
    if (!String(name || '').trim()) throw bad('Nama wajib diisi');
    if (!validEmail(email)) throw bad('Email tidak valid');
    if (!ROLES.includes(role)) throw bad('Peran tidak valid');
    if (!validPassword(password)) throw bad('Password minimal 8 karakter');
    if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) throw new HttpError(409, 'Email sudah terdaftar');
    const id = A.newId();
    db.prepare('INSERT INTO users (id, company_id, email, name, pass_hash, role, created_at) VALUES (?,?,?,?,?,?,?)').run(id, user.company_id, email.trim(), name.trim(), A.hashPassword(password), role, now());
    audit(user, 'user_create', 'users', id, `${name.trim()} <${email.trim()}> sebagai ${ROLE_LABEL[role]}`);
    return { user: publicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(id)) };
  });
  on('PATCH', '/api/users/:id', true, ({ user, params, body }) => {
    needRole(user, 'admin');
    const target = db.prepare('SELECT * FROM users WHERE id = ? AND company_id = ?').get(params.id, user.company_id);
    if (!target) throw new HttpError(404, 'Pengguna tidak ditemukan');
    const role = body.role ?? target.role, active = body.active === undefined ? !!target.active : !!body.active;
    if (!ROLES.includes(role)) throw bad('Peran tidak valid');
    if (target.role === 'admin' && (role !== 'admin' || !active)) {
      const admins = db.prepare(`SELECT COUNT(*) AS n FROM users WHERE company_id = ? AND role = 'admin' AND active = 1`).get(user.company_id).n;
      if (admins <= 1) throw bad('Harus ada minimal satu admin aktif');
    }
    const name = body.name !== undefined ? String(body.name).trim() : target.name;
    if (!name) throw bad('Nama wajib diisi');
    const changes = [];
    tx(db, () => {
      db.prepare('UPDATE users SET name = ?, role = ?, active = ? WHERE id = ?').run(name, role, active ? 1 : 0, target.id);
      if (role !== target.role) changes.push(`peran ${ROLE_LABEL[target.role]} → ${ROLE_LABEL[role]}`);
      if (active !== !!target.active) changes.push(active ? 'diaktifkan' : 'dinonaktifkan');
      if (body.password !== undefined && body.password !== '') {
        if (!validPassword(body.password)) throw bad('Password minimal 8 karakter');
        db.prepare('UPDATE users SET pass_hash = ? WHERE id = ?').run(A.hashPassword(body.password), target.id);
        changes.push('password direset');
      }
      if (!active || body.password) db.prepare('DELETE FROM sessions WHERE user_id = ?').run(target.id);
      audit(user, 'user_update', 'users', target.id, `${name}: ${changes.join(', ') || 'data diperbarui'}`);
    });
    return { user: publicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(target.id)) };
  });

  on('GET', '/api/audit', true, ({ user, query }) => {
    needRole(user, 'admin');
    const limit = Math.min(1000, parseInt(query.get('limit') || '300', 10) || 300);
    return { entries: db.prepare('SELECT id, user_name, at, action, coll, rec_id, summary FROM audit WHERE company_id = ? ORDER BY id DESC LIMIT ?').all(user.company_id, limit) };
  });

  /* ---------- file statis ---------- */
  const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json' };
  function serveStatic(req, res, pathname) {
    let rel = decodeURIComponent(pathname);
    if (rel === '/' || rel === '') rel = '/index.html';
    const allowed = rel === '/index.html' || /^\/(css|js)\/[\w\-./]+$/.test(rel);
    const file = path.normalize(path.join(ROOT, rel));
    if (!allowed || !file.startsWith(ROOT + path.sep) || rel.includes('..')) { res.writeHead(404); return res.end('Tidak ditemukan'); }
    fs.readFile(file, (err, buf) => {
      if (err) { res.writeHead(404); return res.end('Tidak ditemukan'); }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
      res.end(buf);
    });
  }

  function readBody(req) {
    return new Promise((resolve, reject) => {
      let size = 0; const chunks = [];
      req.on('data', c => { size += c.length; if (size > MAX_BODY) { reject(new HttpError(413, 'Data terlalu besar')); req.destroy(); } else chunks.push(c); });
      req.on('end', () => {
        if (!chunks.length) return resolve({});
        try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch (e) { reject(bad('JSON tidak valid')); }
      });
      req.on('error', reject);
    });
  }

  async function handle(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const pm = url.pathname.match(/^\/p\/([^/]+)$/);
    if (pm && (req.method === 'GET' || req.method === 'HEAD')) {
      try { return publicDoc(req, res, decodeURIComponent(pm[1])); } catch (e) { console.error(e); res.writeHead(500); return res.end(); }
    }
    if (!url.pathname.startsWith('/api/')) {
      if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
      return serveStatic(req, res, url.pathname);
    }
    const send = (status, obj) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }); res.end(JSON.stringify(obj)); };
    try {
      const route = routes.find(r => r.method === req.method && r.re.test(url.pathname));
      if (!route) throw new HttpError(404, 'Endpoint tidak ditemukan');
      if (['POST', 'PUT', 'PATCH'].includes(req.method) && !String(req.headers['content-type'] || '').startsWith('application/json')) throw new HttpError(415, 'Content-Type harus application/json');
      const params = Object.fromEntries(Object.entries(url.pathname.match(route.re).groups || {}).map(([k, v]) => [k, decodeURIComponent(v)]));
      const token = A.parseCookies(req.headers.cookie)[A.COOKIE];
      let user = null;
      if (route.auth) { user = A.sessionUser(db, token); if (!user) throw new HttpError(401, 'Sesi berakhir, silakan masuk lagi'); }
      const body = req.method === 'GET' ? {} : await readBody(req);
      const ip = req.socket.remoteAddress || '';
      let override = null;
      try { override = req.headers['x-close-override'] ? decodeURIComponent(String(req.headers['x-close-override'])) : null; } catch (_) { override = null; }
      const ctx = { override, closeOk: false };
      const out = await route.fn({ req, res, user, params, body, query: url.searchParams, token, ip, ctx });
      if (out && out[RAW]) { res.writeHead(out.status, { 'X-Content-Type-Options': 'nosniff', ...out.headers }); return res.end(out.body); }
      send(200, out);
    } catch (e) {
      if (e instanceof HttpError) send(e.status, { error: e.message, ...(e.extra || {}) });
      else { console.error(e); send(500, { error: 'Terjadi kesalahan pada server' }); }
    }
  }

  const server = http.createServer((req, res) => { handle(req, res); });
  server.on('close', () => { clearInterval(purgeTimer); if (hourly) clearInterval(hourly); if (bootTimer) clearTimeout(bootTimer); try { db.close(); } catch (_) { /* abaikan */ } });
  return { server, db, runAutoReminders, autoSnapshots };
}

if (require.main === module) {
  const port = +process.env.PORT || 3000;
  const { server } = createApp();
  server.listen(port, () => console.log(`BukuKas berjalan di http://localhost:${port}`));
}
module.exports = { createApp };
