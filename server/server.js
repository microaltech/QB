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
const RV = require('./reportvm');
const AI = require('./ai');
const EXTRAS = require('./extras');
const MORE = require('./more');
const DROOM = require('./dataroom');
const WHISTLE = require('./whistle');
const CONFIRM = require('./confirm');
const AUTOMATE = require('./automate');
const CLOUD = require('./cloud');
const INTEGR = require('./integr');
const SSOM = require('./sso');

const ROOT = path.resolve(__dirname, '..');
const ROLES = ['admin', 'standard', 'viewer'];
const P = require('../js/perms.js');
const ROLE_LABEL = { admin: 'Admin', standard: 'Standar', viewer: 'Hanya lihat' };
const QUIET_AUDIT = new Set(['bankLines']); // terlalu banyak; diringkas lewat audit 'bulk'
const MAX_BODY = 25 * 1024 * 1024;
const now = () => new Date().toISOString();
const MAX_FILE = 10 * 1024 * 1024;
const AI_PER_HOUR = +process.env.AI_PER_HOUR || 120;
const RAW = Symbol('raw');
const raw = (status, headers, body) => ({ [RAW]: true, status, headers, body });
const SHAREABLE = new Set(['invoices', 'estimates', 'creditMemos', 'salesReceipts']);
const EMAILABLE = new Set(['invoices', 'estimates', 'creditMemos', 'salesReceipts', 'purchaseOrders', 'salesOrders']);
const NO_HISTORY = new Set(['bankLines']);
const DEFAULT_GATEWAY_BASE = { xendit: 'https://api.xendit.co', midtrans: { sandbox: 'https://app.sandbox.midtrans.com', production: 'https://app.midtrans.com' } };
const KEEP_AUTO_SNAPSHOTS = 14, KEEP_SNAPSHOTS = 60;

class HttpError extends Error { constructor(status, msg, extra) { super(msg); this.status = status; this.extra = extra; } }
const bad = msg => new HttpError(400, msg);

function createApp({ dbFile = process.env.DB_FILE || path.join(ROOT, 'data', 'bukukas.db'), cookieSecure = process.env.COOKIE_SECURE === '1', publicUrl = process.env.PUBLIC_URL || '', timers = true, gatewayBase = null, hookFetch = null, extFetch = null, googleClientId, googleClientSecret, trustProxy } = {}) {
  const db = open(dbFile);
  A.purgeExpired(db);
  const purgeTimer = setInterval(() => A.purgeExpired(db), 3600000);
  purgeTimer.unref();
  /* Tugas latar per jam: cadangan otomatis harian + pengingat faktur otomatis */
  const hourly = timers ? setInterval(() => { try { autoSnapshots(); } catch (e) { console.error(e); } runAutoReminders().catch(e => console.error(e)); runDunning().catch(e => console.error(e)); runScheduledReports().catch(e => console.error(e)); runTaxReminders().catch(e => console.error(e)); runOwnerSummaries().catch(e => console.error(e)); try { AUT.runDaily().catch(e => console.error(e)); } catch (e) { console.error(e); } try { CLD.runScheduled().catch(e => console.error(e)); } catch (e) { console.error(e); } try { ITG.runScheduled().catch(e => console.error(e)); } catch (e) { console.error(e); } }, 3600000) : null;
  if (hourly) hourly.unref();
  const bootTimer = timers ? setTimeout(() => { try { autoSnapshots(); } catch (e) { console.error(e); } }, 5000) : null;
  if (bootTimer) bootTimer.unref();

  /* ---------- helper ---------- */
  const parseJ = (s, d) => { try { return s ? JSON.parse(s) : d; } catch (_) { return d; } };
  const publicUser = u => ({ id: u.id, name: u.name, email: u.email, role: u.role, active: !!u.active, created_at: u.created_at, last_login: u.last_login, totp: !!u.totp_enabled, perms: parseJ(u.perms, null), access: P.effective(u), backupLeft: parseJ(u.backup_codes, []).length, accountant: !!u.accountant, google: !!u.google_sub });
  /* Data gaji disamarkan bagi pengguna tanpa akses modul gaji: buku besar tetap utuh (total), rincian per karyawan disembunyikan */
  const PAYROLL_SECRET = ['base', 'allowance', 'nik', 'npwp', 'bank', 'bankAcct', 'priorBruto', 'priorPph21', 'priorIuran', 'phone', 'commissionPct'];
  function redact(user, coll, data) {
    if (!data || P.effective(user).payroll !== 'none') return data;
    if (coll === 'employees') { const o = { ...data, redacted: true }; for (const k of PAYROLL_SECRET) delete o[k]; return o; }
    if (coll === 'payruns') {
      const agg = { employeeId: '', name: 'Total (rincian disembunyikan)' };
      for (const l of data.lines || []) for (const [k, v] of Object.entries(l)) if (typeof v === 'number') agg[k] = Math.round(((agg[k] || 0) + v) * 100) / 100;
      return { ...data, lines: data.lines && data.lines.length ? [agg] : [], redacted: true };
    }
    return data;
  }
  const needWrite = (user, coll, data) => { if (!P.canWrite(user, coll, data)) throw new HttpError(403, `Anda tidak memiliki akses ubah untuk modul ${P.MODULES[P.COLL_MODULE[coll]] || coll}`); };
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
  const on = (method, pattern, auth, fn) => routes.push({ method, pattern, re: new RegExp('^' + pattern.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$'), auth, fn });

  on('GET', '/api/health', false, () => ({ ok: true, app: 'bukukas' }));

  on('POST', '/api/auth/register', false, ({ body, res, req }) => {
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
    EXT.sessionMeta(s.token, req, 'password');
    res.setHeader('Set-Cookie', A.sessionCookie(s.token, s.expires, cookieSecure));
    return { user: publicUser(u), company: companyOut(getCompany(cid)) };
  });

  on('POST', '/api/auth/login', false, ({ body, res, ip, req }) => {
    const email = String(body.email || '').trim(), key = ip + '|' + email.toLowerCase();
    if (A.loginBlocked(key)) throw new HttpError(429, 'Terlalu banyak percobaan login. Coba lagi dalam 15 menit.');
    const u = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
    if (!u || !A.verifyPassword(String(body.password || ''), u.pass_hash)) { A.loginFailed(key); throw new HttpError(401, 'Email atau password salah'); }
    if (!u.active) throw new HttpError(403, 'Akun Anda dinonaktifkan. Hubungi admin perusahaan.');
    if (SSO.passwordBlocked(u)) throw new HttpError(403, 'Perusahaan Anda mewajibkan masuk lewat SSO. Klik "Masuk dengan SSO".', { sso: true });
    if (u.totp_enabled) {
      if (!String(body.totp || '').trim()) throw new HttpError(401, 'Masukkan kode verifikasi dari aplikasi autentikator', { totpRequired: true });
      if (!A.verifyTotp(u.totp_secret, body.totp)) {
        if (!useBackupCode(u, body.totp)) { A.loginFailed(key); throw new HttpError(401, 'Kode verifikasi salah atau kedaluwarsa', { totpRequired: true }); }
        audit(u, '2fa', 'users', u.id, 'Masuk memakai kode cadangan');
      }
    }
    EXT.checkIp(u.company_id, ip);
    A.loginOk(key);
    db.prepare('UPDATE users SET last_login = ? WHERE id = ?').run(now(), u.id);
    audit(u, 'login');
    const s = A.createSession(db, u.id);
    EXT.sessionMeta(s.token, req, 'password');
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
  /* ---------- Verifikasi dua langkah (TOTP) ---------- */
  const notApi = u => { if (u.apiKey) throw new HttpError(403, 'Tidak tersedia untuk API key'); };
  on('POST', '/api/me/2fa/setup', true, ({ user }) => {
    notApi(user);
    if (user.totp_enabled) throw bad('Verifikasi dua langkah sudah aktif');
    const secret = A.newTotpSecret();
    db.prepare('UPDATE users SET totp_secret = ? WHERE id = ?').run(secret, user.id);
    const label = encodeURIComponent('BukuKas:' + user.email);
    return { secret, uri: `otpauth://totp/${label}?secret=${secret}&issuer=BukuKas&algorithm=SHA1&digits=6&period=30` };
  });
  /* Kode cadangan: 10 kode sekali pakai (format xxxx-xxxx), disimpan sebagai hash */
  const normCode = c => String(c || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const hashCode = c => crypto.createHash('sha256').update('bk-backup:' + normCode(c)).digest('hex');
  function newBackupCodes(userId) {
    const alpha = 'abcdefghjkmnpqrstuvwxyz23456789';
    const codes = Array.from({ length: 10 }, () => { const b = crypto.randomBytes(8); const s = [...b].map(x => alpha[x % alpha.length]).join(''); return s.slice(0, 4) + '-' + s.slice(4); });
    db.prepare('UPDATE users SET backup_codes = ? WHERE id = ?').run(JSON.stringify(codes.map(hashCode)), userId);
    return codes;
  }
  function useBackupCode(u, code) {
    if (normCode(code).length !== 8) return false;
    const list = parseJ(u.backup_codes, []), h = hashCode(code), i = list.indexOf(h);
    if (i < 0) return false;
    list.splice(i, 1);
    db.prepare('UPDATE users SET backup_codes = ? WHERE id = ?').run(JSON.stringify(list), u.id);
    return true;
  }
  on('POST', '/api/me/2fa/enable', true, ({ user, body }) => {
    notApi(user);
    if (!user.totp_secret) throw bad('Mulai pengaturan terlebih dahulu');
    if (!A.verifyTotp(user.totp_secret, body.code)) throw bad('Kode tidak cocok. Pastikan jam ponsel tepat lalu coba lagi.');
    db.prepare('UPDATE users SET totp_enabled = 1 WHERE id = ?').run(user.id);
    audit(user, '2fa', 'users', user.id, 'Mengaktifkan verifikasi dua langkah');
    return { ok: true, backupCodes: newBackupCodes(user.id) };
  });
  on('POST', '/api/me/2fa/backup-codes', true, ({ user, body }) => {
    notApi(user);
    if (!user.totp_enabled) throw bad('Verifikasi dua langkah belum aktif');
    if (!A.verifyTotp(user.totp_secret, body.code)) throw bad('Kode verifikasi salah');
    audit(user, '2fa', 'users', user.id, 'Membuat ulang kode cadangan');
    return { backupCodes: newBackupCodes(user.id) };
  });
  on('POST', '/api/me/2fa/disable', true, ({ user, body }) => {
    notApi(user);
    if (!user.totp_enabled) return { ok: true };
    if (!A.verifyTotp(user.totp_secret, body.code)) throw bad('Kode verifikasi salah');
    db.prepare('UPDATE users SET totp_enabled = 0, totp_secret = NULL, backup_codes = NULL WHERE id = ?').run(user.id);
    audit(user, '2fa', 'users', user.id, 'Menonaktifkan verifikasi dua langkah');
    return { ok: true };
  });

  on('GET', '/api/data', true, ({ user }) => {
    const c = getCompany(user.company_id);
    const collections = Object.fromEntries(COLLECTIONS.map(k => [k, []]));
    const revs = {};
    for (const r of db.prepare('SELECT coll, id, data, rev FROM records WHERE company_id = ? AND deleted = 0').all(user.company_id)) {
      if (!collections[r.coll]) continue;
      collections[r.coll].push(redact(user, r.coll, JSON.parse(r.data)));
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
      changes: rows.map(r => ({ coll: r.coll, id: r.id, rev: r.rev, deleted: !!r.deleted, data: r.deleted ? null : redact(user, r.coll, JSON.parse(r.data)), by: r.updated_by })),
    };
  });

  /* Tulis / hapus satu catatan (dipanggil di dalam transaksi) */
  function writeRecord(user, coll, id, data, baseRev, ctx) {
    if (!COLLECTIONS.includes(coll)) throw bad('Koleksi tidak dikenal');
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw bad('Data tidak valid');
    if (data.id !== id) throw bad('ID tidak cocok');
    baseRev = Number(baseRev) || 0;
    needWrite(user, coll, data);
    const cur = db.prepare('SELECT * FROM records WHERE company_id = ? AND coll = ? AND id = ?').get(user.company_id, coll, id);
    if (cur && !cur.deleted && cur.rev > baseRev) {
      const by = cur.updated_by ? db.prepare('SELECT name FROM users WHERE id = ?').get(cur.updated_by)?.name : null;
      throw new HttpError(409, `Data ini sudah diubah oleh ${by || 'pengguna lain'}. Perubahan terbaru telah dimuat; silakan ulangi.`, { coll, id, record: redact(user, coll, JSON.parse(cur.data)), rev: cur.rev });
    }
    if (cur && cur.deleted && baseRev > 0) throw new HttpError(409, 'Data ini sudah dihapus oleh pengguna lain.', { coll, id, deleted: true });
    if (POSTING.has(coll)) checkClosed(user, ctx, [data.date, cur && !cur.deleted ? JSON.parse(cur.data).date : null]);
    if (coll === 'accounts' && cur && !cur.deleted) {
      const old = JSON.parse(cur.data);
      if (old.sys && data.sys !== old.sys) throw bad('Akun sistem tidak dapat diubah tipenya');
    }
    needWrite(user, coll, data);
    checkApprovals(user, coll, data, cur && !cur.deleted ? JSON.parse(cur.data) : null);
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
    const action = cur && !cur.deleted ? 'update' : 'create';
    if (!QUIET_AUDIT.has(coll)) audit(user, action, coll, id, summarize(coll, data));
    history(user, coll, id, rev, action, data);
    if (ctx) (ctx.changes || (ctx.changes = [])).push({ coll, id, action, data, by: user.id, prev: cur && !cur.deleted ? JSON.parse(cur.data) : null });
    return { coll, record: redact(user, coll, data), rev, renumberedFrom: renumbered };
  }
  function deleteRecord(user, coll, id, baseRev, ctx) {
    if (!COLLECTIONS.includes(coll)) throw bad('Koleksi tidak dikenal');
    baseRev = Number(baseRev) || 0;
    const cur = db.prepare('SELECT * FROM records WHERE company_id = ? AND coll = ? AND id = ? AND deleted = 0').get(user.company_id, coll, id);
    if (!cur) return { coll, id, ok: true };
    const d = JSON.parse(cur.data);
    needWrite(user, coll, d);
    if (cur.rev > baseRev) throw new HttpError(409, 'Data ini sudah diubah oleh pengguna lain. Muat ulang lalu coba lagi.', { coll, id, record: redact(user, coll, d), rev: cur.rev });
    if (coll === 'accounts' && d.sys) throw bad('Akun sistem tidak dapat dihapus');
    if (user.role !== 'admin' && coll === 'expenseClaims' && ['approved', 'paid'].includes(d.status)) throw new HttpError(403, 'Klaim yang sudah disetujui hanya dapat dihapus admin');
    if (isReferenced(user.company_id, coll, id)) throw new HttpError(409, 'Tidak bisa dihapus: masih ada pembayaran atau kredit yang terkait.');
    if (POSTING.has(coll)) checkClosed(user, ctx, [d.date]);
    const rev = bumpRev(user.company_id);
    db.prepare('UPDATE records SET deleted = 1, rev = ?, updated_at = ?, updated_by = ? WHERE company_id = ? AND coll = ? AND id = ?').run(rev, now(), user.id, user.company_id, coll, id);
    if (!QUIET_AUDIT.has(coll)) audit(user, 'delete', coll, id, summarize(coll, d));
    history(user, coll, id, rev, 'delete', d);
    if (ctx) (ctx.changes || (ctx.changes = [])).push({ coll, id, action: 'delete', data: d });
    return { coll, id, ok: true, rev, deleted: true };
  }
  function history(user, coll, id, rev, action, data) {
    if (NO_HISTORY.has(coll)) return;
    db.prepare('INSERT INTO record_history (company_id, coll, rec_id, rev, action, data, at, user_id, user_name) VALUES (?,?,?,?,?,?,?,?,?)').run(user.company_id, coll, id, rev, action, JSON.stringify(data), now(), user.id || null, user.name || null);
  }
  /* Persetujuan tagihan & klaim hanya oleh admin; gaji & data karyawan hanya admin */
  const AP_COLLS = new Set(['bills', 'purchaseOrders', 'expenses']);
  function checkApprovals(user, coll, data, old) {
    const deny = msg => { throw new HttpError(403, msg); };
    /* Persetujuan bertingkat: setiap entri baru harus atas nama pengguna ini dan ia berwenang di tingkat itu */
    let added = [];
    if (AP_COLLS.has(coll)) {
      const levels = settingsOf(user.company_id).approvalLevels || [];
      const key = a => `${a.level}|${a.byId}|${a.at}`;
      const had = new Set((old?.approvals || []).map(key));
      added = (Array.isArray(data.approvals) ? data.approvals : []).filter(a => !had.has(key(a)));
      for (const a of added) {
        if (a.byId !== user.id) deny('Persetujuan harus atas nama pengguna yang menyetujui');
        const lv = levels[a.level];
        const ok = user.role === 'admin' || (lv && Array.isArray(lv.approvers) && lv.approvers.includes(user.id));
        if (!ok) deny(`Anda tidak berwenang menyetujui tingkat "${lv?.name || a.level}"`);
      }
    }
    if (user.role === 'admin') return;
    if (coll === 'bills' && data.approval?.status === 'approved' && JSON.stringify(data.approval) !== JSON.stringify(old?.approval || null) && !added.length) deny('Hanya admin yang dapat menyetujui tagihan');
    if (coll === 'expenseClaims') {
      const st = data.status || 'draft', was = old?.status || 'draft';
      if (['approved', 'rejected'].includes(st) && st !== was) deny('Hanya admin yang dapat menyetujui atau menolak klaim');
      if (st === 'paid' && !['approved', 'paid'].includes(was)) deny('Klaim harus disetujui admin sebelum dibayar');
      if (['approved', 'paid'].includes(was) && JSON.stringify(data.lines) !== JSON.stringify(old.lines)) deny('Klaim yang sudah disetujui tidak dapat diubah');
    }
  }

  on('PUT', '/api/records/:coll/:id', true, ({ user, params, body, ctx }) => {
    needRole(user, 'admin', 'standard');
    const out = tx(db, () => writeRecord(user, params.coll, params.id, body.data, body.baseRev, ctx));
    fireHooks(user.company_id, ctx.changes);
    return out;
  });
  on('DELETE', '/api/records/:coll/:id', true, ({ user, params, query, ctx }) => {
    needRole(user, 'admin', 'standard');
    const out = tx(db, () => deleteRecord(user, params.coll, params.id, query.get('baseRev'), ctx));
    fireHooks(user.company_id, ctx.changes);
    return out;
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
    fireHooks(user.company_id, ctx.changes);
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
    const gw = kvGet(link.company_id, 'gateway');
    const payMsg = { failed: 'Pembayaran online gagal dibuat. Silakan coba lagi atau gunakan cara pembayaran lain.' }[new URL(req.url, 'http://x').searchParams.get('pay')] || '';
    html(200, R.publicPage(docViewFor(link.company_id, link.coll, d), { nsfp: link.coll === 'invoices' ? d.fpNumber : '', payUrl: gw?.provider && gw.secretKey && link.coll === 'invoices' ? `/p/${token}/pay` : '', payMsg }));
  }

  /* ---------- Bank feed: mutasi dikirim otomatis oleh agregator/skrip bank lewat API key ---------- */
  on('POST', '/api/bank-feed/:acct', true, ({ user, params, body, ctx }) => {
    if (user.role === 'viewer') throw new HttpError(403, 'API key hanya-baca tidak dapat mengirim mutasi');
    const cid = user.company_id, acct = getRec(cid, 'accounts', params.acct);
    if (!acct || !['bank', 'cc'].includes(acct.type)) throw new HttpError(404, 'Akun bank tidak ditemukan');
    const list = Array.isArray(body.transactions) ? body.transactions : [];
    if (!list.length || list.length > 1000) throw bad('Kirim 1–1000 transaksi dalam "transactions"');
    const have = new Set(listRecs(cid, 'bankLines').filter(l => l.acct === acct.id).map(l => l.fp));
    const out = { added: 0, duplicate: 0, invalid: 0 };
    const at = now();
    tx(db, () => {
      for (const t of list) {
        const ext = String(t.externalId || t.id || '').trim().slice(0, 120), date = String(t.date || '').slice(0, 10), amount = Math.round(Number(t.amount) * 100) / 100;
        if (!ext || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !isFinite(amount) || !amount) { out.invalid++; continue; }
        const fp = 'feed:' + ext;
        if (have.has(fp)) { out.duplicate++; continue; }
        have.add(fp);
        const rec = { id: A.newId(), acct: acct.id, date, desc: String(t.description || t.desc || '').slice(0, 300), ref: String(t.reference || t.ref || '').slice(0, 80), amount, fp, status: 'review', importId: 'feed-' + at.slice(0, 10), importedAt: at, file: 'Bank feed' + (user.apiKey ? ' (' + user.name.replace(/^API: /, '') + ')' : '') };
        writeRecord(user, 'bankLines', rec.id, rec, 0, ctx);
        out.added++;
      }
    });
    if (out.added) { audit(user, 'bankfeed', 'bankLines', null, `${out.added} mutasi masuk lewat bank feed ke ${acct.name}`); setImmediate(() => fireHooks(cid, ctx.changes)); }
    return out;
  });

  /* ---------- Grup perusahaan untuk laporan konsolidasi ---------- */
  const groupOf = cid => kvGet(cid, 'group') || { members: [], parent: null };
  on('GET', '/api/group', true, ({ user }) => {
    needRole(user, 'admin'); notApi(user);
    const g = groupOf(user.company_id), inv = kvGet(user.company_id, 'group_invite');
    return { parent: g.parent ? { id: g.parent, name: getCompany(g.parent)?.name || '?' } : null, members: g.members.map(id => ({ id, name: getCompany(id)?.name || '?' })), invite: inv && inv.exp > Date.now() ? { code: inv.code, exp: inv.exp } : null };
  });
  on('POST', '/api/group/invite', true, ({ user }) => {
    needRole(user, 'admin'); notApi(user);
    if (groupOf(user.company_id).parent) throw bad('Perusahaan ini sudah menjadi anggota grup lain');
    const code = crypto.randomBytes(6).toString('base64url').toUpperCase().replace(/[^A-Z0-9]/g, 'X').slice(0, 8);
    kvSet(user.company_id, 'group_invite', { code, exp: Date.now() + 7 * 86400000 });
    audit(user, 'group', null, null, 'Membuat kode undangan grup');
    return { code };
  });
  on('POST', '/api/group/join', true, ({ user, body }) => {
    needRole(user, 'admin'); notApi(user);
    const code = String(body.code || '').trim().toUpperCase();
    const row = db.prepare("SELECT company_id, v FROM company_kv WHERE k = 'group_invite'").all().find(r => { const v = JSON.parse(r.v); return v.code === code && v.exp > Date.now(); });
    if (!row) throw bad('Kode undangan tidak valid atau kedaluwarsa');
    const parent = row.company_id, me = user.company_id;
    if (parent === me) throw bad('Tidak dapat bergabung ke perusahaan sendiri');
    const mine = groupOf(me);
    if (mine.parent) throw bad('Perusahaan ini sudah menjadi anggota grup');
    if (mine.members.length) throw bad('Perusahaan induk tidak dapat bergabung ke grup lain');
    const pg = groupOf(parent);
    if (!pg.members.includes(me)) pg.members.push(me);
    kvSet(parent, 'group', pg); kvSet(me, 'group', { ...mine, parent });
    audit(user, 'group', null, null, `Bergabung ke grup ${getCompany(parent).name} (data dapat dibaca admin induk untuk konsolidasi)`);
    return { ok: true, parent: { id: parent, name: getCompany(parent).name } };
  });
  on('DELETE', '/api/group/members/:id', true, ({ user, params }) => {
    needRole(user, 'admin'); notApi(user);
    const me = user.company_id, other = params.id, g = groupOf(me);
    if (g.members.includes(other)) { g.members = g.members.filter(x => x !== other); kvSet(me, 'group', g); const og = groupOf(other); og.parent = null; kvSet(other, 'group', og); }
    else if (g.parent === other) { const pg = groupOf(other); pg.members = pg.members.filter(x => x !== me); kvSet(other, 'group', pg); g.parent = null; kvSet(me, 'group', g); }
    else throw new HttpError(404, 'Bukan anggota grup');
    audit(user, 'group', null, null, 'Memutus tautan grup perusahaan');
    return { ok: true };
  });
  /* Data seluruh anggota grup (hanya admin perusahaan induk) */
  on('GET', '/api/group/data', true, ({ user }) => {
    needRole(user, 'admin'); notApi(user);
    const g = groupOf(user.company_id);
    if (!g.members.length) throw bad('Belum ada anggota grup');
    return { companies: [user.company_id, ...g.members].map(cid => { const c = getCompany(cid); const collections = {}; for (const coll of COLLECTIONS) collections[coll] = listRecs(cid, coll); return { id: cid, name: c.name, settings: JSON.parse(c.settings || '{}'), collections }; }) };
  });

  /* ---------- Transaksi antar-perusahaan otomatis ---------- */
  const groupPeers = cid => {
    const g = groupOf(cid), ids = new Set(g.members);
    if (g.parent) { ids.add(g.parent); for (const m of groupOf(g.parent).members) ids.add(m); }
    ids.delete(cid);
    return [...ids].filter(id => getCompany(id));
  };
  on('GET', '/api/group/peers', true, ({ user }) => ({ peers: groupPeers(user.company_id).map(id => ({ id, name: getCompany(id).name })) }));
  on('GET', '/api/interco/log', true, ({ user }) => { needRole(user, 'admin'); return { log: kvGet(user.company_id, 'interco_log') || [] }; });
  const icLog = (cid, ok, msg) => { const l = kvGet(cid, 'interco_log') || []; l.unshift({ at: now(), ok, msg }); kvSet(cid, 'interco_log', l.slice(0, 100)); };
  const icSys = cid => ({ company_id: cid, id: null, name: 'Antar-perusahaan', role: 'admin' });
  const revOf = (cid, coll, id) => db.prepare('SELECT rev FROM records WHERE company_id = ? AND coll = ? AND id = ? AND deleted = 0').get(cid, coll, id)?.rev || 0;
  const icNum = v => Number(v) || 0;
  /* Hapus dokumen cermin bila belum dibayar */
  function icRemove(m, why) {
    if (!getRec(m.cid, m.coll, m.id)) return true;
    if (isReferenced(m.cid, m.coll, m.id)) { icLog(m.cid, false, `${why}: dokumen cermin ${m.id} tidak dihapus karena sudah ada pembayaran`); return false; }
    const ctx = {};
    tx(db, () => deleteRecord(icSys(m.cid), m.coll, m.id, revOf(m.cid, m.coll, m.id), ctx));
    icLog(m.cid, true, `${why}: dokumen cermin dihapus`);
    setImmediate(() => fireHooks(m.cid, ctx.changes));
    return true;
  }
  function icMirrorInvoice(cid, c, peers) {
    const map = kvGet(cid, 'interco_map') || {}, key = 'inv:' + c.id, prev = map[key];
    const inv = c.data, srcName = getCompany(cid).name;
    const cust = c.action !== 'delete' && getRec(cid, 'customers', inv.customerId);
    const target = cust && cust.intercoCompanyId && peers.has(cust.intercoCompanyId) ? cust.intercoCompanyId : null;
    const save = () => kvSet(cid, 'interco_map', map);
    if (prev && prev.cid !== target) { if (icRemove(prev, `Faktur ${inv.number || ''} dari ${srcName} ${c.action === 'delete' ? 'dihapus' : 'tidak lagi antar-perusahaan'}`)) { delete map[key]; save(); } }
    if (!target) return;
    const tco = settingsOf(target);
    if (tco.interco?.off) { icLog(cid, false, `Faktur ${inv.number}: pencerminan dimatikan di ${getCompany(target).name}`); return; }
    const billId = 'ic-' + c.id, cur = getRec(target, 'bills', billId);
    if (cur && isReferenced(target, 'bills', billId)) { icLog(cid, false, `Faktur ${inv.number}: tagihan di ${getCompany(target).name} sudah dibayar, tidak diperbarui`); icLog(target, false, `Faktur ${inv.number} dari ${srcName} berubah, tetapi tagihan sudah dibayar — sesuaikan manual`); return; }
    const ctx = {}, sys = icSys(target);
    const tItems = listRecs(target, 'items'), tAccts = listRecs(target, 'accounts'), sItems = listRecs(cid, 'items');
    const defExp = (tco.interco?.expenseAcct && tAccts.find(a => a.id === tco.interco.expenseAcct)?.id) || (tAccts.find(a => a.type === 'expense' && a.active !== false) || {}).id;
    const disc = 1 - icNum(inv.discountPct) / 100;
    const lines = (inv.lines || []).filter(l => icNum(l.qty) * icNum(l.rate)).map(l => {
      const si = l.itemId && sItems.find(i => i.id === l.itemId);
      const ti = si && tItems.find(i => (si.sku && i.sku === si.sku) || String(i.name).toLowerCase() === String(si.name).toLowerCase());
      const rate = Math.round(icNum(l.rate) * disc * 100) / 100;
      return ti && ti.type !== 'bundle' ? { itemId: ti.id, desc: l.desc || ti.name, qty: icNum(l.qty), rate, taxable: !!l.taxable } : { acct: defExp, desc: l.desc || (si ? si.name : ''), qty: icNum(l.qty), rate, taxable: !!l.taxable };
    });
    tx(db, () => {
      let v = listRecs(target, 'vendors').find(x => x.intercoCompanyId === cid);
      if (!v) {
        const names = new Set(listRecs(target, 'vendors').map(x => String(x.name).toLowerCase()));
        let name = srcName; if (names.has(name.toLowerCase())) name += ' (grup)';
        v = { id: A.newId(), name, company: srcName, intercoCompanyId: cid, terms: icNum(inv.terms), active: true, created: now() };
        writeRecord(sys, 'vendors', v.id, v, 0, ctx);
      }
      const bill = Object.assign({}, cur || {}, { id: billId, number: String(inv.number || ''), vendorId: v.id, date: inv.date, dueDate: inv.dueDate || inv.date, terms: icNum(inv.terms), taxRate: icNum(inv.taxRate), lines, memo: `Otomatis dari faktur ${inv.number || ''} · ${srcName}`, currency: inv.currency || 'IDR', fxRate: inv.fxRate || 1, intercoSrc: { cid, coll: 'invoices', id: c.id }, created: cur?.created || now() });
      writeRecord(sys, 'bills', billId, bill, revOf(target, 'bills', billId), ctx);
    });
    map[key] = { cid: target, coll: 'bills', id: billId }; save();
    icLog(cid, true, `Faktur ${inv.number} → tagihan di ${getCompany(target).name}`);
    icLog(target, true, `Tagihan ${inv.number} dari ${srcName} ${cur ? 'diperbarui' : 'dibuat'} otomatis`);
    setImmediate(() => fireHooks(target, ctx.changes));
  }
  function icMirrorBillPayment(cid, c, peers) {
    const map = kvGet(cid, 'interco_map') || {}, key = 'bp:' + c.id, prev = map[key];
    const bp = c.data, myName = getCompany(cid).name;
    const src = [];
    if (c.action !== 'delete') for (const a of bp.applied || []) { const b = getRec(cid, 'bills', a.docId); if (b?.intercoSrc && peers.has(b.intercoSrc.cid) && getRec(b.intercoSrc.cid, 'invoices', b.intercoSrc.id)) src.push({ a, b }); }
    const target = src.length ? src[0].b.intercoSrc.cid : null;
    const save = () => kvSet(cid, 'interco_map', map);
    if (prev && prev.cid !== target) { if (icRemove(prev, `Pembayaran ${bp.number || ''} dari ${myName} ${c.action === 'delete' ? 'dihapus' : 'berubah'}`)) { delete map[key]; save(); } }
    if (!target) return;
    const tco = settingsOf(target);
    if (tco.interco?.off) return;
    const mine = src.filter(x => x.b.intercoSrc.cid === target);
    const invs = mine.map(x => getRec(target, 'invoices', x.b.intercoSrc.id));
    const tAccts = listRecs(target, 'accounts');
    const dep = (tco.interco?.depositAcct && tAccts.find(a => a.id === tco.interco.depositAcct)?.id) || (tAccts.find(a => a.type === 'bank' && a.active !== false) || {}).id;
    const payId = 'ic-' + c.id, cur = getRec(target, 'payments', payId), ctx = {};
    const applied = mine.map((x, i) => ({ docId: invs[i].id, amount: icNum(x.a.amount), pph: icNum(x.a.pph) }));
    const pay = Object.assign({}, cur || {}, { id: payId, number: 'IC-' + (bp.number || c.id.slice(-6)), date: bp.date, customerId: invs[0].customerId, depositAcct: dep, method: 'Transfer antar-perusahaan', memo: `Otomatis dari pembayaran ${bp.number || ''} · ${myName}`, applied, amount: Math.round(applied.reduce((s, a) => s + a.amount, 0) * 100) / 100, currency: bp.currency || 'IDR', fxRate: bp.fxRate || 1, intercoSrc: { cid, coll: 'billPayments', id: c.id }, created: cur?.created || now() });
    tx(db, () => writeRecord(icSys(target), 'payments', payId, pay, revOf(target, 'payments', payId), ctx));
    map[key] = { cid: target, coll: 'payments', id: payId }; save();
    icLog(cid, true, `Pembayaran ${bp.number || ''} → penerimaan di ${getCompany(target).name}`);
    icLog(target, true, `Penerimaan ${pay.number} dari ${myName} ${cur ? 'diperbarui' : 'dicatat'} otomatis`);
    setImmediate(() => fireHooks(target, ctx.changes));
  }
  function intercoSync(cid, changes) {
    const rel = changes.filter(c => (c.coll === 'invoices' || c.coll === 'billPayments') && !c.data?.intercoSrc);
    if (!rel.length) return;
    const peers = new Set(groupPeers(cid));
    const map = kvGet(cid, 'interco_map') || {};
    for (const c of rel) {
      if (!peers.size && !map[(c.coll === 'invoices' ? 'inv:' : 'bp:') + c.id]) continue;
      try { (c.coll === 'invoices' ? icMirrorInvoice : icMirrorBillPayment)(cid, c, peers); }
      catch (e) { icLog(cid, false, `${c.coll === 'invoices' ? 'Faktur' : 'Pembayaran'} ${c.data?.number || c.id}: ${e.message}`); }
    }
  }

  /* ---------- Portal pelanggan (tanpa login, lewat tautan rahasia) ---------- */
  on('POST', '/api/portal', true, ({ user, body }) => {
    notApi(user);
    if (P.effective(user).sales === 'none') throw new HttpError(403, 'Anda tidak memiliki akses ke modul penjualan');
    const cid = user.company_id, custId = String(body.customerId || '');
    if (!getRec(cid, 'customers', custId)) throw new HttpError(404, 'Pelanggan tidak ditemukan');
    if (body.rotate) { db.prepare("DELETE FROM share_links WHERE company_id = ? AND coll = 'portal' AND rec_id = ?").run(cid, custId); audit(user, 'portal', 'customers', custId, 'Membuat ulang tautan portal pelanggan'); }
    const token = shareToken(user, 'portal', custId);
    const row = db.prepare('SELECT views, last_view FROM share_links WHERE token = ?').get(token);
    return { url: '/portal/' + token, views: row.views || 0, lastView: row.last_view || null };
  });
  function portalLink(token) {
    const link = /^[\w-]{10,64}$/.test(token) ? db.prepare("SELECT * FROM share_links WHERE token = ? AND coll = 'portal'").get(token) : null;
    const cust = link && getRec(link.company_id, 'customers', link.rec_id);
    return cust ? { link, cust, cid: link.company_id } : null;
  }
  const htmlOut = (res, status, body) => { res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'" }); res.end(body); };
  function portalView(req, res, token) {
    const p = portalLink(token);
    if (!p) return htmlOut(res, 404, R.simplePage('Portal tidak ditemukan', 'Tautan ini tidak berlaku lagi. Hubungi penjual untuk tautan baru.'));
    const { cid, cust } = p;
    db.prepare('UPDATE share_links SET views = views + 1, last_view = ? WHERE token = ?').run(now(), token);
    const co = settingsOf(cid), sys = { company_id: cid, id: null };
    const recs = { payments: listRecs(cid, 'payments'), creditMemos: listRecs(cid, 'creditMemos') };
    const mine = coll => listRecs(cid, coll).filter(d => d.customerId === cust.id).sort((a, b) => String(b.date).localeCompare(String(a.date)));
    const invoices = mine('invoices').map(d => ({ ...R.docView('invoices', d, co, cust, recs), id: d.id, link: '/p/' + shareToken(sys, 'invoices', d.id) }))
      .sort((a, b) => (b.balance > 0.004) - (a.balance > 0.004) || String(b.date).localeCompare(String(a.date))).slice(0, 100);
    const today = now().slice(0, 10);
    const estimates = mine('estimates').slice(0, 30).map(d => ({ ...R.docView('estimates', d, co, cust), id: d.id, status: d.status || 'pending', link: '/p/' + shareToken(sys, 'estimates', d.id), canAccept: (!d.status || d.status === 'pending') && (!d.expiryDate || d.expiryDate >= today) }));
    const history = [
      ...mine('payments').map(d => ({ date: d.date, number: d.number || '', desc: d.method || 'Pembayaran', amount: Number(d.amount) || (d.applied || []).reduce((a, x) => a + (Number(x.amount) || 0), 0), cur: d.currency || 'IDR' })),
      ...mine('salesReceipts').map(d => ({ date: d.date, number: d.number || '', desc: 'Kuitansi penjualan', amount: R.salesTotals(d).total, cur: d.currency || 'IDR' })),
    ].sort((a, b) => String(b.date).localeCompare(String(a.date))).slice(0, 30);
    const msg = { accepted: 'Terima kasih, penawaran telah disetujui. Kami akan segera menindaklanjuti.' }[new URL(req.url, 'http://x').searchParams.get('ok')] || '';
    htmlOut(res, 200, R.portalPage({ co: { ...co, name: getCompany(cid).name }, cust, invoices, estimates, history, token, today, msg }));
  }
  async function portalAccept(req, res, token, estId) {
    let raw = '';
    for await (const c of req) { raw += c; if (raw.length > 4000) break; }
    const p = portalLink(token);
    const est = p && getRec(p.cid, 'estimates', estId);
    if (!est || est.customerId !== p.cust.id) return htmlOut(res, 404, R.simplePage('Penawaran tidak ditemukan', 'Penawaran ini tidak tersedia.'));
    const name = String(new URLSearchParams(raw).get('name') || '').trim().slice(0, 80);
    const back = () => { res.writeHead(303, { Location: `/portal/${encodeURIComponent(token)}?ok=accepted`, 'Cache-Control': 'no-store' }); res.end(); };
    if (est.status && est.status !== 'pending') return back();
    if (!name) return htmlOut(res, 400, R.simplePage('Nama wajib diisi', 'Kembali dan isi nama Anda untuk menyetujui penawaran.'));
    const cur = db.prepare("SELECT rev FROM records WHERE company_id = ? AND coll = 'estimates' AND id = ?").get(p.cid, estId);
    const sys = { id: null, company_id: p.cid, name: 'Portal pelanggan', role: 'admin' }, ctx = { closeOk: true };
    tx(db, () => writeRecord(sys, 'estimates', estId, { ...est, status: 'accepted', acceptedBy: name, acceptedAt: now(), acceptedVia: 'portal' }, cur.rev, ctx));
    audit(sys, 'portal', 'estimates', estId, `Penawaran ${est.number || ''} disetujui oleh ${name} lewat portal`);
    setImmediate(() => fireHooks(p.cid, ctx.changes));
    back();
  }

  /* ---------- Portal pemasok (tanpa login): status tagihan & pembayaran, unggah faktur ---------- */
  const purchAccess = user => { if (P.effective(user).purchases === 'none') throw new HttpError(403, 'Anda tidak memiliki akses ke modul pembelian'); };
  on('POST', '/api/vportal', true, ({ user, body }) => {
    notApi(user); purchAccess(user);
    const cid = user.company_id, vid = String(body.vendorId || '');
    if (!getRec(cid, 'vendors', vid)) throw new HttpError(404, 'Pemasok tidak ditemukan');
    if (body.rotate) { db.prepare("DELETE FROM share_links WHERE company_id = ? AND coll = 'vportal' AND rec_id = ?").run(cid, vid); audit(user, 'portal', 'vendors', vid, 'Membuat ulang tautan portal pemasok'); }
    const token = shareToken(user, 'vportal', vid);
    const row = db.prepare('SELECT views, last_view FROM share_links WHERE token = ?').get(token);
    return { url: '/vportal/' + token, views: row.views || 0, lastView: row.last_view || null };
  });
  function vportalLink(token) {
    const link = /^[\w-]{10,64}$/.test(token) ? db.prepare("SELECT * FROM share_links WHERE token = ? AND coll = 'vportal'").get(token) : null;
    const vendor = link && getRec(link.company_id, 'vendors', link.rec_id);
    return vendor ? { cid: link.company_id, vendor } : null;
  }
  const inboxOf = cid => kvGet(cid, 'vendor_inbox') || [];
  function vportalView(req, res, token, extra = {}) {
    const p = vportalLink(token);
    if (!p) return htmlOut(res, 404, R.simplePage('Portal tidak ditemukan', 'Tautan ini tidak berlaku lagi. Hubungi pembeli untuk tautan baru.'));
    const { cid, vendor } = p;
    if (!extra.noCount) db.prepare('UPDATE share_links SET views = views + 1, last_view = ? WHERE token = ?').run(now(), token);
    const co = settingsOf(cid), today = now().slice(0, 10);
    const mine = coll => listRecs(cid, coll).filter(d => d.vendorId === vendor.id).sort((a, b) => String(b.date).localeCompare(String(a.date)));
    const pays = mine('billPayments'), credits = mine('vendorCredits');
    const billsAll = mine('bills');
    const paidOn = id => pays.reduce((a, p) => a + (p.applied || []).filter(x => x.docId === id).reduce((s, x) => s + (+x.amount || 0) + (+x.pph || 0), 0), 0) + credits.reduce((a, c) => a + (c.applied || []).filter(x => x.docId === id).reduce((s, x) => s + (+x.amount || 0), 0), 0);
    const bills = billsAll.slice(0, 100).map(b => { const t = R.purchaseTotals(b); return { number: b.number, date: b.date, dueDate: b.dueDate, total: t.payable, balance: Math.round((t.payable - paidOn(b.id)) * 100) / 100, cur: b.currency || 'IDR', pending: b.approval?.status === 'pending' }; })
      .sort((a, b) => (b.balance > 0.004) - (a.balance > 0.004) || String(b.date).localeCompare(String(a.date)));
    const num_ = id => billsAll.find(b => b.id === id)?.number || '';
    const payments = pays.slice(0, 30).map(p => ({ date: p.date, number: p.number || '', amount: +p.amount || (p.applied || []).reduce((a, x) => a + (+x.amount || 0), 0), cur: p.currency || 'IDR', refs: (p.applied || []).map(x => num_(x.docId)).filter(Boolean).join(', ') }));
    const pos = mine('purchaseOrders').filter(p => !p.status || p.status === 'open').slice(0, 30).map(p => ({ number: p.number, date: p.date, total: R.purchaseTotals(p).total, cur: p.currency || 'IDR' }));
    const inbox = inboxOf(cid).filter(x => x.vendorId === vendor.id).slice(-30).reverse();
    const msg = { sent: 'Terima kasih, faktur Anda telah diterima dan sedang diperiksa.' }[new URL(req.url, 'http://x').searchParams.get('ok')] || '';
    htmlOut(res, extra.status || 200, R.vendorPortalPage({ co: { ...co, name: getCompany(cid).name }, vendor, bills, payments, pos, inbox, token, today, since: new Date(Date.now() - 90 * 864e5).toISOString().slice(0, 10), msg, err: extra.err || '' }));
  }
  /* multipart/form-data sederhana (satu file + beberapa kolom) */
  function parseMultipart(buf, ctype) {
    const m = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(ctype || ''); if (!m) return null;
    const bnd = Buffer.from('--' + (m[1] || m[2]).trim()), out = { fields: {}, file: null };
    let pos = buf.indexOf(bnd); if (pos < 0) return null;
    for (;;) {
      pos += bnd.length;
      if (buf.slice(pos, pos + 2).toString() === '--') break;
      pos += 2;
      const he = buf.indexOf('\r\n\r\n', pos); if (he < 0) break;
      const head = buf.slice(pos, he).toString('utf8');
      const next = buf.indexOf(bnd, he + 4); if (next < 0) break;
      const body = buf.slice(he + 4, next - 2);
      const name = /name="([^"]*)"/i.exec(head)?.[1], fn = /filename="([^"]*)"/i.exec(head)?.[1];
      if (fn != null) { if (fn && body.length) out.file = { name: fn, mime: (/content-type:\s*([^\r\n]+)/i.exec(head)?.[1] || 'application/octet-stream').trim(), data: body }; }
      else if (name) out.fields[name] = body.toString('utf8');
      pos = next;
    }
    return out;
  }
  const VP_MIME = /^(application\/pdf|image\/(png|jpe?g|webp))$/;
  async function vportalUpload(req, res, token) {
    const p = vportalLink(token);
    if (!p) { req.resume(); return htmlOut(res, 404, R.simplePage('Portal tidak ditemukan', 'Tautan ini tidak berlaku lagi.')); }
    const chunks = []; let size = 0, tooBig = false;
    for await (const c of req) { size += c.length; if (size > MAX_FILE + 64 * 1024) { tooBig = true; break; } chunks.push(c); }
    const fail = err => vportalView(req, res, token, { err, status: 400, noCount: true });
    if (tooBig) return fail('Ukuran file melebihi 10 MB.');
    const mp = parseMultipart(Buffer.concat(chunks), req.headers['content-type']);
    if (!mp) return fail('Formulir tidak valid.');
    const f = mp.fields, number = String(f.number || '').trim().slice(0, 60), date = String(f.date || ''), amount = Math.round(+f.amount * 100) / 100;
    if (!number || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !(amount > 0)) return fail('Lengkapi nomor, tanggal, dan jumlah faktur.');
    if (!mp.file || !VP_MIME.test(mp.file.mime)) return fail('Lampirkan file faktur berformat PDF, JPG, PNG, atau WEBP.');
    const list = inboxOf(p.cid);
    if (list.filter(x => x.vendorId === p.vendor.id && x.status === 'new').length >= 30) return fail('Terlalu banyak faktur menunggu pemeriksaan. Hubungi pembeli.');
    if (list.some(x => x.vendorId === p.vendor.id && x.number === number && x.status !== 'rejected')) return fail(`Faktur ${number} sudah pernah dikirim.`);
    const fid = A.newId(), fname = mp.file.name.replace(/[\r\n"\\/]/g, '_').slice(0, 200);
    db.prepare('INSERT INTO files (id, company_id, name, mime, size, data, created_at, created_by) VALUES (?,?,?,?,?,?,?,?)').run(fid, p.cid, fname, mp.file.mime, mp.file.data.length, mp.file.data, now(), null);
    list.push({ id: A.newId(), vendorId: p.vendor.id, number, date, amount, po: String(f.po || '').slice(0, 40), note: String(f.note || '').slice(0, 1000), file: { id: fid, name: fname, size: mp.file.data.length, mime: mp.file.mime }, at: now(), status: 'new' });
    kvSet(p.cid, 'vendor_inbox', list.slice(-500));
    audit({ id: null, company_id: p.cid, name: 'Portal pemasok' }, 'portal', 'vendors', p.vendor.id, `${p.vendor.name} mengirim faktur ${number} lewat portal`);
    res.writeHead(303, { Location: `/vportal/${encodeURIComponent(token)}?ok=sent`, 'Cache-Control': 'no-store' }); res.end();
  }
  on('GET', '/api/vendor-inbox', true, ({ user }) => { purchAccess(user); return { inbox: inboxOf(user.company_id).slice().reverse() }; });
  on('PUT', '/api/vendor-inbox/:id', true, ({ user, params, body }) => {
    needRole(user, 'admin', 'standard'); purchAccess(user);
    const list = inboxOf(user.company_id), x = list.find(i => i.id === params.id);
    if (!x) throw new HttpError(404, 'Kiriman tidak ditemukan');
    if (!['new', 'processed', 'rejected'].includes(body.status)) throw bad('Status tidak valid');
    Object.assign(x, { status: body.status, billId: String(body.billId || '').slice(0, 40), reason: String(body.reason || '').slice(0, 200), by: user.name, doneAt: now() });
    kvSet(user.company_id, 'vendor_inbox', list);
    return { item: x };
  });

  /* ---------- Portal karyawan: tautan rahasia + PIN; slip gaji, absensi, cuti, klaim, kasbon ---------- */
  const EP_SESS = new Map(); // sid → { token, exp }
  const EP_FAIL = new Map(); // token → { n, first } — PIN 6 digit: maks. 5 salah per 15 menit
  const epPins = cid => kvGet(cid, 'eportal_pins') || {};
  on('POST', '/api/eportal', true, ({ user, body }) => {
    needRole(user, 'admin'); notApi(user);
    const cid = user.company_id, eid = String(body.employeeId || '');
    const emp = getRec(cid, 'employees', eid); if (!emp) throw new HttpError(404, 'Karyawan tidak ditemukan');
    if (body.rotate) { db.prepare("DELETE FROM share_links WHERE company_id = ? AND coll = 'eportal' AND rec_id = ?").run(cid, eid); for (const [k, v] of EP_SESS) if (v.eid === eid) EP_SESS.delete(k); }
    const pins = epPins(cid);
    if (body.pin != null) {
      if (!/^\d{6}$/.test(String(body.pin))) throw bad('PIN harus 6 digit angka');
      pins[eid] = A.hashPassword(String(body.pin)); kvSet(cid, 'eportal_pins', pins);
      for (const [k, v] of EP_SESS) if (v.eid === eid) EP_SESS.delete(k);
      audit(user, 'portal', 'employees', eid, `Mengatur PIN portal karyawan ${emp.name}`);
    }
    const token = shareToken(user, 'eportal', eid);
    const row = db.prepare('SELECT views, last_view FROM share_links WHERE token = ?').get(token);
    return { url: '/eportal/' + token, pinSet: !!pins[eid], views: row.views || 0, lastView: row.last_view || null };
  });
  function eportalLink(token) {
    const link = /^[\w-]{10,64}$/.test(token) ? db.prepare("SELECT * FROM share_links WHERE token = ? AND coll = 'eportal'").get(token) : null;
    const emp = link && getRec(link.company_id, 'employees', link.rec_id);
    return emp && emp.active !== false ? { cid: link.company_id, emp } : null;
  }
  const JKT = { timeZone: process.env.TZ_COMPANY || 'Asia/Jakarta' };
  const localNow = () => { const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { ...JKT, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date()).map(x => [x.type, x.value])); return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` }; };
  const hrCfg = cid => ({ annualLeave: 12, workDays: [1, 2, 3, 4, 5], holidays: [], ...(settingsOf(cid).hr || {}) });
  function workDaysBetween(cid, from, to) {
    const h = hrCfg(cid), hol = new Set(h.holidays || []); let n = 0;
    for (let d = new Date(from + 'T00:00:00Z'); d <= new Date(to + 'T00:00:00Z') && n < 400; d.setUTCDate(d.getUTCDate() + 1)) { const iso = d.toISOString().slice(0, 10); if (h.workDays.includes(d.getUTCDay()) && !hol.has(iso)) n++; }
    return n;
  }
  function leaveUsed(cid, eid, year) { return listRecs(cid, 'leaves').filter(l => l.employeeId === eid && l.type === 'annual' && l.status === 'approved' && String(l.from).startsWith(year)).reduce((a, l) => a + (+l.days || 0), 0); }
  const epSid = (req, token) => { const sid = A.parseCookies(req.headers.cookie).ep; const s = sid && EP_SESS.get(sid); return s && s.token === token && s.exp > Date.now() ? sid : null; };
  const epRedirect = (res, token, q = '') => { res.writeHead(303, { Location: `/eportal/${encodeURIComponent(token)}${q}`, 'Cache-Control': 'no-store' }); res.end(); };
  const epSys = (cid) => ({ id: null, company_id: cid, name: 'Portal karyawan', role: 'admin' });
  const PERIOD_ID = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
  function eportalView(req, res, token, extra = {}) {
    const p = eportalLink(token);
    if (!p) return htmlOut(res, 404, R.simplePage('Portal tidak ditemukan', 'Tautan ini tidak berlaku lagi. Hubungi HR untuk tautan baru.'));
    const { cid, emp } = p, co = { ...settingsOf(cid), name: getCompany(cid).name };
    if (!epSid(req, token)) return htmlOut(res, extra.status || 200, R.employeeLoginPage({ co, emp, token, err: extra.err || (epPins(cid)[emp.id] ? '' : 'PIN belum diatur. Hubungi HR.') }));
    const url = new URL(req.url, 'http://x'), tab = ['home', 'slip', 'leave', 'claim', 'loan'].includes(url.searchParams.get('tab')) ? url.searchParams.get('tab') : (extra.tab || 'home');
    const now_ = localNow(), year = now_.date.slice(0, 4), h = hrCfg(cid);
    const att = listRecs(cid, 'attendance').filter(a => a.employeeId === emp.id).sort((a, b) => String(b.date).localeCompare(String(a.date)));
    const AST = { present: 'Hadir', absent: 'Tidak hadir', sick: 'Sakit', leave: 'Cuti', permit: 'Izin', holiday: 'Libur' };
    const used = leaveUsed(cid, emp.id, year), quota = +emp.leaveQuota || h.annualLeave;
    const loansReq = (kvGet(cid, 'loan_requests') || []).filter(x => x.employeeId === emp.id);
    const loans = listRecs(cid, 'employeeLoans').filter(l => l.employeeId === emp.id);
    const deducted = listRecs(cid, 'payruns').flatMap(r => r.lines || []).filter(x => x.employeeId === emp.id).reduce((a, x) => a + (+x.loan || 0), 0);
    const loanLeft = Math.max(0, loans.reduce((a, l) => a + (+l.amount || 0) - (l.repayments || []).reduce((s, x) => s + (+x.amount || 0), 0), 0) - deducted);
    const slips = listRecs(cid, 'payruns').filter(r => (r.lines || []).some(l => l.employeeId === emp.id)).sort((a, b) => String(b.period).localeCompare(String(a.period))).slice(0, 24)
      .map(r => ({ id: r.id, date: r.date, label: `${PERIOD_ID[+String(r.period).slice(5, 7) - 1]} ${String(r.period).slice(0, 4)}`, net: r.lines.find(l => l.employeeId === emp.id).net }));
    const accounts = listRecs(cid, 'accounts').filter(a => ['expense', 'oe'].includes(a.type) && a.active !== false && !a.sys).map(a => ({ id: a.id, name: a.name })).sort((a, b) => a.name.localeCompare(b.name));
    const claims = listRecs(cid, 'expenseClaims').filter(c => c.employeeId === emp.id).sort((a, b) => String(b.date).localeCompare(String(a.date))).slice(0, 30).map(c => ({ number: c.number, date: c.date, desc: (c.lines || []).map(l => l.desc).filter(Boolean).join(', ') || c.memo || '', amount: (c.lines || []).reduce((a, l) => a + (+l.amount || 0), 0), status: c.status || 'draft', rejectReason: c.rejectReason }));
    const msg = { in: 'Absen masuk tercatat.', out: 'Absen pulang tercatat.', leave: 'Pengajuan cuti terkirim ke HR.', claim: 'Klaim terkirim untuk disetujui.', loan: 'Pengajuan kasbon terkirim ke HR.' }[url.searchParams.get('ok')] || '';
    htmlOut(res, extra.status || 200, R.employeePortalPage({ co, emp, token, tab, msg, err: extra.err || '', date: now_.date, year, today: att.find(a => a.date === now_.date) || {},
      recent: att.slice(0, 7).map(a => ({ ...a, statusLabel: AST[a.status] || a.status || '' })), monthPresent: att.filter(a => String(a.date).startsWith(now_.date.slice(0, 7)) && (a.status || 'present') === 'present').length,
      leaveQuota: quota, leaveUsed: used, leaveLeft: quota - used, leaves: listRecs(cid, 'leaves').filter(l => l.employeeId === emp.id).sort((a, b) => String(b.from).localeCompare(String(a.from))).slice(0, 30),
      slips, accounts, claims, loanLeft, loans: [...loansReq.filter(x => x.status !== 'processed'), ...loans.map(l => ({ date: l.date, memo: l.memo, amount: l.amount, status: 'done' }))].sort((a, b) => String(b.date).localeCompare(String(a.date))) }));
  }
  async function eportalPost(req, res, token, action) {
    const p = eportalLink(token);
    if (!p) { req.resume(); return htmlOut(res, 404, R.simplePage('Portal tidak ditemukan', 'Tautan ini tidak berlaku lagi.')); }
    const { cid, emp } = p;
    const chunks = []; let size = 0, big = false;
    for await (const c of req) { size += c.length; if (size > MAX_FILE + 64 * 1024) { big = true; break; } chunks.push(c); }
    const raw = Buffer.concat(chunks);
    const isMp = /multipart\/form-data/i.test(req.headers['content-type'] || '');
    const mp = isMp ? parseMultipart(raw, req.headers['content-type']) : null;
    const f = isMp ? (mp?.fields || {}) : Object.fromEntries(new URLSearchParams(raw.toString('utf8')));
    const fail = (err, tab) => eportalView(req, res, token, { err, tab, status: 400 });
    if (action === 'login') {
      const fl = EP_FAIL.get(token);
      if (fl && Date.now() - fl.first < 15 * 60000 && fl.n >= 5) return eportalView(req, res, token, { err: 'Terlalu banyak percobaan. Coba lagi 15 menit lagi.', status: 429 });
      const hash = epPins(cid)[emp.id];
      if (!hash || !A.verifyPassword(String(f.pin || ''), hash)) {
        if (!fl || Date.now() - fl.first >= 15 * 60000) EP_FAIL.set(token, { n: 1, first: Date.now() }); else fl.n++;
        return eportalView(req, res, token, { err: 'PIN salah.', status: 401 });
      }
      EP_FAIL.delete(token);
      const sid = crypto.randomBytes(24).toString('base64url');
      for (const [k, v] of EP_SESS) if (v.exp < Date.now()) EP_SESS.delete(k);
      EP_SESS.set(sid, { token, eid: emp.id, exp: Date.now() + 8 * 3600e3 });
      res.setHeader('Set-Cookie', `ep=${sid}; Path=/eportal/; HttpOnly; SameSite=Strict; Max-Age=28800${cookieSecure ? '; Secure' : ''}`);
      return epRedirect(res, token);
    }
    const sid = epSid(req, token);
    if (!sid) return eportalView(req, res, token, { err: 'Sesi berakhir, masuk lagi.', status: 401 });
    if (action === 'logout') { EP_SESS.delete(sid); res.setHeader('Set-Cookie', `ep=; Path=/eportal/; HttpOnly; SameSite=Strict; Max-Age=0`); return epRedirect(res, token); }
    if (big) return fail('Ukuran file melebihi 10 MB.');
    const sys = epSys(cid), ctx = { closeOk: true }, nowL = localNow();
    const put = (coll, rec) => { const cur = db.prepare('SELECT rev FROM records WHERE company_id = ? AND coll = ? AND id = ?').get(cid, coll, rec.id); tx(db, () => writeRecord(sys, coll, rec.id, rec, cur ? cur.rev : 0, ctx)); setImmediate(() => fireHooks(cid, ctx.changes)); };
    if (action === 'clock') {
      const id = `att-${emp.id}-${nowL.date}`, cur = getRec(cid, 'attendance', id) || { id, employeeId: emp.id, date: nowL.date, status: 'present', source: 'portal' };
      if (f.kind === 'in' && !cur.in) cur.in = nowL.time; else if (f.kind === 'out' && cur.in && !cur.out) cur.out = nowL.time; else return epRedirect(res, token);
      put('attendance', cur);
      return epRedirect(res, token, '?ok=' + (f.kind === 'in' ? 'in' : 'out'));
    }
    if (action === 'leave') {
      const type = R.LEAVE_TYPES[f.type] ? f.type : 'annual', from = String(f.from || ''), to = String(f.to || '');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || to < from) return fail('Tanggal cuti tidak valid.', 'leave');
      const days = workDaysBetween(cid, from, to);
      if (!days) return fail('Rentang tanggal tidak berisi hari kerja.', 'leave');
      const h = hrCfg(cid), quota = +emp.leaveQuota || h.annualLeave;
      if (type === 'annual' && leaveUsed(cid, emp.id, from.slice(0, 4)) + days > quota) return fail(`Sisa cuti tahunan tidak cukup (${quota - leaveUsed(cid, emp.id, from.slice(0, 4))} hari).`, 'leave');
      if (listRecs(cid, 'leaves').some(l => l.employeeId === emp.id && l.status !== 'rejected' && l.from <= to && l.to >= from)) return fail('Sudah ada pengajuan pada tanggal tersebut.', 'leave');
      put('leaves', { id: A.newId(), employeeId: emp.id, type, from, to, days, reason: String(f.reason || '').slice(0, 500), status: 'pending', requestedAt: now(), via: 'portal' });
      return epRedirect(res, token, '?tab=leave&ok=leave');
    }
    if (action === 'claim') {
      const amount = Math.round(+f.amount), date = String(f.date || ''), acct = String(f.acct || '');
      if (!(amount > 0) || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !String(f.desc || '').trim()) return fail('Lengkapi tanggal, jumlah, dan keterangan.', 'claim');
      const acc = getRec(cid, 'accounts', acct); if (!acc || !['expense', 'oe'].includes(acc.type)) return fail('Pilih kategori biaya.', 'claim');
      if (!mp?.file || !VP_MIME.test(mp.file.mime)) return fail('Lampirkan bukti berformat PDF, JPG, PNG, atau WEBP.', 'claim');
      const fid = A.newId(), fname = mp.file.name.replace(/[\r\n"\\/]/g, '_').slice(0, 200);
      db.prepare('INSERT INTO files (id, company_id, name, mime, size, data, created_at, created_by) VALUES (?,?,?,?,?,?,?,?)').run(fid, cid, fname, mp.file.mime, mp.file.data.length, mp.file.data, now(), null);
      const n = listRecs(cid, 'expenseClaims').length + 1;
      put('expenseClaims', { id: A.newId(), number: 'KB-P' + String(n).padStart(4, '0') + crypto.randomBytes(2).toString('hex'), date, employeeId: emp.id, status: 'submitted', lines: [{ acct, desc: String(f.desc).slice(0, 200), amount }], memo: 'Diajukan lewat portal karyawan', attachments: [{ id: fid, name: fname, size: mp.file.data.length, mime: mp.file.mime }], created: now() });
      return epRedirect(res, token, '?tab=claim&ok=claim');
    }
    if (action === 'loan') {
      const amount = Math.round(+f.amount), inst = Math.max(0, Math.round(+f.installment || 0));
      if (!(amount > 0) || !String(f.memo || '').trim()) return fail('Isi jumlah dan keperluan kasbon.', 'loan');
      const list = kvGet(cid, 'loan_requests') || [];
      if (list.filter(x => x.employeeId === emp.id && x.status === 'new').length >= 3) return fail('Masih ada pengajuan kasbon yang menunggu.', 'loan');
      list.push({ id: A.newId(), employeeId: emp.id, date: nowL.date, amount, installment: inst, memo: String(f.memo).slice(0, 200), status: 'new', at: now() });
      kvSet(cid, 'loan_requests', list.slice(-500));
      return epRedirect(res, token, '?tab=loan&ok=loan');
    }
    return htmlOut(res, 404, R.simplePage('Tidak ditemukan', 'Halaman tidak ada.'));
  }
  function eportalSlip(req, res, token, runId) {
    const p = eportalLink(token);
    if (!p || !epSid(req, token)) return epRedirect(res, token);
    const run = getRec(p.cid, 'payruns', runId), L = run && (run.lines || []).find(l => l.employeeId === p.emp.id);
    if (!L) return htmlOut(res, 404, R.simplePage('Slip tidak ditemukan', 'Slip gaji ini tidak tersedia.'));
    htmlOut(res, 200, R.payslipPage({ co: { ...settingsOf(p.cid), name: getCompany(p.cid).name }, emp: p.emp, run, L, token, periodLabel: `${PERIOD_ID[+String(run.period).slice(5, 7) - 1]} ${String(run.period).slice(0, 4)}` }));
  }
  on('GET', '/api/loan-requests', true, ({ user }) => { needRole(user, 'admin'); return { requests: (kvGet(user.company_id, 'loan_requests') || []).slice().reverse() }; });
  on('PUT', '/api/loan-requests/:id', true, ({ user, params, body }) => {
    needRole(user, 'admin'); notApi(user);
    const list = kvGet(user.company_id, 'loan_requests') || [], x = list.find(i => i.id === params.id);
    if (!x) throw new HttpError(404, 'Pengajuan tidak ditemukan');
    if (!['processed', 'rejected'].includes(body.status)) throw bad('Status tidak valid');
    Object.assign(x, { status: body.status, loanId: String(body.loanId || '').slice(0, 40), reason: String(body.reason || '').slice(0, 200), by: user.name });
    kvSet(user.company_id, 'loan_requests', list);
    return { request: x };
  });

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

  /* ---------- Email dokumen HTML (laporan rekening, slip gaji) ---------- */
  on('POST', '/api/email/html', true, async ({ user, body }) => {
    needRole(user, 'admin', 'standard');
    const kind = ['statement', 'payslip'].includes(body.kind) ? body.kind : null;
    if (!kind) throw bad('Jenis dokumen tidak dikenal');
    if (kind === 'payslip' && P.effective(user).payroll !== 'edit') throw new HttpError(403, 'Hanya pengguna dengan akses gaji yang dapat mengirim slip gaji');
    const to = String(body.to || '').trim();
    if (!to.split(/[,;]\s*/).every(validEmail)) throw bad('Alamat email tujuan tidak valid');
    const cfg = smtpCfg(user.company_id);
    const co = { ...settingsOf(user.company_id), name: getCompany(user.company_id).name };
    const subject = String(body.subject || '').replace(/[\r\n]/g, ' ').slice(0, 250) || co.name;
    const intro = String(body.intro || '').slice(0, 5000);
    const html = R.emailDocHTML({ co, intro, html: R.sanitizeDoc(body.html) });
    const ref = String(body.ref || '').slice(0, 100);
    try { await mail.sendMail(cfg, { to, subject, text: intro || subject, html }); logMail(user.company_id, user.name, kind, null, ref, null, to, subject); }
    catch (e) { logMail(user.company_id, user.name, kind, null, ref, null, to, subject, e); throw new HttpError(502, 'Email gagal dikirim: ' + e.message); }
    audit(user, 'email', null, null, `Mengirim ${kind === 'payslip' ? 'slip gaji' : 'laporan rekening'} ke ${to.slice(0, 100)}`);
    return { ok: true };
  });

  /* ---------- Riwayat perubahan per dokumen ---------- */
  on('GET', '/api/history/:coll/:id', true, ({ user, params }) => {
    if (!COLLECTIONS.includes(params.coll)) throw bad('Koleksi tidak dikenal');
    if (P.COLL_MODULE[params.coll] && P.effective(user)[P.COLL_MODULE[params.coll]] === 'none') throw new HttpError(403, 'Anda tidak memiliki akses ke modul ini');
    const rows = db.prepare('SELECT rev, action, data, at, user_name FROM record_history WHERE company_id = ? AND coll = ? AND rec_id = ? ORDER BY id DESC LIMIT 100').all(user.company_id, params.coll, params.id);
    return { history: rows.map(r => ({ rev: r.rev, action: r.action, at: r.at, userName: r.user_name, data: r.data ? JSON.parse(r.data) : null })) };
  });

  /* ---------- Pemisahan tugas (SoD): pembuat & pengubah tiap dokumen ---------- */
  const SOD_COLLS = ['vendors', 'customers', 'employees', 'bills', 'billPayments', 'expenses', 'purchaseOrders', 'goodsReceipts', 'invoices', 'payments', 'creditMemos', 'journals', 'payruns', 'stockAdjustments', 'vendorCredits'];
  on('GET', '/api/sod/actors', true, ({ user, query }) => {
    needRole(user, 'admin');
    const since = /^\d{4}-\d{2}-\d{2}$/.test(query.since || '') ? query.since : '0000-00-00';
    const rows = db.prepare(`SELECT coll, rec_id, user_id, action FROM record_history WHERE company_id = ? AND coll IN (${SOD_COLLS.map(() => '?').join(',')}) AND at >= ? ORDER BY id LIMIT 300000`).all(user.company_id, ...SOD_COLLS, since);
    const out = {};
    for (const r of rows) {
      if (!r.user_id) continue;
      const k = r.coll + ':' + r.rec_id, o = out[k] || (out[k] = { c: r.user_id, e: [] });
      if (!o.e.includes(r.user_id)) o.e.push(r.user_id);
    }
    return { actors: out, users: db.prepare('SELECT * FROM users WHERE company_id = ? ORDER BY created_at').all(user.company_id).map(publicUser) };
  });

  /* ---------- API key & webhook ---------- */
  on('GET', '/api/integrations/keys', true, ({ user }) => {
    needRole(user, 'admin'); notApi(user);
    return { keys: db.prepare('SELECT id, name, prefix, role, created_at, last_used FROM api_keys WHERE company_id = ? AND revoked = 0 ORDER BY created_at').all(user.company_id).map(k => ({ id: k.id, name: k.name, prefix: k.prefix, role: k.role, created: k.created_at, lastUsed: k.last_used })) };
  });
  on('POST', '/api/integrations/keys', true, ({ user, body }) => {
    needRole(user, 'admin'); notApi(user);
    const name = String(body.name || '').trim().slice(0, 80);
    if (!name) throw bad('Nama key wajib diisi');
    const role = body.role === 'viewer' ? 'viewer' : 'standard';
    const key = 'bk_' + crypto.randomBytes(24).toString('base64url');
    const id = A.newId();
    db.prepare('INSERT INTO api_keys (id, company_id, name, prefix, key_hash, role, created_at, created_by) VALUES (?,?,?,?,?,?,?,?)').run(id, user.company_id, name, key.slice(0, 10), sha256(key), role, now(), user.id);
    audit(user, 'api_key', null, null, `Membuat API key "${name}"`);
    return { id, key };
  });
  on('DELETE', '/api/integrations/keys/:id', true, ({ user, params }) => {
    needRole(user, 'admin'); notApi(user);
    const r = db.prepare('UPDATE api_keys SET revoked = 1 WHERE id = ? AND company_id = ?').run(params.id, user.company_id);
    if (!r.changes) throw new HttpError(404, 'API key tidak ditemukan');
    audit(user, 'api_key', null, null, 'Mencabut API key');
    return { ok: true };
  });
  const hookOut = h => ({ id: h.id, url: h.url, events: JSON.parse(h.events), active: !!h.active, lastStatus: h.last_status, lastAt: h.last_at });
  on('GET', '/api/integrations/webhooks', true, ({ user }) => { needRole(user, 'admin'); notApi(user); return { hooks: db.prepare('SELECT * FROM webhooks WHERE company_id = ? ORDER BY created_at').all(user.company_id).map(hookOut) }; });
  on('POST', '/api/integrations/webhooks', true, ({ user, body }) => {
    needRole(user, 'admin'); notApi(user);
    let u; try { u = new URL(String(body.url || '')); } catch (_) { throw bad('URL tidak valid'); }
    if (!['https:', 'http:'].includes(u.protocol)) throw bad('URL harus http(s)');
    const events = (Array.isArray(body.events) ? body.events : []).map(String).filter(e => COLLECTIONS.includes(e)).slice(0, 40);
    const id = A.newId(), secret = 'whsec_' + crypto.randomBytes(24).toString('base64url');
    db.prepare('INSERT INTO webhooks (id, company_id, url, secret, events, created_at) VALUES (?,?,?,?,?,?)').run(id, user.company_id, u.toString(), secret, JSON.stringify(events), now());
    audit(user, 'webhook', null, null, 'Menambah webhook ' + u.host);
    return { id, secret };
  });
  on('DELETE', '/api/integrations/webhooks/:id', true, ({ user, params }) => {
    needRole(user, 'admin'); notApi(user);
    db.prepare('DELETE FROM webhooks WHERE id = ? AND company_id = ?').run(params.id, user.company_id);
    return { ok: true };
  });
  on('POST', '/api/integrations/webhooks/:id/test', true, async ({ user, params }) => {
    needRole(user, 'admin'); notApi(user);
    const h = db.prepare('SELECT * FROM webhooks WHERE id = ? AND company_id = ?').get(params.id, user.company_id);
    if (!h) throw new HttpError(404, 'Webhook tidak ditemukan');
    const status = await deliverHook(h, { event: 'ping', at: now(), company: user.company_id });
    return { ok: status >= 200 && status < 300, status };
  });
  async function deliverHook(h, payload) {
    const body = JSON.stringify(payload);
    const sig = 'sha256=' + crypto.createHmac('sha256', h.secret).update(body).digest('hex');
    let status;
    try {
      const r = await (hookFetch || fetch)(h.url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': 'BukuKas-Webhook/1', 'X-BukuKas-Event': payload.event, 'X-BukuKas-Signature': sig }, body, signal: AbortSignal.timeout(8000) });
      status = r.status;
    } catch (e) { status = 'error: ' + String(e.message || e).slice(0, 80); }
    db.prepare('UPDATE webhooks SET last_status = ?, last_at = ? WHERE id = ?').run(String(status), now(), h.id);
    return typeof status === 'number' ? status : 0;
  }
  function fireHooks(cid, changes) {
    if (!changes || !changes.length) return;
    try { intercoSync(cid, changes); } catch (e) { console.error(e); }
    try { EXT.onChanges(cid, changes); } catch (e) { console.error(e); }
    try { AUT.onChanges(cid, changes); } catch (e) { console.error(e); }
    const hooks = db.prepare('SELECT * FROM webhooks WHERE company_id = ? AND active = 1').all(cid);
    if (!hooks.length) return;
    for (const h of hooks) {
      const ev = JSON.parse(h.events);
      const list = changes.filter(c => (!ev.length || ev.includes(c.coll)) && !NO_HISTORY.has(c.coll));
      (async () => { for (const c of list.slice(0, 200)) await deliverHook(h, { event: `${c.coll}.${c.action}`, coll: c.coll, id: c.id, data: c.data, at: now(), company: cid }); })().catch(() => {});
    }
  }
  const sha256 = x => crypto.createHash('sha256').update(x).digest('hex');
  function apiKeyUser(req) {
    const m = String(req.headers.authorization || '').match(/^Bearer\s+(bk_[\w-]{20,})$/);
    if (!m) return null;
    const k = db.prepare('SELECT * FROM api_keys WHERE key_hash = ? AND revoked = 0').get(sha256(m[1]));
    if (!k) return null;
    db.prepare('UPDATE api_keys SET last_used = ? WHERE id = ?').run(now(), k.id);
    return { id: 'apikey:' + k.id, company_id: k.company_id, name: 'API: ' + k.name, email: '', role: k.role === 'viewer' ? 'viewer' : 'standard', active: 1, apiKey: true };
  }

  /* ---------- Impor pesanan dari marketplace / toko online ---------- */
  const resolveAcct = (cid, ref, type) => {
    const accts = listRecs(cid, 'accounts');
    if (ref) { const a = accts.find(x => x.id === ref || String(x.code) === String(ref)); if (a) return a.id; }
    return (accts.find(x => x.type === type && x.active !== false) || {}).id;
  };
  on('POST', '/api/integrations/sales', true, ({ user, body, ctx }) => {
    needRole(user, 'admin', 'standard');
    const cid = user.company_id;
    const ext = String(body.externalId || '').trim().slice(0, 120);
    if (!ext) throw bad('externalId wajib diisi');
    const prior = db.prepare("SELECT coll, rec_id FROM ext_refs WHERE company_id = ? AND kind = 'sale' AND ext_id = ?").get(cid, ext);
    if (prior) { const d = getRec(cid, prior.coll, prior.rec_id); return { duplicate: true, id: prior.rec_id, number: d?.number || '' }; }
    const lines = Array.isArray(body.lines) ? body.lines.slice(0, 500) : [];
    if (!lines.length) throw bad('lines wajib diisi');
    const date = /^\d{4}-\d{2}-\d{2}$/.test(String(body.date || '')) ? body.date : now().slice(0, 10);
    const items = listRecs(cid, 'items');
    const co = settingsOf(cid);
    const out = tx(db, () => {
      const custName = String(body.customer || body.channel || 'Pelanggan Marketplace').trim().slice(0, 120);
      let cust = listRecs(cid, 'customers').find(c => c.name.toLowerCase() === custName.toLowerCase());
      if (!cust) { cust = { id: A.newId(), name: custName, company: '', email: String(body.email || ''), phone: '', address: String(body.address || ''), terms: 0, npwp: '', notes: body.channel ? 'Dari ' + body.channel : '', active: true }; writeRecord(user, 'customers', cust.id, cust, 0, ctx); }
      const sl = lines.map(l => {
        const it = l.sku ? items.find(i => String(i.sku) === String(l.sku)) : null;
        if (l.sku && !it) throw bad(`SKU ${l.sku} tidak ditemukan`);
        const qty = Number(l.qty) || 1, rate = Number(l.price ?? l.rate ?? it?.price) || 0;
        return { itemId: it?.id || '', desc: String(l.desc || it?.name || 'Penjualan'), qty, rate, taxable: l.taxable ?? (it ? it.taxable !== false : true) };
      });
      const depositAcct = resolveAcct(cid, body.depositAcct, 'bank');
      const sr = { id: A.newId(), number: nextFreeNumber(cid, 'salesReceipts', 'SR-1000'), date, customerId: cust.id, depositAcct, method: String(body.channel || 'Marketplace').slice(0, 60), taxRate: body.taxRate != null ? Number(body.taxRate) || 0 : Number(co.taxRate) || 0, discountPct: 0, memo: `${body.channel || 'Marketplace'} ${ext}`, note: '', lines: sl, externalId: ext, created: now() };
      writeRecord(user, 'salesReceipts', sr.id, sr, 0, ctx);
      let feeId = null;
      if (Number(body.fee) > 0) {
        const fee = { id: A.newId(), number: nextFreeNumber(cid, 'expenses', 'EXP-1000'), date, payeeType: '', payeeId: '', payAcct: depositAcct, method: 'Potongan marketplace', memo: `Biaya ${body.channel || 'marketplace'} ${ext}`, lines: [{ acct: resolveAcct(cid, body.feeAcct, 'expense'), desc: 'Potongan/komisi marketplace', qty: 1, rate: Number(body.fee) }], externalId: ext, created: now() };
        writeRecord(user, 'expenses', fee.id, fee, 0, ctx); feeId = fee.id;
      }
      db.prepare("INSERT INTO ext_refs (company_id, kind, ext_id, coll, rec_id, created_at) VALUES (?, 'sale', ?, 'salesReceipts', ?, ?)").run(cid, ext, sr.id, now());
      audit(user, 'integration', 'salesReceipts', sr.id, `Penjualan ${body.channel || 'marketplace'} ${ext}`);
      return { created: true, id: sr.id, number: sr.number, feeExpenseId: feeId, total: R.salesTotals(sr).total };
    });
    fireHooks(cid, ctx.changes);
    return out;
  });

  /* ---------- Pembayaran online (Xendit / Midtrans) ---------- */
  const GW_BASE = Object.assign({}, DEFAULT_GATEWAY_BASE, gatewayBase || {});
  on('GET', '/api/integrations/gateway', true, ({ user }) => {
    needRole(user, 'admin'); notApi(user);
    const g = kvGet(user.company_id, 'gateway') || {};
    return { gateway: { provider: g.provider || '', mode: g.mode || 'sandbox', depositAcct: g.depositAcct || '', hasSecret: !!g.secretKey, hasCallbackToken: !!g.callbackToken } };
  });
  on('PUT', '/api/integrations/gateway', true, ({ user, body, req }) => {
    needRole(user, 'admin'); notApi(user);
    const prev = kvGet(user.company_id, 'gateway') || {};
    const provider = ['xendit', 'midtrans'].includes(body.provider) ? body.provider : '';
    const next = { provider, mode: body.mode === 'production' ? 'production' : 'sandbox', secretKey: body.secretKey ? String(body.secretKey).trim() : (provider === prev.provider ? prev.secretKey || '' : ''), callbackToken: body.callbackToken ? String(body.callbackToken).trim() : prev.callbackToken || '', depositAcct: String(body.depositAcct || '') };
    if (provider && !next.secretKey) throw bad('Secret / server key wajib diisi');
    kvSet(user.company_id, 'gateway', next);
    baseUrlFor(user.company_id, req);
    audit(user, 'gateway', null, null, provider ? `Mengaktifkan pembayaran online (${provider})` : 'Menonaktifkan pembayaran online');
    return { ok: true };
  });
  async function createPayment(req, res, token) {
    const redirect = loc => { res.writeHead(303, { Location: loc, 'Cache-Control': 'no-store' }); res.end(); };
    const link = /^[\w-]{10,64}$/.test(token) ? db.prepare('SELECT * FROM share_links WHERE token = ?').get(token) : null;
    const d = link && link.coll === 'invoices' && getRec(link.company_id, 'invoices', link.rec_id);
    if (!d) { res.writeHead(404); return res.end(); }
    const cid = link.company_id, g = kvGet(cid, 'gateway');
    const view = docViewFor(cid, 'invoices', d);
    if (!g?.provider || !g.secretKey || view.balance <= 0) return redirect('/p/' + token);
    const base = baseUrlFor(cid, req);
    const orderId = `BK-${d.number || 'INV'}-${crypto.randomBytes(4).toString('hex')}`.replace(/[^\w-]/g, '').slice(0, 50);
    const cust = getRec(cid, 'customers', d.customerId) || {};
    const amount = Math.round(view.cur === 'IDR' ? view.balance : view.balance * (Number(d.fxRate) || 1));
    const auth = 'Basic ' + Buffer.from(g.secretKey + ':').toString('base64');
    try {
      let url;
      if (g.provider === 'xendit') {
        const r = await fetch(GW_BASE.xendit + '/v2/invoices', { method: 'POST', headers: { Authorization: auth, 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(15000), body: JSON.stringify({ external_id: orderId, amount, currency: 'IDR', description: `Faktur ${d.number} · ${getCompany(cid).name}`, payer_email: (d.email || cust.email || '').split(',')[0].trim() || undefined, success_redirect_url: `${base}/p/${token}?pay=done`, failure_redirect_url: `${base}/p/${token}?pay=failed` }) });
        const j = await r.json().catch(() => ({}));
        if (!r.ok || !j.invoice_url) throw new Error(j.message || 'HTTP ' + r.status);
        url = j.invoice_url;
      } else {
        const mb = typeof GW_BASE.midtrans === 'string' ? GW_BASE.midtrans : GW_BASE.midtrans[g.mode];
        const r = await fetch(mb + '/snap/v1/transactions', { method: 'POST', headers: { Authorization: auth, 'Content-Type': 'application/json', Accept: 'application/json' }, signal: AbortSignal.timeout(15000), body: JSON.stringify({ transaction_details: { order_id: orderId, gross_amount: amount }, customer_details: { first_name: cust.name || '', email: (d.email || cust.email || '').split(',')[0].trim() || undefined }, callbacks: { finish: `${base}/p/${token}?pay=done` } }) });
        const j = await r.json().catch(() => ({}));
        if (!r.ok || !j.redirect_url) throw new Error((j.error_messages || []).join('; ') || 'HTTP ' + r.status);
        url = j.redirect_url;
      }
      db.prepare("INSERT INTO ext_refs (company_id, kind, ext_id, coll, rec_id, created_at) VALUES (?, 'pay', ?, 'invoices', ?, ?)").run(cid, orderId, d.id, now());
      return redirect(url);
    } catch (e) {
      console.error('Gateway error:', e.message);
      return redirect(`/p/${token}?pay=failed`);
    }
  }
  /* Catat pembayaran dari notifikasi gateway (idempoten per order) */
  function recordGatewayPayment(provider, orderId, paid) {
    const ref = db.prepare("SELECT * FROM ext_refs WHERE kind = 'pay' AND ext_id = ?").get(orderId);
    if (!ref) throw new HttpError(404, 'Order tidak dikenal');
    if (db.prepare("SELECT 1 FROM ext_refs WHERE company_id = ? AND kind = 'paid' AND ext_id = ?").get(ref.company_id, orderId)) return { duplicate: true };
    const cid = ref.company_id, inv = getRec(cid, 'invoices', ref.rec_id);
    if (!inv) throw new HttpError(404, 'Faktur tidak ditemukan');
    const g = kvGet(cid, 'gateway') || {};
    const view = docViewFor(cid, 'invoices', inv);
    const rate = view.cur === 'IDR' ? 1 : (Number(inv.fxRate) || 1);
    const amtDoc = Math.min(view.balance, Math.round(Number(paid) / rate * 100) / 100);
    const sys = { id: null, company_id: cid, name: 'Pembayaran online (' + provider + ')', role: 'admin' };
    const ctx = { closeOk: true };
    return tx(db, () => {
      const p = { id: A.newId(), number: nextFreeNumber(cid, 'payments', 'PAY-1000'), date: now().slice(0, 10), customerId: inv.customerId, depositAcct: resolveAcct(cid, g.depositAcct, 'bank'), method: provider === 'xendit' ? 'Xendit (QRIS/VA)' : 'Midtrans (QRIS/VA)', memo: 'Pembayaran online ' + orderId, currency: inv.currency || 'IDR', fxRate: inv.fxRate || 1, amount: amtDoc, applied: amtDoc > 0 ? [{ docId: inv.id, amount: amtDoc }] : [], created: now(), gateway: { provider, orderId } };
      writeRecord(sys, 'payments', p.id, p, 0, ctx);
      db.prepare("INSERT INTO ext_refs (company_id, kind, ext_id, coll, rec_id, created_at) VALUES (?, 'paid', ?, 'payments', ?, ?)").run(cid, orderId, p.id, now());
      setImmediate(() => fireHooks(cid, ctx.changes));
      return { ok: true, paymentId: p.id };
    });
  }
  on('POST', '/api/pay/callback/xendit', false, ({ req, body }) => {
    const orderId = String(body.external_id || '');
    const ref = db.prepare("SELECT company_id FROM ext_refs WHERE kind = 'pay' AND ext_id = ?").get(orderId);
    const g = ref && kvGet(ref.company_id, 'gateway');
    const tok = String(req.headers['x-callback-token'] || '');
    if (!g || !g.callbackToken || tok.length !== g.callbackToken.length || !crypto.timingSafeEqual(Buffer.from(tok), Buffer.from(g.callbackToken))) throw new HttpError(401, 'Token callback tidak valid');
    if (!['PAID', 'SETTLED'].includes(String(body.status))) return { ignored: true };
    return recordGatewayPayment('xendit', orderId, body.paid_amount ?? body.amount);
  });
  on('POST', '/api/pay/callback/midtrans', false, ({ body }) => {
    const orderId = String(body.order_id || '');
    const ref = db.prepare("SELECT company_id FROM ext_refs WHERE kind = 'pay' AND ext_id = ?").get(orderId);
    const g = ref && kvGet(ref.company_id, 'gateway');
    if (!g) throw new HttpError(404, 'Order tidak dikenal');
    const expect = crypto.createHash('sha512').update(orderId + String(body.status_code) + String(body.gross_amount) + g.secretKey).digest('hex');
    const got = String(body.signature_key || '');
    if (got.length !== expect.length || !crypto.timingSafeEqual(Buffer.from(got), Buffer.from(expect))) throw new HttpError(401, 'Tanda tangan tidak valid');
    const st = String(body.transaction_status);
    if (!(st === 'settlement' || (st === 'capture' && body.fraud_status !== 'challenge'))) return { ignored: true };
    return recordGatewayPayment('midtrans', orderId, body.gross_amount);
  });

  /* ---------- Asisten AI (Claude) ---------- */
  const today = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };
  const TXN_COLL = RV.txnCollections();
  const aiHits = new Map();
  const aiLimit = cid => {
    const t = Date.now(), list = (aiHits.get(cid) || []).filter(x => t - x < 3600e3);
    if (list.length >= AI_PER_HOUR) throw new HttpError(429, `Batas ${AI_PER_HOUR} permintaan AI per jam untuk perusahaan ini tercapai`);
    list.push(t); aiHits.set(cid, list);
  };
  const aiData = user => {
    const data = exportData(user.company_id);
    for (const coll of ['employees', 'payruns']) data[coll] = data[coll].map(d => redact(user, coll, d));
    return data;
  };
  const aiFail = e => { throw e instanceof HttpError ? e : new HttpError(e.status || 500, e.message); };
  on('GET', '/api/ai/status', true, () => ({ enabled: AI.enabled(), model: AI.enabled() ? AI.MODEL : null }));
  on('POST', '/api/ai/receipt', true, async ({ user, body }) => {
    notApi(user);
    if (!P.canWrite(user, 'expenses') && !P.canWrite(user, 'bills') && !P.canWrite(user, 'expenseClaims')) throw new HttpError(403, 'Anda tidak memiliki akses untuk mencatat pengeluaran');
    const f = db.prepare('SELECT * FROM files WHERE id = ? AND company_id = ?').get(String(body.fileId || ''), user.company_id);
    if (!f) throw new HttpError(404, 'File tidak ditemukan');
    if (f.size > 5 * 1024 * 1024 && f.mime !== 'application/pdf') throw bad('Gambar terlalu besar untuk dibaca AI (maks. 5 MB)');
    aiLimit(user.company_id);
    const data = aiData(user);
    const accounts = RV.listAccounts(data, ['expense', 'cogs', 'oe']);
    try { return { receipt: await AI.readReceipt({ bytes: f.data, mime: f.mime, accounts, today: today() }), accounts }; } catch (e) { aiFail(e); }
  });
  on('POST', '/api/ai/ask', true, async ({ user, body }) => {
    notApi(user);
    if (P.effective(user).reports === 'none') throw new HttpError(403, 'Asisten AI memerlukan akses ke modul laporan');
    aiLimit(user.company_id);
    const data = aiData(user), access = P.effective(user);
    const hidden = new Set(Object.entries(TXN_COLL).filter(([, coll]) => P.COLL_MODULE[coll] && access[P.COLL_MODULE[coll]] === 'none').map(([t]) => t));
    const run = async (name, input) => {
      if (name === 'run_report') {
        const key = String(input.key || '');
        if (!/^\w{1,40}$/.test(key)) throw new Error('Kunci laporan tidak valid');
        const r = RV.runReport(data, key, { p: input.period || undefined, from: input.from, to: input.to });
        return { title: r.title, sub: r.sub, csv: r.csv || '(laporan ini tidak memiliki versi CSV)' };
      }
      if (name === 'search_transactions' && input.type && hidden.has(input.type)) throw new Error('Pengguna tidak memiliki akses ke jenis transaksi ini');
      const out = RV.runQuery(data, name, input);
      if (name === 'search_transactions' && hidden.size) out.rows = out.rows.filter(r => !hidden.has(r.type));
      return out;
    };
    try { return await AI.ask({ question: body.question, history: body.history, run, companyName: getCompany(user.company_id).name, today: today() }); } catch (e) { aiFail(e); }
  });

  on('POST', '/api/ai/categorize', true, async ({ user, body }) => {
    notApi(user);
    if (!P.canWrite(user, 'bankLines')) throw new HttpError(403, 'Anda tidak memiliki akses untuk mengkategorikan mutasi bank');
    const ids = new Set((Array.isArray(body.lineIds) ? body.lineIds : []).slice(0, 50).map(String));
    const data = aiData(user);
    const lines = data.bankLines.filter(l => ids.has(l.id) && l.status === 'review');
    if (!lines.length) return { results: [] };
    aiLimit(user.company_id);
    const own = new Set(lines.map(l => l.acct));
    const TL = { bank: 'Bank & Kas', oca: 'Aset Lancar Lainnya', inventory: 'Persediaan', fa: 'Aset Tetap', oa: 'Aset Lainnya', cc: 'Kartu Kredit', ocl: 'Liabilitas Lancar Lainnya', ltl: 'Liabilitas Jangka Panjang', equity: 'Ekuitas', income: 'Pendapatan', oi: 'Pendapatan Lain-lain', cogs: 'Harga Pokok Penjualan', expense: 'Beban', oe: 'Beban Lain-lain' };
    const accounts = data.accounts.filter(a => a.active !== false && TL[a.type] && !own.has(a.id)).map(a => ({ id: a.id, name: a.name, typeLabel: TL[a.type] }));
    const payees = [...data.vendors.filter(v => v.active !== false).map(v => ({ kind: 'vendor', id: v.id, name: v.name })), ...data.customers.filter(c => c.active !== false).map(c => ({ kind: 'customer', id: c.id, name: c.name }))].slice(0, 400);
    const aName = id => (data.accounts.find(a => a.id === id) || {}).name || '';
    const pName = v => { const [k, id] = String(v || '').split(':'); return ((k === 'vendor' ? data.vendors : k === 'customer' ? data.customers : []).find(x => x.id === id) || {}).name || ''; };
    const examples = data.bankLines.filter(l => l.status === 'added' && l.category && aName(l.category)).sort((a, b) => String(b.date).localeCompare(String(a.date))).slice(0, 60)
      .map(l => ({ desc: String(l.desc || '').slice(0, 120), amount: +l.amount || 0, account: aName(l.category), payee: pName(l.payee) }));
    let res;
    try { res = await AI.categorizeBank({ lines: lines.map(l => ({ id: l.id, date: l.date, amount: +l.amount || 0, desc: String(l.desc || '').slice(0, 200) })), accounts, payees, examples, companyName: getCompany(user.company_id).name }); } catch (e) { aiFail(e); }
    const norm = s => String(s || '').trim().toLowerCase();
    const results = [];
    for (const r of res) {
      if (!ids.has(String(r.id))) continue;
      const a = accounts.find(x => norm(x.name) === norm(r.account));
      const p = payees.find(x => norm(x.name) === norm(r.payee));
      const conf = Math.max(0, Math.min(1, +r.confidence || 0));
      results.push({ id: String(r.id), acct: a && conf >= 0.3 ? a.id : '', payee: p ? p.kind + ':' + p.id : '', confidence: conf, reason: String(r.reason || '').slice(0, 160) });
    }
    return { results };
  });

  /* ---------- WhatsApp Business (Cloud API) ---------- */
  const WA_BASE = process.env.WA_API_BASE || 'https://graph.facebook.com/v21.0';
  const waCfg = cid => kvGet(cid, 'whatsapp') || null;
  const waPublic = c => ({ configured: !!(c && c.phoneNumberId && c.token), phoneNumberId: c?.phoneNumberId || '', template: c?.template || '', lang: c?.lang || 'id', tokenSet: !!c?.token });
  on('GET', '/api/wa/status', true, ({ user }) => ({ configured: waPublic(waCfg(user.company_id)).configured }));
  on('GET', '/api/wa/settings', true, ({ user }) => { needRole(user, 'admin'); return waPublic(waCfg(user.company_id)); });
  on('PUT', '/api/wa/settings', true, ({ user, body }) => {
    needRole(user, 'admin'); notApi(user);
    const prev = waCfg(user.company_id) || {};
    const phoneNumberId = String(body.phoneNumberId || '').trim();
    if (phoneNumberId && !/^\d{5,25}$/.test(phoneNumberId)) throw bad('Phone number ID harus berupa angka');
    const template = String(body.template || '').trim();
    if (template && !/^[a-z0-9_]{1,512}$/.test(template)) throw bad('Nama template hanya huruf kecil, angka, dan garis bawah');
    const c = { phoneNumberId, template, lang: /^[a-z]{2}(_[A-Z]{2})?$/.test(body.lang || '') ? body.lang : 'id', token: body.token ? String(body.token).trim().slice(0, 1000) : prev.token || '' };
    if (body.clear) { c.token = ''; c.phoneNumberId = ''; }
    kvSet(user.company_id, 'whatsapp', c);
    audit(user, 'settings', null, null, 'Mengubah pengaturan WhatsApp');
    return waPublic(c);
  });
  const waTo = p => { let d = String(p || '').replace(/\D/g, ''); if (d.startsWith('0')) d = '62' + d.slice(1); else if (d.startsWith('8')) d = '62' + d; return d; };
  on('POST', '/api/wa/send', true, async ({ user, body }) => {
    if (user.role === 'viewer') throw new HttpError(403, 'Peran Anda hanya dapat melihat data');
    const c = waCfg(user.company_id);
    if (!c || !c.phoneNumberId || !c.token) throw new HttpError(409, 'WhatsApp Business belum diatur');
    const to = waTo(body.to);
    if (!/^\d{8,15}$/.test(to)) throw bad('Nomor WhatsApp tidak valid');
    const text = String(body.text || '').trim().slice(0, 4000);
    if (!text) throw bad('Pesan kosong');
    const coll = /^\w{1,40}$/.test(body.coll || '') ? body.coll : null, docId = body.docId ? String(body.docId).slice(0, 64) : null;
    try { return { ok: true, id: await waSendRaw(user.company_id, user.name, to, text, coll, docId) }; }
    catch (e) { throw new HttpError(502, 'Gagal mengirim WhatsApp: ' + e.message); }
  });
  /* Kirim satu pesan WhatsApp lewat Cloud API; dicatat di log pesan */
  async function waSendRaw(cid, userName, to, text, coll, docId, tag = null) {
    const c = waCfg(cid);
    if (!c || !c.phoneNumberId || !c.token) throw new Error('WhatsApp Business belum diatur');
    to = waTo(to); if (!/^\d{8,15}$/.test(to)) throw new Error('Nomor WhatsApp tidak valid');
    const msg = c.template
      ? { messaging_product: 'whatsapp', to, type: 'template', template: { name: c.template, language: { code: c.lang || 'id' }, components: [{ type: 'body', parameters: [{ type: 'text', text: text.replace(/\s*\n\s*/g, ' ').slice(0, 1000) }] }] } }
      : { messaging_product: 'whatsapp', to, type: 'text', text: { body: text, preview_url: true } };
    let err = null, id = null;
    try {
      const r = await fetch(`${WA_BASE}/${encodeURIComponent(c.phoneNumberId)}/messages`, { method: 'POST', headers: { Authorization: 'Bearer ' + c.token, 'Content-Type': 'application/json' }, body: JSON.stringify(msg), signal: AbortSignal.timeout(15000) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) err = new Error(j?.error?.message || 'WhatsApp API ' + r.status); else id = j?.messages?.[0]?.id || null;
    } catch (e) { err = new Error('Tidak dapat menghubungi WhatsApp API'); }
    logMail(cid, userName, 'whatsapp', coll, docId, tag, '+' + to, text.slice(0, 120), err);
    if (err) throw err;
    return id;
  }

  /* ---------- Penagihan bertahap otomatis (dunning) ----------
     kv 'dunning' = { enabled, steps: [{ days, email, wa, text }] } — days negatif = sebelum jatuh tempo */
  const DUN_DEFAULT = { enabled: false, steps: [
    { days: -3, email: true, wa: false, text: 'Yth. {pelanggan}, faktur {nomor} sebesar {jumlah} akan jatuh tempo pada {jatuh_tempo}. Lihat & bayar: {tautan}\n\nTerima kasih,\n{perusahaan}' },
    { days: 0, email: true, wa: true, text: 'Yth. {pelanggan}, faktur {nomor} sebesar {jumlah} jatuh tempo hari ini ({jatuh_tempo}). Lihat & bayar: {tautan}\n\n{perusahaan}' },
    { days: 7, email: true, wa: true, text: 'Yth. {pelanggan}, faktur {nomor} sebesar {jumlah} telah lewat jatuh tempo {hari} hari. Mohon segera melakukan pembayaran: {tautan}\n\nAbaikan bila sudah dibayar.\n{perusahaan}' },
    { days: 30, email: true, wa: true, text: 'Yth. {pelanggan}, faktur {nomor} sebesar {jumlah} telah lewat jatuh tempo {hari} hari. Mohon hubungi kami untuk penyelesaian: {tautan}\n\n{perusahaan}' },
  ] };
  const dunCfg = cid => kvGet(cid, 'dunning') || DUN_DEFAULT;
  on('GET', '/api/dunning', true, ({ user }) => { needRole(user, 'admin'); return { config: dunCfg(user.company_id) }; });
  on('PUT', '/api/dunning', true, ({ user, body }) => {
    needRole(user, 'admin'); notApi(user);
    const steps = (Array.isArray(body.steps) ? body.steps : []).slice(0, 8).map(s => ({ days: Math.max(-60, Math.min(365, Math.round(+s.days || 0))), email: !!s.email, wa: !!s.wa, text: String(s.text || '').slice(0, 2000) })).filter(s => s.text.trim() && (s.email || s.wa));
    const uniq = new Set(steps.map(s => s.days)); if (uniq.size !== steps.length) throw bad('Setiap tahap harus memiliki hari yang berbeda');
    const cfg = { enabled: !!body.enabled, steps: steps.sort((a, b) => a.days - b.days) };
    kvSet(user.company_id, 'dunning', cfg); audit(user, 'settings', null, null, 'Mengubah pengaturan penagihan otomatis');
    return { config: cfg };
  });
  const fillTpl = (t, v) => String(t).replace(/\{(\w+)\}/g, (m, k) => v[k] != null ? String(v[k]) : m);
  /* Satu putaran: untuk tiap faktur terbuka, kirim tahap yang hari ini jatuh (sekali per tahap per saluran) */
  async function runDunning(onlyCid = null, today = new Date().toISOString().slice(0, 10), userName = 'Otomatis') {
    const out = { sent: 0, failed: 0, skipped: 0 };
    const rows = onlyCid ? [{ company_id: onlyCid, v: JSON.stringify(dunCfg(onlyCid)) }] : db.prepare("SELECT company_id, v FROM company_kv WHERE k = 'dunning'").all();
    for (const row of rows) {
      const cfg = JSON.parse(row.v), cid = row.company_id;
      if (!cfg.enabled && !onlyCid) continue;
      if (!cfg.steps?.length) continue;
      const co = { ...settingsOf(cid), name: getCompany(cid).name };
      const base = kvGet(cid, 'base_url') || publicUrl || '';
      let smtpOk = true; try { smtpCfg(cid); } catch (_) { smtpOk = false; }
      const wa = waPublic(waCfg(cid)).configured;
      for (const d of listRecs(cid, 'invoices')) {
        if (!d.dueDate || d.dunningOff) continue;
        const diff = Math.round((Date.parse(today) - Date.parse(d.dueDate)) / 86400000);
        const step = cfg.steps.filter(s => s.days <= diff).pop();
        if (!step || diff - step.days > 14) continue; // jangan kirim tahap yang sudah lama terlewat
        const view = docViewFor(cid, 'invoices', d);
        if (!(view.balance > 0.004)) continue;
        const cust = getRec(cid, 'customers', d.customerId);
        if (cust?.dunningOff) continue;
        const tag = 'dun:' + step.days;
        const done = ch => db.prepare("SELECT COUNT(*) AS n FROM email_log WHERE company_id = ? AND doc_id = ? AND tag = ? AND kind = ? AND status = 'sent'").get(cid, d.id, tag, ch).n > 0;
        const link = base ? `${base}/p/${shareToken({ company_id: cid, id: null }, 'invoices', d.id)}` : '';
        const text = fillTpl(step.text, { pelanggan: cust?.name || 'Bapak/Ibu', nomor: d.number, jumlah: R.money(view.balance, view.cur), jatuh_tempo: R.dateLong(d.dueDate), hari: Math.abs(diff), tautan: link, perusahaan: co.name });
        if (step.email && smtpOk && (d.email || cust?.email) && !done('dunning')) {
          const to = d.email || cust.email, subject = diff < 0 ? `Faktur ${d.number} akan jatuh tempo` : diff === 0 ? `Faktur ${d.number} jatuh tempo hari ini` : `Pengingat: faktur ${d.number} lewat jatuh tempo ${diff} hari`;
          try { await mail.sendMail(smtpCfg(cid), { to, subject: `${subject} · ${co.name}`, text, html: R.emailDocHTML({ co, intro: text, html: '' }) }); logMail(cid, userName, 'dunning', 'invoices', d.id, tag, to, subject); out.sent++; }
          catch (e) { logMail(cid, userName, 'dunning', 'invoices', d.id, tag, to, subject, e); out.failed++; }
        } else if (step.email) out.skipped++;
        if (step.wa && wa && cust?.phone && !db.prepare("SELECT COUNT(*) AS n FROM email_log WHERE company_id = ? AND doc_id = ? AND tag = ? AND kind = 'whatsapp' AND status = 'sent'").get(cid, d.id, tag).n) {
          try { await waSendRaw(cid, userName, cust.phone, text, 'invoices', d.id, tag); out.sent++; } catch (_) { out.failed++; }
        } else if (step.wa) out.skipped++;
      }
    }
    return out;
  }
  on('GET', '/api/dunning/log', true, ({ user }) => {
    if (P.effective(user).sales === 'none') throw new HttpError(403, 'Tidak ada akses penjualan');
    return { log: db.prepare("SELECT at, kind, doc_id, tag, to_addr, status, error FROM email_log WHERE company_id = ? AND tag LIKE 'dun:%' ORDER BY id DESC LIMIT 300").all(user.company_id) };
  });
  on('POST', '/api/dunning/run', true, async ({ user }) => {
    needRole(user, 'admin'); notApi(user);
    const r = await runDunning(user.company_id, new Date().toISOString().slice(0, 10), user.name);
    audit(user, 'email', 'invoices', null, `Menjalankan penagihan otomatis: ${r.sent} terkirim`);
    return r;
  });

  /* ---------- Laporan terjadwal via email ---------- */
  on('GET', '/api/reports/schedules', true, ({ user }) => { needRole(user, 'admin'); return { schedules: kvGet(user.company_id, 'report_schedules') || [] }; });
  on('POST', '/api/reports/schedules', true, ({ user, body }) => {
    needRole(user, 'admin'); notApi(user);
    const key = String(body.key || '');
    if (!/^[\w]{1,40}$/.test(key)) throw bad('Laporan tidak dikenal');
    const to = (Array.isArray(body.to) ? body.to : []).map(x => String(x).trim()).filter(Boolean).slice(0, 10);
    if (!to.length || !to.every(validEmail)) throw bad('Alamat email tidak valid');
    const list = kvGet(user.company_id, 'report_schedules') || [];
    if (list.length >= 30) throw bad('Maksimal 30 jadwal laporan');
    const sch = { id: A.newId(), key, freq: ['daily', 'weekly', 'monthly'].includes(body.freq) ? body.freq : 'monthly', p: String(body.p || 'last_month').slice(0, 20), to, createdBy: user.name, created: now(), lastSent: '' };
    list.push(sch); kvSet(user.company_id, 'report_schedules', list);
    audit(user, 'report_schedule', null, null, `Menjadwalkan laporan ${key} (${sch.freq}) ke ${to.join(', ')}`);
    return { schedule: sch };
  });
  on('DELETE', '/api/reports/schedules/:id', true, ({ user, params }) => {
    needRole(user, 'admin'); notApi(user);
    kvSet(user.company_id, 'report_schedules', (kvGet(user.company_id, 'report_schedules') || []).filter(s => s.id !== params.id));
    return { ok: true };
  });
  const isDue = (s, d) => {
    if (d.getHours() < 7) return false;
    const today = d.toISOString().slice(0, 10);
    if (s.lastSent && s.lastSent.slice(0, 10) === today) return false;
    if (s.freq === 'weekly') return d.getDay() === 1;
    if (s.freq === 'monthly') return d.getDate() === 1;
    return true;
  };
  async function runScheduledReports(at = new Date(), force = false) {
    const out = { sent: 0, failed: 0 };
    for (const row of db.prepare("SELECT company_id, v FROM company_kv WHERE k = 'report_schedules'").all()) {
      const cid = row.company_id, list = JSON.parse(row.v);
      const due = list.filter(s => force || isDue(s, at));
      if (!due.length) continue;
      let cfg; try { cfg = smtpCfg(cid); } catch (_) { continue; }
      const data = exportData(cid);
      const co = { ...settingsOf(cid), name: getCompany(cid).name };
      for (const s of due) {
        const subject = `Laporan terjadwal · ${co.name}`;
        try {
          const r = RV.runReport(data, s.key, { p: s.p });
          const html = R.emailDocHTML({ co, title: r.title, intro: `${r.sub || ''}\nDikirim otomatis oleh BukuKas.`, html: R.sanitizeDoc(r.html) });
          await mail.sendMail(cfg, { to: s.to.join(', '), subject: `${r.title} · ${co.name}`, text: `${r.title}\n${r.sub || ''}\n\n${r.csv || ''}`, html });
          logMail(cid, 'Terjadwal', 'report', null, s.id, s.key, s.to.join(', '), `${r.title} · ${co.name}`);
          s.lastSent = at.toISOString(); out.sent++;
        } catch (e) { logMail(cid, 'Terjadwal', 'report', null, s.id, s.key, s.to.join(', '), subject, e); out.failed++; }
      }
      kvSet(cid, 'report_schedules', list);
    }
    return out;
  }

  /* ---------- Pengingat tenggat pajak (email ke admin) ---------- */
  async function runTaxReminders(at = new Date(), onlyCid = null) {
    const out = { sent: 0, failed: 0 };
    const today = new Date(at.getTime() + 7 * 3600000).toISOString().slice(0, 10); // WIB
    for (const c of db.prepare('SELECT id, name, settings FROM companies').all()) {
      if (onlyCid && c.id !== onlyCid) continue;
      const set = JSON.parse(c.settings || '{}');
      if (!set.taxRemind) continue;
      let cfg; try { cfg = smtpCfg(c.id); } catch (_) { continue; }
      const sent = kvGet(c.id, 'tax_reminded') || {};
      let due; try { due = RV.runExpr(exportData(c.id), 'taxRemindersDue(a.today)', { today }); } catch (e) { console.error(e); continue; }
      due = due.filter(t => !sent[t.key]);
      if (!due.length) continue;
      const to = db.prepare(`SELECT email FROM users WHERE company_id = ? AND role = 'admin' AND active = 1`).all(c.id).map(u => u.email).filter(Boolean);
      if (!to.length) continue;
      const fmt = n => n == null ? '' : 'Rp ' + Math.round(n).toLocaleString('id-ID');
      const lines = due.map(t => `• ${t.label} — masa ${t.period} — tenggat ${t.date.split('-').reverse().join('/')}${t.amount > 0 ? ' — perkiraan ' + fmt(t.amount) : ''}`);
      const subject = `Pengingat pajak: ${due.length} tenggat segera · ${c.name}`;
      const text = `Tenggat pajak ${c.name} dalam beberapa hari ke depan:\n\n${lines.join('\n')}\n\nTandai selesai di BukuKas › Akuntansi › Kalender pajak.`;
      try {
        await mail.sendMail(cfg, { to: to.join(', '), subject, text, html: R.emailDocHTML({ co: { ...set, name: c.name }, intro: text, html: '' }) });
        logMail(c.id, 'Otomatis', 'tax', null, null, null, to.join(', '), subject);
        for (const t of due) sent[t.key] = today;
        for (const k of Object.keys(sent)) if (sent[k] < new Date(at.getTime() - 120 * 86400000).toISOString().slice(0, 10)) delete sent[k];
        kvSet(c.id, 'tax_reminded', sent); out.sent++;
      } catch (e) { logMail(c.id, 'Otomatis', 'tax', null, null, null, to.join(', '), subject, e); out.failed++; }
    }
    return out;
  }
  on('POST', '/api/tax-reminders/run', true, async ({ user }) => { needRole(user, 'admin'); notApi(user); return runTaxReminders(new Date(), user.company_id); });

  /* ---------- Ringkasan bulanan untuk pemilik (email & WhatsApp) ---------- */
  const OS_DEF = { enabled: false, day: 1, emails: [], admins: true, wa: [], ai: false };
  async function sendOwnerSummaryFor(cid, month, userName = 'Otomatis') {
    const c = getCompany(cid), set = JSON.parse(c.settings || '{}'), cfg = { ...OS_DEF, ...(set.ownerSummary || {}) };
    const data = exportData(cid);
    let narrative = '';
    if (cfg.ai && AI.enabled()) {
      try { narrative = await AI.narrateSummary({ summary: RV.runExpr(data, 'ownerSummary(a.month)', { month }), companyName: c.name }); } catch (e) { console.error('ringkasan AI:', e.message); }
    }
    const pack = RV.runExpr(data, 'ownerSummaryPack(a.month, a.narrative)', { month, narrative });
    const emails = [...new Set([...(cfg.emails || []), ...(cfg.admins ? db.prepare(`SELECT email FROM users WHERE company_id = ? AND role = 'admin' AND active = 1`).all(cid).map(u => u.email) : [])].filter(Boolean))];
    const out = { email: 0, wa: 0, failed: 0, subject: pack.subject };
    if (emails.length) {
      try {
        const sc = smtpCfg(cid);
        await mail.sendMail(sc, { to: emails.join(', '), subject: pack.subject, text: pack.text.replace(/\*/g, ''), html: R.emailDocHTML({ co: { ...set, name: c.name }, intro: '', html: pack.html }) });
        logMail(cid, userName, 'summary', null, null, month, emails.join(', '), pack.subject); out.email = emails.length;
      } catch (e) { logMail(cid, userName, 'summary', null, null, month, emails.join(', '), pack.subject, e); out.failed++; }
    }
    for (const n of cfg.wa || []) { try { await waSendRaw(cid, userName, n, pack.text, null, null, 'summary:' + month); out.wa++; } catch (_) { out.failed++; } }
    return out;
  }
  async function runOwnerSummaries(at = new Date()) {
    const out = { sent: 0, failed: 0 };
    const today = new Date(at.getTime() + 7 * 3600000).toISOString().slice(0, 10); // WIB
    const y = +today.slice(0, 4), m = +today.slice(5, 7);
    const month = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
    for (const c of db.prepare('SELECT id, settings FROM companies').all()) {
      const cfg = { ...OS_DEF, ...(JSON.parse(c.settings || '{}').ownerSummary || {}) };
      if (!cfg.enabled || +today.slice(8) < (+cfg.day || 1)) continue;
      const st = kvGet(c.id, 'owner_summary_sent') || {};
      if (st.month === month && (st.ok || st.tries >= 3)) continue;
      let r; try { r = await sendOwnerSummaryFor(c.id, month); } catch (e) { console.error(e); r = { email: 0, wa: 0, failed: 1 }; }
      const ok = r.email + r.wa > 0;
      kvSet(c.id, 'owner_summary_sent', { month, ok, tries: (st.month === month ? st.tries || 0 : 0) + 1, at: today });
      if (ok) out.sent++; else out.failed++;
    }
    return out;
  }
  on('POST', '/api/owner-summary/send', true, async ({ user, body }) => {
    needRole(user, 'admin'); notApi(user);
    const month = String(body.month || '');
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw bad('Bulan tidak valid');
    const r = await sendOwnerSummaryFor(user.company_id, month, user.name);
    if (!r.email && !r.wa && !r.failed) throw bad('Belum ada penerima. Isi email/WhatsApp atau centang "kirim ke semua admin".');
    audit(user, 'settings', null, null, `Mengirim ringkasan bulanan ${month}`);
    return r;
  });

  /* ---------- Pengguna ---------- */
  function cleanPerms(p) {
    if (!p || typeof p !== 'object' || !P.PRESETS[p.preset]) return null;
    if (p.preset !== 'custom') return { preset: p.preset };
    const modules = {};
    for (const m of Object.keys(P.MODULES)) modules[m] = P.LEVELS[p.modules?.[m]] ? p.modules[m] : 'none';
    return { preset: 'custom', modules };
  }
  /* Daftar singkat pengguna (nama & peran) untuk penyetuju dan penugasan; tanpa email */
  on('GET', '/api/users/brief', true, ({ user }) => ({ users: db.prepare('SELECT id, name, role FROM users WHERE company_id = ? AND active = 1 ORDER BY created_at').all(user.company_id) }));
  on('GET', '/api/users', true, ({ user }) => {
    needRole(user, 'admin');
    return { users: db.prepare('SELECT * FROM users WHERE company_id = ? ORDER BY created_at').all(user.company_id).map(publicUser) };
  });
  on('POST', '/api/users', true, ({ user, body }) => {
    needRole(user, 'admin');
    const { name, email, password, role } = body;
    const perms = cleanPerms(body.perms);
    if (!String(name || '').trim()) throw bad('Nama wajib diisi');
    if (!validEmail(email)) throw bad('Email tidak valid');
    if (!ROLES.includes(role)) throw bad('Peran tidak valid');
    if (!validPassword(password)) throw bad('Password minimal 8 karakter');
    if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) throw new HttpError(409, 'Email sudah terdaftar');
    const id = A.newId();
    db.prepare('INSERT INTO users (id, company_id, email, name, pass_hash, role, created_at, perms) VALUES (?,?,?,?,?,?,?,?)').run(id, user.company_id, email.trim(), name.trim(), A.hashPassword(password), role, now(), perms ? JSON.stringify(perms) : null);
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
      if (body.perms !== undefined) {
        const perms = cleanPerms(body.perms);
        if (JSON.stringify(perms) !== JSON.stringify(parseJ(target.perms, null))) { db.prepare('UPDATE users SET perms = ? WHERE id = ?').run(perms ? JSON.stringify(perms) : null, target.id); changes.push('hak akses: ' + (P.PRESETS[perms?.preset || 'standard'] || {}).label); }
      }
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
  const MIME = { '.webmanifest': 'application/manifest+json', '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json' };
  function serveStatic(req, res, pathname) {
    let rel = decodeURIComponent(pathname);
    if (rel === '/' || rel === '') rel = '/index.html';
    const allowed = ['/index.html', '/manifest.webmanifest', '/sw.js', '/icon.svg'].includes(rel) || /^\/(css|js)\/[\w\-./]+$/.test(rel);
    const file = path.normalize(path.join(ROOT, rel));
    if (!allowed || !file.startsWith(ROOT + path.sep) || rel.includes('..')) { res.writeHead(404); return res.end('Tidak ditemukan'); }
    fs.readFile(file, (err, buf) => {
      if (err) { res.writeHead(404); return res.end('Tidak ditemukan'); }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff', ...(rel === '/sw.js' ? { 'Service-Worker-Allowed': '/' } : {}) });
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

  const EXT = EXTRAS.init({ db, on, A, HttpError, bad, audit, getCompany, kvGet, kvSet, needRole, now, exportData, RV, raw, publicUser, companyOut, settingsOf, useBackupCode, cookieSecure, publicUrl,
    fetch: extFetch || undefined, googleClientId, googleClientSecret, trustProxy });
  const MOR = MORE.init({ db, on, tx, A, HttpError, bad, audit, getCompany, kvGet, kvSet, needRole, now, exportData, RV, R, P, settingsOf, getRec, listRecs, writeRecord, fireHooks, EXT, publicUrl, fetch: extFetch || undefined, COLLECTIONS });
  const DRM = DROOM.init({ db, on, A, HttpError, bad, audit, kvGet, kvSet, needRole, now, exportData, RV, R, getCompany, EXT, publicUrl });
  const WBS = WHISTLE.init({ db, on, HttpError, bad, audit, kvGet, kvSet, now, R, getCompany, A });
  const KONF = CONFIRM.init({ db, on, HttpError, bad, audit, kvGet, kvSet, now, R, getCompany, A, needRole, publicUrl });
  const AUT = AUTOMATE.init({ db, on, needRole, bad, HttpError, now, audit, listRecs, getRec, writeRecord, fireHooks, getCompany, kvGet, kvSet, notify: EXT.notify, sendMail: mail.sendMail, smtpCfg, publicUrl, tx: fn => tx(db, fn), fetch: extFetch || undefined });
  const CLD = CLOUD.init({ db, on, needRole, bad, HttpError, now, audit, kvGet, kvSet, getCompany, exportData, importData, createSnapshot, companyOut, publicUrl, tx: fn => tx(db, fn), fetch: extFetch || undefined, googleClientId, googleClientSecret, COLLECTIONS });
  const ITG = INTEGR.init({ db, on, needRole, bad, HttpError, now, audit, kvGet, kvSet, listRecs, getRec, writeRecord, fireHooks, routes, publicUrl, A, tx: fn => tx(db, fn), fetch: extFetch || undefined });
  const SSO = SSOM.init({ db, on, needRole, bad, HttpError, now, audit, kvGet, kvSet, A, EXT, publicUrl, cookieSecure, trustProxy, fetch: extFetch || undefined });
  async function handle(req, res) {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname.startsWith('/sso/') || url.pathname.startsWith('/scim/v2/')) {
      try { if (await SSO.handleRaw(req, res, url)) return; } catch (e) { console.error(e); res.writeHead(500); return res.end(); }
    }
    if (url.pathname === '/cloud/gdrive' || url.pathname === '/cloud/gdrive/callback') {
      try { return await CLD.handleRaw(req, res, url); } catch (e) { console.error(e); res.writeHead(500); return res.end(); }
    }
    const pm = url.pathname.match(/^\/p\/([^/]+)$/);
    if (pm && (req.method === 'GET' || req.method === 'HEAD')) {
      try { return publicDoc(req, res, decodeURIComponent(pm[1])); } catch (e) { console.error(e); res.writeHead(500); return res.end(); }
    }
    const po = url.pathname.match(/^\/portal\/([^/]+)$/);
    if (po && (req.method === 'GET' || req.method === 'HEAD')) {
      try { return portalView(req, res, decodeURIComponent(po[1])); } catch (e) { console.error(e); res.writeHead(500); return res.end(); }
    }
    const pa = url.pathname.match(/^\/portal\/([^/]+)\/estimates\/([^/]+)\/accept$/);
    if (pa && req.method === 'POST') {
      try { return await portalAccept(req, res, decodeURIComponent(pa[1]), decodeURIComponent(pa[2])); } catch (e) { console.error(e); res.writeHead(500); return res.end(); }
    }
    const ep = url.pathname.match(/^\/eportal\/([^/]+)(?:\/(login|logout|clock|leave|claim|loan|slip\/[^/]+))?$/);
    if (ep) {
      const tok = decodeURIComponent(ep[1]), act = ep[2] || '';
      try {
        if (!act && (req.method === 'GET' || req.method === 'HEAD')) return eportalView(req, res, tok);
        if (act.startsWith('slip/') && req.method === 'GET') return eportalSlip(req, res, tok, decodeURIComponent(act.slice(5)));
        if (act && !act.startsWith('slip/') && req.method === 'POST') return await eportalPost(req, res, tok, act);
      } catch (e) { console.error(e); res.writeHead(500); return res.end(); }
    }
    const vp = url.pathname.match(/^\/vportal\/([^/]+)$/);
    if (vp && (req.method === 'GET' || req.method === 'HEAD')) {
      try { return vportalView(req, res, decodeURIComponent(vp[1])); } catch (e) { console.error(e); res.writeHead(500); return res.end(); }
    }
    const vu = url.pathname.match(/^\/vportal\/([^/]+)\/upload$/);
    if (vu && req.method === 'POST') {
      try { return await vportalUpload(req, res, decodeURIComponent(vu[1])); } catch (e) { console.error(e); res.writeHead(500); return res.end(); }
    }
    const pp = url.pathname.match(/^\/p\/([^/]+)\/pay$/);
    if (pp && req.method === 'POST') {
      req.resume();
      try { return await createPayment(req, res, decodeURIComponent(pp[1])); } catch (e) { console.error(e); res.writeHead(500); return res.end(); }
    }
    if (url.pathname.startsWith('/wb/')) {
      try { if (await WBS.handleRaw(req, res, url)) return; } catch (e) { console.error(e); if (!res.headersSent) { res.writeHead(500); } return res.end(); }
    }
    if (url.pathname.startsWith('/konf/')) {
      try { if (await KONF.handleRaw(req, res, url)) return; } catch (e) { console.error(e); if (!res.headersSent) { res.writeHead(500); } return res.end(); }
    }
    if (url.pathname.startsWith('/dr/')) {
      try { if (await DRM.handleRaw(req, res, url)) return; } catch (e) { console.error(e); if (!res.headersSent) { res.writeHead(500); } return res.end(); }
    }
    if (url.pathname.startsWith('/sign/')) {
      try { if (await MOR.handleRaw(req, res, url)) return; } catch (e) { console.error(e); if (!res.headersSent) { res.writeHead(500); } return res.end(); }
    }
    if (/^\/(auth\/google|inbound\/|feed\/)/.test(url.pathname)) {
      try { if (await EXT.handleRaw(req, res, url)) return; } catch (e) { console.error(e); if (!res.headersSent) { res.writeHead(500); } return res.end(); }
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
      if (route.auth) {
        const su = A.sessionUser(db, token);
        user = su ? EXT.effectiveUser(su, token, req) : apiKeyUser(req);
        if (!user) throw new HttpError(401, 'Sesi berakhir, silakan masuk lagi');
        if (!/^\/api\/(auth\/logout|me\/switch|accountant\/clients)$/.test(url.pathname)) EXT.checkIp(user.company_id, EXT.clientIp(req));
        if (user.apiKey && /^\/api\/(me|users|audit|backups|company|email\/settings)(\/|$)/.test(url.pathname) && !(req.method === 'GET' && url.pathname === '/api/me')) throw new HttpError(403, 'Tidak tersedia untuk API key');
      }
      const body = req.method === 'GET' ? {} : await readBody(req);
      const ip = EXT.clientIp(req);
      let override = null;
      try { override = req.headers['x-close-override'] ? decodeURIComponent(String(req.headers['x-close-override'])) : null; } catch (_) { override = null; }
      const ctx = { override, closeOk: false, changes: [] };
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
  return { server, db, runAutoReminders, runDunning, autoSnapshots, runScheduledReports, runTaxReminders, runOwnerSummaries };
}

if (require.main === module) {
  const port = +process.env.PORT || 3000;
  const { server } = createApp();
  server.listen(port, () => console.log(`BukuKas berjalan di http://localhost:${port}`));
}
module.exports = { createApp };
