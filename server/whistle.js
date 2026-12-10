'use strict';
/* =========================================================
   Batch AY — Saluran pelaporan pelanggaran (whistleblowing system)
   Tautan publik /wb/:token: formulir laporan anonim (tanpa login, IP tidak disimpan),
   nomor tiket + PIN untuk memantau status dan berkomunikasi dua arah dengan tim penanganan.
   Laporan disimpan terpisah dari data pembukuan (company_kv) dan hanya dapat dibuka admin
   atau pengguna yang ditunjuk sebagai penangan; setiap pembukaan & perubahan tercatat.
   ========================================================= */
const crypto = require('node:crypto');
const sha256 = s => crypto.createHash('sha256').update(String(s)).digest('hex');
const CFG = 'whistle_cfg', CASES = 'whistle_cases';
const CATS = { fraud: 'Kecurangan / penggelapan', bribe: 'Suap / gratifikasi', conflict: 'Benturan kepentingan', harass: 'Pelecehan / perundungan', safety: 'Keselamatan kerja', data: 'Kebocoran data / privasi', policy: 'Pelanggaran kebijakan perusahaan', other: 'Lainnya' };
const STATUS = { new: 'Diterima', review: 'Ditelaah', invest: 'Investigasi', closed_sub: 'Selesai — terbukti', closed_unsub: 'Selesai — tidak terbukti', closed_other: 'Ditutup' };

function init(X) {
  const { db, on, HttpError, bad, audit, kvGet, kvSet, now, R, getCompany, A } = X;
  const cfgOf = cid => ({ enabled: false, intro: '', handlers: [], ...(kvGet(cid, CFG) || {}) });
  const notApi = u => { if (u.apiKey) throw new HttpError(403, 'Tidak tersedia untuk API key'); };
  const canHandle = (u, c) => u.role === 'admin' || (c.handlers || []).includes(u.id);
  const need = (u, cid) => { notApi(u); const c = cfgOf(cid); if (!canHandle(u, c)) throw new HttpError(403, 'Hanya penangan laporan yang dapat membuka saluran pelaporan'); return c; };
  const pubCfg = c => { const { hash, ...x } = c; return x; };
  const pubCase = k => { const { pinHash, salt, ...x } = k; return x; };
  const casesOf = cid => kvGet(cid, CASES) || [];
  const who = u => u.name || u.email || u.id;

  on('GET', '/api/whistle', true, ({ user }) => {
    const c = need(user, user.company_id), L = casesOf(user.company_id);
    return { cfg: pubCfg(c), cats: CATS, status: STATUS, admin: user.role === 'admin', cases: L.map(k => { const { pinHash, salt, messages, access, notes, history, ...x } = k; return { ...x, msgs: (messages || []).length, unread: (messages || []).filter(m => m.from === 'reporter' && !m.read).length }; }) };
  });
  on('GET', '/api/whistle/:id', true, ({ user, params }) => {
    need(user, user.company_id);
    const L = casesOf(user.company_id), k = L.find(x => x.id === params.id); if (!k) throw new HttpError(404, 'Laporan tidak ditemukan');
    k.access = [...(k.access || []), { by: who(user), at: now() }].slice(-200);
    for (const m of k.messages || []) if (m.from === 'reporter') m.read = true;
    kvSet(user.company_id, CASES, L);
    return { case: pubCase(k) };
  });
  on('PUT', '/api/whistle/:id', true, ({ user, params, body }) => {
    need(user, user.company_id); const b = body || {};
    const L = casesOf(user.company_id), k = L.find(x => x.id === params.id); if (!k) throw new HttpError(404, 'Laporan tidak ditemukan');
    const log = [];
    if (b.status !== undefined) { if (!STATUS[b.status]) throw bad('Status tidak dikenal'); if (b.status !== k.status) { log.push(`status ${STATUS[k.status]} → ${STATUS[b.status]}`); k.status = b.status; if (b.status.startsWith('closed')) k.closedAt = now(); } }
    if (b.assignee !== undefined) { k.assignee = String(b.assignee).slice(0, 120); log.push('penangan: ' + (k.assignee || '—')); }
    if (b.severity !== undefined) { if (!['low', 'med', 'high'].includes(b.severity)) throw bad('Tingkat tidak dikenal'); k.severity = b.severity; log.push('tingkat: ' + b.severity); }
    if (b.note) { k.notes = [...(k.notes || []), { by: who(user), at: now(), text: String(b.note).slice(0, 4000) }]; log.push('catatan internal'); }
    if (b.reply) { k.messages = [...(k.messages || []), { from: 'team', at: now(), text: String(b.reply).slice(0, 4000) }]; log.push('balasan ke pelapor'); }
    if (b.outcome !== undefined) k.outcome = String(b.outcome).slice(0, 4000);
    k.history = [...(k.history || []), ...log.map(t => ({ by: who(user), at: now(), text: t }))].slice(-300);
    k.updated = now(); kvSet(user.company_id, CASES, L);
    audit(user, 'whistle', null, null, `Laporan ${k.ticket}: ${log.join('; ') || 'diubah'}`);
    return { case: pubCase(k) };
  });
  on('PUT', '/api/whistle-config', true, ({ user, body }) => {
    notApi(user); if (user.role !== 'admin') throw new HttpError(403, 'Hanya admin');
    const c = cfgOf(user.company_id), b = body || {}; let token = null;
    if (b.enabled !== undefined) c.enabled = !!b.enabled;
    if (b.intro !== undefined) c.intro = String(b.intro).slice(0, 3000);
    if (Array.isArray(b.handlers)) c.handlers = b.handlers.map(String).slice(0, 20);
    if (b.rotate || (c.enabled && !c.hash)) { token = 'bkw_' + crypto.randomBytes(18).toString('base64url'); c.hash = sha256(token); c.prefix = token.slice(0, 8); c.rotated = now(); }
    kvSet(user.company_id, CFG, c);
    audit(user, 'whistle', null, null, `Pengaturan saluran pelaporan${token ? ' (tautan baru)' : ''}`);
    return { cfg: pubCfg(c), token, path: token ? '/wb/' + token : null };
  });

  /* ---------- Halaman publik ---------- */
  const hits = new Map(); // batas laju per IP (hanya di memori, tidak disimpan)
  const limited = (req, max) => { const ip = sha256(String(req.socket?.remoteAddress || '') + String(req.headers['x-forwarded-for'] || '')).slice(0, 16), t = Date.now(), h = (hits.get(ip) || []).filter(x => t - x < 3600e3); h.push(t); hits.set(ip, h); if (hits.size > 5000) hits.clear(); return h.length > max; };
  const send = (res, status, html) => {
    res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'" });
    res.end(html);
  };
  const shell = (co, title, body) => `<!DOCTYPE html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${R.esc(title)}</title>
<style>body{margin:0;background:#f4f6f5;font-family:system-ui,-apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#1d2a24}.wrap{max-width:720px;margin:0 auto;padding:24px 16px}.card{background:#fff;border:1px solid #e3e8e5;border-radius:12px;padding:22px;margin-bottom:16px}
.co{font-size:18px;font-weight:700;color:#0e7a4f}h1{font-size:22px;margin:4px 0}h2{font-size:17px;margin:0 0 12px}.muted{color:#5f6d66;font-size:14px}label{display:block;margin:12px 0 4px;font-weight:600;font-size:14px}input,select,textarea{width:100%;box-sizing:border-box;padding:9px;border:1px solid #c9d3ce;border-radius:6px;font-size:15px;font-family:inherit}
.btn{display:inline-block;margin-top:14px;padding:10px 16px;border-radius:8px;border:1px solid #0e7a4f;background:#0e7a4f;color:#fff;font-size:15px;cursor:pointer;text-decoration:none}a{color:#0e7a4f}.err{background:#fde3e1;color:#a12a1f;padding:12px 14px;border-radius:8px;margin-bottom:12px}
.ok{background:#e3f4ec;padding:16px;border-radius:8px}.code{font-family:ui-monospace,Consolas,monospace;font-size:22px;font-weight:700;letter-spacing:1px}.msg{border-left:3px solid #c9d3ce;padding:6px 10px;margin:8px 0;white-space:pre-wrap}.msg.team{border-color:#0e7a4f;background:#f2faf6}</style></head>
<body><div class="wrap"><div class="card"><div class="co">${R.esc(co)}</div><h1>Saluran Pelaporan Pelanggaran</h1><div class="muted">Rahasia · identitas Anda tidak diminta dan alamat IP tidak disimpan</div></div>${body}</div></body></html>`;
  function load(token) {
    if (!/^bkw_[\w-]{20,}$/.test(token)) return null;
    const h = sha256(token);
    for (const row of db.prepare('SELECT company_id, v FROM company_kv WHERE k = ?').all(CFG)) { const c = JSON.parse(row.v || '{}'); if (c.hash === h) return { cid: row.company_id, c }; }
    return null;
  }
  const form = (x, base, msg = '', v = {}) => `<div class="card">${msg ? `<div class="err">${R.esc(msg)}</div>` : ''}${x.c.intro ? `<p>${R.esc(x.c.intro).replace(/\n/g, '<br>')}</p>` : '<p>Laporkan dugaan pelanggaran yang Anda ketahui. Sertakan apa yang terjadi, siapa yang terlibat, kapan dan di mana, serta bukti yang ada. Laporan dengan itikad baik dilindungi dari tindakan pembalasan.</p>'}
    <form method="post" action="${base}"><label>Jenis pelanggaran</label><select name="cat">${Object.entries(CATS).map(([k, l]) => `<option value="${k}" ${v.cat === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
    <label>Uraian kejadian *</label><textarea name="text" rows="8" required maxlength="8000">${R.esc(v.text || '')}</textarea>
    <label>Pihak yang diduga terlibat</label><input name="who" maxlength="300" value="${R.esc(v.who || '')}"><label>Waktu & tempat kejadian</label><input name="when" maxlength="200" value="${R.esc(v.when || '')}">
    <label>Kontak (opsional — kosongkan untuk tetap anonim)</label><input name="contact" maxlength="200" value="${R.esc(v.contact || '')}">
    <label>PIN pilihan Anda (min. 6 karakter) *</label><input name="pin" type="password" required minlength="6" maxlength="64" autocomplete="new-password"><div class="muted">PIN dan nomor tiket diperlukan untuk memantau tindak lanjut. Simpan baik-baik; PIN tidak dapat dipulihkan.</div>
    <button class="btn">Kirim laporan</button></form></div>
    <div class="card"><h2>Sudah pernah melapor?</h2><form method="post" action="${base}/status"><label>Nomor tiket</label><input name="ticket" maxlength="20" required><label>PIN</label><input name="pin" type="password" required maxlength="64"><button class="btn">Lihat tindak lanjut</button></form></div>`;
  const view = (k, base, ticket, pin, msg) => `<div class="card"><h2>Tiket ${R.esc(k.ticket)}</h2><p>Status: <b>${R.esc(STATUS[k.status] || k.status)}</b> · dikirim ${R.esc(R.dateLong(k.date))}</p>${k.outcome && k.status.startsWith('closed') ? `<p><b>Hasil:</b> ${R.esc(k.outcome)}</p>` : ''}
    <h2>Komunikasi</h2><div class="msg"><b>Laporan Anda</b><br>${R.esc(k.text)}</div>${(k.messages || []).map(m => `<div class="msg ${m.from}"><b>${m.from === 'team' ? 'Tim penanganan' : 'Anda'}</b> · <span class="muted">${R.esc(new Date(m.at).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' }))}</span><br>${R.esc(m.text)}</div>`).join('')}
    ${k.status.startsWith('closed') ? '' : `${msg ? `<div class="ok">${R.esc(msg)}</div>` : ''}<form method="post" action="${base}/status"><input type="hidden" name="ticket" value="${R.esc(ticket)}"><input type="hidden" name="pin" value="${R.esc(pin)}"><label>Tambahkan informasi</label><textarea name="add" rows="4" maxlength="4000"></textarea><button class="btn">Kirim</button></form>`}</div><p class="muted"><a href="${base}">← Kembali</a></p>`;
  async function readForm(req) { let raw = ''; for await (const c of req) { raw += c; if (raw.length > 20000) break; } return new URLSearchParams(raw); }
  async function handleRaw(req, res, url) {
    const m = url.pathname.match(/^\/wb\/([^/]+)(\/status)?\/?$/);
    if (!m) return false;
    const token = decodeURIComponent(m[1]), x = load(token), base = '/wb/' + encodeURIComponent(token);
    if (!['GET', 'HEAD', 'POST'].includes(req.method)) { res.writeHead(405); res.end(); return true; }
    const co = x ? getCompany(x.cid)?.name || '' : '';
    if (!x || !x.c.enabled) { send(res, 404, shell(co, 'Tidak tersedia', '<div class="card"><h2>Saluran pelaporan tidak tersedia</h2><p class="muted">Tautan salah atau saluran sedang dinonaktifkan.</p></div>')); return true; }
    if (req.method !== 'POST') { send(res, 200, shell(co, 'Saluran pelaporan', form(x, base))); return true; }
    const f = await readForm(req);
    if (m[2]) {
      if (limited(req, 30)) { send(res, 429, shell(co, 'Terlalu banyak', '<div class="card err">Terlalu banyak percobaan. Coba lagi nanti.</div>')); return true; }
      const ticket = String(f.get('ticket') || '').trim().toUpperCase().slice(0, 20), pin = String(f.get('pin') || '').slice(0, 64);
      const L = casesOf(x.cid), k = L.find(c => c.ticket === ticket);
      const okPin = k && k.pinHash === sha256(k.salt + pin);
      if (!okPin) { send(res, 403, shell(co, 'Tidak cocok', `<div class="card"><div class="err">Nomor tiket atau PIN tidak cocok.</div><a href="${base}">← Kembali</a></div>`)); return true; }
      const add = String(f.get('add') || '').trim().slice(0, 4000); let msg = '';
      if (add && !k.status.startsWith('closed')) { k.messages = [...(k.messages || []), { from: 'reporter', at: now(), text: add }].slice(-200); k.updated = now(); kvSet(x.cid, CASES, L); msg = 'Informasi tambahan terkirim.'; }
      send(res, 200, shell(co, 'Tiket ' + k.ticket, view(k, base, ticket, pin, msg))); return true;
    }
    if (limited(req, 8)) { send(res, 429, shell(co, 'Terlalu banyak', '<div class="card err">Terlalu banyak laporan dari jaringan ini. Coba lagi dalam satu jam.</div>')); return true; }
    const v = { cat: CATS[f.get('cat')] ? f.get('cat') : 'other', text: String(f.get('text') || '').trim().slice(0, 8000), who: String(f.get('who') || '').trim().slice(0, 300), when: String(f.get('when') || '').trim().slice(0, 200), contact: String(f.get('contact') || '').trim().slice(0, 200) };
    const pin = String(f.get('pin') || '');
    if (v.text.length < 20) { send(res, 400, shell(co, 'Saluran pelaporan', form(x, base, 'Uraian kejadian terlalu singkat (min. 20 karakter).', v))); return true; }
    if (pin.length < 6) { send(res, 400, shell(co, 'Saluran pelaporan', form(x, base, 'PIN minimal 6 karakter.', v))); return true; }
    const L = casesOf(x.cid);
    if (L.length >= 5000) { send(res, 503, shell(co, 'Penuh', '<div class="card err">Saluran sedang tidak dapat menerima laporan.</div>')); return true; }
    let ticket; do { ticket = 'WB-' + crypto.randomBytes(4).toString('hex').toUpperCase(); } while (L.some(c => c.ticket === ticket));
    const salt = crypto.randomBytes(8).toString('hex'), date = new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
    L.push({ id: A.newId(), ticket, date, created: now(), status: 'new', severity: '', ...v, salt, pinHash: sha256(salt + pin), messages: [], notes: [], history: [] });
    kvSet(x.cid, CASES, L);
    send(res, 200, shell(co, 'Laporan terkirim', `<div class="card ok"><h2>Laporan Anda telah diterima</h2><p>Nomor tiket:</p><p class="code">${ticket}</p><p>Catat nomor tiket ini bersama PIN yang Anda buat. Gunakan keduanya untuk memantau tindak lanjut dan menjawab pertanyaan tim penanganan.</p></div><p class="muted"><a href="${base}">← Kembali</a></p>`));
    return true;
  }
  return { handleRaw };
}
module.exports = { init, CATS, STATUS };
