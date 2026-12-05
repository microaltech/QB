'use strict';
/* =========================================================
   BukuKas — server API + file statis
   Jalankan: node server/server.js   (env: PORT, DB_FILE, COOKIE_SECURE)
   ========================================================= */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { open, tx, COLLECTIONS, UNIQUE_NUMBER } = require('./db');
const A = require('./auth');

const ROOT = path.resolve(__dirname, '..');
const ROLES = ['admin', 'standard', 'viewer'];
const ROLE_LABEL = { admin: 'Admin', standard: 'Standar', viewer: 'Hanya lihat' };
const QUIET_AUDIT = new Set(['bankLines']); // terlalu banyak; diringkas lewat audit 'bulk'
const MAX_BODY = 25 * 1024 * 1024;
const now = () => new Date().toISOString();

class HttpError extends Error { constructor(status, msg, extra) { super(msg); this.status = status; this.extra = extra; } }
const bad = msg => new HttpError(400, msg);

function createApp({ dbFile = process.env.DB_FILE || path.join(ROOT, 'data', 'bukukas.db'), cookieSecure = process.env.COOKIE_SECURE === '1' } = {}) {
  const db = open(dbFile);
  A.purgeExpired(db);
  const purgeTimer = setInterval(() => A.purgeExpired(db), 3600000);
  purgeTimer.unref();

  /* ---------- helper ---------- */
  const publicUser = u => ({ id: u.id, name: u.name, email: u.email, role: u.role, active: !!u.active, created_at: u.created_at, last_login: u.last_login });
  const getCompany = id => db.prepare('SELECT * FROM companies WHERE id = ?').get(id);
  const companyOut = c => ({ id: c.id, name: c.name, settings: JSON.parse(c.settings), rev: c.rev, epoch: c.epoch });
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
    const map = { invoices: 'payments', bills: 'billPayments' };
    if (!map[coll]) return false;
    return !!db.prepare(`SELECT 1 FROM records r, json_each(json_extract(r.data, '$.applied')) j
      WHERE r.company_id = ? AND r.coll = ? AND r.deleted = 0 AND json_extract(j.value, '$.docId') = ? LIMIT 1`).get(cid, map[coll], id);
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
  function writeRecord(user, coll, id, data, baseRev) {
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
  function deleteRecord(user, coll, id, baseRev) {
    if (!COLLECTIONS.includes(coll)) throw bad('Koleksi tidak dikenal');
    baseRev = Number(baseRev) || 0;
    const cur = db.prepare('SELECT * FROM records WHERE company_id = ? AND coll = ? AND id = ? AND deleted = 0').get(user.company_id, coll, id);
    if (!cur) return { coll, id, ok: true };
    if (cur.rev > baseRev) throw new HttpError(409, 'Data ini sudah diubah oleh pengguna lain. Muat ulang lalu coba lagi.', { coll, id, record: JSON.parse(cur.data), rev: cur.rev });
    const d = JSON.parse(cur.data);
    if (coll === 'accounts' && d.sys) throw bad('Akun sistem tidak dapat dihapus');
    if (isReferenced(user.company_id, coll, id)) throw new HttpError(409, 'Tidak bisa dihapus: masih ada pembayaran yang terkait.');
    const rev = bumpRev(user.company_id);
    db.prepare('UPDATE records SET deleted = 1, rev = ?, updated_at = ?, updated_by = ? WHERE company_id = ? AND coll = ? AND id = ?').run(rev, now(), user.id, user.company_id, coll, id);
    if (!QUIET_AUDIT.has(coll)) audit(user, 'delete', coll, id, summarize(coll, d));
    return { coll, id, ok: true, rev, deleted: true };
  }

  on('PUT', '/api/records/:coll/:id', true, ({ user, params, body }) => {
    needRole(user, 'admin', 'standard');
    return tx(db, () => writeRecord(user, params.coll, params.id, body.data, body.baseRev));
  });
  on('DELETE', '/api/records/:coll/:id', true, ({ user, params, query }) => {
    needRole(user, 'admin', 'standard');
    return tx(db, () => deleteRecord(user, params.coll, params.id, query.get('baseRev')));
  });
  /* Banyak operasi sekaligus secara atomik (impor mutasi, kategorikan massal) */
  on('POST', '/api/records/bulk', true, ({ user, body }) => {
    needRole(user, 'admin', 'standard');
    const ops = body.ops;
    if (!Array.isArray(ops) || !ops.length) throw bad('Tidak ada operasi');
    if (ops.length > 5000) throw bad('Terlalu banyak operasi (maks. 5000)');
    const results = tx(db, () => ops.map(op => op.delete
      ? deleteRecord(user, op.coll, String(op.id), op.baseRev)
      : writeRecord(user, op.coll, String(op.data?.id), op.data, op.baseRev)));
    if (body.summary) audit(user, 'bulk', null, null, body.summary);
    return { results };
  });

  on('PUT', '/api/company', true, ({ user, body }) => {
    needRole(user, 'admin');
    const s = body.settings;
    if (!s || typeof s !== 'object') throw bad('Pengaturan tidak valid');
    const name = String(s.name || '').trim() || getCompany(user.company_id).name;
    tx(db, () => {
      db.prepare('UPDATE companies SET name = ?, settings = ?, rev = rev + 1 WHERE id = ?').run(name, JSON.stringify({ ...s, name }), user.company_id);
      audit(user, 'settings', null, null, 'Mengubah pengaturan perusahaan');
    });
    return { company: companyOut(getCompany(user.company_id)) };
  });

  /* Ganti seluruh data perusahaan (impor cadangan / data contoh / mulai baru) */
  on('POST', '/api/company/import', true, ({ user, body }) => {
    needRole(user, 'admin');
    const { company, collections } = body;
    if (!collections || typeof collections !== 'object' || !Array.isArray(collections.accounts)) throw bad('Format data tidak dikenal');
    const cid = user.company_id;
    tx(db, () => {
      db.prepare('DELETE FROM records WHERE company_id = ?').run(cid);
      const c = getCompany(cid);
      const settings = company && typeof company === 'object' ? { ...company } : JSON.parse(c.settings);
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
      audit(user, 'import', null, null, body.reason || 'Mengganti seluruh data perusahaan');
    });
    return { company: companyOut(getCompany(cid)) };
  });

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
      const out = await route.fn({ req, res, user, params, body, query: url.searchParams, token, ip });
      send(200, out);
    } catch (e) {
      if (e instanceof HttpError) send(e.status, { error: e.message, ...(e.extra || {}) });
      else { console.error(e); send(500, { error: 'Terjadi kesalahan pada server' }); }
    }
  }

  const server = http.createServer((req, res) => { handle(req, res); });
  server.on('close', () => { clearInterval(purgeTimer); try { db.close(); } catch (_) { /* abaikan */ } });
  return { server, db };
}

if (require.main === module) {
  const port = +process.env.PORT || 3000;
  const { server } = createApp();
  server.listen(port, () => console.log(`BukuKas berjalan di http://localhost:${port}`));
}
module.exports = { createApp };
