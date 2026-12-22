'use strict';
/* =========================================================
   Daftar harga & harga bertingkat, promo, komisi sales,
   faktur uang muka (DP) dari pesanan, portal pelanggan
   ========================================================= */

/* ---------- Penentuan harga ----------
   priceList: { name, pct (diskon % dari harga standar, opsional), entries:[{itemId, minQty, price}] }
   promo:     { name, from, to, itemIds:[] (kosong = semua), minQty, pct, active } */
function priceFor(item, customerId, qty = 1, date = todayISO()) {
  if (!item) return { price: 0, note: '' };
  let price = num(item.price), note = '';
  const c = customerId ? getCustomer(customerId) : null;
  const pl = c?.priceListId ? byId('priceLists', c.priceListId) : null;
  if (pl) {
    const tier = (pl.entries || []).filter(e => e.itemId === item.id && num(e.minQty || 1) <= qty).sort((a, b) => num(b.minQty) - num(a.minQty))[0];
    if (tier) { price = num(tier.price); note = pl.name + (num(tier.minQty) > 1 ? ` (≥${_nf.format(num(tier.minQty))})` : ''); }
    else if (num(pl.pct)) { price = round2(price * (1 - num(pl.pct) / 100)); note = `${pl.name} −${num(pl.pct)}%`; }
  }
  const promo = activePromos(date).filter(p => (!p.itemIds?.length || p.itemIds.includes(item.id)) && num(p.minQty || 1) <= qty).sort((a, b) => num(b.pct) - num(a.pct))[0];
  if (promo) { price = round2(price * (1 - num(promo.pct) / 100)); note = (note ? note + ' + ' : '') + `${promo.name} −${num(promo.pct)}%`; }
  if (!item.currency || item.currency === HOME_CUR) price = Math.round(price);
  return { price, note };
}
const activePromos = (date = todayISO()) => DB.promos.filter(p => p.active !== false && (!p.from || p.from <= date) && (!p.to || p.to >= date));

function pagePriceLists() {
  const today = todayISO();
  return pageHead('Daftar Harga &amp; Promo', `<button class="btn" data-promo-new>${icon('plus', 16)} Promo baru</button><button class="btn primary" data-pl-new>${icon('plus', 16)} Daftar harga baru</button>`) + tabs(SALES_TABS, '#/price-lists') + `
    <p class="muted small">Daftar harga dipasang pada pelanggan (mis. <i>Grosir</i>, <i>Reseller</i>) dan dapat berisi harga bertingkat per jumlah. Promo berlaku otomatis untuk semua pelanggan selama periodenya, di faktur maupun di kasir. Harga tetap bisa diubah manual per baris.</p>
    <h3 class="section-title">Daftar harga</h3>` +
    dataTable([
      { h: 'Nama', f: p => `<a href="#" data-pl-edit="${p.id}"><b>${esc(p.name)}</b></a>` },
      { h: 'Diskon umum', cls: 'num', f: p => num(p.pct) ? num(p.pct) + '%' : '—' },
      { h: 'Harga khusus', cls: 'num', f: p => (p.entries || []).length + ' baris' },
      { h: 'Pelanggan', cls: 'num', f: p => DB.customers.filter(c => c.priceListId === p.id).length },
    ], DB.priceLists, { empty: 'Belum ada daftar harga.' }) + `<h3 class="section-title">Promo</h3>` +
    dataTable([
      { h: 'Nama', f: p => `<a href="#" data-promo-edit="${p.id}"><b>${esc(p.name)}</b></a>` },
      { h: 'Periode', f: p => `${p.from ? fmtDate(p.from) : '…'} – ${p.to ? fmtDate(p.to) : '…'}` },
      { h: 'Produk', f: p => p.itemIds?.length ? esc(p.itemIds.map(i => getItem(i)?.name || '?').slice(0, 3).join(', ')) + (p.itemIds.length > 3 ? ` +${p.itemIds.length - 3}` : '') : 'Semua produk' },
      { h: 'Min. jumlah', cls: 'num', f: p => num(p.minQty) > 1 ? _nf.format(num(p.minQty)) : '—' },
      { h: 'Diskon', cls: 'num', f: p => num(p.pct) + '%' },
      { h: 'Status', f: p => statusPill(p.active === false ? { key: 'void', label: 'Nonaktif' } : activePromos(today).includes(p) ? { key: 'paid', label: 'Berlaku' } : (p.from || '') > today ? { key: 'open', label: 'Terjadwal' } : { key: 'closed', label: 'Berakhir' }) },
    ], DB.promos, { empty: 'Belum ada promo.' });
}
function openPriceListForm(id) {
  const src = id ? byId('priceLists', id) : null;
  const pl = src ? structuredClone(src) : { name: '', pct: '', entries: [] };
  const sellable = DB.items.filter(i => i.active !== false || pl.entries.some(e => e.itemId === i.id)).sort((a, b) => a.name.localeCompare(b.name));
  const row = e => `<tr data-row><td><select class="input" name="itemId">${options(sellable, e.itemId || '', { blank: 'Pilih produk', label: i => `${i.name} · ${money(i.price)}` })}</select></td><td><input class="input num" type="number" min="1" step="any" name="minQty" value="${num(e.minQty) || 1}"></td><td><input class="input num" type="number" step="any" name="price" value="${e.price ?? ''}"></td><td><button class="icon-btn" type="button" data-del>${icon('trash', 16)}</button></td></tr>`;
  const m = openModal({ title: src ? 'Ubah daftar harga' : 'Daftar harga baru', size: 'lg', body: `<form onsubmit="return false"><div class="grid g2">
      ${field('Nama *', `<input class="input" name="name" value="${esc(pl.name)}" placeholder="mis. Grosir">`)}
      ${field('Diskon umum % (untuk produk tanpa harga khusus)', `<input class="input num" type="number" step="any" name="pct" value="${esc(pl.pct ?? '')}" placeholder="0">`)}</div>
    <h4>Harga khusus &amp; bertingkat</h4><p class="muted small">Tambahkan beberapa baris untuk produk yang sama dengan jumlah minimum berbeda, mis. ≥1 = 95.000, ≥12 = 90.000.</p>
    <table class="table"><thead><tr><th>Produk</th><th class="num" style="width:120px">Jumlah min.</th><th class="num" style="width:160px">Harga</th><th></th></tr></thead><tbody data-rows>${(pl.entries.length ? pl.entries : [{}]).map(row).join('')}</tbody></table>
    <button class="btn sm" type="button" data-add>${icon('plus', 14)} Tambah baris</button></form>`,
    footer: `${src ? '<button class="btn danger" data-delpl>Hapus</button><div class="grow"></div>' : ''}<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>` });
  const f = $('form', m.el), tb = $('[data-rows]', f);
  f.addEventListener('click', e => { if (e.target.closest('[data-add]')) tb.insertAdjacentHTML('beforeend', row({})); const d = e.target.closest('[data-del]'); if (d) d.closest('tr').remove(); });
  const del = $('[data-delpl]', m.el);
  if (del) del.onclick = async () => { if (!await confirmDialog('Hapus daftar harga ini? Pelanggan yang memakainya kembali ke harga standar.', { okText: 'Hapus', danger: true })) return; try { await delRecord('priceLists', id); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
  $('[data-ok]', m.el).onclick = async () => {
    const name = f.name.value.trim(); if (!name) { toast('Nama wajib diisi', 'err'); return; }
    const entries = $$('tr[data-row]', tb).filter(tr => $('[name=itemId]', tr).value && $('[name=price]', tr).value !== '').map(tr => ({ itemId: $('[name=itemId]', tr).value, minQty: Math.max(1, num($('[name=minQty]', tr).value)), price: Math.max(0, num($('[name=price]', tr).value)) }));
    try { await putRecord('priceLists', Object.assign(src ? structuredClone(src) : { id: uid() }, { name, pct: num(f.pct.value), entries })); toast('Daftar harga tersimpan'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function openPromoForm(id) {
  const src = id ? byId('promos', id) : null;
  const p = src ? structuredClone(src) : { name: '', from: todayISO(), to: '', itemIds: [], minQty: 1, pct: 10, active: true };
  const items = DB.items.filter(i => i.active !== false).sort((a, b) => a.name.localeCompare(b.name));
  const m = openModal({ title: src ? 'Ubah promo' : 'Promo baru', size: 'md', body: `<form class="grid g2" onsubmit="return false">
      ${field('Nama promo *', `<input class="input" name="name" value="${esc(p.name)}" placeholder="mis. Diskon Lebaran">`, 'span2')}
      ${field('Mulai', `<input class="input" type="date" name="from" value="${esc(p.from || '')}">`)}${field('Sampai', `<input class="input" type="date" name="to" value="${esc(p.to || '')}">`)}
      ${field('Diskon %', `<input class="input num" type="number" step="any" min="0" max="100" name="pct" value="${num(p.pct)}">`)}${field('Jumlah minimum per baris', `<input class="input num" type="number" step="any" min="1" name="minQty" value="${num(p.minQty) || 1}">`)}
      ${field('Produk (kosong = semua produk)', `<select class="input" name="itemIds" multiple size="8">${items.map(i => `<option value="${i.id}" ${p.itemIds?.includes(i.id) ? 'selected' : ''}>${esc(i.name)}</option>`).join('')}</select>`, 'span2')}
      <label class="check span2"><input type="checkbox" name="active" ${p.active !== false ? 'checked' : ''}> Aktif</label></form>`,
    footer: `${src ? '<button class="btn danger" data-delp>Hapus</button><div class="grow"></div>' : ''}<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>` });
  const f = $('form', m.el);
  const del = $('[data-delp]', m.el);
  if (del) del.onclick = async () => { if (!await confirmDialog('Hapus promo ini?', { okText: 'Hapus', danger: true })) return; try { await delRecord('promos', id); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
  $('[data-ok]', m.el).onclick = async () => {
    const name = f.name.value.trim(); if (!name) { toast('Nama wajib diisi', 'err'); return; }
    const pct = num(f.pct.value); if (pct <= 0 || pct > 100) { toast('Diskon harus antara 0 dan 100%', 'err'); return; }
    if (f.to.value && f.from.value && f.to.value < f.from.value) { toast('Tanggal selesai sebelum tanggal mulai', 'err'); return; }
    const out = Object.assign(src ? structuredClone(src) : { id: uid() }, { name, from: f.from.value, to: f.to.value, pct, minQty: Math.max(1, num(f.minQty.value)), itemIds: [...f.itemIds.selectedOptions].map(o => o.value), active: f.active.checked });
    try { await putRecord('promos', out); toast('Promo tersimpan'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}

/* ---------- Komisi sales ---------- */
const salesReps = (cur = '') => DB.employees.filter(e => (e.active !== false && e.commissionPct != null && e.commissionPct !== '') || e.id === cur);
formExt({
  types: ['invoice', 'salesReceipt', 'salesOrder', 'estimate'],
  fields: (type, doc) => salesReps(doc.repId).length ? field('Sales', `<select class="input" name="repId">${options(salesReps(doc.repId), doc.repId ?? getCustomer(doc.customerId)?.repId ?? '', { blank: '— Tidak ada —' })}</select>`) : '',
  bind: ({ f }) => { if (f.repId && f.customerId) f.customerId.addEventListener('change', () => { const c = getCustomer(f.customerId.value); if (c?.repId) f.repId.value = c.repId; }); },
  read: (type, f, out) => { if (f.repId) out.repId = f.repId.value; return true; },
});
const repOf = d => d.repId ?? getCustomer(d.customerId)?.repId ?? '';
/* Dasar komisi = penjualan (tanpa pajak) yang sudah diterima pembayarannya dalam periode */
function commissionRows(from, to) {
  const by = {};
  const get = id => by[id] || (by[id] = { rep: byId('employees', id), sales: 0, base: 0, docs: 0 });
  const netShare = d => { const t = salesTotals(d); return t.total ? (t.subtotal - t.discount) / t.total : 0; };
  for (const d of DB.invoices) if (repOf(d) && d.date >= from && d.date <= to) { const x = get(repOf(d)); const t = salesTotals(d); x.sales += (t.subtotal - t.discount) * fx(d); x.docs++; }
  for (const d of DB.salesReceipts) if (repOf(d) && d.date >= from && d.date <= to) { const x = get(repOf(d)); const t = salesTotals(d); const v = (t.subtotal - t.discount) * fx(d); x.sales += v; x.base += v; x.docs++; }
  for (const p of DB.payments) {
    if (p.date < from || p.date > to) continue;
    for (const a of p.applied || []) { const inv = getTxn('invoice', a.docId); if (!inv || !repOf(inv)) continue; get(repOf(inv)).base += (num(a.amount) + num(a.pph)) * netShare(inv) * fx(inv); }
  }
  for (const c of DB.creditMemos) if (repOf(c) && c.date >= from && c.date <= to) { const t = salesTotals(c); get(repOf(c)).base -= (t.subtotal - t.discount) * fx(c); }
  return Object.entries(by).filter(([id]) => by[id].rep).map(([id, x]) => ({ id, name: x.rep.name, pct: num(x.rep.commissionPct), sales: round2(x.sales), base: round2(x.base), docs: x.docs, commission: Math.round(Math.max(0, x.base) * num(x.rep.commissionPct) / 100) })).sort((a, b) => b.commission - a.commission);
}
REPORTS.push({ group: 'Penjualan lanjutan', items: [['commission', 'Komisi Sales', 'Penjualan, pembayaran diterima, dan komisi per sales dalam periode.'], ['price_promo', 'Penjualan dengan Harga Khusus', 'Ringkasan pelanggan per daftar harga dan promo aktif.']] });
Object.assign(REPORT_META, { commission: { title: 'Komisi Sales', desc: '' }, price_promo: { title: 'Penjualan dengan Harga Khusus', desc: '' } });
Object.assign(REPORT_EXT, {
  commission(r, { range }) {
    const rows = commissionRows(range.from, range.to);
    const cols = [{ h: 'Sales', f: x => esc(x.name) }, { h: 'Dokumen', cls: 'num', f: x => x.docs }, { h: 'Penjualan (DPP)', cls: 'num', f: x => money(x.sales, false) }, { h: 'Pembayaran diterima (DPP)', cls: 'num', f: x => money(x.base, false) }, { h: 'Komisi %', cls: 'num', f: x => x.pct + '%' }, { h: 'Komisi', cls: 'num', f: x => money(x.commission, false) }];
    r.html = gridTable(cols, rows, `<tr class="k-grand"><td>Total</td><td></td><td class="num">${money(sum(rows, x => x.sales), false)}</td><td class="num">${money(sum(rows, x => x.base), false)}</td><td></td><td class="num">${money(sum(rows, x => x.commission), false)}</td></tr>`) + '<p class="muted small">Komisi dihitung dari pembayaran yang diterima (tanpa PPN) dikurangi nota kredit. Masukkan ke penggajian lewat tombol <b>Isi komisi</b> di formulir gaji.</p>';
    r.csv = gridCSV(cols, rows);
  },
  price_promo(r, { range }) {
    const rows = DB.priceLists.map(pl => { const cs = DB.customers.filter(c => c.priceListId === pl.id).map(c => c.id); const docs = [...DB.invoices, ...DB.salesReceipts].filter(d => cs.includes(d.customerId) && d.date >= range.from && d.date <= range.to); return { name: pl.name, kind: 'Daftar harga', n: cs.length, sales: sum(docs, d => salesTotals(d).subtotal * fx(d)) }; })
      .concat(DB.promos.map(p => ({ name: p.name, kind: 'Promo ' + (p.pct + '%'), n: '', sales: '' })));
    const cols = [{ h: 'Nama', f: x => esc(x.name) }, { h: 'Jenis', f: x => x.kind }, { h: 'Pelanggan', cls: 'num', f: x => x.n }, { h: 'Penjualan periode', cls: 'num', f: x => x.sales === '' ? '' : money(x.sales, false) }];
    r.html = gridTable(cols, rows); r.csv = gridCSV(cols, rows);
  },
});
/* Isi komisi ke kolom "Tunj. tidak tetap" pada formulir gaji */
PAYRUN_EXT.push({
  tools: () => salesReps().length ? `<button class="btn sm" type="button" data-fill-comm>${icon('plus', 14)} Isi komisi sales periode ini</button>` : '',
  bind: (f, { recalc, period }) => {
    const b = $('[data-fill-comm]', f); if (!b) return;
    b.onclick = () => {
      const p = period(), from = p + '-01', to = monthEnd(from);
      const rows = commissionRows(from, to); let n = 0;
      for (const x of rows) { const tr = $(`tr[data-emp="${x.id}"]`, f); if (!tr || !x.commission) continue; $('[name=allowanceVar]', tr).value = x.commission; $('[data-inc]', tr).checked = true; n++; }
      recalc(); toast(n ? `Komisi ${n} sales diisi ke Tunj. tidak tetap (${periodLabel(p)})` : 'Tidak ada komisi pada periode ini');
    };
  },
});

/* ---------- Uang muka (DP) pesanan penjualan ---------- */
const dpAcct = () => sysAcct('cust_deposit')?.id;
function dpInvoices(soId) { return DB.invoices.filter(i => i.dpSoId === soId); }
/* Sisa uang muka per faktur DP yang belum dipotongkan ke faktur pelunasan */
function dpRemaining(soId, excludeInvId) {
  return dpInvoices(soId).map(dp => {
    const amt = sum(dp.lines.filter(l => l.dp), l => num(l.qty) * num(l.rate));
    const used = sum(DB.invoices.filter(i => i.id !== excludeInvId).flatMap(i => i.lines || []).filter(l => l.dpDeduct === dp.id), l => -num(l.qty) * num(l.rate));
    return { dp, amt: round2(amt), left: round2(amt - used), taxable: dp.lines.some(l => l.dp && l.taxable) };
  }).filter(x => x.left > 0.004);
}
function dpDeductLines(soId) {
  return dpRemaining(soId).map(x => ({ desc: `Dikurangi uang muka ${x.dp.number}${invoiceBalance(x.dp) > 0.004 ? ' (belum lunas)' : ''}`, qty: 1, rate: -x.left, taxable: x.taxable, incAcct: dpAcct(), dpDeduct: x.dp.id }));
}
async function createDP(soId) {
  const so = getTxn('salesOrder', soId); if (!so) return;
  const t = salesTotals(so), sub = round2(t.subtotal - t.discount);
  const already = sum(dpInvoices(soId), d => sum(d.lines.filter(l => l.dp), l => num(l.qty) * num(l.rate)));
  const v = await promptDialog(`Nilai pesanan ${so.number}: ${moneyC(sub, curOf(so))} (sebelum pajak)${already ? `, uang muka sebelumnya ${moneyC(already, curOf(so))}` : ''}.\nMasukkan persen (mis. 30%) atau nominal uang muka:`, { title: 'Faktur uang muka', value: '30%' });
  if (!v) return;
  const amt = /%\s*$/.test(v) ? round2(sub * num(v.replace('%', '').replace(',', '.')) / 100) : parseAmount(v).v;
  if (!(amt > 0)) { toast('Nilai uang muka tidak valid', 'err'); return; }
  if (amt + already > sub + 0.01) { toast('Total uang muka melebihi nilai pesanan', 'err'); return; }
  if (!dpAcct()) { toast('Akun Uang Muka Pelanggan belum ada', 'err'); return; }
  const doc = templateFrom('salesOrder', so);
  delete doc.shipDate; delete doc.status;
  Object.assign(doc, { discountPct: 0, terms: getCustomer(so.customerId)?.terms ?? DB.company.defaultTerms, note: DB.company.invoiceNote, dpSoId: so.id, memo: `Uang muka pesanan ${so.number}`,
    lines: [{ desc: `Uang muka ${/%\s*$/.test(v) ? v.trim() + ' ' : ''}atas pesanan ${so.number}`, qty: 1, rate: amt, taxable: so.lines.some(l => l.taxable), incAcct: dpAcct(), dp: true }] });
  openSalesForm('invoice', null, { _doc: doc });
}
CLICK_EXT.push(
  ['[data-so-dp]', (x, e, { W }) => W(() => createDP(x.dataset.soDp))],
  ['[data-pl-new]', (x, e, { W }) => W(() => openPriceListForm(null))],
  ['[data-pl-edit]', (x, e, { W }) => { e.preventDefault(); return W(() => openPriceListForm(x.dataset.plEdit)); }],
  ['[data-promo-new]', (x, e, { W }) => W(() => openPromoForm(null))],
  ['[data-promo-edit]', (x, e, { W }) => { e.preventDefault(); return W(() => openPromoForm(x.dataset.promoEdit)); }],
  ['[data-portal]', x => { openPortalLink(x.dataset.portal); return true; }],
);

/* ---------- Portal pelanggan ---------- */
async function openPortalLink(customerId) {
  if (!isRemote()) { toast('Portal pelanggan memerlukan mode server (login)', 'err'); return; }
  const c = getCustomer(customerId); if (!c) return;
  let r;
  try { r = await apiFetch('POST', '/portal', { customerId }); } catch (e) { toast(errMsg(e), 'err'); return; }
  const url = location.origin + r.url;
  const msg = `Halo ${c.name}, berikut portal tagihan Anda di ${DB.company.name}: ${url}`;
  const m = openModal({ title: 'Portal pelanggan · ' + esc(c.name), size: 'md', body: `<p class="small">Pelanggan dapat melihat semua faktur, saldo, penawaran (dan menyetujuinya), serta membayar online lewat tautan ini — tanpa perlu akun.</p>
    <div class="input-group"><input class="input" readonly value="${esc(url)}" data-url><button class="btn" data-copy>Salin</button></div>
    <div class="qr-box" style="margin-top:12px">${QR.svg(url, 3, 4)}</div>
    <p class="muted small">Dibuka ${r.views || 0} kali${r.lastView ? ', terakhir ' + fmtDate(r.lastView.slice(0, 10)) : ''}. Buat tautan baru untuk mencabut tautan lama.</p>`,
    footer: `<button class="btn danger" data-rotate>Buat tautan baru</button><div class="grow"></div>${c.phone ? `<a class="btn" target="_blank" rel="noopener" href="https://wa.me/${waNumber(c.phone)}?text=${encodeURIComponent(msg)}">WhatsApp</a>` : ''}${c.email ? `<a class="btn" href="mailto:${esc(c.email)}?subject=${encodeURIComponent('Portal tagihan ' + DB.company.name)}&body=${encodeURIComponent(msg)}">Email</a>` : ''}<button class="btn primary" data-close>Selesai</button>` });
  $('[data-copy]', m.el).onclick = () => navigator.clipboard?.writeText(url).then(() => toast('Tautan disalin'));
  $('[data-rotate]', m.el).onclick = async () => { if (!await confirmDialog('Tautan lama tidak akan berlaku lagi. Lanjutkan?', { okText: 'Buat baru' })) return; try { await apiFetch('POST', '/portal', { customerId, rotate: true }); m.close(); openPortalLink(customerId); } catch (e) { toast(errMsg(e), 'err'); } };
}
/* Nomor WhatsApp internasional dari nomor lokal (08xx → 628xx) */
const waNumber = p => { let d = String(p || '').replace(/\D/g, ''); if (d.startsWith('0')) d = '62' + d.slice(1); else if (d.startsWith('8')) d = '62' + d; return d; };
