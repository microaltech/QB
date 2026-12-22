'use strict';
/* =========================================================
   Fitur server tambahan (batch U–Y):
   - Tanda tangan elektronik dokumen (penawaran, pesanan, kontrak)
   ========================================================= */
const crypto = require('node:crypto');

const sha256 = s => crypto.createHash('sha256').update(s).digest('hex');
const SIGN_COLLS = { estimates: 'Penawaran', salesOrders: 'Pesanan Penjualan', contracts: 'Kontrak' };
/* Bagian dokumen yang disetujui: bila salah satunya berubah, tanda tangan tidak lagi cocok */
const SIGN_KEYS = ['number', 'date', 'expiryDate', 'customerId', 'currency', 'taxRate', 'discountPct', 'terms', 'message', 'note', 'name', 'value', 'taxable', 'retentionPct', 'milestones', 'startDate', 'endDate'];
function canonical(v) {
  if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
  if (v && typeof v === 'object') return '{' + Object.keys(v).sort().filter(k => v[k] !== undefined && v[k] !== '' && v[k] !== null).map(k => JSON.stringify(k) + ':' + canonical(v[k])).join(',') + '}';
  return JSON.stringify(v ?? null);
}
function signable(d) {
  const o = {};
  for (const k of SIGN_KEYS) if (d[k] !== undefined && d[k] !== '') o[k] = d[k];
  o.lines = (d.lines || []).map(l => ({ itemId: l.itemId || '', desc: l.desc || l.description || '', qty: Number(l.qty ?? 1), rate: Number(l.rate ?? l.amount ?? 0), taxable: !!l.taxable, unit: l.unit || '' }));
  return o;
}
const docHash = d => sha256(canonical(signable(d)));

function init(X) {
  const { db, on, tx, HttpError, bad, audit, getCompany, now, settingsOf, R, P, getRec, writeRecord, fireHooks, EXT, publicUrl } = X;
  db.exec(`
    CREATE TABLE IF NOT EXISTS esign (
      id TEXT PRIMARY KEY, company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE, coll TEXT NOT NULL, rec_id TEXT NOT NULL,
      token TEXT NOT NULL UNIQUE, status TEXT NOT NULL, signer_name TEXT, signer_email TEXT, message TEXT, doc_hash TEXT NOT NULL, doc_number TEXT,
      snapshot TEXT, created_by TEXT, created_at TEXT NOT NULL, expires_at TEXT, signed_at TEXT, signed_name TEXT, signed_title TEXT, signed_email TEXT,
      sig_png TEXT, ip TEXT, ua TEXT, decline_reason TEXT, events TEXT NOT NULL DEFAULT '[]'
    );
    CREATE INDEX IF NOT EXISTS esign_rec ON esign(company_id, coll, rec_id);
  `);
  const out = r => ({ id: r.id, coll: r.coll, recId: r.rec_id, status: r.status === 'pending' && r.expires_at && r.expires_at < now() ? 'expired' : r.status, signerName: r.signer_name, signerEmail: r.signer_email,
    docNumber: r.doc_number, createdAt: r.created_at, expiresAt: r.expires_at, signedAt: r.signed_at, signedName: r.signed_name, signedTitle: r.signed_title, ip: r.ip,
    url: '/sign/' + r.token, cert: '/sign/' + r.token + '/cert', declineReason: r.decline_reason, events: JSON.parse(r.events || '[]') });
  const needAccess = (user, coll, write) => {
    if (!SIGN_COLLS[coll]) throw bad('Jenis dokumen tidak didukung');
    const lvl = P.effective(user)[P.COLL_MODULE[coll]];
    if (lvl === 'none' || (write && !P.canWrite(user, coll))) throw new HttpError(403, 'Anda tidak memiliki akses untuk dokumen ini');
  };
  const addEvent = (r, ev) => { const e = JSON.parse(r.events || '[]'); e.push({ at: now(), ...ev }); db.prepare('UPDATE esign SET events = ? WHERE id = ?').run(JSON.stringify(e.slice(-50)), r.id); };

  on('GET', '/api/esign', true, ({ user, query }) => {
    const coll = query.get('coll'), id = query.get('id');
    if (coll) needAccess(user, coll, false);
    const rows = coll && id ? db.prepare('SELECT * FROM esign WHERE company_id = ? AND coll = ? AND rec_id = ? ORDER BY created_at DESC').all(user.company_id, coll, id)
      : db.prepare('SELECT * FROM esign WHERE company_id = ? ORDER BY created_at DESC LIMIT 300').all(user.company_id).filter(r => P.effective(user)[P.COLL_MODULE[r.coll]] !== 'none');
    return { requests: rows.map(r => { const o = out(r); if (r.status === 'signed') { const d = getRec(user.company_id, r.coll, r.rec_id); o.changed = !d || docHash(d) !== r.doc_hash; } return o; }) };
  });
  on('POST', '/api/esign', true, ({ user, body }) => {
    const coll = String(body.coll || ''); needAccess(user, coll, true);
    const d = getRec(user.company_id, coll, String(body.id || ''));
    if (!d) throw new HttpError(404, 'Dokumen tidak ditemukan');
    const name = String(body.signerName || '').trim().slice(0, 80), email = String(body.signerEmail || '').trim().slice(0, 120);
    if (!name) throw bad('Nama penanda tangan wajib diisi');
    if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw bad('Email penanda tangan tidak valid');
    const days = Math.min(90, Math.max(1, Math.round(Number(body.days) || 14)));
    /* Permintaan lama yang masih menunggu untuk dokumen yang sama dibatalkan */
    db.prepare("UPDATE esign SET status = 'void' WHERE company_id = ? AND coll = ? AND rec_id = ? AND status = 'pending'").run(user.company_id, coll, d.id);
    const r = { id: crypto.randomUUID(), token: crypto.randomBytes(18).toString('base64url') };
    db.prepare(`INSERT INTO esign (id, company_id, coll, rec_id, token, status, signer_name, signer_email, message, doc_hash, doc_number, snapshot, created_by, created_at, expires_at, events)
      VALUES (?,?,?,?,?, 'pending', ?,?,?,?,?,?,?,?,?,?)`).run(r.id, user.company_id, coll, d.id, r.token, name, email, String(body.message || '').slice(0, 1000), docHash(d), d.number || d.name || '',
      JSON.stringify(signable(d)), user.name || '', now(), new Date(Date.now() + days * 864e5).toISOString(), JSON.stringify([{ at: now(), ev: 'created', by: user.name || '' }]));
    audit(user, 'esign', coll, d.id, `Meminta tanda tangan elektronik ${SIGN_COLLS[coll]} ${d.number || d.name || ''} dari ${name}`);
    return { request: out(db.prepare('SELECT * FROM esign WHERE id = ?').get(r.id)), base: publicUrl || '' };
  });
  on('POST', '/api/esign/:id/void', true, ({ user, params }) => {
    const r = db.prepare('SELECT * FROM esign WHERE id = ? AND company_id = ?').get(params.id, user.company_id);
    if (!r) throw new HttpError(404, 'Permintaan tidak ditemukan');
    needAccess(user, r.coll, true);
    if (r.status !== 'pending') throw bad('Hanya permintaan yang menunggu yang dapat dibatalkan');
    db.prepare("UPDATE esign SET status = 'void' WHERE id = ?").run(r.id); addEvent(r, { ev: 'void', by: user.name || '' });
    audit(user, 'esign', r.coll, r.rec_id, `Membatalkan permintaan tanda tangan ${r.doc_number || ''}`);
    return { ok: true };
  });

  /* ---------- Halaman publik penanda tangan ---------- */
  const page = (res, status, html, nonce) => {
    res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': `default-src 'none'; style-src 'unsafe-inline'; img-src data:; form-action 'self'${nonce ? `; script-src 'nonce-${nonce}'` : ''}` });
    res.end(html);
  };
  const shell = (title, body, script = '', nonce = '') => `<!DOCTYPE html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${R.esc(title)}</title>
<style>body{margin:0;background:#f4f6f5;font-family:system-ui,-apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#1d2a24}.wrap{max-width:820px;margin:0 auto;padding:24px 16px}
.card{background:#fff;border:1px solid #e3e8e5;border-radius:12px;padding:22px;margin-bottom:16px}.co{font-size:20px;font-weight:700;color:#0e7a4f}.muted{color:#5f6d66;font-size:14px}h1{font-size:22px;margin:4px 0}h2{font-size:17px;margin:0 0 12px}
label{display:flex;flex-direction:column;gap:4px;font-size:13px;color:#5f6d66}input,textarea{padding:9px;border:1px solid #c9d3ce;border-radius:6px;font-size:15px;font-family:inherit}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px}
.btn{display:inline-block;padding:10px 16px;border-radius:8px;border:1px solid #c9d3ce;background:#fff;font-size:15px;cursor:pointer;color:#1d2a24;text-decoration:none}.pri{background:#0e7a4f;border-color:#0e7a4f;color:#fff}.danger{color:#a12a1f}
canvas{width:100%;height:180px;border:1px dashed #9aa8a1;border-radius:8px;touch-action:none;background:#fff}.ok{background:#dff3e8;color:#0e7a4f;padding:12px 14px;border-radius:8px}.err{background:#fde3e1;color:#a12a1f;padding:12px 14px;border-radius:8px}
table.k{width:100%;border-collapse:collapse;font-size:14px}table.k td{padding:7px 6px;border-bottom:1px solid #eef1ef;vertical-align:top}table.k td:first-child{color:#5f6d66;width:34%}.mono{font-family:ui-monospace,Menlo,monospace;font-size:12px;word-break:break-all}
.check{flex-direction:row;align-items:flex-start;gap:8px;color:#1d2a24;font-size:14px}.sig{max-width:320px;max-height:120px;border-bottom:1px solid #333}</style></head><body><div class="wrap">${body}</div>${script ? `<script nonce="${nonce}">${script}</script>` : ''}</body></html>`;
  const docBlock = (r, d, co, cust) => {
    const snap = JSON.parse(r.snapshot || '{}');
    if (r.coll === 'contracts') {
      const ms = (snap.milestones || []).map(m => `<tr><td>${R.esc(m.name || '')}</td><td style="text-align:right">${Number(m.pct) || 0}%</td><td style="text-align:right">${R.money((Number(snap.value) || 0) * (Number(m.pct) || 0) / 100)}</td></tr>`).join('');
      return `<table class="k"><tr><td>Nama kontrak</td><td><b>${R.esc(snap.name || '')}</b></td></tr><tr><td>Nilai kontrak</td><td><b>${R.money(Number(snap.value) || 0)}</b>${snap.taxable ? ' + PPN' : ''}</td></tr>${snap.retentionPct ? `<tr><td>Retensi</td><td>${Number(snap.retentionPct)}%</td></tr>` : ''}</table>
        ${ms ? `<h2 style="margin-top:16px">Termin pembayaran</h2><table class="k">${ms}</table>` : ''}`;
    }
    const v = R.docView(r.coll, d, co, cust);
    return R.itemsTable(v) + (v.memo ? `<p class="muted" style="white-space:pre-line">${R.esc(v.memo)}</p>` : '');
  };
  function load(token) {
    const r = /^[\w-]{16,40}$/.test(token) ? db.prepare('SELECT * FROM esign WHERE token = ?').get(token) : null;
    if (!r) return null;
    const d = getRec(r.company_id, r.coll, r.rec_id), co = { ...settingsOf(r.company_id), name: getCompany(r.company_id)?.name || '' };
    const cust = d?.customerId ? getRec(r.company_id, 'customers', d.customerId) : null;
    return { r, d, co, cust };
  }
  const head = (x, sub) => `<div class="card"><div class="co">${R.esc(x.co.legalName || x.co.name)}</div><h1>${R.esc(SIGN_COLLS[x.r.coll])} ${R.esc(x.r.doc_number || '')}</h1><div class="muted">${sub}</div></div>`;
  function view(req, res, token, msg = '', status = 200) {
    const x = load(token);
    if (!x) return page(res, 404, shell('Tidak ditemukan', '<div class="card"><h2>Tautan tidak berlaku</h2><p class="muted">Minta tautan baru kepada pengirim dokumen.</p></div>'));
    const { r, d } = x;
    const exp = r.status === 'pending' && r.expires_at && r.expires_at < now();
    if (r.status === 'pending' && !exp && req.method === 'GET' && !msg) { addEvent(r, { ev: 'viewed', ip: EXT.clientIp(req), ua: String(req.headers['user-agent'] || '').slice(0, 200) }); }
    const changed = d && docHash(d) !== r.doc_hash;
    const sub = `Untuk <b>${R.esc(r.signer_name || '')}</b>${x.cust ? ' · ' + R.esc(x.cust.company || x.cust.name) : ''} · dikirim ${R.dateLong(r.created_at.slice(0, 10))}`;
    let body = head(x, sub) + (msg ? `<div class="${status >= 400 ? 'err' : 'ok'}" style="margin-bottom:16px">${R.esc(msg)}</div>` : '');
    body += r.message ? `<div class="card"><div class="muted" style="white-space:pre-line">${R.esc(r.message)}</div></div>` : '';
    body += `<div class="card"><h2>Isi dokumen</h2>${docBlock(r, d || {}, x.co, x.cust)}</div>`;
    if (r.status === 'signed') return page(res, status, shell('Sudah ditandatangani', body + `<div class="card"><div class="ok">Ditandatangani oleh <b>${R.esc(r.signed_name)}</b>${r.signed_title ? ' (' + R.esc(r.signed_title) + ')' : ''} pada ${R.esc(fmtTs(r.signed_at))}.</div><p><a class="btn" href="/sign/${R.esc(token)}/cert">Lihat sertifikat tanda tangan</a></p></div>`));
    if (r.status === 'declined') return page(res, status, shell('Ditolak', body + `<div class="card"><div class="err">Dokumen ini ditolak${r.decline_reason ? ': ' + R.esc(r.decline_reason) : ''}.</div></div>`));
    if (r.status === 'void' || exp || !d) return page(res, status, shell('Tidak berlaku', body + `<div class="card"><div class="err">${!d ? 'Dokumen sudah dihapus pengirim.' : exp ? 'Masa berlaku tautan ini sudah habis.' : 'Permintaan tanda tangan ini sudah dibatalkan pengirim.'} Hubungi ${R.esc(x.co.name)} untuk tautan baru.</div></div>`));
    if (changed) return page(res, status, shell('Dokumen berubah', body + `<div class="card"><div class="err">Dokumen telah diubah setelah permintaan dikirim. Minta tautan baru kepada pengirim.</div></div>`));
    const nonce = crypto.randomBytes(12).toString('base64');
    body += `<form class="card" method="post" action="/sign/${R.esc(token)}" data-f><h2>Tanda tangan</h2><div class="grid">
      <label>Nama lengkap *<input name="name" required maxlength="80" value="${R.esc(r.signer_name || '')}"></label><label>Jabatan<input name="title" maxlength="80"></label>
      <label>Email<input name="email" type="email" maxlength="120" value="${R.esc(r.signer_email || '')}"></label></div>
      <p class="muted">Gambar tanda tangan Anda di kotak berikut (jari, stylus, atau mouse):</p><canvas width="800" height="240" data-pad></canvas><input type="hidden" name="sig">
      <p><button class="btn" type="button" data-clear>Hapus gambar</button></p>
      <label class="check"><input type="checkbox" name="agree" value="1" required> <span>Saya telah membaca dokumen di atas dan menyetujui isinya. Saya setuju bahwa tanda tangan elektronik ini sah dan mengikat sebagaimana tanda tangan basah (UU ITE No. 11/2008 jo. UU No. 1/2024 Pasal 11).</span></label>
      <input type="hidden" name="hash" value="${r.doc_hash}">
      <p style="display:flex;gap:10px;flex-wrap:wrap"><button class="btn pri" name="action" value="sign" type="submit">Tanda tangani</button></p>
      </form><form class="card" method="post" action="/sign/${R.esc(token)}"><h2>Tolak dokumen</h2><label>Alasan<textarea name="reason" rows="2" maxlength="500"></textarea></label><p><button class="btn danger" name="action" value="decline" type="submit">Tolak</button></p></form>
      <p class="muted" style="text-align:center;font-size:12px">Waktu, alamat IP, perangkat, dan sidik jari (SHA-256) isi dokumen dicatat sebagai bukti persetujuan.</p>`;
    const script = `(function(){var c=document.querySelector('[data-pad]'),x=c.getContext('2d'),f=document.querySelector('[data-f]'),d=false,used=false;x.lineWidth=3;x.lineCap='round';x.strokeStyle='#111';
function p(e){var b=c.getBoundingClientRect();return[(e.clientX-b.left)*c.width/b.width,(e.clientY-b.top)*c.height/b.height]}
c.addEventListener('pointerdown',function(e){d=true;used=true;c.setPointerCapture(e.pointerId);var q=p(e);x.beginPath();x.moveTo(q[0],q[1])});
c.addEventListener('pointermove',function(e){if(!d)return;var q=p(e);x.lineTo(q[0],q[1]);x.stroke()});c.addEventListener('pointerup',function(){d=false});
document.querySelector('[data-clear]').onclick=function(){x.clearRect(0,0,c.width,c.height);used=false};
f.addEventListener('submit',function(e){if(!used){e.preventDefault();alert('Gambar tanda tangan Anda terlebih dahulu.');return}f.sig.value=c.toDataURL('image/png')})})();`;
    return page(res, status, shell('Tanda tangan · ' + (r.doc_number || ''), body, script, nonce), nonce);
  }
  const fmtTs = iso => { try { return new Date(iso).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', dateStyle: 'long', timeStyle: 'medium' }) + ' WIB'; } catch (e) { return iso; } };
  async function post(req, res, token) {
    let raw = '';
    for await (const c of req) { raw += c; if (raw.length > 400000) return page(res, 413, shell('Terlalu besar', '<div class="card err">Gambar tanda tangan terlalu besar.</div>')); }
    const x = load(token);
    if (!x) return view(req, res, token);
    const { r, d } = x, f = new URLSearchParams(raw), action = f.get('action');
    if (r.status !== 'pending' || (r.expires_at && r.expires_at < now()) || !d) return view(req, res, token, 'Permintaan ini tidak lagi dapat diproses.', 409);
    if (docHash(d) !== r.doc_hash) return view(req, res, token);
    const ip = EXT.clientIp(req), ua = String(req.headers['user-agent'] || '').slice(0, 300);
    const sys = { id: null, company_id: r.company_id, name: 'Tanda tangan elektronik', role: 'admin' };
    if (action === 'decline') {
      const reason = String(f.get('reason') || '').trim().slice(0, 500);
      db.prepare("UPDATE esign SET status = 'declined', decline_reason = ?, ip = ?, ua = ?, signed_at = ? WHERE id = ?").run(reason, ip, ua, now(), r.id); addEvent(r, { ev: 'declined', ip, ua });
      audit(sys, 'esign', r.coll, r.rec_id, `${SIGN_COLLS[r.coll]} ${r.doc_number || ''} ditolak lewat tanda tangan elektronik${reason ? ': ' + reason : ''}`);
      if (r.coll === 'estimates' && (!d.status || d.status === 'pending')) {
        const cur = db.prepare('SELECT rev FROM records WHERE company_id = ? AND coll = ? AND id = ?').get(r.company_id, r.coll, r.rec_id), ctx = { closeOk: true };
        tx(db, () => writeRecord(sys, r.coll, r.rec_id, { ...d, status: 'rejected', rejectedReason: reason }, cur.rev, ctx)); setImmediate(() => fireHooks(r.company_id, ctx.changes));
      }
      EXT.notify(r.company_id, 'approvals', { title: `${SIGN_COLLS[r.coll]} ${r.doc_number || ''} ditolak`, body: reason || r.signer_name || '', url: '/#/esign' });
      return view(req, res, token, 'Penolakan Anda telah dikirim.');
    }
    const name = String(f.get('name') || '').trim().slice(0, 80), title = String(f.get('title') || '').trim().slice(0, 80), email = String(f.get('email') || '').trim().slice(0, 120), sig = String(f.get('sig') || '');
    if (!name) return view(req, res, token, 'Nama lengkap wajib diisi.', 400);
    if (f.get('agree') !== '1') return view(req, res, token, 'Centang pernyataan persetujuan untuk melanjutkan.', 400);
    if (!/^data:image\/png;base64,[A-Za-z0-9+/=]{100,}$/.test(sig) || sig.length > 350000) return view(req, res, token, 'Gambar tanda tangan tidak valid.', 400);
    if (f.get('hash') !== r.doc_hash) return view(req, res, token, 'Dokumen berubah. Muat ulang halaman.', 409);
    const at = now();
    db.prepare("UPDATE esign SET status = 'signed', signed_at = ?, signed_name = ?, signed_title = ?, signed_email = ?, sig_png = ?, ip = ?, ua = ? WHERE id = ?").run(at, name, title, email, sig, ip, ua, r.id);
    addEvent(r, { ev: 'signed', ip, ua });
    const cur = db.prepare('SELECT rev FROM records WHERE company_id = ? AND coll = ? AND id = ?').get(r.company_id, r.coll, r.rec_id), ctx = { closeOk: true };
    const upd = { ...d, esign: { id: r.id, at, name, title, hash: r.doc_hash } };
    if (r.coll === 'estimates' && (!d.status || d.status === 'pending')) Object.assign(upd, { status: 'accepted', acceptedBy: name, acceptedAt: at, acceptedVia: 'esign' });
    tx(db, () => {
      writeRecord(sys, r.coll, r.rec_id, upd, cur.rev, ctx);
      /* Peluang CRM terkait ikut dimenangkan */
      const opp = r.coll === 'estimates' && d.oppId ? getRec(r.company_id, 'opportunities', d.oppId) : null;
      if (opp && ['lead', 'qualified', 'proposal', 'negotiation', undefined].includes(opp.stage)) {
        const orev = db.prepare("SELECT rev FROM records WHERE company_id = ? AND coll = 'opportunities' AND id = ?").get(r.company_id, opp.id).rev;
        writeRecord(sys, 'opportunities', opp.id, { ...opp, stage: 'won', prob: '', closedAt: at.slice(0, 10), activities: [...(opp.activities || []), { at, kind: 'note', text: `Penawaran ${d.number || ''} ditandatangani ${name}`, by: 'Tanda tangan elektronik' }] }, orev, ctx);
      }
    });
    setImmediate(() => fireHooks(r.company_id, ctx.changes));
    audit(sys, 'esign', r.coll, r.rec_id, `${SIGN_COLLS[r.coll]} ${r.doc_number || ''} ditandatangani secara elektronik oleh ${name}${title ? ' (' + title + ')' : ''} dari IP ${ip}`);
    EXT.notify(r.company_id, 'approvals', { title: `${SIGN_COLLS[r.coll]} ${r.doc_number || ''} ditandatangani`, body: name, url: '/#/esign' });
    return view(req, res, token, 'Terima kasih, dokumen telah ditandatangani.');
  }
  function cert(req, res, token) {
    const x = load(token);
    if (!x || !['signed', 'declined'].includes(x.r.status)) return page(res, 404, shell('Tidak ditemukan', '<div class="card"><h2>Sertifikat belum tersedia</h2></div>'));
    const { r, d } = x, ev = JSON.parse(r.events || '[]'), same = d && docHash(d) === r.doc_hash;
    const L = { created: 'Permintaan dibuat', viewed: 'Dokumen dibuka', signed: 'Ditandatangani', declined: 'Ditolak', void: 'Dibatalkan' };
    const body = head(x, 'Sertifikat tanda tangan elektronik') + `<div class="card"><table class="k">
      <tr><td>Status</td><td><b>${r.status === 'signed' ? 'Ditandatangani' : 'Ditolak'}</b></td></tr>
      <tr><td>Penanda tangan</td><td>${R.esc(r.signed_name || r.signer_name || '')}${r.signed_title ? ', ' + R.esc(r.signed_title) : ''}${r.signed_email ? '<br>' + R.esc(r.signed_email) : ''}</td></tr>
      <tr><td>Waktu</td><td>${R.esc(fmtTs(r.signed_at))}</td></tr><tr><td>Alamat IP</td><td>${R.esc(r.ip || '')}</td></tr><tr><td>Perangkat</td><td class="mono">${R.esc(r.ua || '')}</td></tr>
      <tr><td>Sidik jari dokumen (SHA-256)</td><td class="mono">${r.doc_hash}</td></tr>
      <tr><td>Kesesuaian dengan dokumen saat ini</td><td>${same ? '✔ Isi dokumen tidak berubah sejak ditandatangani' : '<b style="color:#a12a1f">✘ Dokumen telah diubah setelah ditandatangani</b>'}</td></tr>
      ${r.sig_png ? `<tr><td>Tanda tangan</td><td><img class="sig" alt="Tanda tangan" src="${R.esc(r.sig_png)}"></td></tr>` : ''}${r.decline_reason ? `<tr><td>Alasan penolakan</td><td>${R.esc(r.decline_reason)}</td></tr>` : ''}</table></div>
      <div class="card"><h2>Jejak audit</h2><table class="k">${ev.map(e => `<tr><td>${R.esc(fmtTs(e.at))}</td><td>${L[e.ev] || R.esc(e.ev)}${e.by ? ' oleh ' + R.esc(e.by) : ''}${e.ip ? ` · IP ${R.esc(e.ip)}` : ''}</td></tr>`).join('')}</table></div>
      <div class="card"><h2>Isi dokumen yang disetujui</h2>${docBlock(r, d || {}, x.co, x.cust)}</div>`;
    return page(res, 200, shell('Sertifikat · ' + (r.doc_number || ''), body));
  }
  async function handleRaw(req, res, url) {
    const m = url.pathname.match(/^\/sign\/([^/]+)(\/cert)?$/);
    if (!m) return false;
    const token = decodeURIComponent(m[1]);
    if (m[2]) { if (req.method !== 'GET') { res.writeHead(405); res.end(); return true; } cert(req, res, token); return true; }
    if (req.method === 'GET' || req.method === 'HEAD') { view(req, res, token); return true; }
    if (req.method === 'POST') { await post(req, res, token); return true; }
    res.writeHead(405); res.end(); return true;
  }
  return { handleRaw };
}

module.exports = { init, docHash, canonical, signable };
