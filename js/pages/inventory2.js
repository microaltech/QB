'use strict';
/* =========================================================
   Penerimaan barang (GRN) & pencocokan 3 arah PO–terima–tagihan,
   lot / nomor seri / kedaluwarsa (FEFO), produksi dengan BOM,
   biaya pendaratan (landed cost) ke harga pokok persediaan
   ========================================================= */

/* ---------- Umum ---------- */
const lineQty = d => sum(d.lines || [], l => num(l.qty));
function bindDelete(m, type, id, src, msg, extraOps) {
  const b = $('[data-act=delete]', m.el); if (!b) return;
  b.onclick = async () => {
    if (!await confirmDialog(msg, { okText: 'Hapus', danger: true })) return;
    if (!NON_POSTING.has(type) && !await closeGuard([src.date])) return;
    try { await delRecord(COLLECTION[type], id); if (extraOps) { const ops = extraOps(); if (ops.length) await commitBatch(ops); } toast(TXN_TYPES[type].label + ' dihapus'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
  bindMore(m, type, id, src);
}
const itemTracking = it => it?.type === 'inventory' ? (it.tracking || 'none') : 'none';

/* ---------- Penerimaan barang ---------- */
/* Jumlah diterima per baris PO */
function poReceived(poId, excludeGrn) {
  const out = {}, po = getTxn('purchaseOrder', poId);
  /* baris penerimaan dalam satuan dasar; baris PO bisa dalam satuan alternatif (uomF) */
  for (const g of DB.goodsReceipts) if (g.poId === poId && g.id !== excludeGrn) for (const l of g.lines || []) if (l.poLine != null) out[l.poLine] = round2((out[l.poLine] || 0) + num(l.qty) / (num(po?.lines?.[l.poLine]?.uomF) || 1));
  return out;
}
const grnBill = g => g.billId ? getTxn('bill', g.billId) : null;
const grnStatus = g => grnBill(g) ? { key: 'paid', label: 'Sudah ditagih' } : { key: 'open', label: 'Belum ditagih' };
const grnValue = g => round2(sum(g.lines || [], l => num(l.qty) * num(l.cost)));
/* Biaya per unit baris penerimaan (Rupiah) untuk baris tagihan yang ditautkan "grnId:index" */
function grnLineCost(ref) {
  const [gid, i] = String(ref || '').split(':');
  const l = DB.goodsReceipts.find(g => g.id === gid)?.lines?.[+i];
  return l ? num(l.cost) : null;
}

function pageReceipts(params) {
  const st = params.status || '';
  const rows = DB.goodsReceipts.filter(g => (!st || grnStatus(g).key === st) && (!params.q || [g.number, partyName('vendor', g.vendorId), g.memo].some(x => String(x || '').toLowerCase().includes(params.q.toLowerCase())))).sort((a, b) => b.date.localeCompare(a.date) || String(b.number).localeCompare(String(a.number)));
  const unbilled = DB.goodsReceipts.filter(g => !grnBill(g));
  const grni = sysAcct('grni') ? acctBalance(sysAcct('grni').id) : 0;
  return pageHead('Penerimaan Barang', `<button class="btn primary" data-new="goodsReceipt">${icon('plus', 16)} Terima barang</button>`) + tabs(EXP_TABS, '#/receipts') + `
    <div class="stat-row"><div class="card stat"><span class="muted">Penerimaan belum ditagih</span><b>${unbilled.length}</b></div>
      <div class="card stat"><span class="muted">Nilai barang belum ditagih</span><b>${money(sum(unbilled, grnValue))}</b></div>
      <a class="card stat" href="#/report/match3"><span class="muted">Saldo akun Barang Diterima Belum Ditagih</span><b>${money(grni)}</b></a></div>
    <div class="filters" data-filters><select class="input" name="status"><option value="">Semua</option><option value="open" ${st === 'open' ? 'selected' : ''}>Belum ditagih</option><option value="paid" ${st === 'paid' ? 'selected' : ''}>Sudah ditagih</option></select><input class="input search" name="q" placeholder="Cari pemasok / nomor" value="${esc(params.q || '')}"></div>` +
    dataTable([
      { h: 'Tanggal', f: g => fmtDate(g.date) },
      { h: 'No.', f: g => `<a href="#" data-open="goodsReceipt" data-id="${g.id}">${esc(g.number || '')}</a>` },
      { h: 'Pemasok', f: g => esc(partyName('vendor', g.vendorId)) },
      { h: 'PO', f: g => g.poId ? `<a href="#" data-open="purchaseOrder" data-id="${g.poId}">${esc(getTxn('purchaseOrder', g.poId)?.number || '')}</a>` : '' },
      { h: 'Gudang', f: g => esc(whName(g.warehouseId)) },
      { h: 'Jumlah', cls: 'num', f: g => _nf.format(lineQty(g)) },
      { h: 'Nilai', cls: 'num', f: g => money(grnValue(g)) },
      { h: 'Status', f: g => statusPill(grnStatus(g)) },
      { h: '', cls: 'right', f: g => grnBill(g) ? `<a href="#" class="btn sm link" data-open="bill" data-id="${g.billId}">${esc(grnBill(g).number || 'Tagihan')}</a>` : `<button class="btn sm link" data-grn-bill="${g.id}">Buat tagihan</button>` },
    ], rows, { empty: 'Belum ada penerimaan barang. Catat barang yang datang dari pemasok sebelum tagihannya diterima; stok langsung bertambah.' });
}
function openGRNForm(id, preset = {}) {
  const src = id ? byId('goodsReceipts', id) : null;
  const po = getTxn('purchaseOrder', src?.poId || preset.poId);
  let g;
  if (src) g = structuredClone(src);
  else {
    g = { number: nextNumber('goodsReceipt'), date: todayISO(), vendorId: po?.vendorId || preset.vendorId || '', poId: po?.id || '', warehouseId: defaultWh(), memo: '', lines: [] };
    if (po) {
      const rec = poReceived(po.id), r = fx(po);
      po.lines.forEach((l, i) => { const it = getItem(l.itemId); if (!it || it.type !== 'inventory') return; const uf = num(l.uomF) || 1, left = round2(num(l.qty) - (rec[i] || 0)); if (left > 0) g.lines.push({ itemId: it.id, desc: l.desc || it.name, qty: round2(left * uf), cost: round2(num(l.rate) * r / uf), poLine: i, ordered: round2(num(l.qty) * uf) }); });
      if (!g.lines.length) { toast('Semua barang pada PO ini sudah diterima', 'err'); return; }
    }
  }
  const items = DB.items.filter(i => i.type === 'inventory' && (i.active !== false || g.lines.some(l => l.itemId === i.id))).sort((a, b) => a.name.localeCompare(b.name));
  const row = (l, i) => `<tr data-line data-po-line="${l.poLine ?? ''}" data-lots="${esc(JSON.stringify(l.lots || []))}">
    <td><select class="input" name="itemId" ${l.poLine != null ? 'disabled' : ''}>${options(items, l.itemId || '', { blank: 'Pilih produk' })}</select></td>
    <td><input class="input" name="desc" value="${esc(l.desc || '')}"></td>
    ${po ? `<td class="num muted">${l.ordered != null ? _nf.format(l.ordered) : ''}</td>` : ''}
    <td><input class="input num" type="number" step="any" name="qty" value="${l.qty ?? 1}"></td>
    <td><input class="input num" type="number" step="any" name="cost" value="${l.cost ?? ''}"></td>
    <td class="num" data-amt></td>
    <td><button class="btn sm" type="button" data-lot-edit>${lotLabel(l)}</button></td>
    <td>${l.poLine == null ? `<button class="icon-btn" type="button" data-del-line>${icon('trash', 16)}</button>` : ''}</td></tr>`;
  const billed = src && grnBill(src);
  const body = `<form onsubmit="return false"><div class="grid g4">
      ${field('Pemasok *', `<select class="input" name="vendorId" ${po ? 'disabled' : ''}>${options(activeOnly(DB.vendors, g.vendorId), g.vendorId, { blank: 'Pilih pemasok' })}</select>`)}
      ${field('Tanggal terima', `<input class="input" type="date" name="date" value="${g.date}">`)}${field('No.', `<input class="input" name="number" value="${esc(g.number || '')}">`)}
      ${field('Gudang', `<select class="input" name="warehouseId">${whOptions(g.warehouseId)}</select>`)}</div>
    ${po ? `<p class="muted small">Dari <a href="#" data-open="purchaseOrder" data-id="${po.id}">PO ${esc(po.number)}</a>. Ubah jumlah sesuai barang yang benar-benar datang; sisa dapat diterima kemudian.</p>` : ''}
    ${billed ? `<div class="alert">Sudah ditagih lewat <a href="#" data-open="bill" data-id="${billed.id}">${esc(billed.number)}</a>. Perubahan jumlah/biaya tidak otomatis mengubah tagihan.</div>` : ''}
    <div class="table-wrap"><table class="table lines"><thead><tr><th style="width:24%">Produk</th><th>Deskripsi</th>${po ? '<th class="num">Dipesan</th>' : ''}<th class="num" style="width:100px">Diterima</th><th class="num" style="width:140px">Biaya/unit</th><th class="num">Nilai</th><th>Lot / seri</th><th></th></tr></thead>
      <tbody data-rows>${(g.lines.length ? g.lines : [{ qty: 1 }]).map(row).join('')}</tbody>
      <tfoot><tr><td colspan="${po ? 5 : 4}" class="right"><b>Total</b></td><td class="num"><b data-total></b></td><td colspan="2"></td></tr></tfoot></table></div>
    ${po ? '' : `<button class="btn sm" type="button" data-add-line>${icon('plus', 14)} Tambah baris</button>`}
    ${field('Memo', `<input class="input" name="memo" value="${esc(g.memo || '')}">`)}
    <p class="muted small">Jurnal: Persediaan (debit) dan <b>Barang Diterima Belum Ditagih</b> (kredit). Saat tagihan dibuat dari penerimaan ini, akun tersebut dinolkan dan selisih harga dicatat ke persediaan.</p></form>`;
  const m = openModal({ title: src ? 'Penerimaan barang ' + esc(src.number || '') : 'Terima barang', size: 'xl', body, footer: txnFooter(!src, src && !billed ? moreMenu([['grn-bill', 'Buat tagihan'], ['history', 'Riwayat perubahan']]) : src ? moreMenu([['history', 'Riwayat perubahan']]) : '') });
  const f = $('form', m.el), tb = $('[data-rows]', f);
  const recalc = () => { let t = 0; for (const tr of $$('tr[data-line]', tb)) { const v = num($('[name=qty]', tr).value) * num($('[name=cost]', tr).value); t += v; $('[data-amt]', tr).textContent = money(v, false); } $('[data-total]', f).textContent = money(t); };
  f.addEventListener('input', recalc);
  f.addEventListener('change', e => { if (e.target.name === 'itemId') { const it = getItem(e.target.value), tr = e.target.closest('tr'); if (it) { $('[name=desc]', tr).value = it.name; if (!$('[name=cost]', tr).value) $('[name=cost]', tr).value = it.cost || ''; $('[data-lot-edit]', tr).innerHTML = lotLabel({ itemId: it.id, lots: [] }); } recalc(); } });
  f.addEventListener('click', e => {
    if (e.target.closest('[data-add-line]')) tb.insertAdjacentHTML('beforeend', row({ qty: 1 }));
    const d = e.target.closest('[data-del-line]'); if (d && $$('tr[data-line]', tb).length > 1) { d.closest('tr').remove(); recalc(); }
    const lb = e.target.closest('[data-lot-edit]');
    if (lb) { const tr = lb.closest('tr'), it = getItem($('[name=itemId]', tr).value); if (!it) { toast('Pilih produk dahulu', 'err'); return; } openLotEditor(it, JSON.parse(tr.dataset.lots || '[]'), num($('[name=qty]', tr).value), lots => { tr.dataset.lots = JSON.stringify(lots); lb.innerHTML = lotLabel({ itemId: it.id, lots }); }); }
  });
  recalc();
  if (src) { bindDelete(m, 'goodsReceipt', id, src, billed ? 'Penerimaan ini sudah ditagih. Hapus tetap? Tautan pada tagihan akan terputus dan stok berkurang.' : 'Hapus penerimaan barang ini? Stok dan jurnal ikut dibatalkan.'); const gb = $('[data-act=grn-bill]', m.el); if (gb) gb.onclick = () => { m.close(); billFromGRN(id); }; }
  bindSave(m, 'goodsReceipt', () => {
    const d = formData(f);
    const vendorId = po ? po.vendorId : d.vendorId;
    if (!vendorId) { toast('Pilih pemasok', 'err'); return null; }
    const lines = [];
    for (const tr of $$('tr[data-line]', tb)) {
      const itemId = $('[name=itemId]', tr).value, qty = num($('[name=qty]', tr).value); if (!itemId || !qty) continue;
      const it = getItem(itemId), lots = JSON.parse(tr.dataset.lots || '[]');
      const l = { itemId, desc: $('[name=desc]', tr).value, qty: round2(qty), cost: round2(num($('[name=cost]', tr).value)) };
      if (tr.dataset.poLine !== '') l.poLine = +tr.dataset.poLine;
      if (lots.length) { const lq = round2(sum(lots, x => x.qty)); if (Math.abs(lq - l.qty) > 0.004) { toast(`${it.name}: jumlah lot/seri (${_nf.format(lq)}) tidak sama dengan jumlah diterima (${_nf.format(l.qty)})`, 'err'); return null; } l.lots = lots; }
      else if (itemTracking(it) !== 'none') { toast(`${it.name} dilacak per ${itemTracking(it) === 'serial' ? 'nomor seri' : 'lot'} — isi lot/seri terlebih dahulu`, 'err'); return null; }
      lines.push(l);
    }
    if (!lines.length) { toast('Isi minimal satu barang', 'err'); return null; }
    return Object.assign(src ? structuredClone(src) : {}, { vendorId, poId: po?.id || '', date: d.date, number: d.number.trim(), warehouseId: d.warehouseId || defaultWh(), memo: d.memo, lines });
  }, () => openGRNForm(null, po ? {} : { vendorId: f.vendorId.value }), {
    after: async saved => {
      if (!po) return;
      const rec = poReceived(po.id);
      const full = po.lines.every((l, i) => getItem(l.itemId)?.type !== 'inventory' || (rec[i] || 0) >= num(l.qty) - 0.004);
      if (full && po.status !== 'closed') await putRecord('purchaseOrders', Object.assign({}, po, { status: 'closed', receivedAll: true }));
    },
  });
  return m;
}
/* Tagihan dari satu atau beberapa penerimaan pemasok yang sama */
function billFromGRN(grnId) {
  const g = byId('goodsReceipts', grnId); if (!g) return;
  if (grnBill(g)) { toast('Penerimaan ini sudah ditagih', 'err'); return; }
  const v = getVendor(g.vendorId), po = getTxn('purchaseOrder', g.poId);
  const doc = { vendorId: g.vendorId, terms: v?.terms ?? DB.company.defaultTerms, taxRate: po?.taxRate ?? DB.company.taxRate, memo: `Tagihan atas penerimaan ${g.number}`, grnIds: [g.id], warehouseId: g.warehouseId,
    lines: g.lines.map((l, i) => ({ itemId: l.itemId, desc: l.desc, qty: l.qty, rate: l.cost, taxable: po ? po.lines[l.poLine]?.taxable !== false : true, noStock: true, grnLine: `${g.id}:${i}` })) };
  openPurchaseForm('bill', null, { _doc: doc });
}
formExt({
  types: ['bill'],
  fields: (type, doc) => doc.grnIds?.length ? `<div class="muted small span2" style="align-self:end">Dari penerimaan ${doc.grnIds.map(i => { const g = byId('goodsReceipts', i); return g ? `<a href="#" data-open="goodsReceipt" data-id="${g.id}">${esc(g.number)}</a>` : ''; }).join(', ')} — stok sudah bertambah saat barang diterima.</div>` : '',
  read: (type, f, out, doc) => { if (doc.grnIds?.length) out.grnIds = doc.grnIds; return true; },
  after: (type, saved, isNew) => isNew && saved.grnIds?.length ? saved.grnIds.map(i => byId('goodsReceipts', i)).filter(g => g && !g.billId).map(g => ({ coll: 'goodsReceipts', data: Object.assign({}, g, { billId: saved.id }) })) : [],
  unlink: (type, doc) => (doc.grnIds || []).map(i => byId('goodsReceipts', i)).filter(g => g && g.billId === doc.id).map(g => ({ coll: 'goodsReceipts', data: Object.assign({}, g, { billId: '' }) })),
});

/* ---------- Lot / nomor seri / kedaluwarsa ---------- */
function lotLabel(l) {
  const it = getItem(l.itemId), tr = itemTracking(it), n = (l.lots || []).length;
  if (n) return `${icon('check', 14)} ${n} ${tr === 'serial' ? 'seri' : 'lot'}`;
  return tr === 'none' ? '<span class="muted">Lot (opsional)</span>' : `<span class="neg">Isi ${tr === 'serial' ? 'seri' : 'lot'}</span>`;
}
function openLotEditor(it, lots, qty, onDone) {
  const serial = itemTracking(it) === 'serial';
  const row = x => `<tr data-r><td><input class="input" name="lot" value="${esc(x.lot || '')}" placeholder="${serial ? 'No. seri' : 'No. lot/batch'}"></td><td><input class="input" type="date" name="exp" value="${esc(x.exp || '')}"></td>${serial ? '' : `<td><input class="input num" type="number" step="any" name="q" value="${x.qty ?? ''}"></td>`}<td><button class="icon-btn" type="button" data-del>${icon('trash', 16)}</button></td></tr>`;
  const init = lots.length ? lots : serial ? Array.from({ length: Math.min(200, Math.max(1, Math.round(qty))) }, () => ({})) : [{ qty }];
  const m = openModal({ title: `${serial ? 'Nomor seri' : 'Lot / batch'} · ${esc(it.name)}`, size: 'md', body: `<p class="muted small">Jumlah diterima: <b>${_nf.format(qty)}</b>. ${serial ? 'Satu nomor seri per unit; bisa ditempel dari Excel (satu per baris).' : 'Pisahkan per lot dengan tanggal kedaluwarsa masing-masing.'} Barang keluar dialokasikan otomatis ke lot yang paling cepat kedaluwarsa (FEFO).</p>
    ${serial ? `<textarea class="input" rows="3" data-paste placeholder="Tempel daftar nomor seri di sini…"></textarea>` : ''}
    <table class="table compact"><thead><tr><th>${serial ? 'No. seri' : 'Lot'}</th><th>Kedaluwarsa</th>${serial ? '' : '<th class="num">Jumlah</th>'}<th></th></tr></thead><tbody data-rows>${init.map(row).join('')}</tbody></table>
    <button class="btn sm" type="button" data-add>${icon('plus', 14)} Tambah</button>`, footer: `<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Pakai</button>` });
  const tb = $('[data-rows]', m.el);
  m.el.addEventListener('click', e => { if (e.target.closest('[data-add]')) tb.insertAdjacentHTML('beforeend', row({})); const d = e.target.closest('[data-del]'); if (d) d.closest('tr').remove(); });
  const pa = $('[data-paste]', m.el);
  if (pa) pa.addEventListener('change', () => { const list = pa.value.split(/[\r\n,;\t]+/).map(s => s.trim()).filter(Boolean); if (!list.length) return; const exp = $('[name=exp]', tb)?.value || ''; tb.innerHTML = list.map(lot => row({ lot, exp })).join(''); pa.value = ''; });
  $('[data-ok]', m.el).onclick = () => {
    const out = $$('tr[data-r]', tb).map(tr => ({ lot: $('[name=lot]', tr).value.trim(), exp: $('[name=exp]', tr).value, qty: serial ? 1 : round2(num($('[name=q]', tr).value)) })).filter(x => x.lot && x.qty > 0);
    const seen = new Set(); for (const x of out) { if (seen.has(x.lot)) { toast(`${x.lot} tercatat dua kali`, 'err'); return; } seen.add(x.lot); }
    if (serial) { const dupe = out.find(x => lotBalances(it.id).some(b => b.lot === x.lot && b.left > 0) && !lots.some(o => o.lot === x.lot)); if (dupe) { toast(`Nomor seri ${dupe.lot} masih ada di stok`, 'err'); return; } }
    onDone(out); m.close();
  };
}
/* Sisa per lot: stok yang ada dialokasikan ke lot dengan kedaluwarsa paling akhir (sisa FEFO) */
function lotBalances(itemId) {
  const it = getItem(itemId); if (!it) return [];
  const lots = [];
  for (const g of DB.goodsReceipts) for (const l of g.lines || []) if (l.itemId === itemId) for (const x of l.lots || []) lots.push({ lot: x.lot, exp: x.exp || '', qty: num(x.qty), date: g.date, grn: g });
  for (const p of DB.productions) if (p.itemId === itemId) for (const x of p.lots || []) lots.push({ lot: x.lot, exp: x.exp || '', qty: num(x.qty), date: p.date, prod: p });
  let left = Math.max(0, qtyOnHand(it));
  lots.sort((a, b) => (b.exp || '9999').localeCompare(a.exp || '9999') || b.date.localeCompare(a.date));
  for (const x of lots) { x.left = round2(Math.min(x.qty, left)); left = round2(left - x.left); }
  return lots.sort((a, b) => (a.exp || '9999').localeCompare(b.exp || '9999')).concat(left > 0 ? [{ lot: '(tanpa lot)', exp: '', qty: left, left, untracked: true }] : []);
}

/* ---------- Produksi dengan BOM ---------- */
ITEM_EXT.push({
  fields: it => `<div class="span2" data-inv-ext>
      ${field('Pelacakan', `<select class="input" name="tracking">${[['none', 'Tidak dilacak'], ['lot', 'Per lot/batch + kedaluwarsa'], ['serial', 'Per nomor seri']].map(([k, l]) => `<option value="${k}" ${(it.tracking || 'none') === k ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}
      <details ${it.bom?.length ? 'open' : ''}><summary class="small"><b>Resep produksi (BOM)</b> — bahan untuk membuat 1 unit produk ini</summary>
        <table class="table compact"><tbody data-bom>${(it.bom || []).map(bomRow).join('')}</tbody></table>
        <div class="grid g2"><button class="btn sm" type="button" data-bom-add>${icon('plus', 14)} Tambah bahan</button>${field('Biaya tenaga kerja &amp; overhead per unit', `<input class="input num" type="number" step="any" name="bomOverhead" value="${num(it.bomOverhead) || ''}" placeholder="0">`)}</div></details></div>`,
  bind: (f, src) => {
    const box = $('[data-inv-ext]', f); if (!box) return;
    const sync = () => { box.style.display = f.type.value === 'inventory' ? '' : 'none'; }; f.type.addEventListener('change', sync); sync();
    box.addEventListener('click', e => { if (e.target.closest('[data-bom-add]')) $('[data-bom]', box).insertAdjacentHTML('beforeend', bomRow({ qty: 1 }, src?.id)); const d = e.target.closest('[data-bom-del]'); if (d) d.closest('tr').remove(); });
  },
  read: (f, out) => {
    if (out.type !== 'inventory') { delete out.bom; delete out.tracking; return; }
    out.tracking = f.tracking.value;
    out.bom = $$('[data-bom] tr', f).map(tr => ({ itemId: $('[name=bomItem]', tr).value, qty: num($('[name=bomQty]', tr).value) })).filter(c => c.itemId && c.qty > 0 && c.itemId !== out.id);
    out.bomOverhead = num(f.bomOverhead.value);
  },
});
function bomRow(c, selfId) { return `<tr><td><select class="input" name="bomItem">${options(DB.items.filter(i => i.type === 'inventory' && i.id !== selfId && (i.active !== false || i.id === c.itemId)), c.itemId || '', { blank: 'Pilih bahan' })}</select></td><td style="width:120px"><input class="input num" type="number" step="any" name="bomQty" value="${c.qty ?? 1}"></td><td style="width:40px"><button class="icon-btn" type="button" data-bom-del>${icon('trash', 16)}</button></td></tr>`; }
const bomCost = it => round2(sum(it.bom || [], c => num(c.qty) * unitCost(getItem(c.itemId))) + num(it.bomOverhead));

function pageProduction() {
  const rows = [...DB.productions].sort((a, b) => b.date.localeCompare(a.date));
  const makeable = DB.items.filter(i => i.type === 'inventory' && i.bom?.length && i.active !== false);
  return pageHead('Produksi', `<button class="btn primary" data-new="production" ${makeable.length ? '' : 'disabled title="Isi resep (BOM) di data produk terlebih dahulu"'}>${icon('plus', 16)} Catat produksi</button>`) + tabs(INV_TABS, '#/production') +
    (makeable.length ? `<div class="card"><h3>Produk dengan resep</h3><div class="table-wrap"><table class="table compact"><thead><tr><th>Produk</th><th>Bahan</th><th class="num">Biaya/unit (resep)</th><th class="num">HPP saat ini</th><th class="num">Bisa dibuat</th></tr></thead><tbody>${makeable.map(it => `<tr><td><b>${esc(it.name)}</b></td><td class="small">${it.bom.map(c => `${_nf.format(c.qty)} × ${esc(getItem(c.itemId)?.name || '?')}`).join(', ')}</td><td class="num">${money(bomCost(it))}</td><td class="num">${money(it.cost)}</td><td class="num">${_nf.format(Math.max(0, Math.floor(Math.min(...it.bom.map(c => qtyOnHand(getItem(c.itemId) || {}) / num(c.qty))))))}</td></tr>`).join('')}</tbody></table></div></div>` : '<div class="card empty">Belum ada produk dengan resep. Buka data produk persediaan, lalu isi <b>Resep produksi (BOM)</b>.</div>') +
    '<h3 class="section-title">Riwayat produksi</h3>' + dataTable([
      { h: 'Tanggal', f: p => fmtDate(p.date) },
      { h: 'No.', f: p => `<a href="#" data-open="production" data-id="${p.id}">${esc(p.number || '')}</a>` },
      { h: 'Produk jadi', f: p => esc(getItem(p.itemId)?.name || '?') },
      { h: 'Jumlah', cls: 'num', f: p => _nf.format(p.qty) },
      { h: 'Gudang', f: p => esc(whName(p.warehouseId)) },
      { h: 'Biaya/unit', cls: 'num', f: p => money(p.unitCost) },
      { h: 'Total biaya', cls: 'num', f: p => money(num(p.unitCost) * num(p.qty)) },
    ], rows, { empty: 'Belum ada produksi.' });
}
function openProductionForm(id, preset = {}) {
  const src = id ? byId('productions', id) : null;
  const p = src ? structuredClone(src) : { number: nextNumber('production'), date: todayISO(), itemId: preset.itemId || '', qty: preset.qty || 1, warehouseId: defaultWh(), memo: '', updateCost: true };
  const makeable = DB.items.filter(i => i.type === 'inventory' && (i.bom?.length || i.id === p.itemId));
  const m = openModal({ title: src ? 'Produksi ' + esc(src.number || '') : 'Catat produksi', size: 'lg', body: `<form onsubmit="return false"><div class="grid g4">
      ${field('Produk jadi *', `<select class="input" name="itemId">${options(makeable, p.itemId, { blank: 'Pilih produk' })}</select>`)}${field('Jumlah dibuat', `<input class="input num" type="number" step="any" name="qty" value="${p.qty}">`)}
      ${field('Tanggal', `<input class="input" type="date" name="date" value="${p.date}">`)}${field('Gudang', `<select class="input" name="warehouseId">${whOptions(p.warehouseId)}</select>`)}
      ${field('No.', `<input class="input" name="number" value="${esc(p.number || '')}">`)}${field('Memo', `<input class="input" name="memo" value="${esc(p.memo || '')}">`, 'span3')}</div>
    <div data-comp></div>
    <label class="check"><input type="checkbox" name="updateCost" ${p.updateCost !== false ? 'checked' : ''}> Perbarui HPP produk jadi menjadi rata-rata tertimbang (stok lama + hasil produksi)</label>
    <div data-lots-box></div>
    <p class="muted small">Jurnal: Persediaan produk jadi (debit); persediaan bahan dan <b>Biaya Produksi Dibebankan ke Persediaan</b> untuk tenaga kerja/overhead (kredit).</p></form>`, footer: txnFooter(!src, src ? moreMenu([['history', 'Riwayat perubahan']]) : '') });
  const f = $('form', m.el);
  let lots = p.lots || [];
  const comps = () => { const it = getItem(f.itemId.value), q = num(f.qty.value); if (!it) return { list: [], over: 0 }; const own = src && src.itemId === it.id ? src : null; return { list: (own && round2(num(own.qty)) === round2(q) ? own.lines : (it.bom || []).map(c => ({ itemId: c.itemId, qty: round2(num(c.qty) * q), cost: unitCost(getItem(c.itemId)) }))), over: own && round2(num(own.qty)) === round2(q) ? num(own.overhead) : round2(num(it.bomOverhead) * q) }; };
  const draw = () => {
    const { list, over } = comps(), q = num(f.qty.value), wh = f.warehouseId.value;
    const mat = sum(list, c => num(c.qty) * num(c.cost)), unit = q ? round2((mat + over) / q) : 0;
    $('[data-comp]', f).innerHTML = list.length ? `<table class="table compact"><thead><tr><th>Bahan dipakai</th><th class="num">Jumlah</th><th class="num">Stok di gudang</th><th class="num">Biaya/unit</th><th class="num">Nilai</th></tr></thead><tbody>${list.map(c => { const it = getItem(c.itemId), st = qtyOnHand(it || {}, wh) + (src && src.warehouseId === wh ? num((src.lines.find(x => x.itemId === c.itemId) || {}).qty) : 0); return `<tr><td>${esc(it?.name || '?')}</td><td class="num">${_nf.format(c.qty)}</td><td class="num ${st < c.qty ? 'neg' : ''}">${_nf.format(st)}</td><td class="num">${money(c.cost, false)}</td><td class="num">${money(num(c.qty) * num(c.cost), false)}</td></tr>`; }).join('')}
      <tr><td colspan="4">Tenaga kerja &amp; overhead</td><td class="num">${money(over, false)}</td></tr></tbody><tfoot><tr><td colspan="4"><b>Total biaya produksi</b> · per unit <b>${money(unit)}</b></td><td class="num"><b>${money(mat + over)}</b></td></tr></tfoot></table>` : '<div class="empty">Pilih produk yang memiliki resep (BOM).</div>';
    const it = getItem(f.itemId.value);
    $('[data-lots-box]', f).innerHTML = it && itemTracking(it) !== 'none' ? `<button class="btn sm" type="button" data-prod-lots>${lotLabel({ itemId: it.id, lots })}</button>` : '';
  };
  f.addEventListener('input', draw); f.addEventListener('change', draw); draw();
  f.addEventListener('click', e => { if (e.target.closest('[data-prod-lots]')) { const it = getItem(f.itemId.value); openLotEditor(it, lots, num(f.qty.value), x => { lots = x; draw(); }); } });
  if (src) bindDelete(m, 'production', id, src, 'Hapus produksi ini? Stok bahan dikembalikan dan stok produk jadi berkurang. HPP produk tidak dikembalikan otomatis.');
  bindSave(m, 'production', () => {
    const d = formData(f), it = getItem(d.itemId), q = round2(num(d.qty));
    if (!it) { toast('Pilih produk jadi', 'err'); return null; }
    if (q <= 0) { toast('Jumlah harus lebih dari 0', 'err'); return null; }
    const { list, over } = comps();
    const short = list.filter(c => qtyOnHand(getItem(c.itemId) || {}, d.warehouseId) + (src && src.warehouseId === d.warehouseId ? num((src.lines.find(x => x.itemId === c.itemId) || {}).qty) : 0) < c.qty - 0.004);
    if (short.length && !confirm(`Stok bahan tidak cukup: ${short.map(c => getItem(c.itemId)?.name).join(', ')}. Tetap simpan (stok menjadi minus)?`)) return null;
    if (itemTracking(it) !== 'none' && round2(sum(lots, x => x.qty)) !== q) { toast('Jumlah lot/seri harus sama dengan jumlah dibuat', 'err'); return null; }
    const mat = sum(list, c => num(c.qty) * num(c.cost));
    return Object.assign(src ? structuredClone(src) : {}, { itemId: it.id, qty: q, date: d.date, number: d.number.trim(), warehouseId: d.warehouseId || defaultWh(), memo: d.memo, lines: list.map(c => ({ itemId: c.itemId, qty: round2(c.qty), cost: round2(c.cost) })), overhead: round2(over), unitCost: round2((mat + over) / q), updateCost: d.updateCost, lots });
  }, () => openProductionForm(null), {
    after: async saved => {
      if (!saved.updateCost || src) return;
      const it = getItem(saved.itemId), before = Math.max(0, qtyOnHand(it) - saved.qty);
      const avg = round2((before * num(it.cost) + saved.qty * saved.unitCost) / (before + saved.qty));
      if (Math.abs(avg - num(it.cost)) > 0.004) await putRecord('items', Object.assign({}, it, { cost: avg }));
    },
  });
}

/* ---------- Biaya pendaratan (landed cost) ---------- */
function pageLandedCosts() {
  return pageHead('Biaya Pendaratan', `<button class="btn primary" data-new="landedCost" ${DB.goodsReceipts.length ? '' : 'disabled title="Belum ada penerimaan barang"'}>${icon('plus', 16)} Alokasikan biaya</button>`) + tabs(INV_TABS, '#/landed-costs') +
    `<p class="muted small">Ongkos kirim, bea masuk, asuransi, dan biaya impor lain dibebankan ke harga pokok barang yang diterima, sebanding nilai atau jumlah barang. Catat dulu tagihan biayanya (mis. ke akun Beban Transportasi), lalu alokasikan di sini.</p>` +
    dataTable([
      { h: 'Tanggal', f: x => fmtDate(x.date) },
      { h: 'No.', f: x => `<a href="#" data-open="landedCost" data-id="${x.id}">${esc(x.number || '')}</a>` },
      { h: 'Penerimaan', f: x => (x.grnIds || []).map(i => esc(byId('goodsReceipts', i)?.number || '?')).join(', ') },
      { h: 'Dari akun', f: x => esc(acctName(x.acct)) },
      { h: 'Dasar alokasi', f: x => x.method === 'qty' ? 'Jumlah' : 'Nilai' },
      { h: 'Jumlah', cls: 'num', f: x => money(x.amount) },
    ], [...DB.landedCosts].sort((a, b) => b.date.localeCompare(a.date)), { empty: 'Belum ada alokasi biaya pendaratan.' });
}
function landedAlloc(grnIds, amount, method) {
  const lines = grnIds.flatMap(id => (byId('goodsReceipts', id)?.lines || []).map(l => ({ itemId: l.itemId, qty: num(l.qty), value: num(l.qty) * num(l.cost) })));
  const by = {};
  for (const l of lines) { const x = by[l.itemId] || (by[l.itemId] = { itemId: l.itemId, qty: 0, value: 0 }); x.qty += l.qty; x.value += l.value; }
  const arr = Object.values(by), base = sum(arr, x => method === 'qty' ? x.qty : x.value) || 1;
  let left = round2(amount);
  arr.forEach((x, i) => { x.share = i === arr.length - 1 ? left : round2(amount * (method === 'qty' ? x.qty : x.value) / base); left = round2(left - x.share); });
  return arr;
}
function openLandedCostForm(id) {
  const src = id ? byId('landedCosts', id) : null;
  const freight = DB.accounts.find(a => /transport|kirim|angkut|freight/i.test(a.name) && a.type === 'expense');
  const x = src ? structuredClone(src) : { number: nextNumber('landedCost'), date: todayISO(), grnIds: [], amount: '', acct: freight?.id || sysAcct('grni')?.id, method: 'value', updateCost: true, memo: '' };
  const grns = [...DB.goodsReceipts].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 200);
  const m = openModal({ title: src ? 'Biaya pendaratan ' + esc(src.number || '') : 'Alokasikan biaya pendaratan', size: 'lg', body: `<form onsubmit="return false"><div class="grid g3">
      ${field('Jumlah biaya *', `<input class="input num" type="number" step="any" name="amount" value="${x.amount}">`)}${field('Dikreditkan dari akun', `<select class="input" name="acct">${acctOptions(x.acct, a => ['expense', 'cogs', 'ocl', 'oca', 'ap'].includes(a.type) || a.sys === 'grni', null)}</select>`)}
      ${field('Dasar alokasi', `<select class="input" name="method"><option value="value" ${x.method !== 'qty' ? 'selected' : ''}>Sebanding nilai barang</option><option value="qty" ${x.method === 'qty' ? 'selected' : ''}>Sebanding jumlah unit</option></select>`)}
      ${field('Tanggal', `<input class="input" type="date" name="date" value="${x.date}">`)}${field('No.', `<input class="input" name="number" value="${esc(x.number || '')}">`)}${field('Memo', `<input class="input" name="memo" value="${esc(x.memo || '')}" placeholder="mis. Ongkir & bea masuk kontainer Mei">`)}</div>
    ${field('Penerimaan barang yang menanggung biaya', `<select class="input" name="grnIds" multiple size="6">${grns.map(g => `<option value="${g.id}" ${x.grnIds.includes(g.id) ? 'selected' : ''}>${esc(g.number)} · ${fmtDate(g.date)} · ${esc(partyName('vendor', g.vendorId))} · ${money(grnValue(g))}</option>`).join('')}</select>`)}
    <div data-alloc></div>
    <label class="check"><input type="checkbox" name="updateCost" ${x.updateCost !== false ? 'checked' : ''} ${src ? 'disabled' : ''}> Tambahkan ke HPP per unit produk (dibagi stok yang ada saat ini)</label></form>`, footer: txnFooter(!src, src ? moreMenu([['history', 'Riwayat perubahan']]) : '') });
  const f = $('form', m.el);
  const draw = () => {
    const ids = [...f.grnIds.selectedOptions].map(o => o.value), amt = num(f.amount.value);
    const al = ids.length && amt ? landedAlloc(ids, amt, f.method.value) : [];
    $('[data-alloc]', f).innerHTML = al.length ? `<table class="table compact"><thead><tr><th>Produk</th><th class="num">Unit</th><th class="num">Nilai barang</th><th class="num">Bagian biaya</th><th class="num">+ per unit (stok ${''}saat ini)</th></tr></thead><tbody>${al.map(a => { const it = getItem(a.itemId), oh = Math.max(0, qtyOnHand(it || {})); return `<tr><td>${esc(it?.name || '?')}</td><td class="num">${_nf.format(a.qty)}</td><td class="num">${money(a.value, false)}</td><td class="num"><b>${money(a.share, false)}</b></td><td class="num">${oh ? money(a.share / oh, false) : '<span class="muted">stok habis</span>'}</td></tr>`; }).join('')}</tbody></table>` : '<p class="muted small">Pilih penerimaan dan isi jumlah biaya untuk melihat alokasi.</p>';
  };
  f.addEventListener('input', draw); f.addEventListener('change', draw); draw();
  if (src) bindDelete(m, 'landedCost', id, src, 'Hapus alokasi ini? Jurnal dibatalkan; HPP produk tidak dikembalikan otomatis.');
  bindSave(m, 'landedCost', () => {
    const d = formData(f), ids = [...f.grnIds.selectedOptions].map(o => o.value), amt = round2(num(d.amount));
    if (amt <= 0) { toast('Isi jumlah biaya', 'err'); return null; }
    if (!ids.length) { toast('Pilih minimal satu penerimaan barang', 'err'); return null; }
    if (!d.acct) { toast('Pilih akun sumber biaya', 'err'); return null; }
    return Object.assign(src ? structuredClone(src) : {}, { date: d.date, number: d.number.trim(), amount: amt, acct: d.acct, method: d.method, grnIds: ids, memo: d.memo, alloc: landedAlloc(ids, amt, d.method).map(a => ({ itemId: a.itemId, share: a.share })), updateCost: src ? src.updateCost : d.updateCost });
  }, () => openLandedCostForm(null), {
    after: async saved => {
      if (src || !saved.updateCost) return;
      const ops = [];
      for (const a of saved.alloc) { const it = getItem(a.itemId), oh = Math.max(0, qtyOnHand(it)); if (it && oh > 0) ops.push({ coll: 'items', data: Object.assign({}, it, { cost: round2(num(it.cost) + a.share / oh) }) }); }
      if (ops.length) await commitBatch(ops);
    },
  });
}

/* ---------- Posting, stok, daftar transaksi ---------- */
LEDGER_EXT.push((add, S, cls) => {
  const INV = S('inventory'), GRNI = S('grni'), ABS = S('prod_absorb');
  for (const g of DB.goodsReceipts) {
    const v = grnValue(g); if (!v) continue;
    const src = { type: 'goodsReceipt', id: g.id, num: g.number, name: partyName('vendor', g.vendorId), memo: g.memo || 'Penerimaan barang', ...cls(g) };
    add(g.date, INV, v, 0, src); add(g.date, GRNI, 0, v, src);
  }
  for (const p of DB.productions) {
    const src = { type: 'production', id: p.id, num: p.number, name: getItem(p.itemId)?.name || '', memo: p.memo || 'Produksi', ...cls(p) };
    const mat = round2(sum(p.lines || [], l => num(l.qty) * num(l.cost)));
    add(p.date, INV, round2(mat + num(p.overhead)), 0, { ...src, memo: 'Hasil produksi ' + (getItem(p.itemId)?.name || '') });
    add(p.date, INV, 0, mat, { ...src, memo: 'Bahan dipakai' });
    add(p.date, ABS, 0, num(p.overhead), { ...src, memo: 'Tenaga kerja & overhead' });
  }
  for (const x of DB.landedCosts) {
    const src = { type: 'landedCost', id: x.id, num: x.number, name: 'Biaya pendaratan', memo: x.memo || 'Biaya pendaratan', ...cls(x) };
    add(x.date, INV, num(x.amount), 0, src); add(x.date, x.acct, 0, num(x.amount), src);
  }
});
STOCK_EXT.push((mv) => {
  for (const g of DB.goodsReceipts) for (const l of g.lines || []) mv(l.itemId, g.warehouseId, num(l.qty));
  for (const p of DB.productions) { mv(p.itemId, p.warehouseId, num(p.qty)); for (const l of p.lines || []) mv(l.itemId, p.warehouseId, -num(l.qty)); }
});
TXN_EXT.push(push => {
  const closed = { key: 'closed', label: 'Selesai' };
  DB.goodsReceipts.forEach(d => push('goodsReceipt', d, { party: partyName('vendor', d.vendorId), partyId: d.vendorId, total: grnValue(d), status: grnStatus(d), memo: d.memo }));
  DB.productions.forEach(d => push('production', d, { party: getItem(d.itemId)?.name || '', total: round2(num(d.unitCost) * num(d.qty)), status: closed, memo: d.memo }));
  DB.landedCosts.forEach(d => push('landedCost', d, { party: 'Biaya pendaratan', total: num(d.amount), status: closed, memo: d.memo }));
});
Object.assign(OPEN_EXT, { goodsReceipt: (id, preset) => openGRNForm(id, preset), production: (id, preset) => openProductionForm(id, preset), landedCost: id => openLandedCostForm(id) });
CLICK_EXT.push(
  ['[data-grn-bill]', (x, e, { W }) => W(() => billFromGRN(x.dataset.grnBill))],
  ['[data-po-receive]', (x, e, { W }) => W(() => openGRNForm(null, { poId: x.dataset.poReceive }))],
);

/* ---------- Laporan: pencocokan 3 arah & lot kedaluwarsa ---------- */
REPORTS.push({ group: 'Persediaan lanjutan', items: [
  ['match3', 'Pencocokan 3 Arah (PO · Terima · Tagihan)', 'Selisih jumlah dan harga antara pesanan pembelian, penerimaan barang, dan tagihan.'],
  ['lot_exp', 'Stok per Lot & Kedaluwarsa', 'Sisa stok per lot/nomor seri dengan peringatan kedaluwarsa (FEFO).'],
  ['item_profit', 'Laba per Produk', 'Penjualan, HPP, dan margin per produk.'],
  ['cust_profit', 'Laba per Pelanggan', 'Penjualan, HPP, dan margin kotor per pelanggan.'],
] });
Object.assign(REPORT_META, { match3: { title: 'Pencocokan 3 Arah', desc: '' }, lot_exp: { title: 'Stok per Lot & Kedaluwarsa', desc: '' }, item_profit: { title: 'Laba per Produk', desc: '' }, cust_profit: { title: 'Laba per Pelanggan', desc: '' } });
ASOF_REPORTS.push('lot_exp');
Object.assign(REPORT_EXT, {
  match3(r, { range }) {
    const rows = [];
    for (const po of DB.purchaseOrders) {
      if (po.date < range.from || po.date > range.to) continue;
      const grns = DB.goodsReceipts.filter(g => g.poId === po.id), rate = fx(po);
      po.lines.forEach((l, i) => {
        const it = getItem(l.itemId); if (!it || it.type !== 'inventory') return;
        let rec = 0, billed = 0, billVal = 0, recVal = 0;
        for (const g of grns) g.lines.forEach((gl, gi) => { if (gl.poLine !== i) return; rec += num(gl.qty); recVal += num(gl.qty) * num(gl.cost); const b = grnBill(g); if (b) for (const bl of b.lines) if (bl.grnLine === `${g.id}:${gi}`) { billed += num(bl.qty); billVal += num(bl.qty) * num(bl.rate) * fx(b); } });
        const ord = num(l.qty), ordVal = ord * num(l.rate) * rate, priceVar = round2(billVal - (billed ? billed * num(l.rate) * rate : 0));
        if (!grns.length && po.billId) { const b = getTxn('bill', po.billId); rows.push({ po, it, ord, rec: 0, billed: b ? sum(b.lines.filter(x => x.itemId === l.itemId), x => num(x.qty)) : 0, priceVar: 0, issues: [], direct: true }); return; }
        const issues = [rec < ord - 0.004 ? 'Belum diterima lengkap' : '', rec > ord + 0.004 ? 'Diterima melebihi PO' : '', billed < rec - 0.004 ? 'Belum ditagih' : '', billed > rec + 0.004 ? 'Ditagih melebihi penerimaan' : '', Math.abs(priceVar) >= 1 ? 'Harga tagihan berbeda' : ''].filter(Boolean);
        rows.push({ po, it, ord, rec, billed, ordVal, recVal, billVal, priceVar, issues });
      });
    }
    const cols = [{ h: 'PO', f: x => `<a href="#" data-open="purchaseOrder" data-id="${x.po.id}">${esc(x.po.number)}</a>` }, { h: 'Pemasok', f: x => esc(partyName('vendor', x.po.vendorId)) }, { h: 'Produk', f: x => esc(x.it.name) }, { h: 'Dipesan', cls: 'num', f: x => _nf.format(x.ord) }, { h: 'Diterima', cls: 'num', f: x => _nf.format(x.rec) }, { h: 'Ditagih', cls: 'num', f: x => _nf.format(x.billed) }, { h: 'Selisih harga', cls: 'num', f: x => x.priceVar ? `<span class="${x.priceVar > 0 ? 'neg' : ''}">${money(x.priceVar, false)}</span>` : '' }, { h: 'Status', f: x => x.issues.length ? `<span class="neg">${x.issues.join(' · ')}</span>` : x.direct ? '<span class="muted">Ditagih langsung tanpa penerimaan</span>' : '<span class="pos">Cocok</span>', csv: x => x.issues.join('; ') || (x.direct ? 'Ditagih langsung' : 'Cocok') }];
    const bad = rows.filter(x => x.issues.length).length;
    r.html = `<p class="muted small">${rows.length} baris PO · <b class="${bad ? 'neg' : 'pos'}">${bad} perlu diperiksa</b>. Saldo akun Barang Diterima Belum Ditagih: <b>${money(sysAcct('grni') ? acctBalance(sysAcct('grni').id) : 0)}</b>.</p>` + gridTable(cols, rows.sort((a, b) => b.issues.length - a.issues.length));
    r.csv = gridCSV(cols, rows);
  },
  lot_exp(r, { asOf }) {
    const rows = [];
    for (const it of DB.items.filter(i => i.type === 'inventory')) for (const b of lotBalances(it.id)) if (b.left > 0 && (!b.untracked || itemTracking(it) !== 'none' || DB.goodsReceipts.some(g => g.lines.some(l => l.itemId === it.id && l.lots?.length)))) rows.push({ it, ...b, days: b.exp ? Math.round((parseISO(b.exp) - parseISO(asOf)) / 86400000) : null });
    rows.sort((a, b) => (a.days ?? 1e9) - (b.days ?? 1e9));
    const st = x => x.days == null ? '' : x.days < 0 ? `<span class="neg"><b>Kedaluwarsa</b> ${-x.days} hari lalu</span>` : x.days <= 30 ? `<span class="neg">${x.days} hari lagi</span>` : x.days <= 90 ? `<span class="warn">${x.days} hari lagi</span>` : `${x.days} hari lagi`;
    const cols = [{ h: 'Produk', f: x => esc(x.it.name) }, { h: 'Lot / seri', f: x => esc(x.lot) }, { h: 'Kedaluwarsa', f: x => x.exp ? fmtDate(x.exp) : '—' }, { h: 'Sisa', cls: 'num', f: x => _nf.format(x.left) }, { h: 'Nilai', cls: 'num', f: x => money(x.left * num(x.it.cost), false) }, { h: 'Status', f: st, csv: x => x.days == null ? '' : String(x.days) }];
    r.html = gridTable(cols, rows) + '<p class="muted small">Sisa per lot dihitung dengan asumsi barang keluar mengikuti FEFO (yang paling cepat kedaluwarsa keluar lebih dulu).</p>';
    r.csv = gridCSV(cols, rows);
  },
  item_profit(r, { range }) {
    const by = {};
    for (const d of [...DB.invoices, ...DB.salesReceipts]) {
      if (d.date < range.from || d.date > range.to) continue;
      const t = salesTotals(d), disc = t.subtotal ? (t.subtotal - t.discount) / t.subtotal : 1, rate = fx(d);
      for (const l of d.lines || []) { if (!l.itemId) continue; const it = getItem(l.itemId); if (!it) continue; const x = by[it.id] || (by[it.id] = { it, qty: 0, sales: 0, cogs: 0 }); x.qty += num(l.qty); x.sales += num(l.qty) * num(l.rate) * disc * rate; x.cogs += num(l.qty) * unitCost(it); }
    }
    for (const c of DB.creditMemos) { if (c.date < range.from || c.date > range.to) continue; for (const l of c.lines || []) { const x = by[l.itemId]; if (!x) continue; x.qty -= num(l.qty); x.sales -= num(l.qty) * num(l.rate) * fx(c); x.cogs -= num(l.qty) * unitCost(x.it); } }
    const rows = Object.values(by).map(x => ({ ...x, gp: x.sales - x.cogs, pct: x.sales ? (x.sales - x.cogs) / x.sales * 100 : 0 })).sort((a, b) => b.gp - a.gp);
    const cols = [{ h: 'Produk', f: x => esc(x.it.name) }, { h: 'Terjual', cls: 'num', f: x => _nf.format(x.qty) }, { h: 'Penjualan', cls: 'num', f: x => money(x.sales, false) }, { h: 'HPP', cls: 'num', f: x => money(x.cogs, false) }, { h: 'Laba kotor', cls: 'num', f: x => `<b class="${x.gp < 0 ? 'neg' : ''}">${money(x.gp, false)}</b>` }, { h: 'Margin', cls: 'num', f: x => x.pct.toFixed(1) + '%' }];
    const T = k => sum(rows, x => x[k]);
    r.html = gridTable(cols, rows, `<tr class="k-grand"><td>Total</td><td></td><td class="num">${money(T('sales'), false)}</td><td class="num">${money(T('cogs'), false)}</td><td class="num">${money(T('gp'), false)}</td><td class="num">${T('sales') ? (T('gp') / T('sales') * 100).toFixed(1) + '%' : ''}</td></tr>`) + '<p class="muted small">HPP memakai harga pokok produk saat ini; penjualan setelah diskon dokumen, tanpa pajak.</p>';
    r.csv = gridCSV(cols, rows);
  },
  cust_profit(r, { range }) {
    const by = {};
    const get = id => by[id] || (by[id] = { name: partyName('customer', id), id, sales: 0, cogs: 0, n: 0 });
    for (const d of [...DB.invoices, ...DB.salesReceipts]) {
      if (d.date < range.from || d.date > range.to) continue;
      const t = salesTotals(d), x = get(d.customerId); x.n++; x.sales += (t.subtotal - t.discount) * fx(d);
      for (const l of d.lines || []) for (const e of expandLine(l)) if (e.item.type === 'inventory') x.cogs += e.qty * num(e.item.cost);
    }
    for (const c of DB.creditMemos) { if (c.date < range.from || c.date > range.to) continue; const t = salesTotals(c); get(c.customerId).sales -= (t.subtotal - t.discount) * fx(c); }
    const rows = Object.values(by).map(x => ({ ...x, gp: x.sales - x.cogs, pct: x.sales ? (x.sales - x.cogs) / x.sales * 100 : 0 })).sort((a, b) => b.gp - a.gp);
    const cols = [{ h: 'Pelanggan', f: x => `<a href="#/customer/${x.id}">${esc(x.name)}</a>` }, { h: 'Dokumen', cls: 'num', f: x => x.n }, { h: 'Penjualan', cls: 'num', f: x => money(x.sales, false) }, { h: 'HPP', cls: 'num', f: x => money(x.cogs, false) }, { h: 'Laba kotor', cls: 'num', f: x => `<b class="${x.gp < 0 ? 'neg' : ''}">${money(x.gp, false)}</b>` }, { h: 'Margin', cls: 'num', f: x => x.pct.toFixed(1) + '%' }];
    r.html = gridTable(cols, rows); r.csv = gridCSV(cols, rows);
  },
});
