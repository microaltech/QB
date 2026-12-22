'use strict';
/* =========================================================
   Pesanan penjualan, surat jalan (pengiriman sebagian),
   laporan rekening pelanggan (statement), kasir (POS),
   dan tampilan dokumen (logo, warna, tanda tangan)
   ========================================================= */

/* ---------- Daftar pesanan penjualan ---------- */
const SO_FILTERS = { '': 'Semua status', open: 'Terbuka', partial: 'Dikirim sebagian', 'est-accepted': 'Terkirim (belum difakturkan)', overdue: 'Terlambat dikirim', paid: 'Sudah difakturkan', closed: 'Ditutup' };
function pageSalesOrders(params) {
  const st = params.status || '';
  const rows = allTxns().filter(t => t.type === 'salesOrder' && (!st || t.status.key === st) && (!params.q || [t.party, t.num, t.memo].some(x => String(x || '').toLowerCase().includes(params.q.toLowerCase())))).sort((a, b) => b.date.localeCompare(a.date));
  const open = DB.salesOrders.filter(s => !['paid', 'closed'].includes(soStatus(s).key));
  const backlog = sum(open, so => { const p = soProgress(so); const t = salesTotals(so); const sub = t.subtotal || 1; return so.lines.reduce((a, l, i) => a + Math.max(0, num(l.qty) - (p[i]?.invoiced || 0)) * num(l.rate), 0) * t.total / sub * fx(so); });
  return pageHead('Pesanan Penjualan', `<button class="btn primary" data-new="salesOrder">${icon('plus', 16)} Pesanan baru</button>`) + tabs(SALES_TABS, '#/sales-orders') +
    `<div class="stat-row"><div class="card stat"><span class="muted">Pesanan terbuka</span><b>${open.length}</b></div>
      <div class="card stat"><span class="muted">Nilai belum difakturkan</span><b>${money(backlog)}</b></div>
      <a class="card stat" href="#/sales-orders?status=overdue"><span class="muted">Terlambat dikirim</span><b class="${open.some(s => soStatus(s).key === 'overdue') ? 'neg' : ''}">${open.filter(s => soStatus(s).key === 'overdue').length}</b></a></div>
    <div class="filters" data-filters><select class="input" name="status">${Object.entries(SO_FILTERS).map(([k, v]) => `<option value="${k}" ${st === k ? 'selected' : ''}>${v}</option>`).join('')}</select><input class="input search" name="q" placeholder="Cari pelanggan / nomor" value="${esc(params.q || '')}"></div>` +
    dataTable([
      { h: 'Tanggal', f: t => fmtDate(t.date) },
      { h: 'No.', f: t => txnLink(t) },
      { h: 'Pelanggan', f: t => `<a href="#/customer/${t.partyId}">${esc(t.party)}</a>` },
      { h: 'Tgl kirim', f: t => fmtDate(t.due) },
      { h: 'Progres', f: t => { const p = soProgress(getTxn('salesOrder', t.id)); const o = sum(p, x => x.ordered) || 1; return `<div class="progress" title="Dikirim ${Math.round(sum(p, x => Math.min(x.delivered, x.ordered)) / o * 100)}% · difakturkan ${Math.round(sum(p, x => Math.min(x.invoiced, x.ordered)) / o * 100)}%"><i style="width:${Math.round(sum(p, x => Math.min(x.delivered, x.ordered)) / o * 100)}%"></i></div>`; } },
      { h: 'Total', cls: 'num', f: t => money(t.total) },
      { h: 'Status', f: t => statusPill(t.status) },
      { h: '', cls: 'right', f: t => soActions(getTxn('salesOrder', t.id)) },
    ], rows, { empty: 'Belum ada pesanan penjualan. Pesanan dicatat sebelum barang dikirim dan tidak memengaruhi pembukuan.' });
}
function soActions(so) {
  if (!so || so.status === 'closed' || !can('write')) return '';
  const p = soProgress(so), b = [];
  if (p.some(x => x.delivered < x.ordered)) b.push(`<button class="btn sm link" data-so-deliver="${so.id}">Surat jalan</button>`);
  if (p.some(x => x.invoiced < x.ordered)) b.push(`<button class="btn sm link" data-so-dp="${so.id}" title="Faktur uang muka (DP)">Uang muka</button>`, `<button class="btn sm link" data-so-invoice="${so.id}">Faktur</button>`);
  return b.join('');
}
/* Pesanan → faktur. Barang yang sudah dikirim lewat surat jalan tidak mengurangi stok lagi (noStock). */
function convertSO(soId) {
  const so = getTxn('salesOrder', soId); if (!so) return;
  const p = soProgress(so);
  const t = templateFrom('salesOrder', so);
  const lines = [];
  so.lines.forEach((l, i) => {
    const pr = p[i] || { ordered: num(l.qty), delivered: 0, invoiced: 0 };
    const left = round2(pr.ordered - pr.invoiced);
    if (left <= 0) return;
    const shipped = round2(Math.max(0, Math.min(left, pr.delivered - pr.invoiced)));
    const base = { itemId: l.itemId, desc: l.desc, rate: l.rate, taxable: l.taxable, soLine: i, ...(l.uomF ? { uom: l.uom, uomF: l.uomF } : {}) };
    if (shipped > 0) lines.push(Object.assign({}, base, { qty: shipped, noStock: true }));
    if (left - shipped > 0) lines.push(Object.assign({}, base, { qty: round2(left - shipped) }));
  });
  if (!lines.length) { toast('Semua baris pesanan sudah difakturkan', 'err'); return; }
  if (typeof dpDeductLines === 'function') lines.push(...dpDeductLines(soId));
  Object.assign(t, { lines, note: DB.company.invoiceNote, terms: getCustomer(so.customerId)?.terms ?? DB.company.defaultTerms, warehouseId: so.warehouseId });
  delete t.shipDate; delete t.status;
  const dIds = DB.deliveries.filter(d => d.soId === soId && !d.invoiceId).map(d => d.id);
  return openSalesForm('invoice', null, { _doc: t, soId, deliveryIds: dIds });
}
/* Faktur dari surat jalan tanpa pesanan */
function convertDelivery(dId) {
  const d = getTxn('delivery', dId); if (!d) return;
  if (d.soId) return convertSO(d.soId);
  const c = getCustomer(d.customerId);
  return openSalesForm('invoice', null, { _doc: { customerId: d.customerId, email: c?.email || '', billAddr: c?.address || '', terms: c?.terms ?? DB.company.defaultTerms, taxRate: DB.company.taxRate, warehouseId: d.warehouseId, note: DB.company.invoiceNote, lines: d.lines.map(l => { const it = getItem(l.itemId); return { itemId: l.itemId, desc: l.desc || it?.name || '', qty: l.qty, rate: num(it?.price), taxable: it?.taxable !== false, noStock: true }; }) }, deliveryIds: [dId] });
}
/* Tautkan surat jalan ke faktur setelah disimpan */
formExt({
  types: ['invoice'],
  after: (type, saved) => {
    const ids = new Set(saved.deliveryIds || []);
    const ops = [];
    for (const d of DB.deliveries) {
      if (ids.has(d.id) && d.invoiceId !== saved.id) ops.push({ coll: 'deliveries', data: Object.assign({}, d, { invoiceId: saved.id }) });
      else if (!ids.has(d.id) && d.invoiceId === saved.id) ops.push({ coll: 'deliveries', data: Object.assign({}, d, { invoiceId: '' }) });
    }
    return ops;
  },
  unlink: (type, doc) => DB.deliveries.filter(d => d.invoiceId === doc.id).map(d => ({ coll: 'deliveries', data: Object.assign({}, d, { invoiceId: '' }) })),
});

/* ---------- Surat jalan ---------- */
function pageDeliveries(params) {
  const st = params.status || '';
  const list = DB.deliveries.filter(d => !st || (st === 'open' ? !d.invoiceId : !!d.invoiceId)).sort((a, b) => b.date.localeCompare(a.date));
  return pageHead('Surat Jalan', `<button class="btn primary" data-new="delivery">${icon('plus', 16)} Surat jalan baru</button>`) + tabs(SALES_TABS, '#/deliveries') +
    `<div class="filters" data-filters><select class="input" name="status"><option value="">Semua</option><option value="open" ${st === 'open' ? 'selected' : ''}>Belum difakturkan</option><option value="inv" ${st === 'inv' ? 'selected' : ''}>Sudah difakturkan</option></select></div>` +
    dataTable([
      { h: 'Tanggal', f: d => fmtDate(d.date) },
      { h: 'No.', f: d => `<a href="#" data-open="delivery" data-id="${d.id}">${esc(d.number || '')}</a>` },
      { h: 'Pelanggan', f: d => esc(partyName('customer', d.customerId)) },
      { h: 'Pesanan', f: d => d.soId ? `<a href="#" data-open="salesOrder" data-id="${d.soId}">${esc(getTxn('salesOrder', d.soId)?.number || '')}</a>` : '' },
      { h: 'Barang', f: d => (d.lines || []).map(l => `${_nf.format(l.qty)}× ${esc(getItem(l.itemId)?.name || l.desc || '')}`).join(', ') },
      ...(DB.warehouses.length > 1 ? [{ h: 'Gudang', f: d => esc(whName(d.warehouseId)) }] : []),
      ...(DB.deliveries.some(x => x.ship?.waybill) ? [{ h: 'Kiriman', f: d => d.ship?.waybill ? `<a href="#" data-ship-track="${d.id}">${shipPill(d.ship)}</a>` : '' }] : []),
      { h: 'Status', f: d => d.invoiceId ? `<a href="#" data-open="invoice" data-id="${d.invoiceId}">${statusPill({ key: 'paid', label: 'Faktur ' + (getTxn('invoice', d.invoiceId)?.number || '') })}</a>` : statusPill({ key: 'open', label: 'Belum difakturkan' }) },
      { h: '', cls: 'right', f: d => `<button class="btn sm link" data-print="delivery:${d.id}">Cetak</button>${!d.invoiceId && can('write') ? `<button class="btn sm link" data-dn-invoice="${d.id}">Buat faktur</button>` : ''}` },
    ], list, { empty: 'Belum ada surat jalan. Buat surat jalan dari pesanan penjualan untuk mengirim barang sebagian atau seluruhnya.' });
}
function openDeliveryForm(id, preset = {}) {
  const src = id ? getTxn('delivery', id) : null;
  const so = getTxn('salesOrder', src?.soId || preset.soId);
  const c0 = getCustomer(so?.customerId || preset.customerId);
  const d = src ? structuredClone(src) : { number: nextNumber('delivery'), date: todayISO(), customerId: so?.customerId || preset.customerId || '', soId: so?.id || '', shipAddr: c0?.shipAddress || c0?.address || '', warehouseId: so?.warehouseId || defaultWh(), courier: '', tracking: '', memo: '', lines: [] };
  const prog = so ? soProgress(so) : null;
  if (!src && so) d.lines = so.lines.map((l, i) => ({ itemId: l.itemId, desc: l.desc, soLine: i, ...(l.uomF ? { uom: l.uom, uomF: l.uomF } : {}), qty: Math.max(0, round2(prog[i].ordered - prog[i].delivered)) })).filter(l => l.itemId && getItem(l.itemId)?.type !== 'service');
  if (!d.lines.length) d.lines.push({ itemId: '', desc: '', qty: 1 });
  const ownQty = i => src ? sum(src.lines.filter(l => l.soLine === i), l => num(l.qty)) : 0;
  const row = l => {
    const pr = so && l.soLine != null ? prog[l.soLine] : null;
    return `<tr data-line><td>${lineMeta(l)}${so ? `<b>${esc(getItem(l.itemId)?.name || '')}</b><input type="hidden" name="itemId" value="${l.itemId}">` : `<select class="input" name="itemId">${options(DB.items.filter(i => i.type !== 'service' && (i.active !== false || i.id === l.itemId)), l.itemId || '', { blank: 'Pilih barang' })}</select>`}</td>
      <td><input class="input" name="desc" value="${esc(l.desc || '')}"></td>
      ${so ? `<td class="num muted">${pr ? _nf.format(pr.ordered) : ''}</td><td class="num muted">${pr ? _nf.format(pr.delivered - ownQty(l.soLine)) : ''}</td>` : ''}
      <td class="num muted" data-avail></td>
      <td><input class="input num" type="number" step="any" min="0" name="qty" value="${num(l.qty)}"></td>
      <td>${so ? '' : `<button class="icon-btn" type="button" data-del-line>${icon('trash', 15)}</button>`}</td></tr>`;
  };
  const body = `<form onsubmit="return false">${reconBanner('delivery', id)}
    <div class="grid g4">
      ${field('Pelanggan', so ? `<input class="input" value="${esc(partyName('customer', d.customerId))}" disabled><input type="hidden" name="customerId" value="${d.customerId}">` : partySelect('customerId', 'customer', d.customerId))}
      ${field('Tanggal kirim', `<input class="input" type="date" name="date" value="${d.date}">`)}
      ${field('No. Surat Jalan', `<input class="input" name="number" value="${esc(d.number || '')}">`)}
      ${DB.warehouses.length > 1 ? field('Dari gudang', `<select class="input" name="warehouseId">${whOptions(d.warehouseId)}</select>`) : '<div></div>'}
      ${field('Alamat kirim', `<textarea class="input" name="shipAddr" rows="2">${esc(d.shipAddr || '')}</textarea>`, 'span2')}
      ${field('Ekspedisi / kurir', `<input class="input" name="courier" value="${esc(d.courier || '')}" placeholder="mis. JNE, armada sendiri">`)}
      ${field('No. resi / plat kendaraan', `<input class="input" name="tracking" value="${esc(d.tracking || '')}">`)}
    </div>
    <table class="table lines"><thead><tr><th>Barang</th><th>Keterangan</th>${so ? '<th class="num">Dipesan</th><th class="num">Sudah dikirim</th>' : ''}<th class="num">Stok gudang</th><th class="num" style="width:130px">Kirim sekarang</th><th style="width:40px"></th></tr></thead><tbody data-lines>${d.lines.map(row).join('')}</tbody></table>
    ${so ? '' : '<div class="line-actions"><button class="btn sm" type="button" data-add-line>Tambah baris</button></div>'}
    ${field('Memo', `<input class="input" name="memo" value="${esc(d.memo || '')}">`)}
  </form>`;
  const extra = src ? (!src.invoiceId ? `<button class="btn ghost" data-act="dn-invoice">Buat faktur</button>` : '') + moreMenu([['print', 'Cetak surat jalan'], ['history', 'Riwayat perubahan']]) : '';
  const m = openModal({ title: src ? 'Surat Jalan ' + esc(src.number || '') : 'Surat Jalan' + (so ? ' · Pesanan ' + esc(so.number) : ''), size: 'xl', body, footer: txnFooter(!src, extra) });
  const f = $('form', m.el), tb = $('[data-lines]', f);
  const avail = () => $$('tr[data-line]', tb).forEach(tr => { const it = getItem($('[name=itemId]', tr).value); const wh = f.warehouseId?.value || defaultWh(); const own = src && (src.warehouseId || defaultWh()) === wh ? sum(src.lines.filter(l => l.itemId === it?.id), l => num(l.qty)) : 0; $('[data-avail]', tr).textContent = it ? _nf.format((it.type === 'bundle' ? bundleAvailable(it, wh) : qtyOnHand(it, wh)) + own) : ''; });
  f.addEventListener('change', avail); avail();
  bindPartyNew(f, s => { const c = getCustomer(s.value); if (c) f.shipAddr.value = c.shipAddress || c.address || ''; });
  f.addEventListener('click', e => { if (e.target.closest('[data-add-line]')) { tb.insertAdjacentHTML('beforeend', row({ qty: 1 })); avail(); } const x = e.target.closest('[data-del-line]'); if (x && $$('tr[data-line]', tb).length > 1) x.closest('tr').remove(); });
  if (src) {
    $('[data-act=delete]', m.el).onclick = async () => { if (src.invoiceId) { toast('Surat jalan sudah difakturkan. Hapus atau ubah fakturnya terlebih dahulu.', 'err'); return; } if (!await confirmDialog('Hapus surat jalan ini? Stok barang dikembalikan.', { okText: 'Hapus', danger: true })) return; try { await delRecord('deliveries', id); toast('Surat jalan dihapus'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
    bindMore(m, 'delivery', id, src);
    const di = $('[data-act=dn-invoice]', m.el); if (di) di.onclick = () => { m.close(); convertDelivery(id); };
  }
  bindSave(m, 'delivery', () => {
    const v = formData(f);
    if (!v.customerId) { toast('Pilih pelanggan', 'err'); return null; }
    const lines = $$('tr[data-line]', tb).map(tr => ({ itemId: $('[name=itemId]', tr).value, desc: $('[name=desc]', tr).value.trim(), qty: num($('[name=qty]', tr).value), ...readLineMeta(tr) })).filter(l => l.itemId && l.qty > 0);
    if (!lines.length) { toast('Isi jumlah barang yang dikirim', 'err'); return null; }
    if (so) for (const l of lines) { const pr = prog[l.soLine]; if (pr && l.qty > round2(pr.ordered - pr.delivered + ownQty(l.soLine)) + 0.0001) { toast(`Jumlah kirim ${getItem(l.itemId)?.name} melebihi sisa pesanan`, 'err'); return null; } }
    return Object.assign(src ? structuredClone(src) : {}, { customerId: v.customerId, soId: so?.id || '', date: v.date, number: v.number.trim(), warehouseId: v.warehouseId || defaultWh(), shipAddr: v.shipAddr, courier: v.courier, tracking: v.tracking, memo: v.memo, lines });
  }, () => openDeliveryForm(null, so ? { soId: so.id } : {}));
  return m;
}
Object.assign(OPEN_EXT, { delivery: (id, p) => openDeliveryForm(id, p) });

/* ---------- Statement (laporan rekening) pelanggan ---------- */
function statementData(customerId, from, to) {
  const c = getCustomer(customerId);
  const rows = [];
  const push = (date, type, d, desc, charge, credit) => rows.push({ date, type, id: d.id, num: d.number || '', desc, charge: round2(charge), credit: round2(credit) });
  for (const i of DB.invoices) if (i.customerId === customerId) push(i.date, 'invoice', i, `Faktur${i.dueDate ? ' · jatuh tempo ' + fmtDate(i.dueDate) : ''}`, salesTotals(i).total * fx(i), 0);
  for (const p of DB.payments) if (p.customerId === customerId) push(p.date, 'payment', p, 'Pembayaran' + (p.method ? ' · ' + p.method : ''), 0, paymentAmount(p) * fx(p));
  for (const cm of DB.creditMemos) if (cm.customerId === customerId) push(cm.date, 'creditMemo', cm, 'Nota kredit', 0, salesTotals(cm).total * fx(cm));
  rows.sort((a, b) => a.date.localeCompare(b.date) || (a.charge ? -1 : 1));
  const open = round2(sum(rows.filter(r => r.date < from), r => r.charge - r.credit));
  let bal = open;
  const lines = rows.filter(r => r.date >= from && r.date <= to).map(r => { bal = round2(bal + r.charge - r.credit); return { ...r, bal }; });
  const aging = [0, 0, 0, 0, 0];
  for (const i of DB.invoices.filter(i => i.customerId === customerId && i.date <= to)) { const b = invoiceBalance(i) * fx(i); if (b <= 0.004) continue; const late = daysBetween(i.dueDate || i.date, to); aging[late <= 0 ? 0 : late <= 30 ? 1 : late <= 60 ? 2 : late <= 90 ? 3 : 4] += b; }
  return { c, open, lines, close: bal, aging, from, to };
}
function statementHTML(s) {
  const co = DB.company, tpl = co.invoiceTemplate || {};
  return `<div class="print-doc tpl-${esc(tpl.layout || 'classic')}" style="--pd:${/^#[0-9a-f]{6}$/i.test(tpl.color || '') ? tpl.color : '#0e7a4f'}">
    <div class="pd-head"><div>${pdLogo(co)}<h2>${esc(co.legalName || co.name)}</h2><div class="pre">${esc(co.address)}</div><div>${esc(co.phone || '')} · ${esc(co.email || '')}</div></div>
      <div class="pd-title"><h1>LAPORAN REKENING</h1><table><tr><td>Periode</td><td>${fmtDate(s.from)} – ${fmtDate(s.to)}</td></tr><tr><td>Saldo akhir</td><td><b>${money(s.close)}</b></td></tr></table></div></div>
    <div class="pd-bill"><div class="muted">KEPADA</div><b>${esc(s.c.company || s.c.name)}</b><div class="pre">${esc(s.c.address || '')}</div></div>
    <table class="pd-lines"><thead><tr><th>Tanggal</th><th>Transaksi</th><th>Keterangan</th><th class="num">Tagihan</th><th class="num">Pembayaran/kredit</th><th class="num">Saldo</th></tr></thead><tbody>
      <tr><td>${fmtDate(s.from)}</td><td></td><td><b>Saldo awal</b></td><td></td><td></td><td class="num"><b>${money(s.open, false)}</b></td></tr>
      ${s.lines.map(r => `<tr><td>${fmtDate(r.date)}</td><td>${esc(TXN_TYPES[r.type].label)} ${esc(r.num)}</td><td>${esc(r.desc)}</td><td class="num">${r.charge ? money(r.charge, false) : ''}</td><td class="num">${r.credit ? money(r.credit, false) : ''}</td><td class="num">${money(r.bal, false)}</td></tr>`).join('')}
    </tbody></table>
    <table class="pd-lines aging"><thead><tr><th class="num">Belum jatuh tempo</th><th class="num">1–30 hari</th><th class="num">31–60 hari</th><th class="num">61–90 hari</th><th class="num">&gt; 90 hari</th><th class="num">Total terutang</th></tr></thead>
      <tbody><tr>${s.aging.map(v => `<td class="num">${money(v, false)}</td>`).join('')}<td class="num"><b>${money(sum(s.aging, v => v), false)}</b></td></tr></tbody></table>
    ${co.payInstructions ? `<div class="pd-note pre"><b>Cara pembayaran</b>\n${esc(co.payInstructions)}</div>` : ''}
    ${pdSign(co)}${tpl.footer ? `<div class="pd-foot">${esc(tpl.footer)}</div>` : ''}</div>`;
}
function openStatement(customerId) {
  const T = todayISO();
  let from = addMonths(T, -2), to = T;
  const m = openModal({ title: 'Laporan rekening · ' + esc(partyName('customer', customerId)), size: 'xl', cls: 'printable',
    body: `<div class="filters no-print"><label class="inline-field"><span>Dari</span><input class="input" type="date" data-sf value="${from}"></label><label class="inline-field"><span>Sampai</span><input class="input" type="date" data-st value="${to}"></label></div><div data-stmt></div>`,
    footer: `<button class="btn" data-close>Tutup</button>${isRemote() ? `<button class="btn" data-mail>${icon('mail', 16)} Kirim email</button>` : ''}<button class="btn primary" data-print>${icon('print', 16)} Cetak / PDF</button>` });
  const draw = () => { from = $('[data-sf]', m.el).value; to = $('[data-st]', m.el).value; $('[data-stmt]', m.el).innerHTML = statementHTML(statementData(customerId, from, to)); };
  m.el.addEventListener('change', draw); draw();
  $('[data-print]', m.el).onclick = () => window.print();
  const mb = $('[data-mail]', m.el);
  if (mb) mb.onclick = async () => { mb.disabled = true; try { await emailStatement(customerId, from, to); toast('Laporan rekening terkirim'); } catch (e) { toast(errMsg(e), 'err'); } finally { mb.disabled = false; } };
}
async function emailStatement(customerId, from, to) {
  const s = statementData(customerId, from, to);
  if (!s.c.email) throw new Error(`${s.c.name} belum memiliki email`);
  return apiFetch('POST', '/email/html', { kind: 'statement', ref: customerId, to: s.c.email, subject: `Laporan rekening ${DB.company.name} · ${fmtDate(from)}–${fmtDate(to)}`, intro: `Yth. ${s.c.name},\n\nBerikut laporan rekening Anda periode ${fmtDate(from)} s/d ${fmtDate(to)} dengan saldo akhir ${money(s.close)}.`, html: statementHTML(s) });
}
async function bulkStatements() {
  const T = todayISO();
  const list = DB.customers.filter(c => c.active !== false && c.email && partyBalance('customer', c.id) > 0.5);
  if (!list.length) { toast('Tidak ada pelanggan bersaldo terbuka yang memiliki email', 'err'); return; }
  const m = openModal({ title: 'Kirim laporan rekening massal', size: 'md', body: `<form onsubmit="return false" class="stack-form">
    <div class="grid g2">${field('Dari', `<input class="input" type="date" name="from" value="${addMonths(T, -2)}">`)}${field('Sampai', `<input class="input" type="date" name="to" value="${T}">`)}</div>
    <div class="check-list">${list.map(c => `<label class="check"><input type="checkbox" name="c" value="${c.id}" checked> ${esc(c.name)} <span class="muted small">${esc(c.email)} · ${money(partyBalance('customer', c.id))}</span></label>`).join('')}</div></form>`,
    footer: `<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Kirim</button>` });
  $('[data-ok]', m.el).onclick = async () => {
    const f = $('form', m.el), ids = $$('[name=c]:checked', f).map(i => i.value);
    const b = $('[data-ok]', m.el); b.disabled = true;
    let ok = 0, fail = 0;
    for (const id of ids) { b.textContent = `Mengirim ${ok + fail + 1}/${ids.length}…`; try { await emailStatement(id, f.from.value, f.to.value); ok++; } catch (_) { fail++; } }
    toast(`${ok} laporan rekening terkirim${fail ? `, ${fail} gagal` : ''}`, fail ? 'err' : undefined); m.close();
  };
}

/* ---------- Kasir (POS) ---------- */
let POS = null;
function posState() { if (!POS) POS = { cart: [], adj: [], customerId: '', method: 'Tunai', depositAcct: firstBank(), q: '', paid: '' }; return POS; }
function pagePOS() {
  const s = posState();
  afterRender(bindPOS);
  return `<div class="pos-layout">
    <div class="pos-items card"><div class="filters"><input class="input" data-posq placeholder="Cari produk atau pindai barcode/SKU lalu Enter" value="${esc(s.q)}" autofocus><button class="btn" data-pos-scan title="Pindai barcode dengan kamera">${icon('camera', 16)} Pindai</button></div>
      <div class="pos-grid" data-posgrid>${posGrid(s.q)}</div></div>
    <div class="pos-cart card"><div class="pos-head"><h3>Keranjang</h3><button class="btn sm ghost" data-pos-clear>Kosongkan</button></div>
      <div data-poscart></div></div></div>`;
}
function posGrid(q) {
  q = (q || '').toLowerCase();
  const items = DB.items.filter(i => i.active !== false && (!q || [i.name, i.sku, i.barcode].some(x => String(x || '').toLowerCase().includes(q)))).sort((a, b) => a.name.localeCompare(b.name)).slice(0, 60);
  return items.map(i => { const st = i.type === 'inventory' ? qtyOnHand(i) : i.type === 'bundle' ? bundleAvailable(i) : null; return `<button class="pos-item" data-pos-add="${i.id}"><b>${esc(i.name)}</b><span>${money(i.price)}</span>${st != null ? `<small class="${st <= 0 ? 'neg' : 'muted'}">Stok ${_nf.format(st)}</small>` : ''}</button>`; }).join('') || '<div class="empty">Produk tidak ditemukan.</div>';
}
/* Baris keranjang + penyesuaian (voucher, kartu hadiah, poin) sebagai baris negatif tanpa pajak */
const POS_ADJ_LINES = [];
function posLines() {
  const s = posState();
  const lines = s.cart.map(c => ({ itemId: c.itemId, desc: c.name, qty: c.qty, rate: c.rate, taxable: c.taxable }));
  for (const f of POS_ADJ_LINES) lines.push(...f(s, lines));
  return lines;
}
function posTotals() {
  return salesTotals({ lines: posLines(), discountPct: 0, taxRate: posTax().rate });
}
function drawPOSCart() {
  const s = posState(), box = $('[data-poscart]'); if (!box) return;
  if (typeof priceFor === 'function') for (const c of s.cart) { const it = getItem(c.itemId); if (it) { const pr = priceFor(it, s.customerId, c.qty, todayISO()); c.rate = pr.price; c.note = pr.note; } }
  const t = posTotals();
  const change = num(s.paid) - t.total;
  box.innerHTML = `${s.cart.length ? `<table class="table pos-lines">${s.cart.map((c, i) => `<tr><td><b>${esc(c.name)}</b><div class="muted small">${money(c.rate)}${c.note ? ` · <span class="pos">${esc(c.note)}</span>` : ''}</div></td><td><div class="qty"><button class="icon-btn" data-pos-dec="${i}">−</button><input class="input num xs" data-pos-qty="${i}" value="${c.qty}"><button class="icon-btn" data-pos-inc="${i}">+</button></div></td><td class="num">${money(c.qty * c.rate, false)}</td></tr>`).join('')}</table>` : '<div class="empty">Pilih produk di sebelah kiri.</div>'}
    <div class="totals"><div><span>Subtotal</span><b>${money(t.subtotal)}</b></div><div><span>${esc(posTax().name)} ${posTax().rate}%</span><b>${money(t.tax)}</b></div><div class="grand"><span>Total</span><b>${money(t.total)}</b></div></div>
    <div class="grid g2">
      ${field('Pelanggan', `<select class="input" data-pos-f="customerId">${options(activeOnly(DB.customers, s.customerId), s.customerId, { blank: 'Pelanggan umum' })}</select>`)}
      ${field('Metode', `<select class="input" data-pos-f="method">${['Tunai', 'QRIS', 'Kartu debit', 'Kartu kredit', 'Transfer bank', 'E-wallet'].map(x => `<option ${x === s.method ? 'selected' : ''}>${x}</option>`).join('')}</select>`)}
      ${field('Masuk ke', `<select class="input" data-pos-f="depositAcct">${acctOptions(s.depositAcct, isPayAcct, null)}</select>`)}
      ${field('Dibayar', `<input class="input num" type="number" step="any" data-pos-f="paid" value="${esc(s.paid)}" placeholder="${round2(t.total)}">`)}
    </div>
    ${typeof posExtraHTML === 'function' ? posExtraHTML(s, t) : ''}
    ${s.method === 'Tunai' && num(s.paid) ? `<div class="pos-change ${change < 0 ? 'neg' : ''}">${change < 0 ? 'Kurang' : 'Kembalian'} <b>${money(Math.abs(change))}</b></div>` : ''}
    <div class="pos-quick">${[t.total, Math.ceil(t.total / 50000) * 50000, Math.ceil(t.total / 100000) * 100000].filter((v, i, a) => v > 0 && a.indexOf(v) === i).map(v => `<button class="btn sm" data-pos-paid="${v}">${money(v)}</button>`).join('')}</div>
    <button class="btn primary block" data-pos-pay ${s.cart.length ? '' : 'disabled'}>${icon('check', 16)} Bayar ${money(t.total)}</button>`;
}
function bindPOS() {
  const s = posState();
  drawPOSCart();
  const q = $('[data-posq]');
  if (!q) return;
  const sc = $('[data-pos-scan]');
  if (sc) sc.onclick = () => openScanner(code => { const it = itemByCode(code); if (it) { posAdd(it.id); toast('+1 ' + it.name); } else toast('Kode ' + code + ' tidak dikenal', 'err'); }, { title: 'Pindai produk', continuous: true });
  q.addEventListener('input', () => { s.q = q.value; $('[data-posgrid]').innerHTML = posGrid(s.q); });
  q.addEventListener('keydown', e => { if (e.key !== 'Enter') return; const v = q.value.trim().toLowerCase(); const it = (typeof itemByCode === 'function' ? itemByCode(v) : null) || DB.items.find(i => i.active !== false && String(i.sku || '').toLowerCase() === v) || DB.items.filter(i => i.active !== false && i.name.toLowerCase().includes(v))[0]; if (it) { posAdd(it.id); q.value = ''; s.q = ''; $('[data-posgrid]').innerHTML = posGrid(''); } });
  const root = $('.pos-layout');
  root.addEventListener('click', e => {
    let el;
    if ((el = e.target.closest('[data-pos-add]'))) return posAdd(el.dataset.posAdd);
    if ((el = e.target.closest('[data-pos-inc]'))) { s.cart[+el.dataset.posInc].qty++; return drawPOSCart(); }
    if ((el = e.target.closest('[data-pos-dec]'))) { const c = s.cart[+el.dataset.posDec]; c.qty--; if (c.qty <= 0) s.cart.splice(+el.dataset.posDec, 1); return drawPOSCart(); }
    if ((el = e.target.closest('[data-pos-paid]'))) { s.paid = el.dataset.posPaid; return drawPOSCart(); }
    if (e.target.closest('[data-pos-clear]')) { s.cart = []; s.adj = []; s.paid = ''; return drawPOSCart(); }
    if (e.target.closest('[data-pos-pay]')) return posCheckout();
  });
  root.addEventListener('change', e => {
    const k = e.target.dataset.posF, i = e.target.dataset.posQty;
    if (k) { s[k] = e.target.value; drawPOSCart(); }
    if (i != null) { const v = num(e.target.value); if (v > 0) s.cart[+i].qty = v; else s.cart.splice(+i, 1); drawPOSCart(); }
  });
}
function posAdd(itemId) {
  const s = posState(), it = getItem(itemId); if (!it) return;
  const c = s.cart.find(x => x.itemId === itemId);
  if (c) c.qty++; else s.cart.push({ itemId, name: it.name, rate: num(it.price), qty: 1, taxable: it.taxable !== false });
  const line = c || s.cart.at(-1);
  if (typeof priceFor === 'function') { const pr = priceFor(it, s.customerId, line.qty, todayISO()); line.rate = pr.price; line.note = pr.note; }
  drawPOSCart();
}
async function posCheckout() {
  const s = posState();
  if (!can('write')) { toast('Peran Anda hanya dapat melihat data', 'err'); return; }
  const t = posTotals();
  if (s.method === 'Tunai' && s.paid !== '' && num(s.paid) < t.total - 0.004) { toast('Uang yang dibayar kurang', 'err'); return; }
  if (!await closeGuard([todayISO()])) return;
  if (typeof posBeforeCheckout === 'function' && !(await posBeforeCheckout(s, t))) return;
  let cust = s.customerId;
  const ops = [];
  if (!cust) {
    let walk = DB.customers.find(c => c.posDefault);
    if (!walk) { walk = { id: uid(), name: 'Pelanggan Umum (Kasir)', posDefault: true, terms: 0, active: true }; ops.push({ coll: 'customers', data: walk }); }
    cust = walk.id;
  }
  const doc = { id: uid(), created: new Date().toISOString(), number: nextNumber('salesReceipt'), date: todayISO(), customerId: cust, method: s.method, depositAcct: s.depositAcct, taxRate: posTax().rate, ...(posTax().kind ? { taxKind: posTax().kind } : {}), discountPct: 0, posSale: true, memo: 'Penjualan kasir', note: '', lines: posLines(), paidCash: num(s.paid) || round2(t.total), warehouseId: defaultWh() };
  if (typeof posDecorateSale === 'function') posDecorateSale(doc, s);
  ops.push({ coll: 'salesReceipts', data: doc });
  try { await commitBatch(ops, 'Penjualan kasir ' + doc.number); bumpNumber('salesReceipt', doc.number); } catch (e) { toast(errMsg(e), 'err'); return; }
  const saved = getTxn('salesReceipt', doc.id) || doc;
  POS.cart = []; POS.adj = []; POS.paid = ''; POS.customerId = '';
  toast(`Penjualan ${doc.number} tersimpan`);
  printReceipt(saved);
  drawPOSCart(); const g = $('[data-posgrid]'); if (g) g.innerHTML = posGrid(POS.q);
}
function printReceipt(d) {
  const co = DB.company, t = salesTotals(d);
  const html = `<div class="receipt58"><div class="c"><b>${esc(co.name)}</b><br>${esc(co.address || '').replace(/\n/g, '<br>')}${co.phone ? '<br>' + esc(co.phone) : ''}</div><hr>
    <div>${esc(d.number)}<span class="r">${fmtDate(d.date)} ${new Date().toTimeString().slice(0, 5)}</span></div>${API.user ? `<div>Kasir: ${esc(API.user.name)}</div>` : ''}<hr>
    ${d.lines.map(l => `<div>${esc(l.desc)}</div><div>&nbsp;${_nf.format(l.qty)} x ${_nf.format(l.rate)}<span class="r">${_nf.format(l.qty * l.rate)}</span></div>`).join('')}<hr>
    <div>Subtotal<span class="r">${_nf.format(t.subtotal)}</span></div><div>${esc(d.taxKind === 'pbjt' ? 'PBJT' : co.taxName || 'PPN')} ${num(d.taxRate)}%<span class="r">${_nf.format(t.tax)}</span></div>
    <div><b>TOTAL</b><span class="r"><b>${_nf.format(t.total)}</b></span></div><div>${esc(d.method)}<span class="r">${_nf.format(d.paidCash || t.total)}</span></div>
    ${num(d.paidCash) > t.total ? `<div>Kembali<span class="r">${_nf.format(d.paidCash - t.total)}</span></div>` : ''}${typeof posReceiptExtra === 'function' ? posReceiptExtra(d) : ''}<hr><div class="c">Terima kasih</div></div>`;
  const m = openModal({ title: 'Struk ' + esc(d.number), size: 'sm', body: html, cls: 'printable print-receipt', footer: `<button class="btn" data-close>Tutup</button><button class="btn primary" data-print>${icon('print', 16)} Cetak struk</button>` });
  $('[data-print]', m.el).onclick = () => window.print();
}

/* ---------- Tampilan dokumen ---------- */
function pageDocSettings() {
  const t = DB.company.invoiceTemplate || {};
  afterRender(bindDocSettings);
  return pageHead('Tampilan Dokumen') + settingsTabs('#/doc-settings') + `<div class="doc-settings">
    <form class="card stack-form" data-docset onsubmit="return false">
      ${field('Tata letak', `<select class="input" name="layout">${[['classic', 'Klasik'], ['modern', 'Modern (blok warna)'], ['compact', 'Ringkas']].map(([k, v]) => `<option value="${k}" ${(t.layout || 'classic') === k ? 'selected' : ''}>${v}</option>`).join('')}</select>`)}
      ${field('Bahasa dokumen', `<select class="input" name="lang">${[['id', 'Bahasa Indonesia'], ['en', 'English'], ['both', 'Dwibahasa (Indonesia / English)']].map(([k, v]) => `<option value="${k}" ${(t.lang || 'id') === k ? 'selected' : ''}>${v}</option>`).join('')}</select>`)}
      ${field('Warna aksen', `<input class="input" type="color" name="color" value="${/^#[0-9a-f]{6}$/i.test(t.color || '') ? t.color : '#0e7a4f'}">`)}
      ${field('Logo (PNG/JPG, maks. lebar 600px)', `<div class="img-pick"><img data-logo-prev ${safeImg(t.logo) ? `src="${t.logo}"` : 'hidden'}><input type="file" accept="image/*" data-img="logo"><button class="btn sm ghost" type="button" data-img-clear="logo">Hapus</button></div>`)}
      ${field('Tanda tangan / stempel (PNG transparan)', `<div class="img-pick"><img data-signature-prev ${safeImg(t.signature) ? `src="${t.signature}"` : 'hidden'}><input type="file" accept="image/*" data-img="signature"><button class="btn sm ghost" type="button" data-img-clear="signature">Hapus</button></div>`)}
      <div class="grid g2">${field('Nama penanda tangan', `<input class="input" name="signerName" value="${esc(t.signerName || '')}">`)}${field('Jabatan', `<input class="input" name="signerTitle" value="${esc(t.signerTitle || '')}">`)}</div>
      ${field('Catatan kaki dokumen', `<textarea class="input" name="footer" rows="2" placeholder="mis. Barang yang sudah dibeli tidak dapat dikembalikan.">${esc(t.footer || '')}</textarea>`)}
      <div><button class="btn primary" data-docset-save>Simpan tampilan</button></div>
    </form>
    <div class="card doc-preview" data-docprev></div></div>`;
}
function bindDocSettings() {
  const f = $('[data-docset]'); if (!f) return;
  const imgs = { logo: safeImg(DB.company.invoiceTemplate?.logo), signature: safeImg(DB.company.invoiceTemplate?.signature) };
  const cur = () => { const d = formData(f); return Object.assign({}, DB.company.invoiceTemplate || {}, { layout: d.layout, lang: ['en', 'both'].includes(d.lang) ? d.lang : 'id', color: d.color, signerName: d.signerName.trim(), signerTitle: d.signerTitle.trim(), footer: d.footer.trim(), logo: imgs.logo, signature: imgs.signature }); };
  const sample = DB.invoices.slice().sort((a, b) => b.date.localeCompare(a.date))[0] || { number: 'INV-0001', date: todayISO(), dueDate: addDays(todayISO(), 14), customerId: DB.customers[0]?.id, taxRate: DB.company.taxRate, lines: [{ desc: 'Contoh produk', qty: 2, rate: 150000, taxable: true }], note: DB.company.invoiceNote };
  const preview = () => { const save = DB.company; DB.company = Object.assign({}, save, { invoiceTemplate: cur() }); try { $('[data-docprev]').innerHTML = printDocHTML('invoice', sample); } finally { DB.company = save; } };
  f.addEventListener('input', preview); f.addEventListener('change', async e => {
    const k = e.target.dataset.img; if (!k || !e.target.files[0]) { preview(); return; }
    try { imgs[k] = await resizeImage(e.target.files[0], k === 'logo' ? 600 : 500, k === 'logo' ? 240 : 200); const p = $(`[data-${k}-prev]`, f); p.src = imgs[k]; p.hidden = false; } catch (err) { toast('Gambar tidak dapat dibaca', 'err'); }
    preview();
  });
  f.addEventListener('click', async e => {
    const c = e.target.closest('[data-img-clear]'); if (c) { imgs[c.dataset.imgClear] = ''; $(`[data-${c.dataset.imgClear}-prev]`, f).hidden = true; preview(); }
    if (e.target.closest('[data-docset-save]')) {
      const prev = DB.company; DB.company = Object.assign({}, prev, { invoiceTemplate: cur() });
      try { await saveCompanySettings(); toast('Tampilan dokumen tersimpan'); } catch (err) { DB.company = prev; toast(errMsg(err), 'err'); }
    }
  });
  preview();
}
/* Perkecil gambar lewat canvas agar tersimpan ringkas sebagai data URL */
function resizeImage(file, maxW, maxH) {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onerror = rej;
    r.onload = () => { const img = new Image(); img.onerror = rej; img.onload = () => {
      const k = Math.min(1, maxW / img.width, maxH / img.height), c = document.createElement('canvas');
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      const png = c.toDataURL('image/png');
      res(png.length > 200000 ? c.toDataURL('image/jpeg', 0.85) : png);
    }; img.src = r.result; };
    r.readAsDataURL(file);
  });
}
