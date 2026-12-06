'use strict';
/* =========================================================
   Batch R — persediaan & pengadaan:
   1) Multi-satuan (dus/pak/pcs) dengan konversi, harga & barcode per satuan
   2) MRP: kebutuhan dari pesanan penjualan + resep (BOM) → kekurangan → draf PO / produksi
   3) Permintaan pembelian → persetujuan → RFQ & perbandingan penawaran → PO
   4) Sesi hitung stok dengan pemindai kamera / USB, disimpan di perangkat
   ========================================================= */

/* ---------- 1) Multi-satuan ---------- */
if (!LINE_META.includes('uom')) LINE_META.push('uom', 'uomF');
const baseUnit = it => (it && (it.baseUnit || '').trim()) || 'pcs';
/* Daftar satuan: satuan dasar (isi 1) lalu satuan alternatif */
const itemUoms = it => it ? [{ name: baseUnit(it), factor: 1, base: true }, ...(it.uoms || []).filter(u => u.name && num(u.factor) > 0)] : [];
/* Kode pindai → { item, uom }: barcode/SKU produk (satuan dasar) atau barcode satuan alternatif */
function uomByCode(code) {
  const c = String(code || '').trim().toLowerCase(); if (!c) return null;
  const it = typeof itemByCode === 'function' ? itemByCode(code) : null;
  if (it) return { item: it, uom: itemUoms(it)[0] };
  for (const i of DB.items) if (i.active !== false) for (const u of i.uoms || []) if (u.barcode && String(u.barcode).toLowerCase() === c) return { item: i, uom: u };
  return null;
}
const uomRow = u => `<tr><td><input class="input" name="uName" value="${esc(u.name || '')}" placeholder="dus"></td><td><input class="input num" type="number" step="any" min="0" name="uFactor" value="${u.factor ?? ''}" placeholder="12"></td>
  <td><input class="input" name="uBarcode" value="${esc(u.barcode || '')}" placeholder="opsional"></td><td><input class="input num" type="number" step="any" name="uPrice" value="${u.price ?? ''}" placeholder="otomatis"></td>
  <td><input class="input num" type="number" step="any" name="uCost" value="${u.cost ?? ''}" placeholder="otomatis"></td><td><button class="icon-btn" type="button" data-uom-del>${icon('trash', 16)}</button></td></tr>`;
ITEM_EXT.push({
  fields: it => `<div class="span2"><details ${(it.uoms || []).length ? 'open' : ''}><summary class="small"><b>Satuan</b> — satuan dasar & satuan alternatif (dus, pak, lusin)</summary>
    <div class="grid g3">${field('Satuan dasar (stok dihitung dalam satuan ini)', `<input class="input" name="baseUnit" value="${esc(it.baseUnit || '')}" placeholder="pcs">`)}</div>
    <table class="table compact"><thead><tr><th>Satuan</th><th class="num">Isi (satuan dasar)</th><th>Barcode satuan</th><th class="num">Harga jual</th><th class="num">Harga beli</th><th></th></tr></thead><tbody data-uoms>${(it.uoms || []).map(uomRow).join('')}</tbody></table>
    <button class="btn sm" type="button" data-uom-add>${icon('plus', 14)} Tambah satuan</button>
    <p class="muted small">Contoh: satuan dasar <b>pcs</b>; <b>pak</b> isi 6; <b>dus</b> isi 24. Harga kosong = harga per satuan dasar × isi. Di faktur, tagihan, dan PO pilih satuan di bawah kolom jumlah; stok selalu tercatat dalam satuan dasar.</p></details></div>`,
  bind: f => {
    const box = $('[data-uoms]', f); if (!box) return;
    f.addEventListener('click', e => { if (e.target.closest('[data-uom-add]')) box.insertAdjacentHTML('beforeend', uomRow({})); const d = e.target.closest('[data-uom-del]'); if (d) d.closest('tr').remove(); });
  },
  read: (f, out) => {
    out.baseUnit = String(f.baseUnit?.value || '').trim().slice(0, 20);
    const list = $$('[data-uoms] tr', f).map(tr => ({ name: $('[name=uName]', tr).value.trim().slice(0, 20), factor: num($('[name=uFactor]', tr).value), barcode: $('[name=uBarcode]', tr).value.trim(),
      price: $('[name=uPrice]', tr).value === '' ? undefined : num($('[name=uPrice]', tr).value), cost: $('[name=uCost]', tr).value === '' ? undefined : num($('[name=uCost]', tr).value) })).filter(u => u.name || u.factor);
    for (const u of list) {
      if (!u.name || !(u.factor > 0)) { toast('Setiap satuan alternatif perlu nama dan isi > 0', 'err'); return false; }
      if (u.name.toLowerCase() === baseUnit(out).toLowerCase() || list.filter(x => x.name.toLowerCase() === u.name.toLowerCase()).length > 1) { toast(`Nama satuan "${u.name}" ganda`, 'err'); return false; }
      if (u.barcode) { const dup = DB.items.find(i => i.id !== out.id && (i.barcode === u.barcode || i.sku === u.barcode || (i.uoms || []).some(x => x.barcode === u.barcode))) || (u.barcode === out.barcode ? out : null); if (dup) { toast(`Barcode ${u.barcode} sudah dipakai oleh ${dup.name}`, 'err'); return false; } }
    }
    out.uoms = list;
  },
});
/* Pilihan satuan di baris dokumen (penjualan & pembelian) */
const UOM_SALES = ['invoice', 'salesReceipt', 'estimate', 'creditMemo', 'salesOrder'], UOM_PURCH = ['bill', 'expense', 'vendorCredit', 'purchaseOrder'];
const lineItemId = tr => { const s = $('[name=itemId]', tr); if (s) return s.value; const r = $('[name=ref]', tr)?.value || ''; return r.startsWith('i:') ? r.slice(2) : ''; };
function lineMetaSet(tr, patch) {
  let i = $('[name=lmeta]', tr);
  if (!i) { i = document.createElement('input'); i.type = 'hidden'; i.name = 'lmeta'; i.value = '{}'; (tr.querySelector('td') || tr).appendChild(i); }
  let o = {}; try { o = JSON.parse(i.value || '{}'); } catch (_) { o = {}; }
  for (const [k, v] of Object.entries(patch)) { if (v == null || v === '' || (k === 'uomF' && v === 1)) delete o[k]; else o[k] = v; }
  i.value = JSON.stringify(o);
}
function decorateUomRow(tr, sales, fresh) {
  const it = getItem(lineItemId(tr)), qty = $('[name=qty]', tr); if (!qty) return;
  let sel = $('[data-uom]', tr);
  const list = itemUoms(it);
  if (!it || list.length < 2) { if (sel) sel.remove(); if (fresh) lineMetaSet(tr, { uom: null, uomF: null }); return; }
  let cur = {}; try { cur = JSON.parse($('[name=lmeta]', tr)?.value || '{}'); } catch (_) { cur = {}; }
  if (fresh) { cur = {}; lineMetaSet(tr, { uom: null, uomF: null }); }
  const curName = cur.uom || list[0].name;
  if (!sel) { sel = document.createElement('select'); sel.className = 'input sm uom-sel'; sel.dataset.uom = ''; sel.title = 'Satuan'; qty.insertAdjacentElement('afterend', sel); }
  sel.innerHTML = list.map(u => `<option value="${esc(u.name)}" data-f="${u.factor}" ${u.name === curName ? 'selected' : ''}>${esc(u.name)}${u.base ? '' : ' (' + _nf.format(u.factor) + ')'}</option>`).join('');
  sel.dataset.prevF = cur.uomF || 1; sel.dataset.sales = sales ? '1' : '';
}
function onUomChange(sel, f, recalc) {
  const tr = sel.closest('tr'), it = getItem(lineItemId(tr)), u = itemUoms(it).find(x => x.name === sel.value) || { factor: 1, base: true };
  const rate = $('[name=rate]', tr), prevF = num(sel.dataset.prevF) || 1, sales = !!sel.dataset.sales;
  const home = !f.currency || f.currency.value === HOME_CUR || !f.currency.value;
  const fixed = sales ? u.price : u.cost;
  if (rate) rate.value = fixed != null && fixed !== '' && home && !u.base ? round2(num(fixed)) : round2(num(rate.value) / prevF * num(u.factor));
  lineMetaSet(tr, { uom: u.base ? null : u.name, uomF: u.base ? null : num(u.factor) });
  sel.dataset.prevF = u.factor;
  const tri = $$('[name=rate]', tr)[0]; if (tri) tri.dispatchEvent(new Event('input', { bubbles: true }));
  if (recalc) recalc();
}
formExt({
  types: [...UOM_SALES, ...UOM_PURCH],
  bind: ({ type, f, recalc }) => {
    const sales = UOM_SALES.includes(type), tb = $('[data-lines]', f); if (!tb) return;
    const all = () => $$('tr[data-line]', f).forEach(tr => decorateUomRow(tr, sales, false));
    all();
    f.addEventListener('change', e => {
      if (e.target.matches('[data-uom]')) { onUomChange(e.target, f, recalc); return; }
      if (e.target.name === 'itemId' || e.target.name === 'ref') { const tr = e.target.closest('tr[data-line]'); if (tr) setTimeout(() => decorateUomRow(tr, sales, true), 0); }
    });
    new MutationObserver(() => $$('tr[data-line]', f).forEach(tr => { if (!$('[data-uom]', tr) && lineItemId(tr)) decorateUomRow(tr, sales, false); })).observe(tb, { childList: true, subtree: false });
  },
});

/* ---------- Pemasok & harga terakhir per produk (satuan dasar, Rupiah) ---------- */
function lastPurchase(itemId) {
  let best = null;
  const see = (d, vendorId, l) => { if (!vendorId || l.itemId !== itemId || !(num(l.rate) > 0)) return; if (!best || d.date > best.date) best = { date: d.date, vendorId, rate: round2(num(l.rate) * fx(d) / (num(l.uomF) || 1)) }; };
  for (const d of DB.bills) for (const l of d.lines || []) see(d, d.vendorId, l);
  for (const d of DB.purchaseOrders) for (const l of d.lines || []) see(d, d.vendorId, l);
  for (const d of DB.expenses) if (d.payeeType === 'vendor') for (const l of d.lines || []) see(d, d.payeeId, l);
  return best;
}
const prefVendor = it => it?.prefVendor || lastPurchase(it?.id)?.vendorId || '';
/* PO yang dibuat dari MRP/permintaan pembelian */
function draftPO(vendorId, lines, { memo = '', dueDate = '', reqId = '' } = {}, alloc = numberAllocator()) {
  const v = getVendor(vendorId) || {};
  return { id: uid(), number: alloc('purchaseOrder'), date: todayISO(), dueDate: dueDate || addDays(todayISO(), 7), vendorId, email: v.email || '', memo, shipTo: DB.company.address || '', taxRate: 0, pphType: '', pphRate: 0,
    currency: HOME_CUR, fxRate: 1, status: 'open', reqId: reqId || undefined, created: new Date().toISOString(),
    lines: lines.map(l => ({ itemId: l.itemId, desc: l.desc || getItem(l.itemId)?.name || '', qty: round2(l.qty), rate: round2(l.rate), taxable: true, ...(l.uomF && l.uomF !== 1 ? { uom: l.uom, uomF: l.uomF } : {}) })) };
}

/* ---------- 2) MRP ---------- */
function mrpPlan({ until = '', safety = true } = {}) {
  const inv = DB.items.filter(i => i.type === 'inventory' && i.active !== false);
  const indep = new Map(), refs = new Map(), onPO = new Map();
  const addTo = (m, k, v) => m.set(k, round2((m.get(k) || 0) + v));
  for (const so of DB.salesOrders) {
    const st = soStatus(so).key; if (['closed', 'paid', 'est-accepted'].includes(st)) continue;
    if (until && so.shipDate && so.shipDate > until) continue;
    const prog = soProgress(so);
    (so.lines || []).forEach((l, i) => {
      const rem = round2(num(l.qty) - (prog[i]?.delivered || 0)); if (!(rem > 0) || !l.itemId) return;
      for (const x of expandLine({ ...l, qty: rem })) if (x.item.type === 'inventory') { addTo(indep, x.itemId, x.qty); if (!refs.has(x.itemId)) refs.set(x.itemId, new Set()); refs.get(x.itemId).add(so.number); }
    });
  }
  for (const po of DB.purchaseOrders) {
    if (po.status === 'closed') continue;
    const rec = typeof poReceived === 'function' ? poReceived(po.id) : {};
    (po.lines || []).forEach((l, i) => { const left = round2(num(l.qty) - (rec[i] || 0)); if (left > 0 && l.itemId) for (const x of expandLine({ ...l, qty: left })) addTo(onPO, x.itemId, x.qty); });
  }
  let dep = new Map(), make = new Map();
  const net = it => { const req = (indep.get(it.id) || 0) + (dep.get(it.id) || 0) + (safety ? num(it.reorder) : 0); return { req, short: Math.max(0, round2(req - qtyOnHand(it) - (onPO.get(it.id) || 0))) }; };
  for (let pass = 0; pass < 8; pass++) {
    make = new Map();
    for (const it of inv) if ((it.bom || []).length) { const s = net(it).short; if (s > 0) make.set(it.id, s); }
    const nd = new Map();
    for (const [id, q] of make) for (const c of getItem(id).bom) addTo(nd, c.itemId, num(c.qty) * q);
    const same = nd.size === dep.size && [...nd].every(([k, v]) => Math.abs((dep.get(k) || 0) - v) < 1e-6);
    dep = nd; if (same) break;
  }
  return inv.map(it => {
    const n = net(it), lp = lastPurchase(it.id), isMake = (it.bom || []).length > 0;
    return { it, indep: indep.get(it.id) || 0, dep: dep.get(it.id) || 0, safety: safety ? num(it.reorder) : 0, onHand: qtyOnHand(it), onPO: onPO.get(it.id) || 0, short: n.short, req: n.req,
      action: n.short > 0 ? (isMake ? 'make' : 'buy') : '', vendorId: prefVendor(it), rate: isMake ? (typeof bomCost === 'function' ? bomCost(it) : num(it.cost)) : (lp?.rate || num(it.cost)), refs: [...(refs.get(it.id) || [])] };
  }).filter(r => r.req > 0 || r.short > 0 || r.onPO > 0).sort((a, b) => (b.short > 0) - (a.short > 0) || a.it.name.localeCompare(b.it.name));
}
function pageMRP(params) {
  const until = params.until || '', safety = params.safety !== '0', rows = mrpPlan({ until, safety });
  const buy = rows.filter(r => r.action === 'buy'), mk = rows.filter(r => r.action === 'make'), w = can('write');
  const vOpts = sel => `<option value="">— Pilih pemasok —</option>` + DB.vendors.filter(v => v.active !== false || v.id === sel).map(v => `<option value="${v.id}" ${v.id === sel ? 'selected' : ''}>${esc(v.name)}</option>`).join('');
  return pageHead('Perencanaan Kebutuhan (MRP)', '', 'Kebutuhan dari pesanan penjualan yang belum dikirim, diuraikan melalui resep produksi (BOM), dibandingkan dengan stok dan PO yang masih berjalan.') + tabs(INV_TABS, '#/mrp') +
    `<div class="filters" data-filters><label class="inline-field"><span>Pesanan dikirim s/d</span><input class="input" type="date" name="until" value="${esc(until)}"></label>
      <label class="inline-field"><span>Stok minimum</span><select class="input" name="safety"><option value="1" ${safety ? 'selected' : ''}>Ikut dihitung</option><option value="0" ${safety ? '' : 'selected'}>Abaikan</option></select></label><div class="grow"></div>
      <span class="pill st-overdue">${buy.length} perlu dibeli</span><span class="pill st-partial">${mk.length} perlu diproduksi</span></div>` +
    dataTable([
      { h: '', f: r => r.action === 'buy' && w ? `<input type="checkbox" data-mrp-pick="${r.it.id}" checked>` : '' },
      { h: 'Produk', f: r => `<b>${esc(r.it.name)}</b> <span class="muted small">${esc(baseUnit(r.it))}</span>${r.refs.length ? `<div class="muted small">${esc(r.refs.slice(0, 4).join(', '))}${r.refs.length > 4 ? '…' : ''}</div>` : ''}` },
      { h: 'Pesanan', cls: 'num', f: r => r.indep ? _nf.format(r.indep) : '' },
      { h: 'Bahan produksi', cls: 'num', f: r => r.dep ? _nf.format(r.dep) : '' },
      { h: 'Stok min.', cls: 'num', f: r => r.safety ? _nf.format(r.safety) : '' },
      { h: 'Stok', cls: 'num', f: r => `<span class="${r.onHand < 0 ? 'neg' : ''}">${_nf.format(r.onHand)}</span>` },
      { h: 'Dalam PO', cls: 'num', f: r => r.onPO ? _nf.format(r.onPO) : '' },
      { h: 'Kekurangan', cls: 'num', f: r => r.short > 0 ? `<b class="neg">${_nf.format(r.short)}</b>` : '<span class="pill st-paid">Cukup</span>' },
      { h: 'Tindakan', f: r => r.action === 'buy' ? (w ? `<select class="input sm" data-mrp-vendor="${r.it.id}">${vOpts(r.vendorId)}</select>` : 'Beli') : r.action === 'make' ? (w ? `<button class="btn sm" data-mrp-make="${r.it.id}" data-qty="${r.short}">Catat produksi</button>` : 'Produksi') : '' },
      { h: 'Perkiraan biaya', cls: 'num', f: r => r.short > 0 ? money(r.short * r.rate) : '' },
    ], rows, { empty: 'Tidak ada kebutuhan: semua pesanan penjualan tercukupi oleh stok dan PO berjalan.', foot: buy.length || mk.length ? `<tr><td colspan="9"><b>Perkiraan biaya kekurangan</b></td><td class="num"><b>${money(sum(rows, r => r.short * r.rate))}</b></td></tr>` : '' }) +
    (buy.length && w ? `<div class="filters"><div class="grow"></div><button class="btn" data-mrp-req>Buat permintaan pembelian</button><button class="btn primary" data-mrp-po>Buat PO per pemasok</button></div>` : '') +
    '<p class="muted small">Jumlah dalam satuan dasar. Pemasok bawaan = pemasok utama produk, atau pemasok pada pembelian terakhir. Produk dengan resep produksi diproduksi; bahannya ikut dihitung sebagai kebutuhan.</p>';
}
function mrpPicked() {
  const rows = mrpPlan({ until: currentRoute.params.until || '', safety: currentRoute.params.safety !== '0' }).filter(r => r.action === 'buy');
  return rows.filter(r => $(`[data-mrp-pick="${r.it.id}"]`)?.checked).map(r => ({ ...r, vendorId: $(`[data-mrp-vendor="${r.it.id}"]`)?.value || '' }));
}
async function mrpCreatePOs() {
  const picked = mrpPicked(); if (!picked.length) return toast('Pilih produk yang akan dibeli', 'err');
  const noV = picked.filter(r => !r.vendorId); if (noV.length) return toast(`Pilih pemasok untuk ${noV.map(r => r.it.name).join(', ')}`, 'err');
  const by = new Map(); for (const r of picked) { if (!by.has(r.vendorId)) by.set(r.vendorId, []); by.get(r.vendorId).push({ itemId: r.it.id, qty: r.short, rate: r.rate }); }
  const alloc = numberAllocator(), pos = [...by].map(([v, lines]) => draftPO(v, lines, { memo: 'Draf dari MRP — periksa harga & jumlah sebelum dikirim ke pemasok' }, alloc));
  if (!await confirmDialog(`Buat <b>${pos.length} PO</b> (${pos.map(p => esc(partyName('vendor', p.vendorId))).join(', ')}) senilai ${money(sum(pos, p => sum(p.lines, l => l.qty * l.rate)))}?`, { okText: 'Buat PO' })) return;
  try { await commitBatch(pos.map(p => ({ coll: 'purchaseOrders', data: p })), `MRP: ${pos.length} PO`); toast(`${pos.length} PO dibuat`); location.hash = '#/purchase-orders'; } catch (e) { toast(errMsg(e), 'err'); }
}
async function mrpCreateReq() {
  const picked = mrpPicked(); if (!picked.length) return toast('Pilih produk yang akan dibeli', 'err');
  const r = { id: uid(), number: nextNumber('requisition'), date: todayISO(), neededBy: currentRoute.params.until || addDays(todayISO(), 7), requester: API.user?.name || '', memo: 'Dari MRP', status: 'draft', quotes: [],
    lines: picked.map(p => ({ itemId: p.it.id, desc: p.it.name, qty: p.short, estRate: p.rate, vendorId: p.vendorId })) };
  try { await putRecord('requisitions', r); toast('Permintaan pembelian dibuat'); location.hash = '#/requisitions'; setTimeout(() => openReqForm(r.id), 300); } catch (e) { toast(errMsg(e), 'err'); }
}

/* ---------- 3) Permintaan pembelian & RFQ ---------- */
const REQ_ST = { draft: ['Draf', 'open'], submitted: ['Menunggu persetujuan', 'partial'], approved: ['Disetujui', 'est-accepted'], rejected: ['Ditolak', 'overdue'], ordered: ['Sudah dipesan', 'paid'] };
const reqStatus = r => ({ key: r.status || 'draft', label: REQ_ST[r.status || 'draft'][0], cls: REQ_ST[r.status || 'draft'][1] });
const reqTotal = r => round2(sum(r.lines || [], l => num(l.qty) * num(l.estRate)));
const reqLimit = () => num(DB.company.reqAutoLimit);
function pageRequisitions(params) {
  const st = params.status || '', w = can('write');
  const rows = DB.requisitions.filter(r => !st || (r.status || 'draft') === st).sort((a, b) => b.date.localeCompare(a.date) || String(b.number).localeCompare(String(a.number)));
  const cnt = k => DB.requisitions.filter(r => (r.status || 'draft') === k).length;
  return pageHead('Permintaan Pembelian', w ? `<button class="btn primary" data-req-new>${icon('plus', 16)} Permintaan baru</button>` : '', 'Karyawan mengajukan kebutuhan barang/jasa → disetujui → minta penawaran (RFQ) ke beberapa pemasok → bandingkan → jadikan PO.') + tabs(EXP_TABS, '#/requisitions') +
    `<nav class="seg"><a href="#/requisitions" class="${!st ? 'active' : ''}">Semua</a>${Object.entries(REQ_ST).map(([k, [l]]) => `<a href="#/requisitions?status=${k}" class="${k === st ? 'active' : ''}">${l}${cnt(k) ? ` (${cnt(k)})` : ''}</a>`).join('')}</nav>` +
    (can('admin') ? `<form class="filters" data-req-limit><label class="inline-field"><span>Setujui otomatis bila perkiraan nilai ≤</span><input class="input num" type="number" name="limit" style="width:140px" value="${reqLimit() || ''}" placeholder="0 = selalu perlu persetujuan"></label><button class="btn sm" type="submit">Simpan</button></form>` : '') +
    dataTable([
      { h: 'Tanggal', f: r => fmtDate(r.date) }, { h: 'No.', f: r => `<a href="#" data-req-open="${r.id}">${esc(r.number)}</a>` },
      { h: 'Pemohon', f: r => esc(r.requester || '') }, { h: 'Dibutuhkan', f: r => r.neededBy ? fmtDate(r.neededBy) : '' },
      { h: 'Barang', f: r => esc((r.lines || []).map(l => l.desc || getItem(l.itemId)?.name || '').filter(Boolean).slice(0, 3).join(', ')) + ((r.lines || []).length > 3 ? '…' : '') },
      { h: 'Penawaran', cls: 'num', f: r => (r.quotes || []).length || '' },
      { h: 'Perkiraan', cls: 'num', f: r => money(reqTotal(r)) },
      { h: 'Status', f: r => { const s = reqStatus(r); return `<span class="pill st-${s.cls}">${s.label}</span>`; } },
    ], rows, { empty: 'Belum ada permintaan pembelian.' });
}
function reqLineRow(l, ro) {
  const d = ro ? 'disabled' : '';
  return `<tr data-rl><td><select class="input" name="itemId" ${d}>${options(DB.items.filter(i => i.active !== false || i.id === l.itemId), l.itemId || '', { blank: '— Barang/jasa —' })}</select></td>
    <td><input class="input" name="desc" value="${esc(l.desc || '')}" ${d}></td><td style="width:100px"><input class="input num" type="number" step="any" name="qty" value="${l.qty ?? 1}" ${d}></td>
    <td style="width:140px"><input class="input num" type="number" step="any" name="estRate" value="${l.estRate ?? ''}" ${d}></td><td>${ro ? '' : `<button class="icon-btn" type="button" data-rl-del>${icon('trash', 16)}</button>`}</td></tr>`;
}
function openReqForm(id) {
  const src = id ? DB.requisitions.find(r => r.id === id) : null;
  const r = src ? structuredClone(src) : { number: nextNumber('requisition'), date: todayISO(), neededBy: addDays(todayISO(), 7), requester: API.user?.name || '', memo: '', status: 'draft', quotes: [], lines: [{ qty: 1 }] };
  const st = r.status || 'draft', edit = can('write') && ['draft', 'rejected'].includes(st), admin = can('admin');
  const quotes = r.quotes || [];
  const body = `<form data-req onsubmit="return false"><div class="grid g4">
      ${field('No.', `<input class="input" name="number" value="${esc(r.number)}" ${edit ? '' : 'disabled'}>`)}${field('Tanggal', `<input class="input" type="date" name="date" value="${r.date}" ${edit ? '' : 'disabled'}>`)}
      ${field('Dibutuhkan tanggal', `<input class="input" type="date" name="neededBy" value="${r.neededBy || ''}" ${edit ? '' : 'disabled'}>`)}${field('Pemohon', `<input class="input" name="requester" value="${esc(r.requester || '')}" ${edit ? '' : 'disabled'}>`)}
      ${field('Keperluan / catatan', `<input class="input" name="memo" value="${esc(r.memo || '')}" ${edit ? '' : 'disabled'}>`, 'span4')}</div>
    <table class="table lines"><thead><tr><th>Barang / jasa</th><th>Keterangan</th><th class="num">Jumlah</th><th class="num">Perkiraan harga</th><th></th></tr></thead><tbody data-rls>${(r.lines || []).map(l => reqLineRow(l, !edit)).join('')}</tbody>
      <tfoot><tr><td colspan="3" class="right"><b>Perkiraan total</b></td><td class="num"><b data-rtotal>${money(reqTotal(r))}</b></td><td></td></tr></tfoot></table>
    ${edit ? `<button class="btn sm" type="button" data-rl-add>${icon('plus', 14)} Tambah baris</button>` : ''}</form>
    ${r.approval ? `<p class="muted small">${r.status === 'rejected' ? 'Ditolak' : 'Disetujui'} oleh ${esc(r.approval.by)} · ${fmtDate(r.approval.at)}${r.approval.note ? ' — ' + esc(r.approval.note) : ''}</p>` : ''}
    ${['approved', 'ordered'].includes(st) ? `<h3 class="section-title">Penawaran pemasok (RFQ)</h3>${quoteCompare(r)}` : ''}
    ${(r.poIds || []).length ? `<p class="small">PO: ${r.poIds.map(pid => { const p = getTxn('purchaseOrder', pid); return p ? `<a href="#" data-open="purchaseOrder" data-id="${p.id}">${esc(p.number)}</a>` : ''; }).join(', ')}</p>` : ''}`;
  const btn = [];
  if (src && edit) btn.push('<button class="btn danger" data-rq="delete">Hapus</button>');
  btn.push('<span class="grow"></span>');
  if (src) btn.push(`<button class="btn" data-rq="print">${icon('print', 16)} ${['approved', 'ordered'].includes(st) ? 'Cetak RFQ' : 'Cetak'}</button>`);
  if (edit) btn.push('<button class="btn" data-rq="save">Simpan draf</button><button class="btn primary" data-rq="submit">Ajukan</button>');
  if (st === 'submitted' && admin) btn.push('<button class="btn danger" data-rq="reject">Tolak</button><button class="btn primary" data-rq="approve">Setujui</button>');
  if (st === 'approved' && can('write')) btn.push(`<button class="btn" data-rq="quote">${icon('plus', 16)} Catat penawaran</button>`);
  const m = openModal({ title: (src ? 'Permintaan pembelian ' + esc(r.number) : 'Permintaan pembelian baru') + (src ? ` <span class="pill st-${reqStatus(r).cls}">${reqStatus(r).label}</span>` : ''), size: 'xl', body, footer: btn.join('') });
  const f = $('[data-req]', m.el), tb = $('[data-rls]', f);
  const collect = () => $$('tr[data-rl]', tb).map(tr => ({ itemId: $('[name=itemId]', tr).value, desc: $('[name=desc]', tr).value.trim(), qty: num($('[name=qty]', tr).value), estRate: num($('[name=estRate]', tr).value) })).filter(l => (l.itemId || l.desc) && l.qty > 0);
  if (edit) {
    f.addEventListener('click', e => { if (e.target.closest('[data-rl-add]')) tb.insertAdjacentHTML('beforeend', reqLineRow({ qty: 1 })); const d = e.target.closest('[data-rl-del]'); if (d) { d.closest('tr').remove(); $('[data-rtotal]', f).textContent = money(reqTotal({ lines: collect() })); } });
    f.addEventListener('change', e => { if (e.target.name === 'itemId') { const tr = e.target.closest('tr'), it = getItem(e.target.value); if (it) { $('[name=desc]', tr).value = it.name; if (!num($('[name=estRate]', tr).value)) $('[name=estRate]', tr).value = lastPurchase(it.id)?.rate || num(it.cost) || ''; } } $('[data-rtotal]', f).textContent = money(reqTotal({ lines: collect() })); });
    f.addEventListener('input', () => { $('[data-rtotal]', f).textContent = money(reqTotal({ lines: collect() })); });
  }
  const save = async (status, extra = {}) => {
    const base = src ? structuredClone(src) : { id: uid(), quotes: [] };
    const out = edit ? Object.assign(base, { number: f.number.value.trim(), date: f.date.value, neededBy: f.neededBy.value, requester: f.requester.value.trim(), memo: f.memo.value.trim(), lines: collect() }) : base;
    if (!out.lines.length) { toast('Isi minimal satu barang', 'err'); return; }
    if (edit && DB.requisitions.some(x => x.id !== out.id && x.number === out.number)) { toast('Nomor sudah dipakai', 'err'); return; }
    out.status = status; Object.assign(out, extra);
    if (status === 'submitted' && reqLimit() > 0 && reqTotal(out) <= reqLimit()) { out.status = 'approved'; out.approval = { by: 'Otomatis (≤ ' + money(reqLimit()) + ')', at: todayISO() }; }
    try { await putRecord('requisitions', out); toast(out.status === 'approved' && status === 'submitted' ? 'Disetujui otomatis' : 'Tersimpan'); m.close(); refresh(); if (out.status !== 'draft') setTimeout(() => openReqForm(out.id), 50); } catch (e) { toast(errMsg(e), 'err'); }
  };
  m.el.addEventListener('click', async e => {
    const b = e.target.closest('[data-rq]'); if (b) {
      const a = b.dataset.rq;
      if (a === 'save') save('draft');
      if (a === 'submit') save('submitted');
      if (a === 'approve' || a === 'reject') { const note = await promptDialog(a === 'approve' ? 'Catatan persetujuan (opsional)' : 'Alasan penolakan', ''); if (note === null) return; save(a === 'approve' ? 'approved' : 'rejected', { approval: { by: API.user?.name || '', at: todayISO(), note: String(note).slice(0, 200) } }); }
      if (a === 'delete') { if (!await confirmDialog('Hapus permintaan pembelian ini?', { okText: 'Hapus', danger: true })) return; try { await commitBatch([{ coll: 'requisitions', id: src.id, delete: true }], 'Hapus permintaan pembelian'); m.close(); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }
      if (a === 'print') printRFQ(src);
      if (a === 'quote') { m.close(); openQuoteForm(src.id); }
      return;
    }
    const q = e.target.closest('[data-q-edit]'); if (q) { m.close(); openQuoteForm(src.id, q.dataset.qEdit); return; }
    const aw = e.target.closest('[data-q-award]'); if (aw) { m.close(); awardQuotes(src.id, aw.dataset.qAward); }
  });
}
/* Tabel perbandingan penawaran: harga per baris, termurah ditandai */
function quoteCompare(r) {
  const qs = r.quotes || [], lines = r.lines || [];
  if (!qs.length) return '<p class="muted small">Belum ada penawaran. Cetak RFQ dan kirim ke beberapa pemasok, lalu catat harga yang mereka tawarkan.</p>';
  const best = lines.map((l, i) => Math.min(...qs.map(q => num(q.rates?.[i]) > 0 ? num(q.rates[i]) : Infinity)));
  const tot = q => round2(lines.reduce((s, l, i) => s + num(l.qty) * (num(q.rates?.[i]) || 0), 0));
  const missing = q => lines.some((l, i) => !(num(q.rates?.[i]) > 0));
  const minTot = Math.min(...qs.filter(q => !missing(q)).map(tot));
  const ordered = r.status === 'ordered';
  return `<div class="table-wrap"><table class="table quote-cmp"><thead><tr><th>Barang</th><th class="num">Jumlah</th>${qs.map(q => `<th class="num"><a href="#" data-q-edit="${q.id}">${esc(partyName('vendor', q.vendorId))}</a><div class="muted small">${q.leadDays ? q.leadDays + ' hari' : ''}${q.validUntil ? ' · s/d ' + fmtDate(q.validUntil) : ''}</div></th>`).join('')}</tr></thead>
    <tbody>${lines.map((l, i) => `<tr><td>${esc(l.desc || getItem(l.itemId)?.name || '')}</td><td class="num">${_nf.format(l.qty)}</td>${qs.map(q => { const v = num(q.rates?.[i]); return `<td class="num ${v > 0 && v === best[i] ? 'best' : ''}">${v > 0 ? money(v, false) : '<span class="muted">—</span>'}</td>`; }).join('')}</tr>`).join('')}</tbody>
    <tfoot><tr><td colspan="2"><b>Total</b></td>${qs.map(q => `<td class="num ${!missing(q) && tot(q) === minTot ? 'best' : ''}"><b>${money(tot(q), false)}</b>${missing(q) ? '<div class="muted small">tidak lengkap</div>' : ''}</td>`).join('')}</tr>
    ${ordered || !can('write') ? '' : `<tr><td colspan="2"></td>${qs.map(q => `<td class="num"><button class="btn sm" data-q-award="${q.id}">Pilih</button></td>`).join('')}</tr>`}</tfoot></table></div>
    ${ordered || !can('write') || qs.length < 2 ? '' : '<div class="filters"><div class="grow"></div><button class="btn primary" data-q-award="__best">Pilih termurah per baris</button></div>'}`;
}
function openQuoteForm(reqId, qid) {
  const r = DB.requisitions.find(x => x.id === reqId); if (!r) return;
  const q = (r.quotes || []).find(x => x.id === qid) || { id: uid(), vendorId: '', date: todayISO(), validUntil: '', leadDays: '', rates: r.lines.map(l => l.estRate || ''), note: '' };
  const m = openModal({ title: `Penawaran untuk ${esc(r.number)}`, size: 'lg', body: `<form data-qf class="grid g4">
      ${field('Pemasok *', partySelect('vendorId', 'vendor', q.vendorId))}${field('Tanggal penawaran', `<input class="input" type="date" name="date" value="${q.date}">`)}
      ${field('Berlaku s/d', `<input class="input" type="date" name="validUntil" value="${q.validUntil || ''}">`)}${field('Waktu kirim (hari)', `<input class="input num" type="number" name="leadDays" value="${q.leadDays || ''}">`)}
      <div class="span4"><table class="table compact"><thead><tr><th>Barang</th><th class="num">Jumlah</th><th class="num" style="width:180px">Harga satuan</th></tr></thead><tbody>${r.lines.map((l, i) => `<tr><td>${esc(l.desc || getItem(l.itemId)?.name || '')}</td><td class="num">${_nf.format(l.qty)}</td><td><input class="input num" type="number" step="any" name="rate${i}" value="${q.rates?.[i] ?? ''}"></td></tr>`).join('')}</tbody></table></div>
      ${field('Catatan (termin, garansi, ongkir)', `<input class="input" name="note" value="${esc(q.note || '')}">`, 'span4')}</form>`,
    footer: `${qid ? '<button class="btn danger" data-qf-del>Hapus</button>' : ''}<span class="grow"></span><button class="btn" data-close>Batal</button><button class="btn primary" data-qf-save>Simpan</button>` });
  const f = $('[data-qf]', m.el);
  const put = async quotes => { try { await putRecord('requisitions', { ...r, quotes }); m.close(); refresh(); setTimeout(() => openReqForm(r.id), 50); } catch (e) { toast(errMsg(e), 'err'); } };
  $('[data-qf-save]', m.el).onclick = () => {
    const vendorId = f.vendorId.value; if (!vendorId || vendorId === '__new') return toast('Pilih pemasok', 'err');
    if ((r.quotes || []).some(x => x.vendorId === vendorId && x.id !== q.id)) return toast('Pemasok ini sudah memberi penawaran — ubah penawaran yang ada', 'err');
    const out = { id: q.id, vendorId, date: f.date.value, validUntil: f.validUntil.value, leadDays: Math.round(num(f.leadDays.value)) || '', rates: r.lines.map((l, i) => round2(num(f['rate' + i].value))), note: f.note.value.trim() };
    if (!out.rates.some(v => v > 0)) return toast('Isi minimal satu harga', 'err');
    put([...(r.quotes || []).filter(x => x.id !== q.id), out]);
  };
  const del = $('[data-qf-del]', m.el); if (del) del.onclick = () => put((r.quotes || []).filter(x => x.id !== q.id));
}
/* qid = id penawaran (semua baris ke pemasok itu) atau '__best' (termurah per baris, PO dipecah per pemasok) */
function awardLines(r, qid) {
  const qs = r.quotes || [], by = new Map();
  r.lines.forEach((l, i) => {
    let q = qid === '__best' ? qs.filter(x => num(x.rates?.[i]) > 0).sort((a, b) => num(a.rates[i]) - num(b.rates[i]))[0] : qs.find(x => x.id === qid);
    const rate = num(q?.rates?.[i]) || num(l.estRate);
    if (!q) q = qs.find(x => x.id === qid) || qs[0];
    if (!q) return;
    if (!by.has(q.vendorId)) by.set(q.vendorId, { q, lines: [] });
    by.get(q.vendorId).lines.push({ itemId: l.itemId, desc: l.desc, qty: l.qty, rate });
  });
  return by;
}
async function awardQuotes(reqId, qid) {
  const r = DB.requisitions.find(x => x.id === reqId); if (!r) return;
  const by = awardLines(r, qid); if (!by.size) return;
  const alloc = numberAllocator(), pos = [...by].map(([v, { q, lines }]) => draftPO(v, lines, { memo: `Dari permintaan pembelian ${r.number}${q.note ? ' · ' + q.note : ''}`, dueDate: q.leadDays ? addDays(todayISO(), +q.leadDays) : r.neededBy, reqId: r.id }, alloc));
  if (!await confirmDialog(`Buat <b>${pos.length} PO</b> untuk ${pos.map(p => esc(partyName('vendor', p.vendorId))).join(', ')} senilai ${money(sum(pos, p => sum(p.lines, l => l.qty * l.rate)))}?`, { okText: 'Buat PO' })) { openReqForm(r.id); return; }
  const upd = { ...r, status: 'ordered', poIds: [...(r.poIds || []), ...pos.map(p => p.id)], awarded: qid };
  try { await commitBatch([...pos.map(p => ({ coll: 'purchaseOrders', data: p })), { coll: 'requisitions', data: upd }], `PO dari ${r.number}`); toast(`${pos.length} PO dibuat`); refresh(); if (pos.length === 1) openTxn('purchaseOrder', pos[0].id); } catch (e) { toast(errMsg(e), 'err'); }
}
function printRFQ(r) {
  const co = DB.company, rfq = ['approved', 'ordered'].includes(r.status);
  const html = `<div class="print-doc"><div class="pd-head"><div>${typeof pdLogo === 'function' ? pdLogo(co) : ''}<h2>${esc(co.name)}</h2><div>${esc(co.address || '')}</div></div><div class="pd-title"><h1>${rfq ? 'PERMINTAAN PENAWARAN HARGA' : 'PERMINTAAN PEMBELIAN'}</h1>
    <table><tr><td>No.</td><td><b>${esc(r.number)}</b></td></tr><tr><td>Tanggal</td><td>${fmtDateLong(r.date)}</td></tr>${r.neededBy ? `<tr><td>Dibutuhkan</td><td>${fmtDateLong(r.neededBy)}</td></tr>` : ''}</table></div></div>
    ${rfq ? '<p>Kepada Yth. ......................................<br>Mohon kirimkan penawaran harga untuk barang/jasa berikut, termasuk waktu kirim, masa berlaku penawaran, dan syarat pembayaran.</p>' : `<p>Pemohon: <b>${esc(r.requester || '')}</b>${r.memo ? ' · ' + esc(r.memo) : ''}</p>`}
    <table class="pd-lines"><thead><tr><th>#</th><th>Barang / jasa</th><th class="num">Jumlah</th><th>Satuan</th>${rfq ? '<th class="num" style="width:150px">Harga satuan</th><th class="num" style="width:150px">Jumlah harga</th>' : '<th class="num">Perkiraan</th>'}</tr></thead>
    <tbody>${r.lines.map((l, i) => `<tr><td>${i + 1}</td><td>${esc(l.desc || getItem(l.itemId)?.name || '')}</td><td class="num">${_nf.format(l.qty)}</td><td>${esc(baseUnit(getItem(l.itemId)))}</td>${rfq ? '<td></td><td></td>' : `<td class="num">${money(num(l.qty) * num(l.estRate), false)}</td>`}</tr>`).join('')}</tbody></table>
    <div class="pd-signs"><div>${rfq ? 'Hormat kami' : 'Diajukan oleh'}<br><br><br>(________________)</div><div>${rfq ? 'Pemasok' : 'Disetujui oleh'}<br><br><br>(________________)</div></div></div>`;
  const m = openModal({ title: rfq ? 'RFQ ' + r.number : 'Permintaan pembelian ' + r.number, size: 'xl', body: html, cls: 'printable', footer: `<button class="btn" data-close>Tutup</button><button class="btn primary" data-print>${icon('print', 16)} Cetak / Simpan PDF</button>` });
  $('[data-print]', m.el).onclick = () => window.print();
}

/* ---------- 4) Sesi hitung stok (pemindai kamera / USB) ---------- */
const countKey = () => 'bukukas-count:' + (API.company?.id || DB.company.name || 'local');
const countState = () => lsGet(countKey(), null) || { warehouseId: defaultWh(), step: 1, counts: {}, log: [] };
const countSave = s => lsSet(countKey(), s);
function countAdd(code, mult) {
  const s = countState(), hit = uomByCode(code);
  if (!hit || hit.item.type !== 'inventory') { countBeep(false); toast(`Kode ${code} bukan produk persediaan`, 'err'); return false; }
  const q = round2(num(hit.uom.factor) * (num(mult) || 1));
  s.counts[hit.item.id] = round2((s.counts[hit.item.id] || 0) + q);
  s.log = [{ at: new Date().toISOString(), itemId: hit.item.id, code, uom: hit.uom.name, qty: q }, ...(s.log || [])].slice(0, 200);
  countSave(s); countBeep(true);
  toast(`${hit.item.name}: +${_nf.format(q)} ${baseUnit(hit.item)} → ${_nf.format(s.counts[hit.item.id])}`);
  return true;
}
function countBeep(ok) {
  try { navigator.vibrate?.(ok ? 40 : [80, 60, 80]); const A = window.AudioContext || window.webkitAudioContext; if (!A) return; const c = countBeep.c || (countBeep.c = new A()), o = c.createOscillator(), g = c.createGain(); o.frequency.value = ok ? 1200 : 300; g.gain.value = 0.05; o.connect(g); g.connect(c.destination); o.start(); o.stop(c.currentTime + (ok ? 0.08 : 0.25)); } catch (_) { /* abaikan */ }
}
function pageCountScan() {
  const s = countState(), ids = Object.keys(s.counts);
  afterRender(() => { const i = $('[data-cs-code]'); if (i && !matchMedia('(pointer: coarse)').matches) i.focus(); });
  return pageHead('Hitung Stok dengan Pemindai', '', 'Pindai barcode dengan kamera ponsel atau pemindai USB untuk menghitung stok fisik. Hitungan tersimpan di perangkat ini (tetap aman tanpa internet) sampai dijadikan stok opname.') + tabs(INV_TABS, '#/count-scan') +
    `<div class="card count-scan"><form class="grid g4" data-cs-form onsubmit="return false">
      ${field('Gudang', `<select class="input" name="warehouseId">${whOptions(s.warehouseId)}</select>`)}
      ${field('Jumlah per pindaian', `<input class="input num" type="number" step="any" min="0" name="step" value="${s.step || 1}">`)}
      ${field('Kode barcode / SKU (Enter)', `<input class="input" name="code" data-cs-code autocomplete="off" placeholder="Pindai atau ketik kode…">`, 'span2')}</form>
      <div class="cs-actions"><button class="btn primary big" data-cs-cam>${icon('camera', 18)} Pindai dengan kamera</button>
      ${ids.length ? `<button class="btn" data-cs-to-adj>${icon('check', 16)} Buat stok opname (${ids.length} produk)</button><button class="btn danger" data-cs-clear>Kosongkan</button>` : ''}</div></div>` +
    dataTable([
      { h: 'Produk', f: id => { const it = getItem(id); return `<b>${esc(it?.name || '?')}</b> <span class="muted small">${esc(it?.sku || '')}</span>`; } },
      { h: 'Stok sistem', cls: 'num', f: id => _nf.format(qtyOnHand(getItem(id), s.warehouseId)) },
      { h: 'Hitungan', cls: 'num', f: id => `<input class="input num" style="width:110px" type="number" step="any" data-cs-qty="${id}" value="${s.counts[id]}"> <span class="muted small">${esc(baseUnit(getItem(id)))}</span>` },
      { h: 'Selisih', cls: 'num', f: id => { const d = round2(s.counts[id] - qtyOnHand(getItem(id), s.warehouseId)); return d ? `<b class="${d < 0 ? 'neg' : 'pos'}">${d > 0 ? '+' : ''}${_nf.format(d)}</b>` : '<span class="pill st-paid">Cocok</span>'; } },
      { h: '', cls: 'right', f: id => `<button class="icon-btn" data-cs-del="${id}" title="Hapus">${icon('trash', 16)}</button>` },
    ], ids.sort((a, b) => (getItem(a)?.name || '').localeCompare(getItem(b)?.name || '')), { empty: 'Belum ada yang dihitung. Pindai barang pertama.' }) +
    ((s.log || []).length ? `<details><summary class="small">Riwayat pindaian (${s.log.length})</summary><ul class="small muted">${s.log.slice(0, 30).map(x => `<li>${new Date(x.at).toLocaleTimeString('id-ID')} · ${esc(getItem(x.itemId)?.name || '')} · ${esc(x.code)} (${esc(x.uom)}) +${_nf.format(x.qty)}</li>`).join('')}</ul></details>` : '') +
    '<p class="muted small">Barcode satuan alternatif (mis. dus isi 24) otomatis menambah 24. Produk yang tidak dipindai tidak ikut disesuaikan. Kamera memerlukan Chrome/Edge di Android atau desktop; di iPhone gunakan pemindai USB/Bluetooth atau ketik kode.</p>';
}
async function countToAdjustment() {
  const s = countState();
  const counts = Object.fromEntries(Object.entries(s.counts).filter(([id]) => getItem(id)));
  location.hash = '#/stock-counts';
  setTimeout(() => {
    const m = openStockCountForm(null, { warehouseId: s.warehouseId, counts, memo: `Hitung dengan pemindai · ${Object.keys(counts).length} produk` });
    const only = m && $('[data-conly]', m.el); if (only) { only.checked = true; only.dispatchEvent(new Event('change')); }
    toast('Periksa selisih lalu simpan. Sesi hitung dikosongkan setelah stok opname tersimpan.');
    if (m) { const sv = () => setTimeout(() => { if (!document.body.contains(m.el)) { const st = DB.stockAdjustments.find(a => (a.memo || '').startsWith('Hitung dengan pemindai') && a.date === todayISO()); if (st) lsSet(countKey(), null); } }, 600); m.el.addEventListener('click', e => { if (e.target.closest('[data-act^=save]')) sv(); }); }
  }, 200);
}

/* ---------- Pendaftaran ---------- */
INV_TABS.splice(INV_TABS.findIndex(t => t[0] === '#/stock-counts') + 1, 0, ['#/count-scan', 'Hitung dengan pemindai']);
INV_TABS.splice(INV_TABS.findIndex(t => t[0] === '#/production') + 1, 0, ['#/mrp', 'MRP']);
EXP_TABS.splice(EXP_TABS.findIndex(t => t[0] === '#/purchase-orders'), 0, ['#/requisitions', 'Permintaan pembelian']);
OPEN_EXT.requisition = id => openReqForm(id);
CLICK_EXT.push(
  ['[data-mrp-po]', (x, e, { W }) => W(mrpCreatePOs)],
  ['[data-mrp-req]', (x, e, { W }) => W(mrpCreateReq)],
  ['[data-mrp-make]', (x, e, { W }) => W(() => openTxn('production', null, { itemId: x.dataset.mrpMake, qty: num(x.dataset.qty) }))],
  ['[data-req-new]', (x, e, { W }) => W(() => openReqForm(null))],
  ['[data-req-open]', x => { openReqForm(x.dataset.reqOpen); return true; }],
  ['[data-cs-cam]', () => { openScanner(code => { countAdd(code, num($('[data-cs-form] [name=step]')?.value) || 1); }, { title: 'Pindai untuk menghitung', continuous: true }).then(() => {}); const obs = setInterval(() => { if (!$('.modal .scanner')) { clearInterval(obs); refresh(); } }, 500); return true; }],
  ['[data-cs-clear]', async () => { if (await confirmDialog('Kosongkan semua hitungan di perangkat ini?', { okText: 'Kosongkan', danger: true })) { lsSet(countKey(), null); refresh(); } return true; }],
  ['[data-cs-del]', x => { const s = countState(); delete s.counts[x.dataset.csDel]; countSave(s); refresh(); return true; }],
  ['[data-cs-to-adj]', (x, e, { W }) => W(countToAdjustment)],
);
document.addEventListener('keydown', e => {
  const i = e.target.closest?.('[data-cs-code]'); if (!i || e.key !== 'Enter') return; e.preventDefault();
  const v = i.value.trim(); if (!v) return; i.value = '';
  if (countAdd(v, num($('[data-cs-form] [name=step]')?.value) || 1)) { refresh(); setTimeout(() => $('[data-cs-code]')?.focus(), 50); }
});
document.addEventListener('change', async e => {
  const q = e.target.closest?.('[data-cs-qty]');
  if (q) { const s = countState(); s.counts[q.dataset.csQty] = round2(num(q.value)); countSave(s); refresh(); return; }
  const f = e.target.closest?.('[data-cs-form]');
  if (f && e.target.name !== 'code') { const s = countState(); s.warehouseId = f.warehouseId.value; s.step = num(f.step.value) || 1; countSave(s); refresh(); }
});
document.addEventListener('submit', async e => {
  const f = e.target.closest?.('[data-req-limit]'); if (!f) return; e.preventDefault();
  try { await saveCompany({ ...DB.company, reqAutoLimit: Math.max(0, num(f.limit.value)) }); toast('Batas persetujuan disimpan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); }
});
REPORTS.push({ group: 'Pengadaan', items: [
  ['mrp_plan', 'Rencana Kebutuhan Material (MRP)', 'Kebutuhan dari pesanan penjualan & BOM dibandingkan stok dan PO berjalan.'],
  ['req_list', 'Daftar Permintaan Pembelian', 'Status, pemohon, perkiraan nilai, dan PO hasil permintaan.'],
] });
Object.assign(REPORT_META, { mrp_plan: { title: 'Rencana Kebutuhan Material (MRP)', desc: '' }, req_list: { title: 'Daftar Permintaan Pembelian', desc: '' } });
ASOF_REPORTS.push('mrp_plan');
Object.assign(REPORT_EXT, {
  mrp_plan(r, { asOf }) {
    const rows = mrpPlan({ until: asOf });
    const cols = [{ h: 'Produk', f: x => esc(x.it.name), csv: x => x.it.name }, { h: 'Satuan', f: x => esc(baseUnit(x.it)), csv: x => baseUnit(x.it) },
      ...[['indep', 'Pesanan'], ['dep', 'Bahan produksi'], ['safety', 'Stok min.'], ['onHand', 'Stok'], ['onPO', 'Dalam PO'], ['short', 'Kekurangan']].map(([k, h]) => ({ h, cls: 'num', f: x => _nf.format(x[k]), csv: x => x[k] })),
      { h: 'Tindakan', f: x => x.action === 'buy' ? 'Beli' : x.action === 'make' ? 'Produksi' : '', csv: x => x.action }, { h: 'Pemasok', f: x => esc(partyName('vendor', x.vendorId) || ''), csv: x => partyName('vendor', x.vendorId) || '' },
      { h: 'Perkiraan biaya', cls: 'num', f: x => money(x.short * x.rate, false), csv: x => round2(x.short * x.rate) }];
    r.html = gridTable(cols, rows); r.csv = gridCSV(cols, rows);
  },
  req_list(r, { range }) {
    const rows = DB.requisitions.filter(x => x.date >= range.from && x.date <= range.to).sort((a, b) => a.date.localeCompare(b.date));
    const cols = [{ h: 'Tanggal', f: x => fmtDate(x.date), csv: x => x.date }, { h: 'No.', f: x => esc(x.number), csv: x => x.number }, { h: 'Pemohon', f: x => esc(x.requester || ''), csv: x => x.requester || '' },
      { h: 'Status', f: x => reqStatus(x).label, csv: x => reqStatus(x).label }, { h: 'Penawaran', cls: 'num', f: x => (x.quotes || []).length, csv: x => (x.quotes || []).length },
      { h: 'Perkiraan', cls: 'num', f: x => money(reqTotal(x), false), csv: x => reqTotal(x) }, { h: 'PO', f: x => (x.poIds || []).map(id => esc(getTxn('purchaseOrder', id)?.number || '')).join(', '), csv: x => (x.poIds || []).map(id => getTxn('purchaseOrder', id)?.number || '').join(' ') }];
    r.html = gridTable(cols, rows, `<tr class="k-grand"><td colspan="5">Total</td><td class="num">${money(sum(rows, reqTotal), false)}</td><td></td></tr>`); r.csv = gridCSV(cols, rows);
  },
});
