'use strict';
/* =========================================================
   Batch BF — Konfirmasi saldo pihak ketiga (audit confirmation)
   Setiap permintaan memiliki tautan publik /konf/:token (token acak, hanya hash yang disimpan).
   Pihak ketiga (pelanggan, pemasok, bank, pemberi pinjaman) melihat saldo menurut pembukuan kita per
   tanggal tertentu, lalu menyatakan setuju atau mengisi saldo menurut catatan mereka beserta penjelasan.
   Konfirmasi positif (wajib dijawab) atau negatif (jawab hanya bila tidak setuju). Disimpan di company_kv.
   ========================================================= */
const crypto = require('node:crypto');
const sha256 = s => crypto.createHash('sha256').update(String(s)).digest('hex');
const KEY = 'confirm_reqs';
const KIND = { customer: 'Piutang usaha', vendor: 'Utang usaha', bank: 'Saldo bank', loan: 'Pinjaman', other: 'Lainnya' };

function init(X) {
  const { on, HttpError, bad, audit, kvGet, kvSet, now, R, getCompany, A, needRole, db, publicUrl } = X;
  const notApi = u => { if (u.apiKey) throw new HttpError(403, 'Tidak tersedia untuk API key'); };
  const listOf = cid => kvGet(cid, KEY) || [];
  const pub = c => { const { hash, ...x } = c; return x; };
  const who = u => u.name || u.email || u.id;
  const today = () => new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
  const status = c => c.response ? (c.response.agree ? 'agreed' : 'disputed') : c.revoked ? 'revoked' : c.expires && c.expires < today() ? 'expired' : 'sent';
  const clip = (v, n) => String(v ?? '').trim().slice(0, n);
  const amt = v => { const n = Number(String(v ?? '').replace(/[^\d,.-]/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.')); return Number.isFinite(n) ? Math.round(n * 100) / 100 : NaN; };

  on('GET', '/api/confirmations', true, ({ user }) => { notApi(user); needRole(user, 'admin', 'standard', 'accountant'); return { base: publicUrl || '', kinds: KIND, list: listOf(user.company_id).map(c => ({ ...pub(c), status: status(c) })) }; });
  on('POST', '/api/confirmations', true, ({ user, body }) => {
    notApi(user); needRole(user, 'admin', 'standard', 'accountant'); const b = body || {};
    const items = (Array.isArray(b.items) ? b.items : [b]).slice(0, 200), L = listOf(user.company_id), out = [];
    if (L.length + items.length > 5000) throw bad('Terlalu banyak permintaan konfirmasi tersimpan');
    for (const it of items) {
      const party = clip(it.party, 200), asOf = clip(it.asOf, 10), balance = Number(it.balance);
      if (!party) throw bad('Nama pihak wajib diisi'); if (!/^\d{4}-\d{2}-\d{2}$/.test(asOf)) throw bad('Tanggal saldo tidak valid'); if (!Number.isFinite(balance)) throw bad('Saldo tidak valid');
      const token = 'bkc_' + crypto.randomBytes(18).toString('base64url');
      const c = { id: A.newId(), number: 'KS-' + String(L.length + 1).padStart(4, '0'), kind: KIND[it.kind] ? it.kind : 'other', partyType: clip(it.partyType, 20), partyId: clip(it.partyId, 64), party, contact: clip(it.contact, 200),
        asOf, balance: Math.round(balance * 100) / 100, currency: clip(it.currency || 'IDR', 3), detail: Array.isArray(it.detail) ? it.detail.slice(0, 100).map(d => ({ ref: clip(d.ref, 40), date: clip(d.date, 10), amount: Number(d.amount) || 0 })) : [],
        mode: it.mode === 'negative' ? 'negative' : 'positive', note: clip(it.note, 1000), expires: /^\d{4}-\d{2}-\d{2}$/.test(it.expires || '') ? it.expires : '', created: now(), by: who(user), hash: sha256(token), prefix: token.slice(0, 8), views: [], response: null, followup: [] };
      L.push(c); out.push({ ...pub(c), status: status(c), path: '/konf/' + token });
    }
    kvSet(user.company_id, KEY, L);
    audit(user, 'confirm', null, null, `Membuat ${out.length} permintaan konfirmasi saldo`);
    return { base: publicUrl || '', created: out };
  });
  on('PUT', '/api/confirmations/:id', true, ({ user, params, body }) => {
    notApi(user); needRole(user, 'admin', 'standard', 'accountant'); const b = body || {};
    const L = listOf(user.company_id), c = L.find(x => x.id === params.id); if (!c) throw new HttpError(404, 'Permintaan tidak ditemukan');
    let token = null;
    if (b.revoked !== undefined) c.revoked = !!b.revoked;
    if (b.rotate) { token = 'bkc_' + crypto.randomBytes(18).toString('base64url'); c.hash = sha256(token); c.prefix = token.slice(0, 8); c.revoked = false; }
    if (b.followup) c.followup = [...(c.followup || []), { by: who(user), at: now(), text: clip(b.followup, 2000) }].slice(-100);
    if (b.resolved !== undefined) { c.resolved = !!b.resolved; c.resolvedAt = c.resolved ? now() : ''; }
    if (b.expires !== undefined) c.expires = /^\d{4}-\d{2}-\d{2}$/.test(b.expires) ? b.expires : '';
    kvSet(user.company_id, KEY, L);
    audit(user, 'confirm', null, null, `Konfirmasi saldo ${c.number} (${c.party}) diubah`);
    return { item: { ...pub(c), status: status(c) }, path: token ? '/konf/' + token : null, base: publicUrl || '' };
  });
  on('DELETE', '/api/confirmations/:id', true, ({ user, params }) => {
    notApi(user); needRole(user, 'admin'); const L = listOf(user.company_id), i = L.findIndex(x => x.id === params.id); if (i < 0) throw new HttpError(404, 'Permintaan tidak ditemukan');
    const [c] = L.splice(i, 1); kvSet(user.company_id, KEY, L); audit(user, 'confirm', null, null, `Menghapus konfirmasi saldo ${c.number} (${c.party})`); return { ok: true };
  });

  /* ---------- Halaman publik ---------- */
  const hits = new Map();
  const limited = (req, max) => { const ip = sha256(String(req.socket?.remoteAddress || '') + String(req.headers['x-forwarded-for'] || '')).slice(0, 16), t = Date.now(), h = (hits.get(ip) || []).filter(x => t - x < 3600e3); h.push(t); hits.set(ip, h); if (hits.size > 5000) hits.clear(); return h.length > max; };
  const send = (res, code, html) => { res.writeHead(code, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'" }); res.end(html); };
  const shell = (co, title, body) => `<!DOCTYPE html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${R.esc(title)}</title>
<style>body{margin:0;background:#f4f6f5;font-family:system-ui,-apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#1d2a24}.wrap{max-width:720px;margin:0 auto;padding:24px 16px}.card{background:#fff;border:1px solid #e3e8e5;border-radius:12px;padding:22px;margin-bottom:16px}
.co{font-size:18px;font-weight:700;color:#0e7a4f}h1{font-size:22px;margin:4px 0}h2{font-size:17px;margin:0 0 12px}.muted{color:#5f6d66;font-size:14px}label{display:block;margin:12px 0 4px;font-weight:600;font-size:14px}input,textarea{width:100%;box-sizing:border-box;padding:9px;border:1px solid #c9d3ce;border-radius:8px;font:inherit}
.radio{display:flex;gap:8px;align-items:flex-start;margin:8px 0;font-weight:400}.radio input{width:auto;margin-top:3px}.btn{display:inline-block;margin-top:14px;padding:10px 16px;border-radius:8px;border:1px solid #0e7a4f;background:#0e7a4f;color:#fff;font-size:15px;cursor:pointer}
.err{background:#fde3e1;color:#a12a1f;padding:12px 14px;border-radius:8px;margin-bottom:12px}.ok{background:#e3f4ec;padding:16px;border-radius:8px}.big{font-size:26px;font-weight:700}table{width:100%;border-collapse:collapse;font-size:14px}td,th{padding:6px;border-bottom:1px solid #eee;text-align:left}.num{text-align:right}</style></head>
<body><div class="wrap"><div class="card"><div class="co">${R.esc(co)}</div><h1>Konfirmasi Saldo</h1><div class="muted">Permintaan konfirmasi untuk keperluan pemeriksaan laporan keuangan</div></div>${body}</div></body></html>`;
  function load(token) {
    if (!/^bkc_[\w-]{20,}$/.test(token)) return null;
    const h = sha256(token);
    for (const row of db.prepare('SELECT company_id, v FROM company_kv WHERE k = ?').all(KEY)) { const L = JSON.parse(row.v || '[]'), c = L.find(x => x.hash === h); if (c) return { cid: row.company_id, L, c }; }
    return null;
  }
  const info = (x, co) => `<div class="card"><p>Kepada <b>${R.esc(x.c.party)}</b>,</p><p>Menurut pembukuan <b>${R.esc(co)}</b>, saldo ${R.esc(KIND[x.c.kind].toLowerCase())} dengan Anda per <b>${R.esc(R.dateLong(x.c.asOf))}</b> adalah:</p>
    <p class="big">${R.esc(R.money(x.c.balance, x.c.currency))}</p>${x.c.kind === 'customer' ? '<p class="muted">(jumlah yang terutang oleh Anda kepada kami)</p>' : x.c.kind === 'vendor' ? '<p class="muted">(jumlah yang terutang oleh kami kepada Anda)</p>' : ''}
    ${x.c.detail.length ? `<table><thead><tr><th>Dokumen</th><th>Tanggal</th><th class="num">Jumlah</th></tr></thead><tbody>${x.c.detail.map(d => `<tr><td>${R.esc(d.ref)}</td><td>${R.esc(R.dateLong(d.date))}</td><td class="num">${R.esc(R.money(d.amount, x.c.currency))}</td></tr>`).join('')}</tbody></table>` : ''}
    ${x.c.note ? `<p>${R.esc(x.c.note)}</p>` : ''}<p class="muted">${x.c.mode === 'negative' ? 'Bila saldo tersebut sesuai dengan catatan Anda, Anda tidak perlu menjawab. Mohon beri tahu kami bila ada perbedaan.' : 'Mohon konfirmasikan apakah saldo tersebut sesuai dengan catatan Anda. Konfirmasi ini bukan permintaan pembayaran.'}</p></div>`;
  const form = (base, msg = '', v = {}) => `<div class="card">${msg ? `<div class="err">${R.esc(msg)}</div>` : ''}<form method="post" action="${base}"><h2>Jawaban Anda</h2>
    <label class="radio"><input type="radio" name="agree" value="1" ${v.agree !== '0' ? 'checked' : ''}> Saldo tersebut sesuai dengan catatan kami.</label>
    <label class="radio"><input type="radio" name="agree" value="0" ${v.agree === '0' ? 'checked' : ''}> Saldo tersebut tidak sesuai. Saldo menurut catatan kami:</label>
    <input name="theirs" inputmode="decimal" maxlength="30" value="${R.esc(v.theirs || '')}" placeholder="mis. 12.500.000">
    <label>Penjelasan perbedaan (faktur/pembayaran dalam perjalanan, retur, dll.)</label><textarea name="explain" rows="4" maxlength="3000">${R.esc(v.explain || '')}</textarea>
    <label>Nama penanda tangan *</label><input name="signer" required maxlength="120" value="${R.esc(v.signer || '')}"><label>Jabatan</label><input name="title" maxlength="120" value="${R.esc(v.title || '')}">
    <label class="radio"><input type="checkbox" name="auth" value="1" required> Saya berwenang memberikan konfirmasi ini atas nama pihak yang dituju.</label>
    <button class="btn">Kirim konfirmasi</button></form></div>`;
  async function readForm(req) { let raw = ''; for await (const ch of req) { raw += ch; if (raw.length > 20000) break; } return new URLSearchParams(raw); }
  async function handleRaw(req, res, url) {
    const m = url.pathname.match(/^\/konf\/([^/]+)\/?$/); if (!m) return false;
    if (!['GET', 'HEAD', 'POST'].includes(req.method)) { res.writeHead(405); res.end(); return true; }
    if (limited(req, req.method === 'POST' ? 20 : 120)) { send(res, 429, shell('', 'Terlalu banyak', '<div class="card err">Terlalu banyak permintaan. Coba lagi nanti.</div>')); return true; }
    const token = decodeURIComponent(m[1]), x = load(token), base = '/konf/' + encodeURIComponent(token), co = x ? getCompany(x.cid)?.name || '' : '';
    const st = x && status(x.c);
    if (!x || st === 'revoked') { send(res, 404, shell(co, 'Tidak tersedia', '<div class="card"><h2>Permintaan konfirmasi tidak tersedia</h2><p class="muted">Tautan salah atau telah dicabut.</p></div>')); return true; }
    if (x.c.response) { const r = x.c.response; send(res, 200, shell(co, 'Konfirmasi saldo', info(x, co) + `<div class="card ok"><h2>Konfirmasi sudah diterima</h2><p>${r.agree ? 'Anda menyatakan saldo sesuai.' : `Anda menyatakan saldo menurut catatan Anda ${R.esc(R.money(r.theirs, x.c.currency))}.`} Dikirim oleh ${R.esc(r.signer)} pada ${R.esc(new Date(r.at).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' }))}.</p><p class="muted">Hubungi ${R.esc(co)} bila perlu mengubah jawaban.</p></div>`)); return true; }
    if (st === 'expired') { send(res, 410, shell(co, 'Kedaluwarsa', '<div class="card"><h2>Masa berlaku permintaan ini telah berakhir</h2><p class="muted">Hubungi pengirim untuk tautan baru.</p></div>')); return true; }
    if (req.method !== 'POST') { if (req.method === 'GET') { x.c.views = [...(x.c.views || []), now()].slice(-50); kvSet(x.cid, KEY, x.L); } send(res, 200, shell(co, 'Konfirmasi saldo', info(x, co) + form(base))); return true; }
    const f = await readForm(req), v = { agree: f.get('agree') === '0' ? '0' : '1', theirs: clip(f.get('theirs'), 30), explain: clip(f.get('explain'), 3000), signer: clip(f.get('signer'), 120), title: clip(f.get('title'), 120) };
    const again = msg => send(res, 400, shell(co, 'Konfirmasi saldo', info(x, co) + form(base, msg, v)));
    if (!v.signer) return again('Isi nama penanda tangan.'), true;
    if (f.get('auth') !== '1') return again('Centang pernyataan kewenangan.'), true;
    let theirs = x.c.balance;
    if (v.agree === '0') { theirs = amt(v.theirs); if (!Number.isFinite(theirs)) return again('Isi saldo menurut catatan Anda.'), true; if (!v.explain) return again('Jelaskan perbedaannya.'), true; }
    x.c.response = { agree: v.agree === '1', theirs, diff: Math.round((theirs - x.c.balance) * 100) / 100, explain: v.explain, signer: v.signer, title: v.title, at: now() };
    kvSet(x.cid, KEY, x.L);
    send(res, 200, shell(co, 'Terima kasih', info(x, co) + `<div class="card ok"><h2>Terima kasih</h2><p>Konfirmasi Anda telah kami terima${v.agree === '1' ? '' : ' dan akan kami telusuri bersama auditor'}.</p></div>`));
    return true;
  }
  return { handleRaw };
}
module.exports = { init, KIND };
