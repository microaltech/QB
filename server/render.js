'use strict';
/* =========================================================
   Perhitungan dokumen sisi server + render HTML untuk email
   dan halaman faktur/penawaran publik (/p/:token)
   ========================================================= */
const round2 = n => Math.round((+n || 0) * 100) / 100;
const num = v => { const n = parseFloat(v); return isNaN(n) ? 0 : n; };
const roundCur = (v, cur) => (!cur || cur === 'IDR' || cur === 'JPY') ? Math.round(v) : round2(v);
const curOf = d => (d && d.currency) || 'IDR';
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nf0 = new Intl.NumberFormat('id-ID', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const nf2 = new Intl.NumberFormat('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
function money(n, cur) {
  n = round2(n); cur = cur || 'IDR';
  const s = (cur === 'IDR' || cur === 'JPY' ? nf0 : nf2).format(Math.abs(n));
  return (n < 0 ? '-' : '') + (cur === 'IDR' ? 'Rp ' : cur + ' ') + s;
}
const MONTHS = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
function dateLong(iso) {
  if (!iso) return '—';
  const [y, m, d] = String(iso).slice(0, 10).split('-').map(Number);
  return y && m ? `${d} ${MONTHS[m - 1]} ${y}` : esc(iso);
}

function salesTotals(doc) {
  const cur = curOf(doc);
  let subtotal = 0, taxable = 0;
  for (const l of doc.lines || []) { const a = round2(num(l.qty) * num(l.rate)); subtotal += a; if (l.taxable) taxable += a; }
  const discPct = num(doc.discountPct);
  const discount = roundCur(subtotal * discPct / 100, cur);
  const tax = roundCur(taxable * (1 - discPct / 100) * num(doc.taxRate) / 100, cur);
  subtotal = round2(subtotal);
  return { subtotal, discount, tax, total: round2(subtotal - discount + tax) };
}
/* recs: {payments:[], creditMemos:[]} untuk menghitung sisa tagihan */
function invoicePaid(inv, recs) {
  let s = 0;
  for (const p of recs.payments || []) for (const a of p.applied || []) if (a.docId === inv.id) s += num(a.amount) + num(a.pph);
  for (const c of recs.creditMemos || []) for (const a of c.applied || []) if (a.docId === inv.id) s += num(a.amount);
  return round2(s);
}

const NOUN = { invoices: 'Faktur', estimates: 'Penawaran', creditMemos: 'Nota Kredit', salesReceipts: 'Kuitansi', purchaseOrders: 'Pesanan Pembelian' };

/* Ringkasan dokumen dalam bentuk data siap render */
function docView(coll, d, co, party, recs) {
  const cur = curOf(d);
  const lines = (d.lines || []).map(l => {
    const amount = coll === 'purchaseOrders' ? round2(num(l.qty ?? 1) * num(l.rate ?? l.amount)) : round2(num(l.qty) * num(l.rate));
    return { desc: l.description || l.desc || '', qty: l.qty ?? 1, rate: num(l.rate ?? l.amount), amount };
  });
  let t;
  if (coll === 'purchaseOrders') {
    const subtotal = round2(lines.reduce((a, l) => a + l.amount, 0));
    let taxable = 0; for (const l of d.lines || []) if (l.taxable) taxable += round2(num(l.qty ?? 1) * num(l.rate ?? l.amount));
    const tax = num(d.taxRate) ? roundCur(taxable * num(d.taxRate) / 100, cur) : 0;
    t = { subtotal, discount: 0, tax, total: round2(subtotal + tax) };
  } else t = salesTotals(d);
  const paid = coll === 'invoices' ? invoicePaid(d, recs || {}) : 0;
  const balance = coll === 'invoices' ? round2(t.total - paid) : coll === 'salesReceipts' ? 0 : t.total;
  return {
    noun: NOUN[coll] || 'Dokumen', number: d.number || '', date: d.date, dueDate: d.dueDate, expiryDate: d.expiryDate,
    cur, lines, ...t, paid, balance, party: party || {}, co: co || {}, memo: d.message || d.memo || '',
    taxName: co?.taxName || 'PPN', taxRate: num(d.taxRate),
  };
}

function itemsTable(v) {
  const rows = v.lines.map(l => `<tr><td style="padding:8px 6px;border-bottom:1px solid #eee">${esc(l.desc)}</td><td style="padding:8px 6px;border-bottom:1px solid #eee;text-align:right">${esc(l.qty)}</td><td style="padding:8px 6px;border-bottom:1px solid #eee;text-align:right">${money(l.rate, v.cur)}</td><td style="padding:8px 6px;border-bottom:1px solid #eee;text-align:right">${money(l.amount, v.cur)}</td></tr>`).join('');
  const tr = (k, val, b) => `<tr><td colspan="3" style="padding:4px 6px;text-align:right;${b ? 'font-weight:700' : 'color:#555'}">${k}</td><td style="padding:4px 6px;text-align:right;${b ? 'font-weight:700' : ''}">${val}</td></tr>`;
  return `<table style="width:100%;border-collapse:collapse;font-size:14px">
    <thead><tr style="background:#f4f6f5"><th style="padding:8px 6px;text-align:left">Deskripsi</th><th style="padding:8px 6px;text-align:right">Qty</th><th style="padding:8px 6px;text-align:right">Harga</th><th style="padding:8px 6px;text-align:right">Jumlah</th></tr></thead>
    <tbody>${rows}</tbody>
    <tfoot>${tr('Subtotal', money(v.subtotal, v.cur))}${v.discount ? tr('Diskon', '-' + money(v.discount, v.cur)) : ''}${v.tax ? tr(`${esc(v.taxName)} ${esc(v.taxRate)}%`, money(v.tax, v.cur)) : ''}${tr('Total', money(v.total, v.cur), true)}${v.paid ? tr('Sudah dibayar', '-' + money(v.paid, v.cur)) : ''}${v.noun === 'Faktur' ? tr('Sisa tagihan', money(v.balance, v.cur), true) : ''}</tfoot>
  </table>`;
}
const nl2br = s => esc(s).replace(/\r?\n/g, '<br>');

/* Email: pesan pengguna + ringkasan dokumen + tombol tautan */
function emailHTML({ message, view: v, link }) {
  const co = v.co;
  return `<!DOCTYPE html><html><body style="margin:0;background:#f4f6f5;font-family:Arial,Helvetica,sans-serif;color:#1d2a24">
  <div style="max-width:640px;margin:0 auto;padding:24px">
    <div style="background:#fff;border-radius:10px;padding:24px;border:1px solid #e3e8e5">
      <div style="font-size:18px;font-weight:700;color:#0e7a4f;margin-bottom:16px">${esc(co.name)}</div>
      <div style="font-size:14px;line-height:1.6">${nl2br(message)}</div>
      <div style="margin:20px 0;padding:16px;background:#f4f6f5;border-radius:8px">
        <div style="font-size:13px;color:#555">${esc(v.noun)} ${esc(v.number)}</div>
        <div style="font-size:24px;font-weight:700;margin:4px 0">${money(v.noun === 'Faktur' ? v.balance : v.total, v.cur)}</div>
        ${v.dueDate && v.noun === 'Faktur' ? `<div style="font-size:13px;color:#555">Jatuh tempo ${dateLong(v.dueDate)}</div>` : ''}
        ${v.expiryDate && v.noun === 'Penawaran' ? `<div style="font-size:13px;color:#555">Berlaku sampai ${dateLong(v.expiryDate)}</div>` : ''}
      </div>
      ${link ? `<p style="text-align:center;margin:20px 0"><a href="${esc(link)}" style="display:inline-block;background:#0e7a4f;color:#fff;text-decoration:none;padding:12px 22px;border-radius:8px;font-weight:700">${v.noun === 'Faktur' ? 'Lihat &amp; bayar faktur' : 'Lihat ' + esc(v.noun.toLowerCase())}</a></p>` : ''}
      ${itemsTable(v)}
    </div>
    <p style="font-size:12px;color:#888;text-align:center;margin-top:16px">${esc(co.name)}${co.address ? ' · ' + esc(co.address) : ''}${co.phone ? ' · ' + esc(co.phone) : ''}</p>
  </div></body></html>`;
}
function emailText({ message, view: v, link }) {
  return `${message}\n\n${v.noun} ${v.number}: ${money(v.noun === 'Faktur' ? v.balance : v.total, v.cur)}${link ? `\nLihat dokumen: ${link}` : ''}\n`;
}

/* Halaman publik */
function publicPage(v, extra = {}) {
  const co = v.co, p = v.party;
  const status = v.noun === 'Faktur' ? (v.balance <= 0 ? '<span class="pill ok">LUNAS</span>' : `<span class="pill due">Belum dibayar</span>`) : '';
  return `<!DOCTYPE html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>${esc(v.noun)} ${esc(v.number)} · ${esc(co.name)}</title>
<style>
body{margin:0;background:#f4f6f5;font-family:system-ui,-apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#1d2a24}
.wrap{max-width:820px;margin:0 auto;padding:24px 16px}.card{background:#fff;border:1px solid #e3e8e5;border-radius:12px;padding:28px}
.top{display:flex;justify-content:space-between;gap:16px;flex-wrap:wrap}.co{font-size:20px;font-weight:700;color:#0e7a4f}
.muted{color:#5f6d66;font-size:14px}.big{font-size:30px;font-weight:700;margin:4px 0}
.pill{display:inline-block;padding:3px 10px;border-radius:999px;font-size:12px;font-weight:700}.ok{background:#dff3e8;color:#0e7a4f}.due{background:#fdf1dc;color:#8a5a00}
.pay{margin-top:20px;padding:16px;border-radius:10px;background:#f4f6f5;white-space:pre-line;font-size:14px;line-height:1.6}
.meta{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:12px;margin:20px 0}
.btn{display:inline-block;margin-top:16px;padding:10px 16px;border-radius:8px;border:1px solid #c9d3ce;background:#fff;cursor:pointer;font-size:14px}
@media print{.btn{display:none}body{background:#fff}.card{border:0}}
</style></head><body><div class="wrap"><div class="card">
<div class="top"><div><div class="co">${esc(co.name)}</div><div class="muted">${nl2br(co.address || '')}${co.npwp ? '<br>NPWP ' + esc(co.npwp) : ''}</div></div>
<div style="text-align:right"><div class="muted">${esc(v.noun)} ${esc(v.number)} ${status}</div><div class="big">${money(v.noun === 'Faktur' ? v.balance : v.total, v.cur)}</div>
${v.noun === 'Faktur' ? `<div class="muted">${v.balance > 0 ? 'Jatuh tempo ' + dateLong(v.dueDate) : 'Terima kasih atas pembayaran Anda'}</div>` : ''}
${v.noun === 'Penawaran' && v.expiryDate ? `<div class="muted">Berlaku sampai ${dateLong(v.expiryDate)}</div>` : ''}</div></div>
<div class="meta"><div><div class="muted">Kepada</div><b>${esc(p.name || '—')}</b>${p.address ? '<div class="muted">' + nl2br(p.address) + '</div>' : ''}</div>
<div><div class="muted">Tanggal</div><b>${dateLong(v.date)}</b></div>${extra.nsfp ? `<div><div class="muted">No. Faktur Pajak</div><b>${esc(extra.nsfp)}</b></div>` : ''}</div>
${itemsTable(v)}
${v.memo ? `<p class="muted" style="margin-top:16px">${nl2br(v.memo)}</p>` : ''}
${v.noun === 'Faktur' && v.balance > 0 && co.payInstructions ? `<div class="pay"><b>Cara pembayaran</b>\n${esc(co.payInstructions)}${/nomor|berita/i.test(co.payInstructions) ? '' : `\n\nCantumkan nomor ${esc(v.number)} pada berita transfer.`}</div>` : ''}
<button class="btn" onclick="window.print()">Cetak / simpan PDF</button>
</div><p class="muted" style="text-align:center;font-size:12px">Dikirim melalui BukuKas</p></div></body></html>`;
}
function simplePage(title, msg) {
  return `<!DOCTYPE html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)}</title></head>
<body style="font-family:system-ui,Arial,sans-serif;background:#f4f6f5;color:#1d2a24;display:grid;place-items:center;min-height:100vh;margin:0"><div style="background:#fff;padding:32px;border-radius:12px;border:1px solid #e3e8e5;max-width:420px;text-align:center"><h2 style="margin-top:0">${esc(title)}</h2><p>${esc(msg)}</p></div></body></html>`;
}

module.exports = { salesTotals, invoicePaid, docView, emailHTML, emailText, publicPage, simplePage, money, dateLong, esc, NOUN };
