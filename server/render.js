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

const NOUN = { invoices: 'Faktur', estimates: 'Penawaran', creditMemos: 'Nota Kredit', salesReceipts: 'Kuitansi', purchaseOrders: 'Pesanan Pembelian', salesOrders: 'Pesanan Penjualan' };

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
.paynow{background:#0e7a4f;border-color:#0e7a4f;color:#fff;font-weight:700}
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
${extra.payUrl && v.noun === 'Faktur' && v.balance > 0 ? `<form method="post" action="${esc(extra.payUrl)}" style="display:inline"><button class="btn paynow" type="submit">Bayar sekarang (QRIS / Virtual Account)</button></form> ` : ''}${extra.payMsg ? `<p class="muted">${esc(extra.payMsg)}</p>` : ''}<button class="btn" onclick="window.print()">Cetak / simpan PDF</button>
</div><p class="muted" style="text-align:center;font-size:12px">Dikirim melalui BukuKas</p></div></body></html>`;
}
/* Portal pelanggan: ringkasan saldo, daftar faktur & penawaran, riwayat pembayaran */
function portalPage(d) {
  const { co, cust, invoices, estimates, history, token, msg } = d;
  const open = invoices.filter(i => i.balance > 0.004), due = open.filter(i => i.dueDate && i.dueDate < d.today);
  const cur = open[0]?.cur || 'IDR';
  const tot = open.reduce((a, i) => a + (i.cur === cur ? i.balance : 0), 0), over = due.reduce((a, i) => a + (i.cur === cur ? i.balance : 0), 0);
  const invRow = i => `<tr><td><a href="${esc(i.link)}">${esc(i.number)}</a></td><td>${dateLong(i.date)}</td><td>${i.dueDate ? dateLong(i.dueDate) : ''}</td><td class="r">${money(i.total, i.cur)}</td><td class="r"><b>${money(i.balance, i.cur)}</b></td><td>${i.balance <= 0.004 ? '<span class="pill ok">Lunas</span>' : i.dueDate && i.dueDate < d.today ? '<span class="pill bad">Terlambat</span>' : '<span class="pill due">Belum dibayar</span>'}</td><td class="r">${i.balance > 0.004 ? `<a class="btn sm paynow" href="${esc(i.link)}">Lihat &amp; bayar</a>` : `<a class="btn sm" href="${esc(i.link)}">Lihat</a>`}</td></tr>`;
  return `<!DOCTYPE html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>Portal pelanggan · ${esc(co.name)}</title>
<style>
body{margin:0;background:#f4f6f5;font-family:system-ui,-apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#1d2a24}
.wrap{max-width:960px;margin:0 auto;padding:24px 16px}.card{background:#fff;border:1px solid #e3e8e5;border-radius:12px;padding:22px;margin-bottom:16px}
.co{font-size:20px;font-weight:700;color:#0e7a4f}.muted{color:#5f6d66;font-size:14px}h2{font-size:17px;margin:0 0 12px}
.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px}.stat b{display:block;font-size:24px;margin-top:4px}
table{width:100%;border-collapse:collapse;font-size:14px}th,td{padding:8px 6px;border-bottom:1px solid #eef1ef;text-align:left;vertical-align:middle}th{font-size:12px;color:#5f6d66;text-transform:uppercase}.r{text-align:right}
.pill{display:inline-block;padding:2px 9px;border-radius:999px;font-size:12px;font-weight:700}.ok{background:#dff3e8;color:#0e7a4f}.due{background:#fdf1dc;color:#8a5a00}.bad{background:#fde3e1;color:#a12a1f}
.btn{display:inline-block;padding:7px 12px;border-radius:8px;border:1px solid #c9d3ce;background:#fff;color:#1d2a24;text-decoration:none;font-size:13px;cursor:pointer}.paynow{background:#0e7a4f;border-color:#0e7a4f;color:#fff}
.sm{padding:5px 10px}.neg{color:#a12a1f}.msg{background:#dff3e8;color:#0e7a4f;padding:10px 14px;border-radius:8px;margin-bottom:14px}
input{padding:6px 8px;border:1px solid #c9d3ce;border-radius:6px;font-size:13px}
@media(max-width:640px){.hide-s{display:none}}
</style></head><body><div class="wrap">
<div class="card"><div class="co">${esc(co.name)}</div><div class="muted">Portal pelanggan untuk <b>${esc(cust.name)}</b>${cust.company && cust.company !== cust.name ? ' · ' + esc(cust.company) : ''}</div></div>
${msg ? `<div class="msg">${esc(msg)}</div>` : ''}
<div class="card stats"><div class="stat"><span class="muted">Total tagihan terbuka</span><b>${money(tot, cur)}</b></div><div class="stat"><span class="muted">Sudah jatuh tempo</span><b class="${over > 0 ? 'neg' : ''}">${money(over, cur)}</b></div><div class="stat"><span class="muted">Faktur terbuka</span><b>${open.length}</b></div></div>
<div class="card"><h2>Faktur</h2>${invoices.length ? `<table><thead><tr><th>No.</th><th>Tanggal</th><th class="hide-s">Jatuh tempo</th><th class="r">Total</th><th class="r">Sisa</th><th>Status</th><th></th></tr></thead><tbody>${invoices.map(invRow).join('')}</tbody></table>` : '<p class="muted">Belum ada faktur.</p>'}</div>
${estimates.length ? `<div class="card"><h2>Penawaran</h2><table><thead><tr><th>No.</th><th>Tanggal</th><th>Berlaku s.d.</th><th class="r">Total</th><th>Status</th><th></th></tr></thead><tbody>${estimates.map(e => `<tr><td><a href="${esc(e.link)}">${esc(e.number)}</a></td><td>${dateLong(e.date)}</td><td>${e.expiryDate ? dateLong(e.expiryDate) : ''}</td><td class="r">${money(e.total, e.cur)}</td><td>${e.status === 'accepted' ? '<span class="pill ok">Disetujui</span>' : e.status === 'rejected' ? '<span class="pill bad">Ditolak</span>' : e.status === 'invoiced' ? '<span class="pill ok">Sudah difakturkan</span>' : '<span class="pill due">Menunggu</span>'}</td><td class="r">${e.canAccept ? `<form method="post" action="/portal/${esc(token)}/estimates/${esc(e.id)}/accept" style="display:flex;gap:6px;justify-content:flex-end"><input name="name" placeholder="Nama Anda" required maxlength="80"><button class="btn sm paynow" type="submit">Setujui</button></form>` : ''}</td></tr>`).join('')}</tbody></table></div>` : ''}
${history.length ? `<div class="card"><h2>Riwayat pembayaran</h2><table><thead><tr><th>Tanggal</th><th>No.</th><th>Keterangan</th><th class="r">Jumlah</th></tr></thead><tbody>${history.map(h => `<tr><td>${dateLong(h.date)}</td><td>${esc(h.number)}</td><td>${esc(h.desc)}</td><td class="r">${money(h.amount, h.cur)}</td></tr>`).join('')}</tbody></table></div>` : ''}
${co.payInstructions ? `<div class="card"><h2>Cara pembayaran</h2><div class="muted" style="white-space:pre-line">${esc(co.payInstructions)}</div></div>` : ''}
<p class="muted" style="text-align:center;font-size:12px">Ada pertanyaan? Hubungi ${esc(co.name)}${co.email ? ' · ' + esc(co.email) : ''}${co.phone ? ' · ' + esc(co.phone) : ''}</p></div></body></html>`;
}

/* Tagihan pemasok: subtotal + PPN − PPh dipotong */
function purchaseTotals(doc) {
  const cur = curOf(doc);
  let subtotal = 0, taxable = 0;
  for (const l of doc.lines || []) { const a = round2(num(l.qty ?? 1) * num(l.rate ?? l.amount)); subtotal += a; if (l.taxable) taxable += a; }
  subtotal = round2(subtotal);
  const tax = num(doc.taxRate) ? roundCur(taxable * num(doc.taxRate) / 100, cur) : 0;
  const pph = doc.pphType && num(doc.pphRate) ? roundCur(subtotal * num(doc.pphRate) / 100, cur) : 0;
  return { subtotal, tax, pph, total: round2(subtotal + tax), payable: round2(subtotal + tax - pph) };
}
/* Portal pemasok: status tagihan & pembayaran, PO terbuka, unggah faktur */
function vendorPortalPage(d) {
  const { co, vendor, bills, payments, pos, inbox, token, msg, err } = d;
  const open = bills.filter(b => b.balance > 0.004);
  const st = b => b.balance <= 0.004 ? '<span class="pill ok">Lunas</span>' : b.pending ? '<span class="pill due">Dalam persetujuan</span>' : b.dueDate && b.dueDate < d.today ? '<span class="pill due">Dijadwalkan dibayar</span>' : '<span class="pill due">Belum dibayar</span>';
  return `<!DOCTYPE html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>Portal pemasok · ${esc(co.name)}</title>
<style>
body{margin:0;background:#f4f6f5;font-family:system-ui,-apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#1d2a24}
.wrap{max-width:960px;margin:0 auto;padding:24px 16px}.card{background:#fff;border:1px solid #e3e8e5;border-radius:12px;padding:22px;margin-bottom:16px}
.co{font-size:20px;font-weight:700;color:#0e7a4f}.muted{color:#5f6d66;font-size:14px}h2{font-size:17px;margin:0 0 12px}
.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px}.stat b{display:block;font-size:24px;margin-top:4px}
table{width:100%;border-collapse:collapse;font-size:14px}th,td{padding:8px 6px;border-bottom:1px solid #eef1ef;text-align:left}th{font-size:12px;color:#5f6d66;text-transform:uppercase}.r{text-align:right}
.pill{display:inline-block;padding:2px 9px;border-radius:999px;font-size:12px;font-weight:700}.ok{background:#dff3e8;color:#0e7a4f}.due{background:#fdf1dc;color:#8a5a00}.bad{background:#fde3e1;color:#a12a1f}
.btn{display:inline-block;padding:8px 14px;border-radius:8px;border:1px solid #0e7a4f;background:#0e7a4f;color:#fff;font-size:14px;cursor:pointer}
.msg{background:#dff3e8;color:#0e7a4f;padding:10px 14px;border-radius:8px;margin-bottom:14px}.err{background:#fde3e1;color:#a12a1f;padding:10px 14px;border-radius:8px;margin-bottom:14px}
.form{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px}label{display:flex;flex-direction:column;gap:4px;font-size:13px;color:#5f6d66}
input,textarea{padding:8px;border:1px solid #c9d3ce;border-radius:6px;font-size:14px;font-family:inherit}
</style></head><body><div class="wrap">
<div class="card"><div class="co">${esc(co.name)}</div><div class="muted">Portal pemasok untuk <b>${esc(vendor.name)}</b></div></div>
${msg ? `<div class="msg">${esc(msg)}</div>` : ''}${err ? `<div class="err">${esc(err)}</div>` : ''}
<div class="card stats"><div class="stat"><span class="muted">Belum dibayar</span><b>${money(open.reduce((a, b) => a + b.balance, 0))}</b></div><div class="stat"><span class="muted">Tagihan terbuka</span><b>${open.length}</b></div><div class="stat"><span class="muted">Dibayar 90 hari terakhir</span><b>${money(payments.filter(p => p.date >= d.since).reduce((a, p) => a + p.amount, 0))}</b></div></div>
<div class="card"><h2>Kirim faktur</h2><form method="post" action="/vportal/${esc(token)}/upload" enctype="multipart/form-data" class="form">
<label>No. faktur Anda *<input name="number" required maxlength="60"></label><label>Tanggal faktur *<input name="date" type="date" required></label>
<label>Jumlah (Rp, termasuk PPN) *<input name="amount" type="number" step="any" min="1" required></label><label>No. PO (bila ada)<input name="po" maxlength="40"></label>
<label style="grid-column:1/-1">Catatan<textarea name="note" rows="2" maxlength="1000"></textarea></label>
<label style="grid-column:1/-1">File faktur (PDF/JPG/PNG, maks. 10 MB) *<input name="file" type="file" accept=".pdf,.jpg,.jpeg,.png,.webp" required></label>
<div><button class="btn" type="submit">Kirim faktur</button></div></form>
${inbox.length ? `<h2 style="margin-top:18px">Faktur yang Anda kirim</h2><table><thead><tr><th>Dikirim</th><th>No.</th><th class="r">Jumlah</th><th>Status</th></tr></thead><tbody>${inbox.map(x => `<tr><td>${dateLong(x.at.slice(0, 10))}</td><td>${esc(x.number)}</td><td class="r">${money(x.amount)}</td><td>${x.status === 'processed' ? '<span class="pill ok">Diterima &amp; dicatat</span>' : x.status === 'rejected' ? `<span class="pill bad">Ditolak</span> <span class="muted">${esc(x.reason || '')}</span>` : '<span class="pill due">Sedang diperiksa</span>'}</td></tr>`).join('')}</tbody></table>` : ''}</div>
<div class="card"><h2>Tagihan</h2>${bills.length ? `<table><thead><tr><th>No.</th><th>Tanggal</th><th>Jatuh tempo</th><th class="r">Total</th><th class="r">Sisa</th><th>Status</th></tr></thead><tbody>${bills.map(b => `<tr><td>${esc(b.number || '—')}</td><td>${dateLong(b.date)}</td><td>${b.dueDate ? dateLong(b.dueDate) : ''}</td><td class="r">${money(b.total, b.cur)}</td><td class="r"><b>${money(b.balance, b.cur)}</b></td><td>${st(b)}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">Belum ada tagihan.</p>'}</div>
${pos.length ? `<div class="card"><h2>Pesanan pembelian terbuka</h2><table><thead><tr><th>No. PO</th><th>Tanggal</th><th class="r">Total</th></tr></thead><tbody>${pos.map(p => `<tr><td>${esc(p.number)}</td><td>${dateLong(p.date)}</td><td class="r">${money(p.total, p.cur)}</td></tr>`).join('')}</tbody></table></div>` : ''}
${payments.length ? `<div class="card"><h2>Pembayaran diterima</h2><table><thead><tr><th>Tanggal</th><th>No.</th><th>Untuk tagihan</th><th class="r">Jumlah</th></tr></thead><tbody>${payments.map(p => `<tr><td>${dateLong(p.date)}</td><td>${esc(p.number)}</td><td>${esc(p.refs)}</td><td class="r">${money(p.amount, p.cur)}</td></tr>`).join('')}</tbody></table></div>` : ''}
<p class="muted" style="text-align:center;font-size:12px">Ada pertanyaan? Hubungi ${esc(co.name)}${co.email ? ' · ' + esc(co.email) : ''}${co.phone ? ' · ' + esc(co.phone) : ''}</p></div></body></html>`;
}

function simplePage(title, msg) {
  return `<!DOCTYPE html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)}</title></head>
<body style="font-family:system-ui,Arial,sans-serif;background:#f4f6f5;color:#1d2a24;display:grid;place-items:center;min-height:100vh;margin:0"><div style="background:#fff;padding:32px;border-radius:12px;border:1px solid #e3e8e5;max-width:420px;text-align:center"><h2 style="margin-top:0">${esc(title)}</h2><p>${esc(msg)}</p></div></body></html>`;
}

/* Email berisi dokumen HTML dari aplikasi (laporan rekening, slip gaji, laporan terjadwal).
   Gaya .print-doc diterjemahkan ke CSS ringkas karena klien email tidak memuat app.css. */
const DOC_CSS = `.print-doc{font-family:Arial,Helvetica,sans-serif;font-size:13px;color:#111}.pd-head{display:flex;justify-content:space-between;gap:20px;margin-bottom:18px}
.pd-title{text-align:right}.pd-title h1{font-size:22px;color:#0e7a4f;margin:0 0 8px}.pd-title td{padding:2px 0 2px 12px;text-align:right}.pd-logo{display:none}.pd-logo-img{max-height:60px}
table{border-collapse:collapse}.pd-lines,.rpt{width:100%}.pd-lines th,.rpt th{background:#eef5f1;text-align:left;padding:6px;font-size:12px}.pd-lines td,.rpt td{padding:6px;border-bottom:1px solid #e5e7eb}
.num{text-align:right}.muted{color:#666}.pre{white-space:pre-line}.k-total td,.k-grand td,.k-sub td,tfoot td{font-weight:700}.k-section td{font-weight:700;background:#f7f7f7}
.slip-net{display:flex;justify-content:space-between;padding:10px;background:#eef5f1;margin:12px 0;font-size:15px}.grid{display:block}.pd-sign{margin-top:24px;text-align:right}.pd-sign img{max-height:60px}
.pd-note{margin-top:16px;color:#444}.pd-foot{margin-top:16px;text-align:center;color:#666;font-size:12px}.no-print,.fc-chart{display:none}`;
function emailDocHTML({ co, intro, html, title }) {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>${DOC_CSS}</style></head><body style="margin:0;background:#f4f6f5;font-family:Arial,Helvetica,sans-serif;color:#1d2a24">
  <div style="max-width:760px;margin:0 auto;padding:24px"><div style="background:#fff;border-radius:10px;padding:24px;border:1px solid #e3e8e5">
  <div style="font-size:18px;font-weight:700;color:#0e7a4f;margin-bottom:12px">${esc(co.name || '')}</div>
  ${title ? `<h2 style="margin:0 0 6px">${esc(title)}</h2>` : ''}${intro ? `<div style="font-size:14px;line-height:1.6;margin-bottom:18px">${nl2br(intro)}</div>` : ''}
  ${html}</div><p style="font-size:12px;color:#888;text-align:center;margin-top:16px">Dikirim melalui BukuKas</p></div></body></html>`;
}
/* Buang elemen aktif dari HTML buatan klien sebelum dikirim lewat email */
const sanitizeDoc = h => String(h || '').slice(0, 2000000)
  .replace(/<\s*(script|iframe|object|embed|form|input|button|select|textarea|link|meta|base)\b[\s\S]*?(<\s*\/\s*\1\s*>|>)/gi, '')
  .replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
  .replace(/(href|src)\s*=\s*("|')\s*(javascript|vbscript):[^"']*\2/gi, '$1="#"')
  .replace(/src\s*=\s*("|')(?!data:image\/(png|jpe?g|gif|webp);base64,)[^"']*\1/gi, 'src=""');

module.exports = { vendorPortalPage, purchaseTotals, portalPage, emailDocHTML, sanitizeDoc, salesTotals, invoicePaid, docView, emailHTML, emailText, publicPage, simplePage, money, dateLong, esc, NOUN };
