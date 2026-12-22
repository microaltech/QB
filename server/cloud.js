'use strict';
/* =========================================================
   Batch Y (server): cadangan terenkripsi ke penyimpanan cloud
   (S3-kompatibel: AWS S3, Cloudflare R2, Wasabi, MinIO, dll.,
   atau Google Drive) dengan jadwal, retensi, dan pemulihan.
   Berkas dienkripsi AES-256-GCM dengan kunci dari frasa sandi
   (scrypt) sebelum meninggalkan server.
   ========================================================= */
const crypto = require('node:crypto');
const zlib = require('node:zlib');

const MAGIC = Buffer.from('BKENC1');
const SCRYPT = { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
function encrypt(buf, pass) {
  const salt = crypto.randomBytes(16), iv = crypto.randomBytes(12), key = crypto.scryptSync(String(pass), salt, 32, SCRYPT);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv), body = Buffer.concat([c.update(zlib.gzipSync(buf)), c.final()]);
  return Buffer.concat([MAGIC, salt, iv, c.getAuthTag(), body]);
}
function decrypt(buf, pass) {
  if (!Buffer.isBuffer(buf) || buf.length < 50 || !buf.subarray(0, 6).equals(MAGIC)) throw new Error('Berkas bukan cadangan BukuKas terenkripsi');
  const salt = buf.subarray(6, 22), iv = buf.subarray(22, 34), tag = buf.subarray(34, 50), key = crypto.scryptSync(String(pass), salt, 32, SCRYPT);
  const d = crypto.createDecipheriv('aes-256-gcm', key, iv); d.setAuthTag(tag);
  try { return zlib.gunzipSync(Buffer.concat([d.update(buf.subarray(50)), d.final()])); } catch (_) { throw new Error('Frasa sandi salah atau berkas rusak'); }
}

/* ---------- AWS Signature V4 (S3) ---------- */
const sha256 = x => crypto.createHash('sha256').update(x).digest('hex');
const hmac = (k, x) => crypto.createHmac('sha256', k).update(x).digest();
const enc3986 = s => encodeURIComponent(s).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
function sigv4({ method, url, region, accessKeyId, secretAccessKey, body = '', headers = {}, service = 's3', amzDate }) {
  const u = new URL(url);
  amzDate = amzDate || new Date().toISOString().replace(/[:-]|\.\d{3}/g, '');
  const date = amzDate.slice(0, 8), payload = sha256(body);
  const h = { host: u.host, 'x-amz-content-sha256': payload, 'x-amz-date': amzDate };
  for (const [k, v] of Object.entries(headers)) h[k.toLowerCase()] = v;
  const keys = Object.keys(h).sort(), signed = keys.join(';');
  const cq = [...u.searchParams].sort((a, b) => (a[0] === b[0] ? (a[1] < b[1] ? -1 : 1) : a[0] < b[0] ? -1 : 1)).map(([k, v]) => `${enc3986(k)}=${enc3986(v)}`).join('&');
  const cpath = u.pathname.split('/').map(s => enc3986(decodeURIComponent(s))).join('/');
  const creq = [method, cpath, cq, keys.map(k => `${k}:${String(h[k]).trim()}\n`).join(''), signed, payload].join('\n');
  const scope = `${date}/${region}/${service}/aws4_request`;
  const sts = ['AWS4-HMAC-SHA256', amzDate, scope, sha256(creq)].join('\n');
  const kSign = hmac(hmac(hmac(hmac('AWS4' + secretAccessKey, date), region), service), 'aws4_request');
  const sig = crypto.createHmac('sha256', kSign).update(sts).digest('hex');
  const out = { ...h, authorization: `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${signed}, Signature=${sig}` };
  delete out.host;
  return { headers: out, signature: sig };
}
function s3Provider(cfg, fetchImpl) {
  const region = cfg.region || 'us-east-1', endpoint = String(cfg.endpoint || `https://s3.${region}.amazonaws.com`).replace(/\/+$/, ''), bucket = cfg.bucket, prefix = String(cfg.prefix || '').replace(/^\/+/, '');
  if (!/^https:\/\//.test(endpoint) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(endpoint)) throw new Error('Endpoint S3 harus https');
  if (!bucket || !cfg.accessKeyId || !cfg.secretAccessKey) throw new Error('Lengkapi bucket dan kunci akses S3');
  const objUrl = name => `${endpoint}/${enc3986(bucket)}/${(prefix + name).split('/').map(enc3986).join('/')}`;
  const call = async (method, url, body, headers = {}) => {
    const { headers: h } = sigv4({ method, url, region, accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey, body: body || '', headers });
    const r = await fetchImpl(url, { method, headers: h, body: body || undefined });
    if (!r.ok && r.status !== 204) { const t = await r.text().catch(() => ''); throw new Error(`S3 ${r.status}: ${(t.match(/<Message>([^<]+)/) || [])[1] || t.slice(0, 120)}`); }
    return r;
  };
  return {
    async put(name, buf) { await call('PUT', objUrl(name), buf, { 'content-type': 'application/octet-stream' }); },
    async list() {
      const u = `${endpoint}/${enc3986(bucket)}?list-type=2&prefix=${enc3986(prefix + 'bukukas-')}`;
      const xml = await (await call('GET', u)).text();
      return [...xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)].map(m => { const g = k => (m[1].match(new RegExp(`<${k}>([^<]*)</${k}>`)) || [])[1] || ''; const key = g('Key'); return { id: key, name: key.slice(prefix.length), size: +g('Size'), at: g('LastModified') }; }).filter(f => f.name.endsWith('.bkenc'));
    },
    async get(f) { return Buffer.from(await (await call('GET', objUrl(f.name))).arrayBuffer()); },
    async del(f) { await call('DELETE', objUrl(f.name)); },
  };
}
/* ---------- Google Drive (cakupan drive.file: hanya berkas buatan aplikasi) ---------- */
function gdriveProvider(cfg, fetchImpl, google, saveTokens) {
  if (!cfg.refreshToken) throw new Error('Google Drive belum dihubungkan');
  let token = cfg.accessToken && cfg.expiresAt > Date.now() + 60000 ? cfg.accessToken : null;
  const auth = async () => {
    if (token) return token;
    const r = await fetchImpl('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: google.id, client_secret: google.secret, refresh_token: cfg.refreshToken, grant_type: 'refresh_token' }).toString() });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.access_token) throw new Error('Gagal memperbarui akses Google Drive: ' + (j.error_description || j.error || r.status));
    token = j.access_token; saveTokens({ accessToken: token, expiresAt: Date.now() + (j.expires_in || 3600) * 1000 });
    return token;
  };
  const api = async (url, opt = {}) => {
    const r = await fetchImpl(url, { ...opt, headers: { ...(opt.headers || {}), Authorization: 'Bearer ' + await auth() } });
    if (!r.ok && r.status !== 204) { const t = await r.text().catch(() => ''); throw new Error(`Google Drive ${r.status}: ${t.slice(0, 160)}`); }
    return r;
  };
  const D = 'https://www.googleapis.com/drive/v3/files';
  let folder = cfg.folderId || null;
  const ensureFolder = async () => {
    if (folder) return folder;
    const q = encodeURIComponent("mimeType='application/vnd.google-apps.folder' and name='BukuKas Backup' and trashed=false");
    const found = (await (await api(`${D}?q=${q}&fields=files(id)`)).json()).files || [];
    folder = found[0]?.id || (await (await api(D, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'BukuKas Backup', mimeType: 'application/vnd.google-apps.folder' }) })).json()).id;
    saveTokens({ folderId: folder });
    return folder;
  };
  return {
    async put(name, buf) {
      const parent = await ensureFolder(), b = 'bk' + crypto.randomBytes(8).toString('hex');
      const body = Buffer.concat([Buffer.from(`--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name, parents: [parent] })}\r\n--${b}\r\nContent-Type: application/octet-stream\r\n\r\n`), buf, Buffer.from(`\r\n--${b}--`)]);
      await api('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart', { method: 'POST', headers: { 'Content-Type': `multipart/related; boundary=${b}` }, body });
    },
    async list() {
      const parent = await ensureFolder(), q = encodeURIComponent(`'${parent}' in parents and trashed=false and name contains 'bukukas-'`);
      const j = await (await api(`${D}?q=${q}&fields=files(id,name,size,createdTime)&pageSize=200`)).json();
      return (j.files || []).map(f => ({ id: f.id, name: f.name, size: +f.size || 0, at: f.createdTime })).filter(f => f.name.endsWith('.bkenc'));
    },
    async get(f) { return Buffer.from(await (await api(`${D}/${encodeURIComponent(f.id)}?alt=media`)).arrayBuffer()); },
    async del(f) { await api(`${D}/${encodeURIComponent(f.id)}`, { method: 'DELETE' }); },
  };
}

function init(X) {
  const { db, on, needRole, bad, HttpError, now, audit, kvGet, kvSet, getCompany, exportData, importData, createSnapshot, companyOut, publicUrl, tx } = X;
  const fetchImpl = X.fetch || globalThis.fetch;
  const google = { id: X.googleClientId ?? process.env.GOOGLE_CLIENT_ID ?? '', secret: X.googleClientSecret ?? process.env.GOOGLE_CLIENT_SECRET ?? '' };
  db.exec(`CREATE TABLE IF NOT EXISTS cloud_backup_log (id INTEGER PRIMARY KEY AUTOINCREMENT, company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      at TEXT NOT NULL, provider TEXT, action TEXT, name TEXT, size INTEGER, status TEXT, error TEXT, by_name TEXT);
    CREATE INDEX IF NOT EXISTS cloud_backup_log_company ON cloud_backup_log(company_id, id);`);
  const cfgOf = cid => kvGet(cid, 'cloudBackup') || {};
  const setCfg = (cid, patch) => kvSet(cid, 'cloudBackup', { ...cfgOf(cid), ...patch });
  const log = (cid, o) => db.prepare('INSERT INTO cloud_backup_log (company_id, at, provider, action, name, size, status, error, by_name) VALUES (?,?,?,?,?,?,?,?,?)').run(cid, now(), o.provider || '', o.action, o.name || '', o.size || 0, o.status, o.error ? String(o.error).slice(0, 300) : null, o.by || null);
  const provider = (cid, cfg = cfgOf(cid)) => {
    if (cfg.provider === 's3') return s3Provider(cfg.s3 || {}, fetchImpl);
    if (cfg.provider === 'gdrive') return gdriveProvider(cfg.gdrive || {}, fetchImpl, google, patch => setCfg(cid, { gdrive: { ...(cfgOf(cid).gdrive || {}), ...patch } }));
    throw new Error('Penyimpanan cloud belum diatur');
  };
  const slug = s => String(s || 'perusahaan').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'perusahaan';
  async function runBackup(cid, by = 'Sistem') {
    const cfg = cfgOf(cid);
    if (!cfg.passphrase) throw new Error('Frasa sandi enkripsi belum diatur');
    const P = provider(cid, cfg), data = exportData(cid), co = getCompany(cid);
    const name = `bukukas-${slug(co.name)}-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 23)}.bkenc`;
    const buf = encrypt(Buffer.from(JSON.stringify({ ...data, exportedAt: now(), companyId: cid }), 'utf8'), cfg.passphrase);
    try {
      await P.put(name, buf);
      setCfg(cid, { lastOk: now(), lastError: null });
      log(cid, { provider: cfg.provider, action: 'backup', name, size: buf.length, status: 'ok', by });
    } catch (e) { setCfg(cid, { lastError: e.message, lastFail: now() }); log(cid, { provider: cfg.provider, action: 'backup', name, status: 'error', error: e.message, by }); throw e; }
    let removed = 0;
    const keep = Math.max(1, Math.min(365, +cfg.keep || 30));
    try { const files = (await P.list()).sort((a, b) => b.name.localeCompare(a.name)); for (const f of files.slice(keep)) { await P.del(f); removed++; } } catch (e) { log(cid, { provider: cfg.provider, action: 'retention', status: 'error', error: e.message, by }); }
    return { name, size: buf.length, removed };
  }
  async function runScheduled() {
    const cids = db.prepare("SELECT company_id FROM company_kv WHERE k = 'cloudBackup'").all().map(r => r.company_id);
    for (const cid of cids) {
      const c = cfgOf(cid); if (!c.enabled || !c.provider || !c.passphrase) continue;
      const every = c.schedule === 'weekly' ? 7 * 86400000 : 86400000, last = Date.parse(c.lastOk || 0) || 0, lastFail = Date.parse(c.lastFail || 0) || 0;
      if (Date.now() - last < every - 600000 || Date.now() - lastFail < 3 * 3600000) continue;
      try { await runBackup(cid); } catch (e) { console.error('cloud backup', cid, e.message); }
    }
  }
  const pub = c => ({ provider: c.provider || '', enabled: !!c.enabled, schedule: c.schedule || 'daily', keep: +c.keep || 30, hasPassphrase: !!c.passphrase, passHint: c.passHint || '', lastOk: c.lastOk || null, lastError: c.lastError || null,
    s3: c.s3 ? { endpoint: c.s3.endpoint || '', region: c.s3.region || '', bucket: c.s3.bucket || '', prefix: c.s3.prefix || '', accessKeyId: c.s3.accessKeyId || '', hasSecret: !!c.s3.secretAccessKey } : null,
    gdrive: { connected: !!c.gdrive?.refreshToken, email: c.gdrive?.email || '', available: !!(google.id && google.secret) } });
  on('GET', '/api/cloud-backup', true, ({ user }) => {
    needRole(user, 'admin');
    return { config: pub(cfgOf(user.company_id)), log: db.prepare('SELECT at, provider, action, name, size, status, error, by_name FROM cloud_backup_log WHERE company_id = ? ORDER BY id DESC LIMIT 30').all(user.company_id) };
  });
  on('PUT', '/api/cloud-backup', true, ({ user, body }) => {
    needRole(user, 'admin');
    const cid = user.company_id, prev = cfgOf(cid), next = { ...prev };
    if (body.provider !== undefined) { if (!['', 's3', 'gdrive'].includes(body.provider)) throw bad('Penyedia tidak dikenal'); next.provider = body.provider; }
    if (body.enabled !== undefined) next.enabled = !!body.enabled;
    if (body.schedule !== undefined) next.schedule = body.schedule === 'weekly' ? 'weekly' : 'daily';
    if (body.keep !== undefined) next.keep = Math.max(1, Math.min(365, +body.keep || 30));
    if (body.passphrase) {
      if (String(body.passphrase).length < 12) throw bad('Frasa sandi minimal 12 karakter');
      if (prev.passphrase && prev.passphrase !== body.passphrase && !body.confirmChange) throw bad('Mengganti frasa sandi: cadangan lama tetap memakai frasa sandi lama. Centang konfirmasi untuk melanjutkan.');
      next.passphrase = String(body.passphrase); next.passHint = String(body.passHint || '').slice(0, 80);
    }
    if (body.s3) {
      const s = body.s3, ps = prev.s3 || {};
      next.s3 = { endpoint: String(s.endpoint || '').trim(), region: String(s.region || '').trim() || 'us-east-1', bucket: String(s.bucket || '').trim(), prefix: String(s.prefix || '').trim(), accessKeyId: String(s.accessKeyId || '').trim(), secretAccessKey: s.secretAccessKey ? String(s.secretAccessKey) : ps.secretAccessKey || '' };
      if (next.s3.endpoint && !/^https:\/\//.test(next.s3.endpoint) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(next.s3.endpoint)) throw bad('Endpoint harus diawali https://');
    }
    if (next.enabled && !next.passphrase) throw bad('Atur frasa sandi enkripsi sebelum mengaktifkan');
    kvSet(cid, 'cloudBackup', next);
    audit(user, 'cloud_backup', null, null, `Pengaturan cadangan cloud: ${next.provider || '—'}, ${next.enabled ? 'aktif' : 'nonaktif'}`);
    return { config: pub(next) };
  });
  on('POST', '/api/cloud-backup/run', true, async ({ user }) => {
    needRole(user, 'admin');
    try { const r = await runBackup(user.company_id, user.name); audit(user, 'cloud_backup', null, null, 'Cadangan cloud: ' + r.name); return r; } catch (e) { throw bad(e.message); }
  });
  on('GET', '/api/cloud-backup/files', true, async ({ user }) => {
    needRole(user, 'admin');
    try { return { files: (await provider(user.company_id).list()).sort((a, b) => b.name.localeCompare(a.name)).map(({ id, ...f }) => ({ ...f, ref: id })) }; } catch (e) { throw bad(e.message); }
  });
  on('POST', '/api/cloud-backup/restore', true, async ({ user, body }) => {
    needRole(user, 'admin');
    const cid = user.company_id, P = provider(cid), name = String(body.name || '');
    const f = (await P.list()).find(x => x.name === name); if (!f) throw new HttpError(404, 'Berkas cadangan tidak ditemukan di cloud');
    let data;
    try { data = JSON.parse(decrypt(await P.get(f), String(body.passphrase || '')).toString('utf8')); } catch (e) { log(cid, { provider: cfgOf(cid).provider, action: 'restore', name, status: 'error', error: e.message, by: user.name }); throw bad(e.message); }
    if (!Array.isArray(data.accounts)) throw bad('Isi cadangan tidak dikenal');
    if (data.companyId && data.companyId !== cid && !body.otherCompany) throw bad('Cadangan ini berasal dari perusahaan lain. Centang konfirmasi untuk tetap memulihkan.');
    const collections = Object.fromEntries(X.COLLECTIONS.map(k => [k, data[k] || []]));
    tx(() => {
      createSnapshot(cid, user.name, 'pre_restore', `Otomatis sebelum memulihkan cadangan cloud ${name}`);
      importData(user, data.company, collections, `Memulihkan cadangan cloud ${name}`);
    });
    log(cid, { provider: cfgOf(cid).provider, action: 'restore', name, size: f.size, status: 'ok', by: user.name });
    return { company: companyOut(getCompany(cid)) };
  });
  on('POST', '/api/cloud-backup/decrypt-check', true, async ({ user, body }) => {
    needRole(user, 'admin');
    const P = provider(user.company_id), f = (await P.list()).find(x => x.name === String(body.name || '')); if (!f) throw new HttpError(404, 'Berkas tidak ditemukan');
    try { const d = JSON.parse(decrypt(await P.get(f), String(body.passphrase || '')).toString('utf8')); return { ok: true, company: d.company?.name || '', exportedAt: d.exportedAt || '', records: X.COLLECTIONS.reduce((a, k) => a + (d[k] || []).length, 0) }; } catch (e) { throw bad(e.message); }
  });
  /* ---------- Hubungkan Google Drive (OAuth, cakupan drive.file) ---------- */
  const states = new Map();
  const base = req => publicUrl || `${req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http'}://${req.headers.host}`;
  on('POST', '/api/cloud-backup/gdrive/start', true, ({ user }) => {
    needRole(user, 'admin');
    if (!google.id || !google.secret) throw bad('GOOGLE_CLIENT_ID dan GOOGLE_CLIENT_SECRET belum diatur di server');
    for (const [k, v] of states) if (v.exp < Date.now()) states.delete(k);
    const state = crypto.randomBytes(18).toString('base64url');
    states.set(state, { cid: user.company_id, uid: user.id, name: user.name, exp: Date.now() + 10 * 60000 });
    return { state, path: '/cloud/gdrive?state=' + state };
  });
  async function handleRaw(req, res, url) {
    if (!url.pathname.startsWith('/cloud/gdrive')) return false;
    const go = loc => { res.writeHead(302, { Location: loc, 'Cache-Control': 'no-store' }); res.end(); return true; };
    const back = (ok, msg) => go('/#/cloud-backup?' + new URLSearchParams(ok ? { ok: msg } : { err: msg }));
    const cb = base(req) + '/cloud/gdrive/callback';
    if (url.pathname === '/cloud/gdrive') {
      const state = url.searchParams.get('state') || '', st = states.get(state); if (!st) return back(false, 'Sesi kedaluwarsa, ulangi');
      return go('https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({ client_id: google.id, redirect_uri: cb, response_type: 'code', scope: 'https://www.googleapis.com/auth/drive.file email', access_type: 'offline', prompt: 'consent', state }));
    }
    if (url.pathname !== '/cloud/gdrive/callback') return false;
    const state = url.searchParams.get('state') || '', st = states.get(state); states.delete(state);
    if (!st || st.exp < Date.now()) return back(false, 'Sesi kedaluwarsa, ulangi');
    const code = url.searchParams.get('code'); if (!code) return back(false, 'Akses Google Drive dibatalkan');
    try {
      const r = await fetchImpl('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ code, client_id: google.id, client_secret: google.secret, redirect_uri: cb, grant_type: 'authorization_code' }).toString() });
      const j = await r.json();
      if (!r.ok || !j.refresh_token) return back(false, 'Google tidak memberikan token akses offline');
      let email = '';
      try { email = JSON.parse(Buffer.from(String(j.id_token || '').split('.')[1] || '', 'base64url').toString()).email || ''; } catch (_) {}
      setCfg(st.cid, { provider: 'gdrive', gdrive: { refreshToken: j.refresh_token, accessToken: j.access_token, expiresAt: Date.now() + (j.expires_in || 3600) * 1000, email } });
      log(st.cid, { provider: 'gdrive', action: 'connect', status: 'ok', name: email, by: st.name });
      return back(true, 'Google Drive terhubung');
    } catch (e) { return back(false, 'Gagal menghubungkan Google Drive'); }
  }
  on('POST', '/api/cloud-backup/gdrive/disconnect', true, ({ user }) => { needRole(user, 'admin'); const c = cfgOf(user.company_id); setCfg(user.company_id, { gdrive: null, provider: c.provider === 'gdrive' ? '' : c.provider, enabled: c.provider === 'gdrive' ? false : c.enabled }); return { ok: true }; });
  return { runScheduled, runBackup, handleRaw };
}
module.exports = { init, encrypt, decrypt, sigv4, s3Provider };
