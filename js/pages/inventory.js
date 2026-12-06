'use strict';
/* =========================================================
   Persediaan: multi-gudang, transfer stok, stok opname,
   paket/rakitan, kartu stok
   ========================================================= */
const INV_TABS = [['#/stock', 'Stok per gudang'], ['#/stock-transfers', 'Transfer stok'], ['#/stock-counts', 'Stok opname'], ['#/production', 'Produksi'], ['#/landed-costs', 'Biaya pendaratan'], ['#/warehouses', 'Gudang'], ['#/consignment', 'Konsinyasi'], ['#/labels', 'Label barcode'], ['#/products', 'Produk &amp; Layanan']];
const whList = () => DB.warehouses.length ? DB.warehouses.filter(w => w.active !== false) : [{ id: 'main', name: 'Gudang utama' }];
const reorderOf = it => num(it.reorder) || 5;
const stockItems = () => DB.items.filter(i => i.type === 'inventory' && i.active !== false).sort((a, b) => a.name.localeCompare(b.name));

/* ---------- Editor komponen paket (dipakai form produk) ---------- */
function bundleEditor(it) {
  const comps = (it.components || []).length ? it.components : [{ itemId: '', qty: 1 }];
  const row = c => `<tr data-comp><td><select class="input" name="cItem">${options(DB.items.filter(i => i.type !== 'bundle' && i.id !== it.id && (i.active !== false || i.id === c.itemId)), c.itemId, { blank: 'Pilih produk' })}</select></td><td><input class="input num" type="number" step="any" min="0" name="cQty" value="${num(c.qty) || 1}"></td><td class="num" data-ccost></td><td><button class="icon-btn" type="button" data-cdel>${icon('trash', 15)}</button></td></tr>`;
  return `<div class="muted small">Komponen paket — saat paket dijual, stok setiap komponen berkurang dan HPP-nya dicatat.</div>
    <table class="table lines"><thead><tr><th>Komponen</th><th class="num" style="width:110px">Jumlah</th><th class="num" style="width:150px">HPP</th><th style="width:40px"></th></tr></thead><tbody data-comps>${comps.map(row).join('')}</tbody>
    <tfoot><tr><td><button class="btn sm" type="button" data-cadd>Tambah komponen</button></td><td class="right">HPP paket</td><td class="num"><b data-ctotal></b></td><td></td></tr></tfoot></table>
    <template data-crow>${row({ itemId: '', qty: 1 })}</template>`;
}
function readBundle(f) { return $$('tr[data-comp]', f).map(tr => ({ itemId: $('[name=cItem]', tr).value, qty: num($('[name=cQty]', tr).value) })).filter(c => c.itemId && c.qty > 0); }
function bindBundleEditor(f) {
  const box = $('[data-bundle]', f); if (!box) return;
  const recalc = () => { let t = 0; for (const tr of $$('tr[data-comp]', box)) { const c = unitCost(getItem($('[name=cItem]', tr).value)) * num($('[name=cQty]', tr).value); t += c; $('[data-ccost]', tr).textContent = money(c, false); } $('[data-ctotal]', box).textContent = money(t, false); };
  box.addEventListener('input', recalc); box.addEventListener('change', recalc);
  box.addEventListener('click', e => {
    if (e.target.closest('[data-cadd]')) { $('[data-comps]', box).insertAdjacentHTML('beforeend', $('template[data-crow]', box).innerHTML); recalc(); }
    const d = e.target.closest('[data-cdel]'); if (d && $$('tr[data-comp]', box).length > 1) { d.closest('tr').remove(); recalc(); }
  });
  recalc();
}

/* ---------- Stok per gudang ---------- */
function pageStock(params) {
  const whs = whList(), q = (params.q || '').toLowerCase(), wh = params.wh || '';
  const items = stockItems().filter(i => !q || [i.name, i.sku].some(x => String(x || '').toLowerCase().includes(q)));
  const low = items.filter(i => qtyOnHand(i) <= reorderOf(i));
  const list = params.low === '1' ? low : items;
  const value = sum(items, i => Math.max(0, qtyOnHand(i)) * num(i.cost));
  const bundles = DB.items.filter(i => i.type === 'bundle' && i.active !== false);
  return pageHead('Persediaan', `<button class="btn" data-new="stockTransfer">${icon('repeat', 16)} Transfer stok</button><button class="btn" data-new="stockAdjustment">Stok opname</button><button class="btn primary" data-item>${icon('plus', 16)} Produk baru</button>`) + tabs(INV_TABS, '#/stock') +
    `<div class="stat-row"><div class="card stat"><span class="muted">Nilai persediaan (HPP)</span><b>${money(value)}</b></div>
      <a class="card stat" href="#/stock?low=1"><span class="muted">Di bawah stok minimum</span><b class="${low.length ? 'warn' : ''}">${low.length}</b></a>
      <div class="card stat"><span class="muted">Gudang aktif</span><b>${whs.length}</b></div>
      <a class="card stat" href="#/report/stock_card"><span class="muted">Kartu stok</span><b>${icon('chart', 18)}</b></a></div>
    <div class="filters" data-filters><input class="input search" name="q" placeholder="Cari produk / SKU" value="${esc(params.q || '')}">
      ${whs.length > 1 ? `<select class="input" name="wh"><option value="">Semua gudang</option>${whs.map(w => `<option value="${w.id}" ${wh === w.id ? 'selected' : ''}>${esc(w.name)}</option>`).join('')}</select>` : ''}
      <label class="check"><input type="checkbox" name="low" value="1" ${params.low === '1' ? 'checked' : ''}> Hanya stok menipis</label></div>` +
    dataTable([
      { h: 'Produk', f: i => `<a href="#" data-item="${i.id}"><b>${esc(i.name)}</b></a> <span class="muted small">${esc(i.sku || '')}</span>` },
      ...(whs.length > 1 && !wh ? whs.map(w => ({ h: esc(w.name), cls: 'num', f: i => _nf.format(qtyOnHand(i, w.id)) })) : []),
      { h: wh ? esc(whName(wh)) : 'Total stok', cls: 'num', f: i => { const v = qtyOnHand(i, wh || null); return `<b class="${v <= 0 ? 'neg' : v <= reorderOf(i) ? 'warn' : ''}">${_nf.format(v)}</b>`; } },
      { h: 'Minimum', cls: 'num muted', f: i => _nf.format(reorderOf(i)) },
      { h: 'HPP/unit', cls: 'num', f: i => money(i.cost) },
      { h: 'Nilai', cls: 'num', f: i => money(Math.max(0, qtyOnHand(i, wh || null)) * num(i.cost)) },
      { h: '', cls: 'right', f: i => `<a class="btn sm link" href="#/report/stock_card?item=${i.id}">Kartu stok</a>${qtyOnHand(i) <= reorderOf(i) && can('write') ? `<button class="btn sm" data-reorder="${i.id}">Pesan ulang</button>` : ''}` },
    ], list, { empty: params.low === '1' ? 'Tidak ada stok yang menipis.' : 'Belum ada produk persediaan.' }) +
    (bundles.length ? `<h3 class="section-title">Paket / rakitan</h3>` + dataTable([
      { h: 'Paket', f: i => `<a href="#" data-item="${i.id}"><b>${esc(i.name)}</b></a>` },
      { h: 'Komponen', f: i => (i.components || []).map(c => `${_nf.format(c.qty)}× ${esc(getItem(c.itemId)?.name || '?')}`).join(', ') },
      { h: 'Dapat dirakit', cls: 'num', f: i => _nf.format(bundleAvailable(i, wh || null) ?? 0) },
      { h: 'HPP paket', cls: 'num', f: i => money(unitCost(i)) },
      { h: 'Harga jual', cls: 'num', f: i => money(i.price) },
    ], bundles) : '');
}
/* Buat PO untuk produk di bawah stok minimum */
function reorderItem(itemId) {
  const it = getItem(itemId); if (!it) return;
  const lastBill = [...DB.bills, ...DB.purchaseOrders].filter(b => (b.lines || []).some(l => l.itemId === itemId)).sort((a, b) => b.date.localeCompare(a.date))[0];
  const need = Math.max(1, reorderOf(it) * 2 - qtyOnHand(it));
  openTxn('purchaseOrder', null, { _doc: { vendorId: lastBill?.vendorId || '', date: todayISO(), lines: [{ itemId, desc: it.name, qty: need, rate: num(it.cost) }] } });
}

/* ---------- Gudang ---------- */
function pageWarehouses() {
  return pageHead('Gudang', `<button class="btn primary" data-wh-new>${icon('plus', 16)} Gudang baru</button>`) + tabs(INV_TABS, '#/warehouses') +
    (DB.warehouses.length ? '' : `<div class="alert info">Saat ini semua stok berada di satu gudang (<b>Gudang utama</b>). Tambahkan gudang untuk melacak stok per lokasi; stok yang sudah ada otomatis tercatat di gudang pertama.</div>`) +
    dataTable([
      { h: 'Nama', f: w => `<a href="#" data-wh-edit="${w.id}"><b>${esc(w.name)}</b></a>${w.isDefault ? ' <span class="pill">Utama</span>' : ''}${w.active === false ? ' <span class="pill">Nonaktif</span>' : ''}` },
      { h: 'Alamat', f: w => esc(w.address || '') },
      { h: 'Jumlah SKU', cls: 'num', f: w => stockItems().filter(i => qtyOnHand(i, w.id) > 0).length },
      { h: 'Nilai stok', cls: 'num', f: w => money(sum(stockItems(), i => Math.max(0, qtyOnHand(i, w.id)) * num(i.cost))) },
      { h: '', cls: 'right', f: w => `<a class="btn sm link" href="#/stock?wh=${w.id}">Lihat stok</a>` },
    ], DB.warehouses, { empty: 'Belum ada gudang tambahan.' });
}
function openWarehouseForm(id) {
  const src = id ? byId('warehouses', id) : null;
  const w = src ? { ...src } : { name: '', address: '', isDefault: !DB.warehouses.length, active: true };
  const m = openModal({ title: src ? 'Ubah gudang' : 'Gudang baru', size: 'md', body: `<form onsubmit="return false" class="stack-form">
    ${field('Nama gudang *', `<input class="input" name="name" value="${esc(w.name)}">`)}${field('Alamat', `<textarea class="input" name="address" rows="2">${esc(w.address)}</textarea>`)}
    <label class="check"><input type="checkbox" name="isDefault" ${w.isDefault ? 'checked' : ''}> Gudang utama (default transaksi &amp; stok awal)</label>
    ${field('Mitra konsinyasi (kosong = gudang sendiri)', `<select class="input" name="consigneeId">${options(DB.customers.filter(c => c.active !== false || c.id === w.consigneeId), w.consigneeId || '', { blank: '— Bukan konsinyasi —' })}</select>`)}
    ${field('Komisi mitra % (dipotong di faktur)', `<input class="input num" type="number" step="any" min="0" max="100" name="consignPct" value="${num(w.consignPct) || ''}">`)}
    ${src ? `<label class="check"><input type="checkbox" name="active" ${w.active !== false ? 'checked' : ''}> Aktif</label>` : ''}</form>`,
    footer: `<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>` });
  $('[data-ok]', m.el).onclick = async () => {
    const d = formData($('form', m.el));
    if (!d.name.trim()) { toast('Nama wajib diisi', 'err'); return; }
    if (src && src.active !== false && !d.active && stockItems().some(i => qtyOnHand(i, src.id) > 0)) { toast('Gudang masih memiliki stok. Pindahkan stok terlebih dahulu.', 'err'); return; }
    // gudang pertama memakai id 'main' agar stok lama tetap di sana
    const out = Object.assign({}, src || { id: DB.warehouses.length ? uid() : 'main' }, { name: d.name.trim(), address: d.address, isDefault: d.isDefault, active: src ? d.active : true, consigneeId: d.consigneeId || '', consignPct: num(d.consignPct) });
    if (out.consigneeId && out.isDefault) { toast('Gudang konsinyasi tidak dapat menjadi gudang utama', 'err'); return; }
    const ops = [{ coll: 'warehouses', data: out }];
    if (d.isDefault) for (const o of DB.warehouses) if (o.id !== out.id && o.isDefault) ops.push({ coll: 'warehouses', data: Object.assign({}, o, { isDefault: false }) });
    if (!DB.warehouses.some(x => x.isDefault) && !d.isDefault && !src) out.isDefault = !DB.warehouses.length;
    try { await commitBatch(ops); } catch (e) { toast(errMsg(e), 'err'); return; }
    toast('Gudang tersimpan'); m.close(); refresh();
  };
}

/* ---------- Transfer stok ---------- */
function pageStockTransfers() {
  const list = DB.stockTransfers.slice().sort((a, b) => b.date.localeCompare(a.date));
  return pageHead('Transfer Stok', `<button class="btn primary" data-new="stockTransfer">${icon('plus', 16)} Transfer baru</button>`) + tabs(INV_TABS, '#/stock-transfers') +
    (whList().length < 2 ? `<div class="alert info">Tambahkan minimal dua gudang di tab <a href="#/warehouses">Gudang</a> untuk memindahkan stok.</div>` : '') +
    dataTable([
      { h: 'Tanggal', f: t => fmtDate(t.date) },
      { h: 'No.', f: t => `<a href="#" data-open="stockTransfer" data-id="${t.id}">${esc(t.number || '')}</a>` },
      { h: 'Dari → ke', f: t => `${esc(whName(t.fromWh))} → ${esc(whName(t.toWh))}` },
      { h: 'Barang', f: t => (t.lines || []).map(l => `${_nf.format(l.qty)}× ${esc(getItem(l.itemId)?.name || '')}`).join(', ') },
      { h: 'Memo', f: t => esc(t.memo || '') },
    ], list, { empty: 'Belum ada transfer stok.' });
}
function itemQtyRow(l, extra = '') {
  return `<tr data-line><td><select class="input" name="itemId">${options(DB.items.filter(i => ['inventory', 'bundle'].includes(i.type) && (i.active !== false || i.id === l.itemId)), l.itemId || '', { blank: 'Pilih produk' })}</select></td>${extra}<td><button class="icon-btn" type="button" data-del-line>${icon('trash', 15)}</button></td></tr>`;
}
function openStockTransferForm(id, preset = {}) {
  const src = id ? byId('stockTransfers', id) : null;
  const whs = whList();
  const t = src ? structuredClone(src) : Object.assign({ number: nextNumber('stockTransfer'), date: todayISO(), fromWh: whs[0]?.id, toWh: whs[1]?.id || whs[0]?.id, lines: [{ itemId: '', qty: 1 }], memo: '' }, preset._doc || {});
  const row = l => itemQtyRow(l, `<td class="num muted" data-avail></td><td><input class="input num" type="number" step="any" min="0" name="qty" value="${num(l.qty) || ''}"></td>`);
  const body = `<form onsubmit="return false"><div class="grid g4">
      ${field('Dari gudang', `<select class="input" name="fromWh">${whOptions(t.fromWh)}</select>`)}${field('Ke gudang', `<select class="input" name="toWh">${whOptions(t.toWh)}</select>`)}
      ${field('Tanggal', `<input class="input" type="date" name="date" value="${t.date}">`)}${field('No.', `<input class="input" name="number" value="${esc(t.number || '')}">`)}</div>
    <table class="table lines"><thead><tr><th>Produk</th><th class="num" style="width:140px">Stok di asal</th><th class="num" style="width:140px">Jumlah</th><th style="width:40px"></th></tr></thead><tbody data-lines>${t.lines.map(row).join('')}</tbody></table>
    <div class="line-actions"><button class="btn sm" type="button" data-add-line>Tambah baris</button></div>
    ${field('Memo', `<input class="input" name="memo" value="${esc(t.memo || '')}">`)}</form>`;
  const m = openModal({ title: src ? 'Transfer stok ' + esc(src.number || '') : 'Transfer stok', size: 'lg', body, footer: txnFooter(!src, src ? moreMenu([['print', 'Cetak'], ['history', 'Riwayat perubahan']]) : '') });
  const f = $('form', m.el), tb = $('[data-lines]', f);
  const avail = () => $$('tr[data-line]', tb).forEach(tr => { const it = getItem($('[name=itemId]', tr).value); const own = src && src.fromWh === f.fromWh.value ? sum(src.lines.filter(l => l.itemId === it?.id), l => num(l.qty)) : 0; $('[data-avail]', tr).textContent = it ? _nf.format((it.type === 'bundle' ? bundleAvailable(it, f.fromWh.value) : qtyOnHand(it, f.fromWh.value)) + own) : ''; });
  f.addEventListener('change', avail); avail();
  f.addEventListener('click', e => { if (e.target.closest('[data-add-line]')) { tb.insertAdjacentHTML('beforeend', row({ qty: 1 })); avail(); } const d = e.target.closest('[data-del-line]'); if (d && $$('tr[data-line]', tb).length > 1) d.closest('tr').remove(); });
  if (src) { $('[data-act=delete]', m.el).onclick = async () => { if (!await confirmDialog('Hapus transfer ini?', { okText: 'Hapus', danger: true })) return; try { await delRecord('stockTransfers', id); toast('Transfer dihapus'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); } }; bindMore(m, 'stockTransfer', id, src); $('[data-act=print]', m.el) && ($('[data-act=print]', m.el).onclick = () => printStockDoc('stockTransfer', id)); }
  bindSave(m, 'stockTransfer', () => {
    const d = formData(f);
    if (d.fromWh === d.toWh) { toast('Gudang asal dan tujuan harus berbeda', 'err'); return null; }
    const lines = $$('tr[data-line]', tb).map(tr => ({ itemId: $('[name=itemId]', tr).value, qty: num($('[name=qty]', tr).value) })).filter(l => l.itemId && l.qty > 0);
    if (!lines.length) { toast('Tambahkan minimal satu produk', 'err'); return null; }
    return Object.assign(src ? structuredClone(src) : {}, { fromWh: d.fromWh, toWh: d.toWh, date: d.date, number: d.number.trim(), memo: d.memo, lines });
  }, () => openStockTransferForm(null));
  return m;
}

/* ---------- Stok opname ---------- */
function pageStockCounts() {
  const list = DB.stockAdjustments.slice().sort((a, b) => b.date.localeCompare(a.date));
  return pageHead('Stok Opname', `<button class="btn primary" data-new="stockAdjustment">${icon('plus', 16)} Stok opname baru</button>`) + tabs(INV_TABS, '#/stock-counts') +
    dataTable([
      { h: 'Tanggal', f: a => fmtDate(a.date) },
      { h: 'No.', f: a => `<a href="#" data-open="stockAdjustment" data-id="${a.id}">${esc(a.number || '')}</a>` },
      { h: 'Gudang', f: a => esc(whName(a.warehouseId)) },
      { h: 'Item disesuaikan', cls: 'num', f: a => (a.lines || []).filter(l => num(l.diff)).length },
      { h: 'Nilai selisih', cls: 'num', f: a => { const v = sum(a.lines || [], l => num(l.diff) * num(l.cost)); return `<span class="${v < 0 ? 'neg' : ''}">${money(v)}</span>`; } },
      { h: 'Memo', f: a => esc(a.memo || '') },
    ], list, { empty: 'Belum ada stok opname. Hitung fisik stok lalu catat selisihnya di sini; selisih dijurnal ke akun "Selisih Persediaan".' });
}
function openStockCountForm(id, preset = {}) {
  const src = id ? byId('stockAdjustments', id) : null;
  const a = src ? structuredClone(src) : { number: nextNumber('stockAdjustment'), date: todayISO(), warehouseId: preset.warehouseId || defaultWh(), acct: sysAcct('stock_adj')?.id, lines: [], memo: preset.memo || '' };
  const body = `<form onsubmit="return false"><div class="grid g4">
      ${field('Gudang', `<select class="input" name="warehouseId" ${src ? 'disabled' : ''}>${whOptions(a.warehouseId)}</select>`)}${field('Tanggal hitung', `<input class="input" type="date" name="date" value="${a.date}">`)}
      ${field('No.', `<input class="input" name="number" value="${esc(a.number || '')}">`)}${field('Akun selisih', `<select class="input" name="acct">${acctOptions(a.acct, x => ['cogs', 'expense', 'oe', 'oi'].includes(x.type), null)}</select>`)}</div>
    <div class="filters"><input class="input" data-cfilter placeholder="Saring produk"><label class="check"><input type="checkbox" data-conly> Hanya yang berselisih</label><div class="grow"></div><button class="btn sm" type="button" data-cscan>${icon('camera', 14)} Pindai (+1 per scan)</button><button class="btn sm" type="button" data-cfill>Isi hitungan = stok sistem</button></div>
    <div class="table-wrap" style="max-height:52vh"><table class="table"><thead><tr><th>Produk</th><th class="num">Stok sistem</th><th class="num" style="width:150px">Hitungan fisik</th><th class="num">Selisih</th><th class="num">Nilai selisih</th></tr></thead><tbody data-rows></tbody>
      <tfoot><tr><td colspan="4" class="right"><b>Total nilai selisih</b></td><td class="num"><b data-ctotal></b></td></tr></tfoot></table></div>
    ${field('Memo', `<input class="input" name="memo" value="${esc(a.memo || '')}">`)}</form>`;
  const m = openModal({ title: src ? 'Stok opname ' + esc(src.number || '') : 'Stok opname', size: 'xl', body, footer: txnFooter(!src, src ? moreMenu([['print', 'Cetak lembar hitung'], ['history', 'Riwayat perubahan']]) : moreMenu([['print', 'Cetak lembar hitung']])) });
  const f = $('form', m.el), tb = $('[data-rows]', f);
  const draw = () => {
    const wh = f.warehouseId.value;
    tb.innerHTML = stockItems().map(it => {
      const own = src ? src.lines.find(l => l.itemId === it.id) : null;
      const sys = round2(qtyOnHand(it, wh) - (own ? num(own.diff) : 0)), pre = !src && preset.counts ? preset.counts[it.id] : undefined;
      return `<tr data-item-row="${it.id}" data-sys="${sys}" data-cost="${own?.cost ?? it.cost}"><td>${esc(it.name)} <span class="muted small">${esc(it.sku || '')}</span></td><td class="num">${_nf.format(sys)}</td><td><input class="input num" type="number" step="any" name="cnt" value="${own ? round2(sys + num(own.diff)) : pre != null ? round2(pre) : ''}" placeholder="${_nf.format(sys)}"></td><td class="num" data-diff></td><td class="num" data-dval></td></tr>`;
    }).join('') || '<tr><td colspan="5" class="empty">Belum ada produk persediaan.</td></tr>';
    recalc();
  };
  const recalc = () => {
    let tot = 0; const only = $('[data-conly]', f).checked, q = $('[data-cfilter]', f).value.toLowerCase();
    for (const tr of $$('tr[data-item-row]', tb)) {
      const v = $('[name=cnt]', tr).value, diff = v === '' ? 0 : round2(num(v) - num(tr.dataset.sys)), val = diff * num(tr.dataset.cost);
      tot += val;
      $('[data-diff]', tr).innerHTML = diff ? `<b class="${diff < 0 ? 'neg' : 'pos'}">${diff > 0 ? '+' : ''}${_nf.format(diff)}</b>` : '';
      $('[data-dval]', tr).textContent = diff ? money(val, false) : '';
      tr.hidden = (only && !diff) || (q && !tr.textContent.toLowerCase().includes(q));
    }
    $('[data-ctotal]', f).textContent = money(tot);
  };
  f.addEventListener('input', recalc); f.warehouseId.addEventListener('change', draw); $('[data-conly]', f).addEventListener('change', recalc);
  $('[data-cscan]', f).onclick = () => openScanner(code => {
    const it = itemByCode(code), tr = it && $(`tr[data-item-row="${it.id}"]`, tb);
    if (!tr) { toast('Kode ' + code + ' bukan produk persediaan', 'err'); return; }
    const i = $('[name=cnt]', tr); i.value = round2(num(i.value) + 1); recalc(); toast(`${it.name}: ${i.value}`);
  }, { title: 'Pindai untuk menghitung', continuous: true });
  $('[data-cfill]', f).onclick = () => { $$('tr[data-item-row]', tb).forEach(tr => { const i = $('[name=cnt]', tr); if (i.value === '') i.value = tr.dataset.sys; }); recalc(); };
  draw();
  const pr = $('[data-act=print]', m.el); if (pr) pr.onclick = () => printCountSheet(f.warehouseId.value);
  if (src) { $('[data-act=delete]', m.el).onclick = async () => { if (!await confirmDialog('Hapus stok opname ini? Stok dan jurnal selisih ikut dibatalkan.', { okText: 'Hapus', danger: true })) return; if (!await closeGuard([src.date])) return; try { await delRecord('stockAdjustments', id); toast('Stok opname dihapus'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); } }; bindMore(m, 'stockAdjustment', id, src); if (pr) pr.onclick = () => printCountSheet(src.warehouseId); }
  bindSave(m, 'stockAdjustment', () => {
    const d = formData(f);
    const lines = $$('tr[data-item-row]', tb).map(tr => { const v = $('[name=cnt]', tr).value; return v === '' ? null : { itemId: tr.dataset.itemRow, system: num(tr.dataset.sys), counted: num(v), diff: round2(num(v) - num(tr.dataset.sys)), cost: num(tr.dataset.cost) }; }).filter(l => l && l.diff);
    if (!lines.length) { toast('Tidak ada selisih stok untuk dicatat', 'err'); return null; }
    return Object.assign(src ? structuredClone(src) : {}, { warehouseId: src ? src.warehouseId : d.warehouseId, date: d.date, number: d.number.trim(), acct: d.acct, memo: d.memo, lines });
  }, () => openStockCountForm(null));
  return m;
}
function printCountSheet(wh) {
  const co = DB.company;
  const html = `<div class="print-doc"><div class="pd-head"><div><h2>${esc(co.name)}</h2></div><div class="pd-title"><h1>LEMBAR STOK OPNAME</h1><div>${esc(whName(wh))} · ${fmtDateLong(todayISO())}</div></div></div>
    <table class="pd-lines"><thead><tr><th>#</th><th>Produk</th><th>SKU</th><th class="num">Stok sistem</th><th class="num" style="width:120px">Hitungan</th><th style="width:160px">Catatan</th></tr></thead><tbody>
    ${stockItems().map((it, i) => `<tr><td>${i + 1}</td><td>${esc(it.name)}</td><td>${esc(it.sku || '')}</td><td class="num">${_nf.format(qtyOnHand(it, wh))}</td><td></td><td></td></tr>`).join('')}</tbody></table>
    <div class="pd-signs"><div>Dihitung oleh<br><br><br>(________________)</div><div>Diperiksa oleh<br><br><br>(________________)</div></div></div>`;
  const m = openModal({ title: 'Lembar stok opname', size: 'xl', body: html, cls: 'printable', footer: `<button class="btn" data-close>Tutup</button><button class="btn primary" data-print>${icon('print', 16)} Cetak</button>` });
  $('[data-print]', m.el).onclick = () => window.print();
}
function printStockDoc(type, id) {
  const t = getTxn(type, id), co = DB.company;
  const html = `<div class="print-doc"><div class="pd-head"><div>${pdLogo(co)}<h2>${esc(co.name)}</h2></div><div class="pd-title"><h1>TRANSFER STOK</h1><table><tr><td>No.</td><td><b>${esc(t.number || '')}</b></td></tr><tr><td>Tanggal</td><td>${fmtDateLong(t.date)}</td></tr></table></div></div>
    <p><b>Dari:</b> ${esc(whName(t.fromWh))} &nbsp; → &nbsp; <b>Ke:</b> ${esc(whName(t.toWh))}</p>
    <table class="pd-lines"><thead><tr><th>#</th><th>Produk</th><th>SKU</th><th class="num">Jumlah</th></tr></thead><tbody>${t.lines.map((l, i) => `<tr><td>${i + 1}</td><td>${esc(getItem(l.itemId)?.name || '')}</td><td>${esc(getItem(l.itemId)?.sku || '')}</td><td class="num">${_nf.format(l.qty)}</td></tr>`).join('')}</tbody></table>
    ${t.memo ? `<p>${esc(t.memo)}</p>` : ''}<div class="pd-signs"><div>Dikirim oleh<br><br><br>(________________)</div><div>Diterima oleh<br><br><br>(________________)</div></div></div>`;
  const m = openModal({ title: 'Cetak transfer stok', size: 'xl', body: html, cls: 'printable', footer: `<button class="btn" data-close>Tutup</button><button class="btn primary" data-print>${icon('print', 16)} Cetak</button>` });
  $('[data-print]', m.el).onclick = () => window.print();
}

/* ---------- Pilihan gudang di dokumen yang menggerakkan stok ---------- */
formExt({
  types: ['invoice', 'salesReceipt', 'creditMemo', 'bill', 'expense', 'vendorCredit', 'delivery'],
  fields: (type, doc) => DB.warehouses.length > 1 ? field('Gudang', `<select class="input" name="warehouseId">${whOptions(doc.warehouseId)}</select>`) : '',
  read: (type, f, out) => { if (f.warehouseId) out.warehouseId = f.warehouseId.value; return true; },
});

/* ---------- Kartu stok (laporan) ---------- */
REPORTS.push({ group: 'Persediaan', items: [
  ['stock_card', 'Kartu Stok', 'Mutasi masuk/keluar dan saldo per produk.'],
  ['stock_wh', 'Stok per Gudang', 'Posisi stok dan nilai per gudang.'],
  ['stock_low', 'Stok di Bawah Minimum', 'Produk yang perlu dipesan ulang.'],
] });
Object.assign(REPORT_META, { stock_card: { title: 'Kartu Stok', desc: '' }, stock_wh: { title: 'Stok per Gudang', desc: '' }, stock_low: { title: 'Stok di Bawah Minimum', desc: '' } });
ASOF_REPORTS.push('stock_wh', 'stock_low');
function stockMoves(itemId) {
  const mv = [], it = getItem(itemId), def = defaultWh();
  if (!it) return mv;
  if (num(it.qtyStart)) mv.push({ date: '0000-00-00', label: 'Stok awal', wh: def, qty: num(it.qtyStart) });
  const docs = (type, sign) => { for (const d of DB[COLLECTION[type]]) for (const l of d.lines || []) { if (l.noStock) continue; for (const x of expandLine(l)) if (x.itemId === itemId) mv.push({ date: d.date, type, id: d.id, label: `${TXN_TYPES[type].label} ${d.number || ''}`, party: partyName(null, d.customerId || d.vendorId || d.payeeId), wh: d.warehouseId || def, qty: sign * x.qty }); } };
  docs('invoice', -1); docs('salesReceipt', -1); docs('vendorCredit', -1); docs('delivery', -1); docs('bill', 1); docs('expense', 1); docs('creditMemo', 1);
  for (const t of DB.stockTransfers) for (const l of t.lines || []) for (const x of expandLine(l)) if (x.itemId === itemId) { mv.push({ date: t.date, type: 'stockTransfer', id: t.id, label: `Transfer ${t.number || ''}`, party: '→ ' + whName(t.toWh), wh: t.fromWh, qty: -x.qty }); mv.push({ date: t.date, type: 'stockTransfer', id: t.id, label: `Transfer ${t.number || ''}`, party: '← ' + whName(t.fromWh), wh: t.toWh, qty: x.qty }); }
  for (const a of DB.stockAdjustments) for (const l of a.lines || []) if (l.itemId === itemId) mv.push({ date: a.date, type: 'stockAdjustment', id: a.id, label: `Stok opname ${a.number || ''}`, wh: a.warehouseId, qty: num(l.diff) });
  return mv.sort((a, b) => a.date.localeCompare(b.date));
}
Object.assign(REPORT_EXT, {
  stock_card(r, { range, params, link }) {
    const items = stockItems();
    const sel = params.item || items[0]?.id || '';
    const wh = params.wh || '';
    const picker = `<div class="filters no-print" data-filters><select class="input" name="item">${options(items, sel)}</select>${DB.warehouses.length > 1 ? `<select class="input" name="wh"><option value="">Semua gudang</option>${whList().map(w => `<option value="${w.id}" ${wh === w.id ? 'selected' : ''}>${esc(w.name)}</option>`).join('')}</select>` : ''}</div>`;
    const all = stockMoves(sel).filter(x => !wh || x.wh === wh);
    let bal = round2(sum(all.filter(x => x.date < range.from), x => x.qty));
    const rows = [{ date: '', label: 'Saldo awal', bal, _cls: 'k-sub' }];
    for (const x of all.filter(x => x.date >= range.from && x.date <= range.to)) { bal = round2(bal + x.qty); rows.push({ ...x, bal }); }
    const cols = [{ h: 'Tanggal', f: x => x.date && x.date !== '0000-00-00' ? fmtDate(x.date) : '' }, { h: 'Transaksi', f: x => x.id ? link(x.type, x.id, x.label) : esc(x.label), csv: x => x.label }, { h: 'Pihak / keterangan', f: x => esc(x.party || '') }, { h: 'Gudang', f: x => x.wh ? esc(whName(x.wh)) : '' }, { h: 'Masuk', cls: 'num', f: x => x.qty > 0 ? _nf.format(x.qty) : '' }, { h: 'Keluar', cls: 'num', f: x => x.qty < 0 ? _nf.format(-x.qty) : '' }, { h: 'Saldo', cls: 'num', f: x => `<b>${_nf.format(x.bal)}</b>`, csv: x => x.bal }];
    r.html = picker + gridTable(cols, rows); r.csv = gridCSV(cols, rows);
    r.sub = `${esc(getItem(sel)?.name || '')} · ${r.sub}`;
  },
  stock_wh(r, { asOf }) {
    const whs = whList();
    const cols = [{ h: 'Produk', f: i => esc(i.name) }, ...whs.map(w => ({ h: esc(w.name), cls: 'num', f: i => _nf.format(qtyOnHand(i, w.id)) })), { h: 'Total', cls: 'num', f: i => `<b>${_nf.format(qtyOnHand(i))}</b>` }, { h: 'Nilai', cls: 'num', f: i => money(Math.max(0, qtyOnHand(i)) * num(i.cost), false) }];
    const rows = stockItems();
    r.html = gridTable(cols, rows, `<tr class="k-grand"><td colspan="${whs.length + 2}">Total nilai</td><td class="num">${money(sum(rows, i => Math.max(0, qtyOnHand(i)) * num(i.cost)), false)}</td></tr>`); r.csv = gridCSV(cols, rows);
    r.sub = 'Posisi saat ini';
  },
  stock_low(r) {
    const rows = stockItems().filter(i => qtyOnHand(i) <= reorderOf(i));
    const cols = [{ h: 'Produk', f: i => esc(i.name) }, { h: 'SKU', f: i => esc(i.sku || '') }, { h: 'Stok', cls: 'num', f: i => _nf.format(qtyOnHand(i)) }, { h: 'Minimum', cls: 'num', f: i => _nf.format(reorderOf(i)) }, { h: 'Saran pesan', cls: 'num', f: i => _nf.format(Math.max(1, reorderOf(i) * 2 - qtyOnHand(i))) }];
    r.html = gridTable(cols, rows); r.csv = gridCSV(cols, rows); r.sub = 'Posisi saat ini';
  },
});
Object.assign(OPEN_EXT, { stockTransfer: (id, p) => openStockTransferForm(id, p), stockAdjustment: (id, p) => openStockCountForm(id, p) });
