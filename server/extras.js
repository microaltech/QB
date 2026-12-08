'use strict';
/* =========================================================
   Batch T (server): akses akuntan multi-klien, sesi & daftar
   perangkat, pembatasan IP, login Google (OIDC), notifikasi
   push (Web Push + VAPID), kotak masuk dokumen via email, dan
   feed data CSV/JSON untuk Excel/Google Sheets/Power BI.
   ========================================================= */
const crypto = require('node:crypto');

const b64u = buf => Buffer.from(buf).toString('base64url');
const unb64u = s => Buffer.from(String(s || ''), 'base64url');
const sha256 = x => crypto.createHash('sha256').update(x).digest('hex');

/* ---------- Alamat IP & CIDR (IPv4 dan IPv6) ---------- */
function normIp(ip) { ip = String(ip || '').trim(); if (ip.startsWith('::ffff:') && ip.includes('.')) ip = ip.slice(7); return ip; }
function ipToBig(ip) {
  ip = normIp(ip);
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) { const p = ip.split('.').map(Number); if (p.some(x => x > 255)) return null; return { v: 4, n: BigInt(((p[0] << 24) >>> 0) + (p[1] << 16) + (p[2] << 8) + p[3]) }; }
  if (!/^[0-9a-f:]+$/i.test(ip) || !ip.includes(':')) return null;
  const halves = ip.split('::'); if (halves.length > 2) return null;
  const a = halves[0] ? halves[0].split(':') : [], b = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const fill = halves.length === 2 ? 8 - a.length - b.length : 0; if (fill < 0 || (halves.length === 1 && a.length !== 8)) return null;
  const parts = [...a, ...Array(fill).fill('0'), ...b]; if (parts.length !== 8 || parts.some(x => !/^[0-9a-f]{1,4}$/i.test(x))) return null;
  return { v: 6, n: parts.reduce((s, x) => (s << 16n) + BigInt(parseInt(x, 16)), 0n) };
}
function parseCidr(s) {
  const [ip, bits] = String(s || '').trim().split('/'), a = ipToBig(ip); if (!a) return null;
  const max = a.v === 4 ? 32 : 128, b = bits === undefined ? max : Number(bits);
  if (!Number.isInteger(b) || b < 0 || b > max || (bits !== undefined && !/^\d+$/.test(bits))) return null;
  return { v: a.v, bits: b, net: b === 0 ? 0n : a.n >> BigInt(max - b) };
}
function ipAllowed(ip, list) {
  if (!list || !list.length) return true;
  const a = ipToBig(ip); if (!a) return false;
  return list.some(s => { const c = parseCidr(s); if (!c || c.v !== a.v) return false; const max = a.v === 4 ? 32 : 128; return c.bits === 0 || (a.n >> BigInt(max - c.bits)) === c.net; });
}

/* ---------- Web Push: VAPID (RFC 8292) & enkripsi aes128gcm (RFC 8291) ---------- */
function newVapid() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const pub = publicKey.export({ format: 'jwk' }), prv = privateKey.export({ format: 'jwk' });
  return { publicKey: b64u(Buffer.concat([Buffer.from([4]), unb64u(pub.x), unb64u(pub.y)])), jwk: prv };
}
function vapidAuth(vapid, endpoint, subject) {
  const aud = new URL(endpoint).origin;
  const head = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' })), body = b64u(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: subject }));
  const key = crypto.createPrivateKey({ key: vapid.jwk, format: 'jwk' });
  const sig = crypto.sign('sha256', Buffer.from(head + '.' + body), { key, dsaEncoding: 'ieee-p1363' });
  return `vapid t=${head}.${body}.${b64u(sig)}, k=${vapid.publicKey}`;
}
function encryptPush(sub, payload) {
  const uaPub = unb64u(sub.keys.p256dh), auth = unb64u(sub.keys.auth);
  if (uaPub.length !== 65 || auth.length < 16) throw new Error('Langganan push tidak valid');
  const ecdh = crypto.createECDH('prime256v1'); ecdh.generateKeys();
  const asPub = ecdh.getPublicKey(), shared = ecdh.computeSecret(uaPub), salt = crypto.randomBytes(16);
  const ikm = Buffer.from(crypto.hkdfSync('sha256', shared, auth, Buffer.concat([Buffer.from('WebPush: info\0'), uaPub, asPub]), 32));
  const cek = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  const c = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const ct = Buffer.concat([c.update(Buffer.concat([Buffer.from(payload), Buffer.from([2])])), c.final(), c.getAuthTag()]);
  const rs = Buffer.alloc(4); rs.writeUInt32BE(4096);
  return Buffer.concat([salt, rs, Buffer.from([asPub.length]), asPub, ct]);
}
/* Untuk uji: dekripsi dengan kunci privat agen pengguna */
function decryptPush(body, uaEcdh, auth) {
  const salt = body.subarray(0, 16), idlen = body[20], asPub = body.subarray(21, 21 + idlen), ct = body.subarray(21 + idlen);
  const shared = uaEcdh.computeSecret(asPub), uaPub = uaEcdh.getPublicKey();
  const ikm = Buffer.from(crypto.hkdfSync('sha256', shared, auth, Buffer.concat([Buffer.from('WebPush: info\0'), uaPub, asPub]), 32));
  const cek = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  const d = crypto.createDecipheriv('aes-128-gcm', cek, nonce); d.setAuthTag(ct.subarray(ct.length - 16));
  const pt = Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]);
  return pt.subarray(0, pt.lastIndexOf(2)).toString();
}

/* ---------- CSV ---------- */
const csvCell = v => { if (v == null) return ''; const s = typeof v === 'object' ? JSON.stringify(v) : String(v); return /[",\n\r;]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
function toCSV(rows) {
  const cols = []; for (const r of rows) for (const k of Object.keys(r)) if (!cols.includes(k)) cols.push(k);
  return [cols.join(','), ...rows.map(r => cols.map(c => csvCell(r[c])).join(','))].join('\r\n');
}
const flat = d => Object.fromEntries(Object.entries(d).filter(([, v]) => v == null || typeof v !== 'object'));

const TOPICS = ['approvals', 'payments', 'inbox', 'automation', 'system'];
const FEED_COLLS = ['accounts', 'customers', 'vendors', 'items', 'invoices', 'salesReceipts', 'payments', 'creditMemos', 'estimates', 'bills', 'billPayments', 'vendorCredits', 'purchaseOrders', 'expenses', 'deposits', 'transfers', 'journals', 'salesOrders', 'classes', 'warehouses', 'budgets', 'assets'];

function init(X) {
  const { db, on, A, HttpError, bad, audit, getCompany, kvGet, kvSet, needRole, now, exportData, RV, raw, publicUser, companyOut, settingsOf } = X;
  const fetchImpl = X.fetch || globalThis.fetch;
  const google = { id: X.googleClientId ?? process.env.GOOGLE_CLIENT_ID ?? '', secret: X.googleClientSecret ?? process.env.GOOGLE_CLIENT_SECRET ?? '' };
  const trustProxy = X.trustProxy ?? process.env.TRUST_PROXY === '1';
  const pushSubject = process.env.PUSH_SUBJECT || (X.publicUrl ? X.publicUrl : 'mailto:admin@bukukas.invalid');
  const inboundDomain = process.env.INBOUND_EMAIL_DOMAIN || '';
  const notApi = u => { if (u.apiKey) throw new HttpError(403, 'Tidak tersedia untuk API key'); };

  db.exec(`
    CREATE TABLE IF NOT EXISTS company_access (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      role TEXT NOT NULL, granted_by TEXT, created_at TEXT NOT NULL, PRIMARY KEY (user_id, company_id)
    );
    CREATE TABLE IF NOT EXISTS push_subs (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, endpoint TEXT NOT NULL UNIQUE,
      keys TEXT NOT NULL, topics TEXT NOT NULL, ua TEXT, created_at TEXT NOT NULL, last_ok TEXT, fails INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS server_kv (k TEXT PRIMARY KEY, v TEXT NOT NULL);
  `);
  const scols = db.prepare('PRAGMA table_info(sessions)').all().map(c => c.name);
  for (const [c, t] of [['ip', 'TEXT'], ['ua', 'TEXT'], ['last_seen', 'INTEGER'], ['company_id', 'TEXT'], ['via', 'TEXT']]) if (!scols.includes(c)) db.exec(`ALTER TABLE sessions ADD COLUMN ${c} ${t}`);
  const ucols = db.prepare('PRAGMA table_info(users)').all().map(c => c.name);
  if (!ucols.includes('google_sub')) db.exec('ALTER TABLE users ADD COLUMN google_sub TEXT');
  const skvGet = k => { const r = db.prepare('SELECT v FROM server_kv WHERE k = ?').get(k); return r ? JSON.parse(r.v) : null; };
  const skvSet = (k, v) => db.prepare('INSERT INTO server_kv (k, v) VALUES (?,?) ON CONFLICT(k) DO UPDATE SET v = excluded.v').run(k, JSON.stringify(v));

  /* ---------- IP klien ---------- */
  function clientIp(req) {
    if (trustProxy) { const f = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim(); if (f) return normIp(f); }
    return normIp(req.socket?.remoteAddress || '');
  }
  const security = cid => ({ ipAllow: [], ...(kvGet(cid, 'security') || {}) });
  function checkIp(cid, ip) {
    const s = security(cid);
    if (s.ipAllow.length && !ipAllowed(ip, s.ipAllow)) throw new HttpError(403, `Akses dari alamat IP ${ip || '?'} tidak diizinkan oleh admin perusahaan ini.`, { ipBlocked: true });
  }

  /* ---------- Sesi: perangkat, perusahaan aktif ---------- */
  function sessionMeta(token, req, via) {
    if (!token) return;
    db.prepare('UPDATE sessions SET ip = ?, ua = ?, last_seen = ?, via = COALESCE(?, via) WHERE token_hash = ?').run(clientIp(req), String(req.headers['user-agent'] || '').slice(0, 300), Date.now(), via || null, sha256(token));
  }
  /* Ganti perusahaan & peran sesuai perusahaan aktif sesi (akses akuntan) */
  function effectiveUser(user, token, req) {
    if (!user || user.apiKey || !token) return user;
    const s = db.prepare('SELECT company_id, last_seen FROM sessions WHERE token_hash = ?').get(sha256(token));
    if (s && (!s.last_seen || Date.now() - s.last_seen > 5 * 60000)) sessionMeta(token, req);
    if (!s || !s.company_id || s.company_id === user.company_id) return { ...user, home_company: user.company_id };
    const acc = db.prepare('SELECT role FROM company_access WHERE user_id = ? AND company_id = ?').get(user.id, s.company_id);
    if (!acc || !getCompany(s.company_id)) { db.prepare('UPDATE sessions SET company_id = NULL WHERE token_hash = ?').run(sha256(token)); return { ...user, home_company: user.company_id }; }
    return { ...user, home_company: user.company_id, company_id: s.company_id, role: acc.role, perms: null, accountant: true };
  }
  const sid = h => h.slice(0, 16);
  on('GET', '/api/me/sessions', true, ({ user, token }) => {
    notApi(user);
    const mine = sha256(token || '');
    return { sessions: db.prepare('SELECT * FROM sessions WHERE user_id = ? AND expires_at > ? ORDER BY COALESCE(last_seen, 0) DESC').all(user.id, Date.now())
      .map(s => ({ id: sid(s.token_hash), ip: s.ip || '', ua: s.ua || '', via: s.via || 'password', created_at: s.created_at, last_seen: s.last_seen ? new Date(s.last_seen).toISOString() : s.created_at, current: s.token_hash === mine, company: s.company_id ? getCompany(s.company_id)?.name || '' : '' })) };
  });
  on('DELETE', '/api/me/sessions/:id', true, ({ user, params, token }) => {
    notApi(user);
    const rows = db.prepare('SELECT token_hash FROM sessions WHERE user_id = ?').all(user.id).filter(r => sid(r.token_hash) === params.id);
    if (!rows.length) throw new HttpError(404, 'Sesi tidak ditemukan');
    if (rows[0].token_hash === sha256(token || '')) throw bad('Gunakan tombol Keluar untuk sesi ini');
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(rows[0].token_hash);
    audit(user, 'session', 'users', user.id, 'Mengeluarkan satu perangkat');
    return { ok: true };
  });
  on('POST', '/api/me/sessions/logout-others', true, ({ user, token }) => {
    notApi(user);
    const n = db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?').run(user.id, sha256(token || '')).changes;
    audit(user, 'session', 'users', user.id, `Mengeluarkan ${n} perangkat lain`);
    return { ok: true, count: n };
  });
  /* Admin: paksa keluar semua sesi seorang pengguna */
  on('DELETE', '/api/users/:id/sessions', true, ({ user, params }) => {
    needRole(user, 'admin'); notApi(user);
    const u = db.prepare('SELECT * FROM users WHERE id = ?').get(params.id);
    const acc = u && db.prepare('SELECT 1 FROM company_access WHERE user_id = ? AND company_id = ?').get(u.id, user.company_id);
    if (!u || (u.company_id !== user.company_id && !acc)) throw new HttpError(404, 'Pengguna tidak ditemukan');
    const n = u.company_id === user.company_id ? db.prepare('DELETE FROM sessions WHERE user_id = ?').run(u.id).changes : db.prepare('DELETE FROM sessions WHERE user_id = ? AND company_id = ?').run(u.id, user.company_id).changes;
    audit(user, 'session', 'users', u.id, `Mengeluarkan ${u.name} dari ${n} perangkat`);
    return { ok: true, count: n };
  });

  /* ---------- Pembatasan IP ---------- */
  on('GET', '/api/security', true, ({ user, req }) => { needRole(user, 'admin'); notApi(user); return { ...security(user.company_id), yourIp: clientIp(req), trustProxy }; });
  on('PUT', '/api/security', true, ({ user, body, req }) => {
    needRole(user, 'admin'); notApi(user);
    const list = (Array.isArray(body.ipAllow) ? body.ipAllow : String(body.ipAllow || '').split(/[\s,;]+/)).map(s => String(s).trim()).filter(Boolean);
    if (list.length > 100) throw bad('Maksimal 100 entri');
    const badOne = list.find(s => !parseCidr(s)); if (badOne) throw bad(`Format IP/CIDR tidak valid: ${badOne}`);
    const ip = clientIp(req);
    if (list.length && !ipAllowed(ip, list)) throw bad(`Alamat IP Anda saat ini (${ip}) tidak termasuk daftar — tambahkan agar Anda tidak terkunci.`);
    kvSet(user.company_id, 'security', { ...security(user.company_id), ipAllow: list });
    audit(user, 'security', null, null, list.length ? `Membatasi akses ke ${list.length} alamat IP/rentang` : 'Menghapus pembatasan IP');
    return { ok: true, ipAllow: list };
  });

  /* ---------- Akses akuntan (satu login, banyak klien) ---------- */
  const ROLE_OK = ['admin', 'standard', 'viewer'];
  on('POST', '/api/accountants/invite', true, ({ user, body }) => {
    needRole(user, 'admin'); notApi(user);
    const role = ROLE_OK.includes(body.role) ? body.role : 'standard';
    const code = 'AK-' + crypto.randomBytes(6).toString('base64url').toUpperCase().replace(/[^A-Z0-9]/g, 'X').slice(0, 8);
    kvSet(user.company_id, 'acct_invite', { hash: sha256(code), role, exp: Date.now() + 7 * 86400000, by: user.id });
    audit(user, 'accountant', null, null, `Membuat kode undangan akuntan (${role})`);
    return { code, role, exp: Date.now() + 7 * 86400000 };
  });
  on('GET', '/api/accountants', true, ({ user }) => {
    needRole(user, 'admin'); notApi(user);
    const inv = kvGet(user.company_id, 'acct_invite');
    return { invite: inv && inv.exp > Date.now() ? { role: inv.role, exp: inv.exp } : null,
      accountants: db.prepare('SELECT a.role, a.created_at, u.id, u.name, u.email, u.company_id FROM company_access a JOIN users u ON u.id = a.user_id WHERE a.company_id = ? ORDER BY a.created_at').all(user.company_id)
        .map(r => ({ id: r.id, name: r.name, email: r.email, role: r.role, since: r.created_at, firm: getCompany(r.company_id)?.name || '' })) };
  });
  on('PATCH', '/api/accountants/:id', true, ({ user, params, body }) => {
    needRole(user, 'admin'); notApi(user);
    if (!ROLE_OK.includes(body.role)) throw bad('Peran tidak valid');
    const n = db.prepare('UPDATE company_access SET role = ? WHERE user_id = ? AND company_id = ?').run(body.role, params.id, user.company_id).changes;
    if (!n) throw new HttpError(404, 'Akuntan tidak ditemukan');
    audit(user, 'accountant', 'users', params.id, `Mengubah peran akuntan menjadi ${body.role}`);
    return { ok: true };
  });
  on('DELETE', '/api/accountants/:id', true, ({ user, params }) => {
    if (user.id !== params.id) needRole(user, 'admin');
    notApi(user);
    const n = db.prepare('DELETE FROM company_access WHERE user_id = ? AND company_id = ?').run(params.id, user.company_id).changes;
    if (!n) throw new HttpError(404, 'Akuntan tidak ditemukan');
    db.prepare('UPDATE sessions SET company_id = NULL WHERE user_id = ? AND company_id = ?').run(params.id, user.company_id);
    audit(user, 'accountant', 'users', params.id, user.id === params.id ? 'Akuntan melepas akses klien' : 'Mencabut akses akuntan');
    return { ok: true };
  });
  on('POST', '/api/accountant/join', true, ({ user, body }) => {
    notApi(user);
    const code = String(body.code || '').trim().toUpperCase(), h = sha256(code);
    const row = db.prepare("SELECT company_id, v FROM company_kv WHERE k = 'acct_invite'").all().find(r => { const v = JSON.parse(r.v); return v.hash === h && v.exp > Date.now(); });
    if (!row) throw bad('Kode undangan tidak valid atau kedaluwarsa');
    const cid = row.company_id, inv = JSON.parse(row.v);
    if (cid === user.home_company) throw bad('Ini perusahaan Anda sendiri');
    db.prepare('INSERT INTO company_access (user_id, company_id, role, granted_by, created_at) VALUES (?,?,?,?,?) ON CONFLICT(user_id, company_id) DO UPDATE SET role = excluded.role').run(user.id, cid, inv.role, inv.by, now());
    db.prepare("DELETE FROM company_kv WHERE company_id = ? AND k = 'acct_invite'").run(cid);
    audit({ ...user, company_id: cid }, 'accountant', 'users', user.id, `${user.name} <${user.email}> bergabung sebagai akuntan (${inv.role})`);
    return { ok: true, company: { id: cid, name: getCompany(cid).name } };
  });
  const CLIENT_STATS = `(() => { const T = todayISO(), ov = DB.invoices.filter(i => invoiceBalance(i) > 0.004 && (i.dueDate || i.date) < T);
    const bills = DB.bills.filter(b => billBalance(b) > 0.004 && (b.dueDate || b.date) <= addDays(T, 7));
    const tax = typeof taxDeadlines === 'function' ? (() => { try { return taxDeadlines(T, addDays(T, 14)).filter(d => !taxDone()[d.key]).length; } catch (_) { return null; } })() : null;
    return { cash: round2(sum(DB.accounts.filter(a => a.type === 'bank'), a => acctBalance(a.id))), overdueAR: round2(sum(ov, i => invoiceBalance(i) * fx(i))), overdueCount: ov.length,
      billsDue: round2(sum(bills, b => billBalance(b) * fx(b))), review: DB.bankLines.filter(l => !l.status || l.status === 'review').length, closeDate: DB.company.closeDate || '', taxSoon: tax,
      pending: DB.bills.filter(b => b.approval && b.approval.status === 'pending').length + DB.expenseClaims.filter(c => c.status === 'submitted').length }; })()`;
  on('GET', '/api/accountant/clients', true, ({ user, query }) => {
    notApi(user);
    const home = db.prepare('SELECT company_id FROM users WHERE id = ?').get(user.id).company_id;
    const list = [{ company_id: home, role: db.prepare('SELECT role FROM users WHERE id = ?').get(user.id).role, home: true }, ...db.prepare('SELECT company_id, role, created_at FROM company_access WHERE user_id = ? ORDER BY created_at').all(user.id)];
    const withStats = query.get('stats') === '1';
    return { active: user.company_id, clients: list.filter(r => getCompany(r.company_id)).map(r => {
      const c = getCompany(r.company_id), last = db.prepare('SELECT at, user_name FROM audit WHERE company_id = ? ORDER BY id DESC LIMIT 1').get(r.company_id);
      let stats = null;
      if (withStats) { try { stats = RV.runExpr(exportData(r.company_id), CLIENT_STATS); } catch (e) { stats = { error: true }; } }
      return { id: c.id, name: c.name, role: r.role, home: !!r.home, since: r.created_at || null, lastActivity: last ? { at: last.at, by: last.user_name } : null, stats };
    }) };
  });
  on('POST', '/api/me/switch', true, ({ user, body, token, req }) => {
    notApi(user);
    const cid = String(body.companyId || ''), home = user.home_company || user.company_id;
    if (cid !== home && !db.prepare('SELECT 1 FROM company_access WHERE user_id = ? AND company_id = ?').get(user.id, cid)) throw new HttpError(403, 'Anda tidak memiliki akses ke perusahaan ini');
    checkIp(cid, clientIp(req));
    db.prepare('UPDATE sessions SET company_id = ? WHERE token_hash = ?').run(cid === home ? null : cid, sha256(token || ''));
    const u = effectiveUser(db.prepare('SELECT * FROM users WHERE id = ?').get(user.id), token, req);
    audit(u, 'switch', null, null, `${user.name} membuka perusahaan ini${u.accountant ? ' sebagai akuntan' : ''}`);
    return { user: publicUser(u), company: companyOut(getCompany(u.company_id)) };
  });

  /* ---------- Login Google (OpenID Connect, alur kode otorisasi) ---------- */
  const gStates = new Map(), gTickets = new Map();
  const sweep = m => { const t = Date.now(); for (const [k, v] of m) if (v.exp < t) m.delete(k); };
  const baseUrl = req => X.publicUrl || `${req.headers['x-forwarded-proto'] && trustProxy ? req.headers['x-forwarded-proto'] : 'http'}://${req.headers.host}`;
  on('GET', '/api/auth/providers', false, () => ({ google: !!(google.id && google.secret) }));
  function finishLogin(res, u, req, via) {
    const s = A.createSession(db, u.id);
    sessionMeta(s.token, req, via);
    db.prepare('UPDATE users SET last_login = ? WHERE id = ?').run(now(), u.id);
    audit(u, 'login', null, null, via === 'google' ? 'Masuk dengan Google' : null);
    res.setHeader('Set-Cookie', A.sessionCookie(s.token, s.expires, X.cookieSecure));
  }
  async function googleRoute(req, res, url) {
    const redirect = loc => { res.writeHead(302, { Location: loc, 'Cache-Control': 'no-store' }); res.end(); };
    const fail = msg => redirect('/#/login?err=' + encodeURIComponent(msg));
    if (!google.id || !google.secret) return fail('Login Google belum dikonfigurasi di server');
    const cb = baseUrl(req) + '/auth/google/callback';
    if (url.pathname === '/auth/google') {
      sweep(gStates);
      const state = crypto.randomBytes(18).toString('base64url'), nonce = crypto.randomBytes(12).toString('base64url');
      gStates.set(state, { nonce, exp: Date.now() + 10 * 60000 });
      res.setHeader('Set-Cookie', `bk_gstate=${state}; Path=/auth/google; HttpOnly; SameSite=Lax; Max-Age=600${X.cookieSecure ? '; Secure' : ''}`);
      return redirect('https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({ client_id: google.id, redirect_uri: cb, response_type: 'code', scope: 'openid email profile', state, nonce, prompt: 'select_account' }));
    }
    const state = url.searchParams.get('state') || '', code = url.searchParams.get('code') || '';
    const st = gStates.get(state); gStates.delete(state);
    const ck = A.parseCookies(req.headers.cookie).bk_gstate;
    if (!st || st.exp < Date.now() || ck !== state) return fail('Sesi login Google kedaluwarsa, silakan ulangi');
    if (!code) return fail('Login Google dibatalkan');
    let claims;
    try {
      const r = await fetchImpl('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ code, client_id: google.id, client_secret: google.secret, redirect_uri: cb, grant_type: 'authorization_code' }).toString() });
      const j = await r.json();
      if (!r.ok || !j.id_token) throw new Error(j.error_description || j.error || 'token');
      /* id_token diterima langsung dari Google melalui TLS (OIDC Core 3.1.3.7) — klaim tetap diverifikasi */
      claims = JSON.parse(unb64u(String(j.id_token).split('.')[1]).toString());
    } catch (e) { return fail('Gagal memverifikasi login Google'); }
    if (claims.aud !== google.id || !['accounts.google.com', 'https://accounts.google.com'].includes(claims.iss) || !(claims.exp * 1000 > Date.now()) || claims.nonce !== st.nonce) return fail('Token Google tidak valid');
    if (!claims.email || claims.email_verified === false || claims.email_verified === 'false') return fail('Email Google belum terverifikasi');
    let u = db.prepare('SELECT * FROM users WHERE google_sub = ?').get(String(claims.sub)) || db.prepare('SELECT * FROM users WHERE email = ?').get(String(claims.email));
    if (!u) return fail(`Akun ${claims.email} belum terdaftar. Minta admin perusahaan menambahkan Anda sebagai pengguna terlebih dahulu.`);
    if (u.google_sub && u.google_sub !== String(claims.sub)) return fail('Akun Google ini tidak cocok dengan pengguna yang terdaftar');
    if (!u.active) return fail('Akun Anda dinonaktifkan. Hubungi admin perusahaan.');
    if (!u.google_sub) db.prepare('UPDATE users SET google_sub = ? WHERE id = ?').run(String(claims.sub), u.id);
    try { checkIp(u.company_id, clientIp(req)); } catch (e) { return fail(e.message); }
    res.setHeader('Set-Cookie', 'bk_gstate=; Path=/auth/google; Max-Age=0');
    if (u.totp_enabled) {
      sweep(gTickets);
      const t = crypto.randomBytes(18).toString('base64url'); gTickets.set(t, { uid: u.id, exp: Date.now() + 5 * 60000 });
      return redirect('/#/login?gticket=' + t);
    }
    finishLogin(res, u, req, 'google');
    return redirect('/#/');
  }
  on('POST', '/api/auth/google/totp', false, ({ body, res, req }) => {
    const t = gTickets.get(String(body.ticket || ''));
    if (!t || t.exp < Date.now()) throw new HttpError(401, 'Sesi login Google kedaluwarsa, silakan ulangi');
    const u = db.prepare('SELECT * FROM users WHERE id = ?').get(t.uid);
    t.tries = (t.tries || 0) + 1; if (t.tries > 5) { gTickets.delete(String(body.ticket)); throw new HttpError(429, 'Terlalu banyak percobaan'); }
    if (!u || !u.active) throw new HttpError(403, 'Akun tidak aktif');
    if (!A.verifyTotp(u.totp_secret, body.totp) && !(X.useBackupCode && X.useBackupCode(u, body.totp))) throw new HttpError(401, 'Kode verifikasi salah atau kedaluwarsa', { totpRequired: true });
    gTickets.delete(String(body.ticket));
    finishLogin(res, u, req, 'google');
    return { user: publicUser(u), company: companyOut(getCompany(u.company_id)) };
  });
  on('POST', '/api/me/google/unlink', true, ({ user }) => { notApi(user); db.prepare('UPDATE users SET google_sub = NULL WHERE id = ?').run(user.id); audit(user, 'google', 'users', user.id, 'Memutus tautan akun Google'); return { ok: true }; });

  /* ---------- Notifikasi push ---------- */
  function vapid() { let v = skvGet('vapid'); if (!v) { v = newVapid(); skvSet('vapid', v); } return v; }
  on('GET', '/api/push/config', true, ({ user }) => ({ publicKey: vapid().publicKey, topics: TOPICS, subs: db.prepare('SELECT id, topics, ua, created_at, last_ok FROM push_subs WHERE user_id = ?').all(user.id).map(s => ({ ...s, topics: JSON.parse(s.topics) })) }));
  on('POST', '/api/push/subscribe', true, ({ user, body, req }) => {
    notApi(user);
    const s = body.subscription || {}, topics = (Array.isArray(body.topics) ? body.topics : TOPICS).filter(t => TOPICS.includes(t));
    let ep; try { ep = new URL(String(s.endpoint || '')); } catch (_) { throw bad('Langganan push tidak valid'); }
    if (ep.protocol !== 'https:' || !s.keys || unb64u(s.keys.p256dh).length !== 65 || unb64u(s.keys.auth).length < 16) throw bad('Langganan push tidak valid');
    const id = A.newId();
    db.prepare('INSERT INTO push_subs (id, user_id, endpoint, keys, topics, ua, created_at) VALUES (?,?,?,?,?,?,?) ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, keys = excluded.keys, topics = excluded.topics, ua = excluded.ua, fails = 0')
      .run(id, user.id, ep.href, JSON.stringify({ p256dh: s.keys.p256dh, auth: s.keys.auth }), JSON.stringify(topics), String(req.headers['user-agent'] || '').slice(0, 200), now());
    return { ok: true };
  });
  on('POST', '/api/push/unsubscribe', true, ({ user, body }) => { db.prepare('DELETE FROM push_subs WHERE user_id = ? AND (endpoint = ? OR id = ?)').run(user.id, String(body.endpoint || ''), String(body.id || '')); return { ok: true }; });
  async function sendPush(sub, msg) {
    const v = vapid(), keys = JSON.parse(sub.keys);
    const r = await fetchImpl(sub.endpoint, { method: 'POST', headers: { Authorization: vapidAuth(v, sub.endpoint, pushSubject), TTL: '86400', 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', Urgency: msg.urgent ? 'high' : 'normal' }, body: encryptPush({ keys }, JSON.stringify(msg)) });
    if (r.status === 404 || r.status === 410) db.prepare('DELETE FROM push_subs WHERE id = ?').run(sub.id);
    else if (!r.ok) db.prepare('UPDATE push_subs SET fails = fails + 1 WHERE id = ?').run(sub.id);
    else db.prepare('UPDATE push_subs SET last_ok = ?, fails = 0 WHERE id = ?').run(now(), sub.id);
    return r.status;
  }
  /* Kirim ke pengguna perusahaan (dan akuntan berakses) yang berlangganan topik; roles membatasi penerima */
  function notify(cid, topic, msg, { roles = null, exceptUser = null } = {}) {
    const company = getCompany(cid); if (!company) return Promise.resolve(0);
    const users = [...db.prepare('SELECT id, role FROM users WHERE company_id = ? AND active = 1').all(cid), ...db.prepare('SELECT u.id, a.role FROM company_access a JOIN users u ON u.id = a.user_id WHERE a.company_id = ? AND u.active = 1').all(cid)]
      .filter(u => u.id !== exceptUser && (!roles || roles.includes(u.role)));
    if (!users.length) return Promise.resolve(0);
    const subs = db.prepare(`SELECT * FROM push_subs WHERE user_id IN (${users.map(() => '?').join(',')}) AND fails < 20`).all(...users.map(u => u.id)).filter(s => JSON.parse(s.topics).includes(topic));
    return Promise.all(subs.map(s => sendPush(s, { ...msg, title: msg.title, company: company.name, cid, tag: msg.tag || topic }).catch(() => 0))).then(r => r.length);
  }
  on('POST', '/api/push/test', true, async ({ user }) => {
    notApi(user);
    const subs = db.prepare('SELECT * FROM push_subs WHERE user_id = ?').all(user.id);
    if (!subs.length) throw bad('Perangkat ini belum berlangganan notifikasi');
    const res = await Promise.all(subs.map(s => sendPush(s, { title: 'BukuKas', body: 'Notifikasi push berfungsi 👍', url: '/#/profile', tag: 'test' }).catch(() => 0)));
    return { sent: res.filter(x => x >= 200 && x < 300).length, total: subs.length };
  });
  const money = v => 'Rp ' + Math.round(Number(v) || 0).toLocaleString('id-ID');
  /* Peristiwa dari penyimpanan data → notifikasi */
  function onChanges(cid, changes) {
    for (const c of changes || []) {
      const d = c.data || {}, p = c.prev || {}, ex = { exceptUser: c.by };
      if (c.action === 'delete') continue;
      if (c.coll === 'bills' && d.approval?.status === 'pending' && p.approval?.status !== 'pending') notify(cid, 'approvals', { title: 'Tagihan menunggu persetujuan', body: `${d.number || ''} ${d.memo || ''}`.trim(), url: '/#/bills' }, ex);
      if (c.coll === 'expenseClaims' && d.status === 'submitted' && p.status !== 'submitted') notify(cid, 'approvals', { title: 'Klaim biaya diajukan', body: `${d.number || ''}`.trim(), url: '/#/claims' }, { ...ex, roles: ['admin'] });
      if (c.coll === 'requisitions' && d.status === 'submitted' && p.status !== 'submitted') notify(cid, 'approvals', { title: 'Permintaan pembelian menunggu persetujuan', body: `${d.number || ''} · ${d.requester || ''}`, url: '/#/requisitions' }, ex);
      if (c.coll === 'leaves' && d.status === 'pending' && p.status !== 'pending') notify(cid, 'approvals', { title: 'Pengajuan cuti', body: d.note || '', url: '/#/leaves' }, { ...ex, roles: ['admin'] });
      if (c.coll === 'payments' && c.action === 'create') notify(cid, 'payments', { title: 'Pembayaran diterima', body: `${money(d.amount)} ${d.memo || ''}`.trim(), url: '/#/sales' }, ex);
    }
  }

  /* ---------- Kotak masuk dokumen (email masuk) ---------- */
  const inboxCfg = cid => { let c = kvGet(cid, 'inbox_cfg'); if (!c) { c = { token: crypto.randomBytes(12).toString('base64url').toLowerCase().replace(/[^a-z0-9]/g, 'x') }; kvSet(cid, 'inbox_cfg', c); } return c; };
  const inboxOut = (req, c) => ({ address: inboundDomain ? `dok-${c.token}@${inboundDomain}` : '', webhook: `${baseUrl(req)}/inbound/email/${c.token}`, domain: inboundDomain });
  on('GET', '/api/inbox/config', true, ({ user, req }) => { needRole(user, 'admin', 'standard'); notApi(user); return inboxOut(req, inboxCfg(user.company_id)); });
  on('POST', '/api/inbox/rotate', true, ({ user, req }) => {
    needRole(user, 'admin'); notApi(user);
    const c = { token: crypto.randomBytes(12).toString('base64url').toLowerCase().replace(/[^a-z0-9]/g, 'x') }; kvSet(user.company_id, 'inbox_cfg', c);
    audit(user, 'inbox', null, null, 'Mengganti alamat kotak masuk dokumen');
    return inboxOut(req, c);
  });
  on('GET', '/api/inbox', true, ({ user }) => ({ items: kvGet(user.company_id, 'doc_inbox') || [] }));
  on('PATCH', '/api/inbox/:id', true, ({ user, params, body }) => {
    needRole(user, 'admin', 'standard');
    const list = kvGet(user.company_id, 'doc_inbox') || [], it = list.find(x => x.id === params.id);
    if (!it) throw new HttpError(404, 'Dokumen tidak ditemukan');
    if (['new', 'done', 'ignored'].includes(body.status)) it.status = body.status;
    if (body.ref !== undefined) it.ref = body.ref ? { type: String(body.ref.type || ''), id: String(body.ref.id || ''), number: String(body.ref.number || '') } : null;
    it.by = user.name; it.updated = now();
    kvSet(user.company_id, 'doc_inbox', list);
    return { item: it };
  });
  const OK_MIME = /^(application\/pdf|image\/(png|jpe?g|webp|heic|heif|gif)|text\/(csv|plain)|application\/(xml|vnd\.ms-excel|vnd\.openxmlformats-officedocument\.spreadsheetml\.sheet))$/i;
  function addInbox(cid, mail) {
    const files = [];
    for (const a of (mail.attachments || []).slice(0, 10)) {
      const buf = Buffer.from(String(a.content || ''), 'base64');
      const mime = String(a.contentType || '').split(';')[0].trim().toLowerCase();
      if (!buf.length || buf.length > 10 * 1024 * 1024 || !OK_MIME.test(mime)) continue;
      const id = A.newId(), name = String(a.filename || 'lampiran').replace(/[\r\n"\\/]/g, '_').slice(0, 200);
      db.prepare('INSERT INTO files (id, company_id, name, mime, size, data, created_at, created_by) VALUES (?,?,?,?,?,?,?,?)').run(id, cid, name, mime, buf.length, buf, now(), 'email');
      files.push({ id, name, mime, size: buf.length });
    }
    const item = { id: A.newId(), at: now(), from: String(mail.from || '').slice(0, 200), subject: String(mail.subject || '(tanpa subjek)').slice(0, 300), text: String(mail.text || '').replace(/\s+/g, ' ').trim().slice(0, 1000), files, status: 'new' };
    const list = kvGet(cid, 'doc_inbox') || []; list.unshift(item); kvSet(cid, 'doc_inbox', list.slice(0, 300));
    db.prepare('UPDATE companies SET rev = rev + 1 WHERE id = ?').run(cid);
    notify(cid, 'inbox', { title: 'Dokumen baru di kotak masuk', body: `${item.subject} · ${files.length} lampiran`, url: '/#/doc-inbox' }, { roles: ['admin', 'standard'] }).catch(() => {});
    return item;
  }
  /* Normalisasi format webhook umum: JSON generik, Postmark, Cloudflare/Mailgun-style */
  function normalizeMail(j) {
    const atts = j.attachments || j.Attachments || [];
    return {
      from: j.from?.address || j.from || j.From || j.sender || '', subject: j.subject || j.Subject || '', text: j.text || j.TextBody || j['body-plain'] || j.plain || '',
      attachments: atts.map(a => ({ filename: a.filename || a.Name || a.name, contentType: a.contentType || a.ContentType || a.content_type || a.type, content: a.content || a.Content || a.data })),
    };
  }
  async function inboundRoute(req, res, token) {
    const send = (s, o) => { res.writeHead(s, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (req.method !== 'POST') return send(405, { error: 'POST saja' });
    const row = db.prepare("SELECT company_id, v FROM company_kv WHERE k = 'inbox_cfg'").all().find(r => JSON.parse(r.v).token === token);
    if (!row || !/^[a-z0-9]{8,}$/.test(token)) { req.resume(); return send(404, { error: 'Alamat tidak dikenal' }); }
    if (!String(req.headers['content-type'] || '').startsWith('application/json')) { req.resume(); return send(415, { error: 'Kirim sebagai application/json' }); }
    const chunks = []; let size = 0;
    for await (const c of req) { size += c.length; if (size > 40 * 1024 * 1024) return send(413, { error: 'Terlalu besar' }); chunks.push(c); }
    let j; try { j = JSON.parse(Buffer.concat(chunks).toString()); } catch (_) { return send(400, { error: 'JSON tidak valid' }); }
    const item = addInbox(row.company_id, normalizeMail(j));
    return send(200, { ok: true, id: item.id, files: item.files.length });
  }

  /* ---------- Feed data untuk Excel / Google Sheets / Power BI ---------- */
  on('GET', '/api/feeds', true, ({ user, req }) => { needRole(user, 'admin'); notApi(user); return { base: baseUrl(req) + '/feed/', feeds: (kvGet(user.company_id, 'feeds') || []).map(({ hash, ...f }) => f) }; });
  on('POST', '/api/feeds', true, ({ user, body, req }) => {
    needRole(user, 'admin'); notApi(user);
    const name = String(body.name || '').trim().slice(0, 80) || 'Feed';
    const token = 'bkf_' + crypto.randomBytes(18).toString('base64url');
    const list = kvGet(user.company_id, 'feeds') || [];
    if (list.length >= 20) throw bad('Maksimal 20 feed');
    const f = { id: A.newId(), name, hash: sha256(token), prefix: token.slice(0, 8), created: now(), lastUsed: null, uses: 0 };
    list.push(f); kvSet(user.company_id, 'feeds', list);
    audit(user, 'feed', null, null, `Membuat feed data "${name}"`);
    return { token, url: baseUrl(req) + '/feed/' + token + '/', feed: { ...f, hash: undefined } };
  });
  on('DELETE', '/api/feeds/:id', true, ({ user, params }) => {
    needRole(user, 'admin'); notApi(user);
    const list = (kvGet(user.company_id, 'feeds') || []).filter(f => f.id !== params.id); kvSet(user.company_id, 'feeds', list);
    audit(user, 'feed', null, null, 'Mencabut feed data');
    return { ok: true };
  });
  const FEED_EXPR = {
    transactions: `allTxns().map(t => ({ type: t.type, type_label: (TXN_TYPES[t.type] || {}).label || t.type, number: t.num || '', date: t.date, due: t.due || '', party: t.party || '', currency: t.cur || HOME_CUR, total: t.total, balance: t.balance || 0, status: t.status ? t.status.label : '', memo: t.memo || '', project: t.proj ? className(t.proj) : '', location: t.loc ? className(t.loc) : '' }))`,
    ledger: `ledger().map(x => { const a = getAcct(x.acct) || {}; return { date: x.date, account_code: a.code || '', account: a.name || '', account_type: a.type || '', debit: round2(x.dr), credit: round2(x.cr), amount: round2(x.dr - x.cr), type: x.type, number: x.num || '', name: x.name || '', memo: x.memo || '', project: x.proj ? className(x.proj) : '', location: x.loc ? className(x.loc) : '' }; })`,
    sales_lines: `[...DB.invoices.map(d => ['invoice', d]), ...DB.salesReceipts.map(d => ['salesReceipt', d]), ...DB.creditMemos.map(d => ['creditMemo', d])].flatMap(([t, d]) => (d.lines || []).map(l => ({ type: t, number: d.number, date: d.date, customer: partyName('customer', d.customerId), item: l.itemId ? (getItem(l.itemId) || {}).name || '' : '', sku: l.itemId ? (getItem(l.itemId) || {}).sku || '' : '', description: l.desc || '', qty: num(l.qty) * (t === 'creditMemo' ? -1 : 1), unit: l.uom || '', rate: num(l.rate), amount: round2(lineAmount(l) * fx(d) * (t === 'creditMemo' ? -1 : 1)), project: d.projectId ? className(d.projectId) : '' })))`,
    purchase_lines: `[...DB.bills.map(d => ['bill', d]), ...DB.expenses.map(d => ['expense', d]), ...DB.vendorCredits.map(d => ['vendorCredit', d])].flatMap(([t, d]) => (d.lines || []).map(l => ({ type: t, number: d.number || '', date: d.date, vendor: partyName(d.payeeType || 'vendor', d.vendorId || d.payeeId), item: l.itemId ? (getItem(l.itemId) || {}).name || '' : '', account: l.acct ? acctName(l.acct) : '', description: l.desc || '', qty: num(l.qty || 1), rate: num(l.rate), amount: round2(lineAmount(l) * fx(d) * (t === 'vendorCredit' ? -1 : 1)), project: d.projectId ? className(d.projectId) : '' })))`,
    trial_balance: `DB.accounts.map(a => ({ code: a.code || '', account: a.name, type: a.type, balance: round2(acctBalance(a.id, null, a_asOf())) })).filter(x => Math.abs(x.balance) > 0.004)`,
  };
  const FEED_HELP = ['transactions', 'ledger', 'sales_lines', 'purchase_lines', 'trial_balance', ...FEED_COLLS, 'report/<kunci>'];
  async function feedRoute(req, res, url) {
    const send = (s, body, type) => { res.writeHead(s, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Access-Control-Allow-Origin': '*' }); res.end(body); };
    const err = (s, m) => send(s, JSON.stringify({ error: m }), 'application/json; charset=utf-8');
    if (req.method !== 'GET' && req.method !== 'HEAD') return err(405, 'GET saja');
    const m = url.pathname.match(/^\/feed\/(bkf_[\w-]{20,})\/?(.*)$/); if (!m) return err(404, 'Feed tidak ditemukan');
    const h = sha256(m[1]);
    const row = db.prepare("SELECT company_id, v FROM company_kv WHERE k = 'feeds'").all().find(r => JSON.parse(r.v).some(f => f.hash === h));
    if (!row) return err(404, 'Feed tidak ditemukan atau sudah dicabut');
    const cid = row.company_id;
    try { checkIp(cid, clientIp(req)); } catch (e) { return err(403, e.message); }
    const list = JSON.parse(row.v), f = list.find(x => x.hash === h); f.lastUsed = now(); f.uses = (f.uses || 0) + 1; kvSet(cid, 'feeds', list);
    let name = decodeURIComponent(m[2] || ''), fmt = 'csv';
    const ext = name.match(/\.(csv|json)$/i); if (ext) { fmt = ext[1].toLowerCase(); name = name.slice(0, -ext[0].length); }
    if (url.searchParams.get('format') === 'json') fmt = 'json';
    if (!name) return send(200, JSON.stringify({ company: getCompany(cid).name, tables: FEED_HELP, formats: ['csv', 'json'], params: { p: 'this_month|last_month|this_year|…', from: 'YYYY-MM-DD', to: 'YYYY-MM-DD', asOf: 'YYYY-MM-DD' } }, null, 2), 'application/json; charset=utf-8');
    const data = exportData(cid);
    let rows;
    const asOf = /^\d{4}-\d{2}-\d{2}$/.test(url.searchParams.get('asOf') || '') ? url.searchParams.get('asOf') : null;
    try {
      if (name.startsWith('report/')) {
        const key = name.slice(7); if (!/^\w{1,40}$/.test(key)) return err(400, 'Kunci laporan tidak valid');
        const r = RV.runReport(data, key, { p: url.searchParams.get('p') || (url.searchParams.get('from') || url.searchParams.get('to') ? 'custom' : undefined), from: url.searchParams.get('from') || undefined, to: url.searchParams.get('to') || undefined, asOf: asOf || undefined });
        if (!r.csv) return err(404, 'Laporan ini tidak memiliki versi tabel');
        if (fmt === 'csv') return send(200, '﻿' + r.csv, 'text/csv; charset=utf-8');
        const [head, ...lines] = r.csv.split(/\r?\n/).filter(Boolean).map(parseCsvLine);
        rows = lines.map(l => Object.fromEntries(head.map((k, i) => [k, l[i] !== undefined && l[i] !== '' && !isNaN(+l[i]) ? +l[i] : l[i]])));
      } else if (FEED_EXPR[name]) {
        rows = RV.runExpr(data, FEED_EXPR[name].replace('a_asOf()', asOf ? JSON.stringify(asOf) : 'todayISO()'));
        const from = url.searchParams.get('from'), to = url.searchParams.get('to');
        if (from || to) rows = rows.filter(r => !r.date || ((!from || r.date >= from) && (!to || r.date <= to)));
      } else if (FEED_COLLS.includes(name)) rows = (data[name] || []).map(flat);
      else return err(404, 'Tabel tidak dikenal. Pilihan: ' + FEED_HELP.join(', '));
    } catch (e) { console.error(e); return err(500, 'Gagal menyiapkan data'); }
    if (fmt === 'json') return send(200, JSON.stringify(rows), 'application/json; charset=utf-8');
    return send(200, '﻿' + toCSV(rows), 'text/csv; charset=utf-8');
  }
  function parseCsvLine(line) { const out = []; let cur = '', q = false; for (let i = 0; i < line.length; i++) { const ch = line[i]; if (q) { if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; } else if (ch === '"') q = true; else if (ch === ',') { out.push(cur); cur = ''; } else cur += ch; } out.push(cur); return out; }

  /* Rute non-/api: /auth/google, /inbound/email/:token, /feed/... */
  async function handleRaw(req, res, url) {
    if (url.pathname === '/auth/google' || url.pathname === '/auth/google/callback') { if (req.method !== 'GET') { res.writeHead(405); res.end(); return true; } await googleRoute(req, res, url); return true; }
    const ib = url.pathname.match(/^\/inbound\/email\/([^/]+)$/);
    if (ib) { await inboundRoute(req, res, decodeURIComponent(ib[1])); return true; }
    if (url.pathname.startsWith('/feed/')) { await feedRoute(req, res, url); return true; }
    return false;
  }
  return { clientIp, checkIp, effectiveUser, sessionMeta, onChanges, notify, handleRaw, addInbox };
}

module.exports = { init, ipAllowed, parseCidr, encryptPush, decryptPush, vapidAuth, newVapid, toCSV, normIp };
