'use strict';
/* =========================================================
   Kirim dokumen lewat email, tautan pembayaran, pengingat
   ========================================================= */
const DOC_NOUN = { invoice: 'Faktur', estimate: 'Penawaran', creditMemo: 'Nota Kredit', salesReceipt: 'Kuitansi', purchaseOrder: 'Pesanan Pembelian' };
function defaultEmail(type, d, kind = 'send') {
  const co = DB.company, noun = DOC_NOUN[type];
  const party = type === 'purchaseOrder' ? getVendor(d.vendorId) : getCustomer(d.customerId);
  const cur = curOf(d);
  const total = type === 'purchaseOrder' ? purchaseTotals(d).total : salesTotals(d).total;
  const bal = type === 'invoice' ? invoiceBalance(d) : total;
  if (kind === 'reminder') return {
    subject: `Pengingat: Faktur ${d.number} dari ${co.name} telah jatuh tempo`,
    message: `Yth. ${party?.name || 'Bapak/Ibu'},\n\nKami ingin mengingatkan bahwa faktur ${d.number} sebesar ${moneyC(bal, cur)} telah jatuh tempo pada ${fmtDateLong(d.dueDate)}. Mohon abaikan pesan ini jika pembayaran sudah dilakukan.\n\nTerima kasih,\n${co.name}`,
  };
  const lines = {
    invoice: `Terlampir faktur ${d.number} sebesar ${moneyC(bal, cur)} yang jatuh tempo pada ${fmtDateLong(d.dueDate)}.`,
    estimate: `Terlampir penawaran ${d.number} sebesar ${moneyC(total, cur)}, berlaku sampai ${fmtDateLong(d.expiryDate)}.`,
    creditMemo: `Terlampir nota kredit ${d.number} sebesar ${moneyC(total, cur)}.`,
    salesReceipt: `Terima kasih atas pembayaran Anda. Terlampir kuitansi ${d.number} sebesar ${moneyC(total, cur)}.`,
    purchaseOrder: `Terlampir pesanan pembelian ${d.number}. Mohon konfirmasi ketersediaan dan tanggal pengiriman.`,
  };
  return { subject: `${noun} ${d.number} dari ${co.name}`, message: `Yth. ${party?.name || 'Bapak/Ibu'},\n\n${lines[type]}\n\nSalam,\n${co.name}` };
}
function openEmailDialog(type, id, kind = 'send') {
  const d = getTxn(type, id); if (!d) return;
  const party = type === 'purchaseOrder' ? getVendor(d.vendorId) : getCustomer(d.customerId);
  const to = d.email || party?.email || '';
  const def = defaultEmail(type, d, kind);
  const remote = isRemote();
  const body = `<form onsubmit="return false" class="stack-form">
    ${remote ? '' : '<div class="alert info">Mode lokal tidak dapat mengirim email langsung. Tombol di bawah akan membuka aplikasi email Anda dengan isi pesan yang sudah disiapkan; lampirkan PDF dari menu Cetak.</div>'}
    ${field('Kepada', `<input class="input" name="to" value="${esc(to)}" placeholder="email@pelanggan.com, ...">`)}
    ${remote ? field('Cc', `<input class="input" name="cc" value="${esc(DB.company.email || '')}">`) : ''}
    ${field('Subjek', `<input class="input" name="subject" value="${esc(def.subject)}">`)}
    ${field('Pesan', `<textarea class="input" name="message" rows="8">${esc(def.message)}</textarea>`)}
    ${remote && type === 'invoice' ? '<p class="muted small">Email berisi ringkasan faktur dan tombol <b>Lihat &amp; bayar faktur</b> yang membuka halaman faktur online beserta cara pembayaran.</p>' : ''}
  </form><div data-log class="muted small"></div>`;
  const m = openModal({ title: (kind === 'reminder' ? 'Kirim pengingat · ' : 'Kirim ') + DOC_NOUN[type] + ' ' + esc(d.number || ''), size: 'lg', body, footer: `<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>${icon('mail', 16)} ${remote ? 'Kirim' : 'Buka aplikasi email'}</button>` });
  const f = $('form', m.el);
  if (remote) apiFetch('GET', '/email/log?docId=' + encodeURIComponent(id)).then(r => { if (r.entries.length) $('[data-log]', m.el).innerHTML = 'Riwayat: ' + r.entries.map(e => `${new Date(e.at).toLocaleString('id-ID')} → ${esc(e.to_addr)} (${e.status === 'sent' ? 'terkirim' : 'gagal: ' + esc(e.error || '')})`).join('<br>'); }).catch(() => {});
  $('[data-ok]', m.el).onclick = async e => {
    const v = formData(f);
    if (!v.to.trim()) { toast('Isi alamat email tujuan', 'err'); return; }
    if (!remote) { location.href = `mailto:${encodeURIComponent(v.to)}?subject=${encodeURIComponent(v.subject)}&body=${encodeURIComponent(v.message)}`; m.close(); return; }
    e.target.disabled = true;
    try {
      await apiFetch('POST', '/email/send', { coll: COLLECTION[type], id, to: v.to, cc: v.cc, subject: v.subject, message: v.message, kind });
      toast('Email terkirim ke ' + v.to); m.close();
      if (type === 'estimate' && d.status === 'pending' && !d.sentAt) { try { await putRecord('estimates', Object.assign({}, d, { sentAt: new Date().toISOString() })); } catch (_) { /* abaikan */ } }
    } catch (err) { toast(errMsg(err), 'err'); }
    finally { e.target.disabled = false; }
  };
}
async function copyShareLink(type, id) {
  try {
    const r = await apiFetch('POST', '/share', { coll: COLLECTION[type], id });
    const url = location.origin + r.url;
    try { await navigator.clipboard.writeText(url); toast('Tautan pembayaran disalin'); }
    catch (_) { await promptDialog('Salin tautan berikut:', { title: 'Tautan pembayaran', value: url, okText: 'Tutup' }); }
  } catch (e) { toast(errMsg(e), 'err'); }
}
async function sendOverdueReminders() {
  const list = DB.invoices.filter(i => docStatus('invoice', i).key === 'overdue');
  const noMail = list.filter(i => !(i.email || getCustomer(i.customerId)?.email)).length;
  if (!await confirmDialog(`Kirim email pengingat untuk <b>${list.length - noMail}</b> faktur jatuh tempo?${noMail ? `<br><span class="muted">${noMail} faktur dilewati karena pelanggan tidak memiliki email.</span>` : ''}`, { okText: 'Kirim pengingat' })) return;
  try {
    const r = await apiFetch('POST', '/email/reminders', { ids: list.map(i => i.id) });
    toast(`${r.sent} pengingat terkirim${r.failed ? `, ${r.failed} gagal` : ''}${r.skipped ? `, ${r.skipped} dilewati` : ''}`, r.failed ? 'err' : 'ok');
  } catch (e) { toast(errMsg(e), 'err'); }
}
