'use strict';
/* =========================================================
   Batch AS — Ruang data investor (virtual data room)
   Tautan rahasia /dr/:token untuk calon investor/kreditur/auditor due diligence:
   laporan terpilih (dihitung saat dibuka dari buku besar terkini), lampiran,
   persetujuan kerahasiaan (NDA), masa berlaku, pencabutan, dan log akses.
   ========================================================= */
const crypto = require('node:crypto');
const sha256 = s => crypto.createHash('sha256').update(String(s)).digest('hex');
const KEY = 'datarooms';
const MAX_VIEWS = 300;

function init(X) {
  const { db, on, A, HttpError, bad, audit, kvGet, kvSet, needRole, now, exportData, RV, R, getCompany, EXT, publicUrl } = X;
  const notApi = u => { if (u.apiKey) throw new HttpError(403, 'Tidak tersedia untuk API key'); };
  const clean = r => { const { hash, ...x } = r; return x; };
  const iso = v => /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : '';
  function sanitize(b, prev = {}) {
    const files = Array.isArray(b.files) ? b.files : prev.files || [];
    const ids = files.map(f => String(f.id || '')).filter(Boolean);
    const known = ids.length ? new Set(db.prepare(`SELECT id FROM files WHERE id IN (${ids.map(() => '?').join(',')})`).all(...ids).map(r => r.id)) : new Set();
    return {
      name: String(b.name ?? prev.name ?? '').trim().slice(0, 120) || 'Ruang data',
      investor: String(b.investor ?? prev.investor ?? '').trim().slice(0, 120),
      email: String(b.email ?? prev.email ?? '').trim().slice(0, 160),
      note: String(b.note ?? prev.note ?? '').slice(0, 2000),
      expires: iso(b.expires ?? prev.expires),
      from: iso(b.from ?? prev.from), to: iso(b.to ?? prev.to), asOf: iso(b.asOf ?? prev.asOf),
      reports: (Array.isArray(b.reports) ? b.reports : prev.reports || []).map(String).filter(k => /^\w{1,40}$/.test(k)).slice(0, 40),
      files: files.filter(f => known.has(String(f.id))).map(f => ({ id: String(f.id), name: String(f.name || 'Dokumen').slice(0, 200), folder: String(f.folder || '').slice(0, 60) })).slice(0, 100),
      nda: b.nda !== undefined ? !!b.nda : prev.nda !== false,
      download: b.download !== undefined ? !!b.download : !!prev.download,
      revoked: b.revoked !== undefined ? !!b.revoked : !!prev.revoked,
    };
  }
  on('GET', '/api/datarooms', true, ({ user }) => { needRole(user, 'admin'); notApi(user); return { base: publicUrl || '', rooms: (kvGet(user.company_id, KEY) || []).map(clean) }; });
  on('POST', '/api/datarooms', true, ({ user, body }) => {
    needRole(user, 'admin'); notApi(user);
    const list = kvGet(user.company_id, KEY) || [];
    if (list.length >= 50) throw bad('Maksimal 50 ruang data');
    const token = 'bkr_' + crypto.randomBytes(20).toString('base64url');
    const r = { id: A.newId(), ...sanitize(body || {}), hash: sha256(token), prefix: token.slice(0, 9), created: now(), createdBy: user.name || user.email || '', views: [], ndas: [] };
    list.push(r); kvSet(user.company_id, KEY, list);
    audit(user, 'dataroom', null, null, `Membuat ruang data "${r.name}"${r.investor ? ' untuk ' + r.investor : ''}`);
    return { token, path: '/dr/' + token, room: clean(r), base: publicUrl || '' };
  });
  on('PUT', '/api/datarooms/:id', true, ({ user, params, body }) => {
    needRole(user, 'admin'); notApi(user);
    const list = kvGet(user.company_id, KEY) || [], i = list.findIndex(r => r.id === params.id);
    if (i < 0) throw new HttpError(404, 'Ruang data tidak ditemukan');
    const was = list[i].revoked;
    list[i] = { ...list[i], ...sanitize(body || {}, list[i]), updated: now() }; kvSet(user.company_id, KEY, list);
    audit(user, 'dataroom', null, null, `${!was && list[i].revoked ? 'Mencabut' : 'Mengubah'} ruang data "${list[i].name}"`);
    return { room: clean(list[i]) };
  });
  on('DELETE', '/api/datarooms/:id', true, ({ user, params }) => {
    needRole(user, 'admin'); notApi(user);
    const list = kvGet(user.company_id, KEY) || [], r = list.find(x => x.id === params.id);
    kvSet(user.company_id, KEY, list.filter(x => x.id !== params.id));
    if (r) audit(user, 'dataroom', null, null, `Menghapus ruang data "${r.name}"`);
    return { ok: true };
  });

  /* ---------- Halaman publik ---------- */
  const send = (res, status, html) => {
    res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:; form-action 'self'" });
    res.end(html);
  };
  const shell = (title, body, mark = '') => `<!DOCTYPE html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${R.esc(title)}</title>
<style>body{margin:0;background:#f4f6f5;font-family:system-ui,-apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#1d2a24}.wrap{max-width:980px;margin:0 auto;padding:24px 16px}
.card{background:#fff;border:1px solid #e3e8e5;border-radius:12px;padding:22px;margin-bottom:16px;position:relative}.co{font-size:20px;font-weight:700;color:#0e7a4f}.muted{color:#5f6d66;font-size:14px}h1{font-size:22px;margin:4px 0}h2{font-size:17px;margin:0 0 12px}
a{color:#0e7a4f}.btn{display:inline-block;padding:10px 16px;border-radius:8px;border:1px solid #0e7a4f;background:#0e7a4f;color:#fff;font-size:15px;cursor:pointer;text-decoration:none}input{padding:9px;border:1px solid #c9d3ce;border-radius:6px;font-size:15px}
ul.l{list-style:none;padding:0;margin:0}ul.l li{padding:10px 0;border-bottom:1px solid #eef1ef;display:flex;justify-content:space-between;gap:12px}.err{background:#fde3e1;color:#a12a1f;padding:12px 14px;border-radius:8px}
.rp table{width:100%;border-collapse:collapse;font-size:13px}.rp th,.rp td{padding:6px 8px;border-bottom:1px solid #eef1ef;text-align:left;vertical-align:top}.rp .num,.rp td.num,.rp th.num{text-align:right;white-space:nowrap}.rp tr.section td{font-weight:700;padding-top:14px}.rp tr.sub td,.rp tr.total td{font-weight:700;border-top:1px solid #c9d3ce}
.wm{position:fixed;inset:0;pointer-events:none;display:flex;align-items:center;justify-content:center;font-size:44px;font-weight:700;color:rgba(14,122,79,.07);transform:rotate(-24deg);white-space:nowrap;z-index:9}
@media print{.wm{color:rgba(0,0,0,.08)}}</style></head><body>${mark ? `<div class="wm">${R.esc(mark)}</div>` : ''}<div class="wrap">${body}</div></body></html>`;
  function load(token) {
    if (!/^bkr_[\w-]{20,}$/.test(token)) return null;
    const h = sha256(token);
    for (const row of db.prepare('SELECT company_id, v FROM company_kv WHERE k = ?').all(KEY)) {
      const list = JSON.parse(row.v || '[]'), r = list.find(x => x.hash === h);
      if (r) return { cid: row.company_id, list, r };
    }
    return null;
  }
  const today = () => new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
  function log(x, req, item) {
    const ip = EXT && EXT.clientIp ? EXT.clientIp(req) : '';
    x.r.views = [...(x.r.views || []), { at: now(), ip, ua: String(req.headers['user-agent'] || '').slice(0, 160), item }].slice(-MAX_VIEWS);
    x.r.lastView = now(); kvSet(x.cid, KEY, x.list);
  }
  const head = (x, sub) => `<div class="card"><div class="co">${R.esc(getCompany(x.cid)?.name || '')}</div><h1>${R.esc(x.r.name)}</h1><div class="muted">${sub || ''}${x.r.investor ? ` · disiapkan untuk ${R.esc(x.r.investor)}` : ''}${x.r.expires ? ` · berlaku s.d. ${R.dateLong(x.r.expires)}` : ''}</div></div>`;
  const mark = x => `RAHASIA · ${x.r.investor || x.r.name}`;
  const ndaForm = (x, base, msg) => head(x, 'Persetujuan kerahasiaan') + `<div class="card">${msg ? `<div class="err">${R.esc(msg)}</div><br>` : ''}<p>Informasi dalam ruang data ini bersifat rahasia dan hanya untuk keperluan evaluasi investasi/pembiayaan. Anda setuju tidak menyebarkan, menggandakan, atau menggunakan informasi ini untuk tujuan lain, dan mengembalikan atau memusnahkannya bila diminta.</p>${x.r.note ? `<p class="muted">${R.esc(x.r.note)}</p>` : ''}
    <form method="post" action="${base}"><p><label>Nama lengkap &amp; lembaga<br><input name="name" required maxlength="120" style="width:100%"></label></p><p><label><input type="checkbox" name="agree" value="1" required> Saya telah membaca dan menyetujui ketentuan kerahasiaan di atas.</label></p><button class="btn">Setuju &amp; buka ruang data</button></form></div>`;
  async function handleRaw(req, res, url) {
    const m = url.pathname.match(/^\/dr\/([^/]+)(?:\/(r|f)\/([^/]+))?\/?$/);
    if (!m) return false;
    const token = decodeURIComponent(m[1]), x = load(token), base = '/dr/' + encodeURIComponent(token);
    if (!['GET', 'HEAD', 'POST'].includes(req.method)) { res.writeHead(405); res.end(); return true; }
    if (!x) { send(res, 404, shell('Tidak ditemukan', '<div class="card"><h2>Ruang data tidak ditemukan</h2><p class="muted">Tautan salah atau sudah dihapus.</p></div>')); return true; }
    if (x.r.revoked || (x.r.expires && x.r.expires < today())) { send(res, 410, shell('Tidak tersedia', head(x, '') + '<div class="card"><h2>Akses telah berakhir</h2><p class="muted">Hubungi perusahaan bila Anda masih memerlukan akses.</p></div>')); return true; }
    try { EXT && EXT.checkIp && x.r.ipLock && EXT.checkIp(x.cid, EXT.clientIp(req)); } catch (e) { send(res, 403, shell('Ditolak', `<div class="card err">${R.esc(e.message)}</div>`)); return true; }
    if (req.method === 'POST') {
      let raw = ''; for await (const c of req) { raw += c; if (raw.length > 8000) break; }
      const f = new URLSearchParams(raw), name = String(f.get('name') || '').trim().slice(0, 120);
      if (!name || f.get('agree') !== '1') { send(res, 400, shell('Persetujuan', ndaForm(x, base, 'Isi nama dan centang persetujuan.'))); return true; }
      x.r.ndas = [...(x.r.ndas || []), { name, at: now(), ip: EXT && EXT.clientIp ? EXT.clientIp(req) : '' }].slice(-100); log(x, req, 'nda:' + name);
      res.writeHead(303, { Location: base }); res.end(); return true;
    }
    if (x.r.nda && !(x.r.ndas || []).length) { send(res, 200, shell('Persetujuan kerahasiaan', ndaForm(x, base))); return true; }
    const data = () => exportData(x.cid), params = x.r.from || x.r.to ? { p: 'custom', from: x.r.from || '1900-01-01', to: x.r.to || today() } : {};
    if (m[2] === 'r') {
      const key = decodeURIComponent(m[3]);
      if (!x.r.reports.includes(key)) { send(res, 404, shell('Tidak ditemukan', '<div class="card err">Laporan tidak termasuk dalam ruang data ini.</div>')); return true; }
      let r; try { r = RV.runReport(data(), key, params); } catch (e) { console.error(e); send(res, 500, shell('Gagal', '<div class="card err">Laporan gagal disiapkan.</div>')); return true; }
      log(x, req, 'report:' + key);
      send(res, 200, shell(r.title, head(x, R.esc(r.title) + (r.sub ? ' · ' + R.esc(r.sub) : '')) + `<div class="card rp">${String(r.html).replace(/<a\b[^>]*>([\s\S]*?)<\/a>/g, '$1').replace(/<button\b[\s\S]*?<\/button>/g, '')}</div><p class="muted"><a href="${base}">← Kembali ke daftar</a> · Dihitung dari buku besar per ${R.esc(new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' }))} WIB</p>`, mark(x)));
      return true;
    }
    if (m[2] === 'f') {
      const fid = decodeURIComponent(m[3]), ent = x.r.files.find(f => f.id === fid);
      const f = ent && db.prepare('SELECT * FROM files WHERE id = ? AND company_id = ?').get(fid, x.cid);
      if (!f) { send(res, 404, shell('Tidak ditemukan', '<div class="card err">Dokumen tidak tersedia.</div>')); return true; }
      log(x, req, 'file:' + ent.name);
      const inline = !x.r.download && /^(image\/(png|jpe?g|gif|webp)|application\/pdf|text\/plain)$/.test(f.mime);
      res.writeHead(200, { 'Content-Type': inline ? f.mime : 'application/octet-stream', 'Content-Length': f.size, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
        'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${f.name.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '')}"; filename*=UTF-8''${encodeURIComponent(f.name)}`,
        'Content-Security-Policy': "sandbox; default-src 'none'; img-src 'self'; style-src 'unsafe-inline'" });
      res.end(req.method === 'HEAD' ? undefined : Buffer.from(f.data)); return true;
    }
    log(x, req, 'index');
    let titles = {}; try { titles = RV.runExpr(data(), 'Object.fromEntries(Object.entries(REPORT_META).map(([k, v]) => [k, v.title]))'); } catch (e) { /* judul opsional */ }
    const folders = [...new Set(x.r.files.map(f => f.folder || 'Dokumen'))];
    const body = head(x, 'Ruang data') + (x.r.note ? `<div class="card"><p>${R.esc(x.r.note).replace(/\n/g, '<br>')}</p></div>` : '') +
      (x.r.reports.length ? `<div class="card"><h2>Laporan keuangan</h2><p class="muted">${x.r.from || x.r.to ? `Periode ${x.r.from ? R.dateLong(x.r.from) : '…'} – ${x.r.to ? R.dateLong(x.r.to) : '…'}` : 'Periode berjalan'}${x.r.asOf ? ` · posisi per ${R.dateLong(x.r.asOf)}` : ''}</p><ul class="l">${x.r.reports.map(k => `<li><a href="${base}/r/${encodeURIComponent(k)}">${R.esc(titles[k] || k)}</a></li>`).join('')}</ul></div>` : '') +
      folders.map(fd => `<div class="card"><h2>${R.esc(fd)}</h2><ul class="l">${x.r.files.filter(f => (f.folder || 'Dokumen') === fd).map(f => `<li><a href="${base}/f/${encodeURIComponent(f.id)}">${R.esc(f.name)}</a><span class="muted">${x.r.download ? 'unduh' : 'lihat'}</span></li>`).join('')}</ul></div>`).join('') +
      '<p class="muted">Setiap akses dicatat. Jangan meneruskan tautan ini.</p>';
    send(res, 200, shell(x.r.name, body, mark(x)));
    return true;
  }
  return { handleRaw };
}
module.exports = { init };
