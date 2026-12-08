'use strict';
/* =========================================================
   Analisis persediaan & RMA/garansi — Batch AA
   - Klasifikasi ABC (nilai pemakaian 12 bulan), umur stok (lapisan FIFO), barang lambat/mati
   - Titik pesan ulang statistik: pemakaian harian × lead time + stok pengaman (z × σ × √LT) → draf PO per pemasok
   - RMA: retur/klaim garansi per nomor seri — perbaikan, penggantian, tolak; biaya garansi, klaim ke pemasok, provisi garansi
   ========================================================= */
SYS_ACCOUNTS.push(
  ['a2700', '2-2700', 'Provisi Garansi', 'ocl', 'warranty_prov'],
  ['a6970', '6-6970', 'Beban Garansi', 'expense', 'warranty_exp'],
);
/* Mutasi stok bertanggal (searah dengan stockMap) */
function stockMovesAll() {
  const out = [], start = DB.company.startDate || ledger().reduce((m, x) => (!m || x.date < m ? x.date : m), '') || todayISO();
  const mv = (itemId, date, qty, kind, doc) => { const it = getItem(itemId); if (it && it.type === 'inventory' && qty) out.push({ itemId, date, qty: round2(qty), kind, doc }); };
  for (const it of DB.items) if (it.type === 'inventory' && num(it.qtyStart)) mv(it.id, start, num(it.qtyStart), 'start');
  const docs = (list, sign, kind) => { for (const d of list) for (const l of d.lines || []) { if (l.noStock) continue; for (const x of expandLine(l)) mv(x.itemId, d.date, sign * x.qty, kind, d); } };
  docs(DB.invoices, -1, 'sale'); docs(DB.salesReceipts, -1, 'sale'); docs(DB.deliveries, -1, 'sale'); docs(DB.vendorCredits, -1, 'return_out');
  docs(DB.bills, 1, 'buy'); docs(DB.expenses, 1, 'buy'); docs(DB.creditMemos, 1, 'return_in');
  for (const g of DB.goodsReceipts) for (const l of g.lines || []) mv(l.itemId, g.date, num(l.qty), 'buy', g);
  for (const p of DB.productions) { mv(p.itemId, p.date, num(p.qty), 'make', p); for (const l of p.lines || []) mv(l.itemId, p.date, -num(l.qty), 'use', p); }
  for (const a of DB.stockAdjustments) for (const l of a.lines || []) mv(l.itemId, a.date, num(l.diff), 'adj', a);
  return out.sort((a, b) => a.date.localeCompare(b.date));
}
const USE_KINDS = new Set(['sale', 'use']);
const invItems = () => DB.items.filter(i => i.type === 'inventory' && i.active !== false);
function usageByItem(from, to, M = stockMovesAll()) {
  const m = new Map();
  for (const x of M) if (USE_KINDS.has(x.kind) && x.qty < 0 && x.date >= from && x.date <= to) m.set(x.itemId, round2((m.get(x.itemId) || 0) - x.qty));
  return m;
}
/* ABC: A = 80% pertama nilai pemakaian, B = 15% berikutnya, C = sisanya */
function abcAnalysis(asOf = todayISO(), { a = 80, b = 95 } = {}) {
  const from = addDays(asOf, -364), use = usageByItem(from, asOf);
  const rows = invItems().map(it => ({ it, qty: use.get(it.id) || 0, value: round2((use.get(it.id) || 0) * num(it.cost)), onHand: qtyOnHand(it) })).sort((x, y) => y.value - x.value || x.it.name.localeCompare(y.it.name));
  const total = round2(sum(rows, r => r.value)), D = total || 1; let cum = 0;
  for (const r of rows) { const before = cum; cum += r.value; r.share = round2(r.value / D * 100); r.cum = round2(cum / D * 100); r.cls = r.value <= 0 ? 'C' : before / D * 100 < a ? 'A' : before / D * 100 < b ? 'B' : 'C'; }
  return { rows, total };
}
/* Umur stok: stok yang ada dianggap berasal dari penerimaan terbaru (FIFO keluar) */
const AGE_BUCKETS = [[30, '0–30'], [90, '31–90'], [180, '91–180'], [365, '181–365'], [Infinity, '> 365']];
function stockAging(asOf = todayISO(), M = stockMovesAll()) {
  return invItems().map(it => {
    let left = Math.max(0, qtyOnHand(it)); const b = AGE_BUCKETS.map(() => 0), ins = M.filter(x => x.itemId === it.id && x.qty > 0 && x.date <= asOf).reverse();
    let oldest = null, oldestStart = false;
    for (const x of ins) { if (left <= 0) break; const q = Math.min(left, x.qty), age = daysBetween(x.date, asOf); b[AGE_BUCKETS.findIndex(([d]) => age <= d)] += q; left = round2(left - q); oldest = x.date; oldestStart = x.kind === 'start'; }
    if (left > 0) b[b.length - 1] += left; // stok tanpa asal yang diketahui
    const qty = round2(sum(b, x => x));
    return { it, qty, b: b.map(round2), value: round2(qty * num(it.cost)), vb: b.map(q => round2(q * num(it.cost))), oldest, oldestStart };
  }).filter(r => r.qty > 0);
}
/* Barang lambat / mati */
function slowMoving(asOf = todayISO(), days = 90, M = stockMovesAll()) {
  const last = new Map(), u90 = usageByItem(addDays(asOf, -89), asOf, M);
  for (const x of M) if (USE_KINDS.has(x.kind) && x.qty < 0 && x.date <= asOf) last.set(x.itemId, x.date);
  return invItems().map(it => {
    const oh = qtyOnHand(it), l = last.get(it.id) || null, idle = l ? daysBetween(l, asOf) : null, use = u90.get(it.id) || 0;
    const cover = use > 0 ? round2(oh / (use / 3)) : null;
    const status = oh <= 0 ? 'none' : !l ? 'dead' : idle >= days ? 'slow' : cover != null && cover > 12 ? 'over' : 'ok';
    return { it, oh, last: l, idle, use, cover, status, value: round2(Math.max(0, oh) * num(it.cost)) };
  }).filter(r => r.status !== 'none');
}
/* Lead time terukur: PO → penerimaan barang */
function measuredLeadTime(itemId) {
  const xs = [];
  for (const g of DB.goodsReceipts) if (g.poId && (g.lines || []).some(l => l.itemId === itemId)) { const po = DB.purchaseOrders.find(p => p.id === g.poId); if (po) xs.push(daysBetween(po.date, g.date)); }
  return xs.length ? Math.max(1, Math.round(sum(xs, x => x) / xs.length)) : null;
}
const Z_SL = { 90: 1.28, 95: 1.65, 98: 2.05, 99: 2.33 };
function reorderPlan(asOf = todayISO(), { sl = 95, lookback = 90, review = 30 } = {}, M = stockMovesAll()) {
  const z = Z_SL[sl] || 1.65, from = addDays(asOf, -(lookback - 1)), onPO = new Map();
  for (const po of DB.purchaseOrders) {
    if (po.status === 'closed') continue;
    const rec = typeof poReceived === 'function' ? poReceived(po.id) : {};
    (po.lines || []).forEach((l, i) => { const left = round2(num(l.qty) - (rec[i] || 0)); if (left > 0 && l.itemId) for (const x of expandLine({ ...l, qty: left })) onPO.set(x.itemId, round2((onPO.get(x.itemId) || 0) + x.qty)); });
  }
  const daily = new Map();
  for (const x of M) if (USE_KINDS.has(x.kind) && x.qty < 0 && x.date >= from && x.date <= asOf) { const k = x.itemId; if (!daily.has(k)) daily.set(k, new Map()); const d = daily.get(k); d.set(x.date, (d.get(x.date) || 0) - x.qty); }
  return invItems().filter(it => !(it.bom || []).length).map(it => {
    const d = daily.get(it.id) || new Map(), vals = [...d.values()], tot = sum(vals, v => v), mean = tot / lookback;
    const varc = (sum(vals, v => (v - mean) ** 2) + (lookback - vals.length) * mean * mean) / Math.max(1, lookback - 1), sd = Math.sqrt(varc);
    const lt = num(it.leadTime) || measuredLeadTime(it.id) || 7, ss = Math.ceil(z * sd * Math.sqrt(lt)), rop = Math.ceil(mean * lt + ss);
    const oh = qtyOnHand(it), po = onPO.get(it.id) || 0, upTo = Math.ceil(rop + mean * review);
    const need = mean > 0 && oh + po <= rop ? Math.max(0, upTo - oh - po) : 0;
    const lp = typeof lastPurchase === 'function' ? lastPurchase(it.id) : null;
    return { it, mean: round2(mean), sd: round2(sd), lt, ss, rop, cur: num(it.reorder), oh, po, upTo, need, vendorId: typeof prefVendor === 'function' ? prefVendor(it) : it.prefVendor || '', rate: lp?.rate || num(it.cost) };
  }).filter(r => r.mean > 0 || r.cur > 0);
}
function reorderPOOps(rows, alloc = numberAllocator()) {
  const by = new Map(), skipped = [];
  for (const r of rows) { if (!(r.need > 0)) continue; if (!r.vendorId) { skipped.push(r.it.name); continue; } if (!by.has(r.vendorId)) by.set(r.vendorId, []); by.get(r.vendorId).push({ itemId: r.it.id, qty: r.need, rate: r.rate }); }
  const ops = [...by].map(([v, lines]) => ({ coll: 'purchaseOrders', data: { ...draftPO(v, lines, { memo: 'Draf otomatis dari titik pesan ulang', dueDate: addDays(todayISO(), Math.max(...lines.map(l => num(getItem(l.itemId)?.leadTime) || 7))) }, alloc), status: 'open', autoReorder: true } }));
  return { ops, skipped };
}

function pageInvAnalysis(params) {
  const v = params.v || 'abc', T = params.asOf || todayISO(), w = can('write'), M = stockMovesAll();
  const seg = `<nav class="seg">${[['abc', 'ABC'], ['aging', 'Umur stok'], ['slow', 'Lambat & mati'], ['reorder', 'Titik pesan ulang']].map(([k, l]) => `<a href="#/inv-analysis?v=${k}" class="${v === k ? 'active' : ''}">${l}</a>`).join('')}</nav>`;
  const head = pageHead('Analisis Persediaan', `<button class="btn" data-ia-xlsx="${v}">${icon('download', 16)} Excel</button>`, 'Fokuskan pengendalian pada barang bernilai tinggi, temukan stok yang menua atau mati, dan tetapkan titik pesan ulang dari pola pemakaian.') + tabs(INV_TABS, '#/inv-analysis') + seg;
  if (v === 'aging') {
    const rows = stockAging(T, M), tv = sum(rows, r => r.value);
    return head + `<div class="kpis row">${AGE_BUCKETS.map((b, i) => `<div class="kpi ${i >= 3 && sum(rows, r => r.vb[i]) ? 'warn' : ''}"><span>${b[1]} hari</span><b>${money(sum(rows, r => r.vb[i]))}</b><small>${tv ? Math.round(sum(rows, r => r.vb[i]) / tv * 100) : 0}%</small></div>`).join('')}</div>` + dataTable([
      { h: 'Produk', f: r => `<b>${esc(r.it.name)}</b><div class="muted small">${esc(r.it.sku || '')}</div>` }, { h: 'Stok', cls: 'num', f: r => _nf.format(r.qty) },
      ...AGE_BUCKETS.map((b, i) => ({ h: b[1], cls: 'num', f: r => r.b[i] ? `${_nf.format(r.b[i])}<div class="muted small">${money(r.vb[i])}</div>` : '' })),
      { h: 'Nilai', cls: 'num', f: r => money(r.value) }, { h: 'Penerimaan tertua yang tersisa', f: r => r.oldest ? fmtDate(r.oldest) + (r.oldestStart ? ' <span class="muted small">(saldo awal)</span>' : '') : '—' },
    ], rows, { empty: 'Tidak ada stok.' }) + '<p class="muted small">Asumsi keluar FIFO: stok yang tersisa berasal dari penerimaan terbaru. Stok tanpa asal yang tercatat dimasukkan ke kelompok tertua.</p>';
  }
  if (v === 'slow') {
    const days = +params.days || 90, rows = slowMoving(T, days, M), L = { dead: ['Mati (tak pernah keluar)', 'st-overdue'], slow: [`Lambat (≥ ${days} hari)`, 'st-partial'], over: ['Stok berlebih (> 12 bln)', 'st-open'], ok: ['Normal', 'st-paid'] };
    const f = params.f || 'risk', list = rows.filter(r => f === 'all' || (f === 'risk' ? r.status !== 'ok' : r.status === f)).sort((a, b) => b.value - a.value);
    return head + `<div class="kpis row">${['dead', 'slow', 'over'].map(k => `<div class="kpi ${k !== 'over' && rows.some(r => r.status === k) ? 'warn' : ''}"><span>${L[k][0]}</span><b>${money(sum(rows.filter(r => r.status === k), r => r.value))}</b><small>${rows.filter(r => r.status === k).length} produk</small></div>`).join('')}</div>
      <nav class="seg sm">${[['risk', 'Berisiko'], ['dead', 'Mati'], ['slow', 'Lambat'], ['over', 'Berlebih'], ['all', 'Semua']].map(([k, l]) => `<a href="#/inv-analysis?v=slow&f=${k}&days=${days}" class="${f === k ? 'active' : ''}">${l}</a>`).join('')}</nav>
      <div class="actions"><span class="small muted">Ambang lambat:</span>${[60, 90, 180].map(d => `<a class="btn sm ${d === days ? 'primary' : ''}" href="#/inv-analysis?v=slow&f=${f}&days=${d}">${d} hari</a>`).join('')}</div>` + dataTable([
      { h: 'Produk', f: r => `<b>${esc(r.it.name)}</b>` }, { h: 'Stok', cls: 'num', f: r => _nf.format(r.oh) }, { h: 'Nilai', cls: 'num', f: r => money(r.value) },
      { h: 'Keluar terakhir', f: r => r.last ? `${fmtDate(r.last)}<div class="muted small">${r.idle} hari lalu</div>` : '<span class="muted">belum pernah</span>' },
      { h: 'Pemakaian 90 hari', cls: 'num', f: r => _nf.format(r.use) }, { h: 'Cukup untuk', cls: 'num', f: r => r.cover == null ? '∞' : _nf.format(r.cover) + ' bln' },
      { h: 'Status', f: r => `<span class="pill ${L[r.status][1]}">${L[r.status][0]}</span>` },
    ], list, { empty: 'Tidak ada barang berisiko.' }) + '<p class="muted small">Pertimbangkan promo/bundling, retur ke pemasok, atau penurunan nilai persediaan (nilai realisasi bersih, PSAK 14) untuk barang mati.</p>';
  }
  if (v === 'reorder') {
    const sl = +params.sl || 95, lookback = +params.lb || 90, review = +params.rv || 30, rows = reorderPlan(T, { sl, lookback, review }, M), need = rows.filter(r => r.need > 0);
    return head + `<form class="actions" data-ro-f><label class="small">Tingkat layanan <select class="input" name="sl">${Object.keys(Z_SL).map(k => `<option value="${k}" ${+k === sl ? 'selected' : ''}>${k}%</option>`).join('')}</select></label>
      <label class="small">Riwayat <select class="input" name="lb">${[60, 90, 180].map(k => `<option value="${k}" ${k === lookback ? 'selected' : ''}>${k} hari</option>`).join('')}</select></label>
      <label class="small">Siklus pesan <select class="input" name="rv">${[7, 14, 30, 60].map(k => `<option value="${k}" ${k === review ? 'selected' : ''}>${k} hari</option>`).join('')}</select></label><button class="btn sm">Hitung</button>
      ${w ? `<button class="btn sm" type="button" data-ro-apply>Terapkan titik pesan ulang ke produk</button><button class="btn sm primary" type="button" data-ro-po ${need.length ? '' : 'disabled'}>Buat draf PO (${need.length})</button>` : ''}</form>
      <p class="muted small">Titik pesan ulang = pemakaian harian rata-rata × lead time + stok pengaman (z × simpangan baku harian × √lead time). Jumlah saran = (titik pesan ulang + pemakaian selama siklus pesan) − stok − sedang dipesan. Lead time diambil dari data produk, rata-rata PO→penerimaan, atau 7 hari.</p>` + dataTable([
      { h: 'Produk', f: r => `<b>${esc(r.it.name)}</b><div class="muted small">${esc(r.vendorId ? partyName('vendor', r.vendorId) : 'pemasok belum diketahui')}</div>` },
      { h: 'Pakai/hari', cls: 'num', f: r => _nf.format(r.mean) + `<div class="muted small">σ ${_nf.format(r.sd)}</div>` },
      { h: 'Lead time', cls: 'num', f: r => w ? `<input class="input num" type="number" min="1" data-ro-lt="${r.it.id}" value="${r.lt}" style="max-width:70px">` : r.lt },
      { h: 'Stok pengaman', cls: 'num', f: r => _nf.format(r.ss) }, { h: 'Titik pesan ulang', cls: 'num', f: r => `<b>${_nf.format(r.rop)}</b>${r.cur && r.cur !== r.rop ? `<div class="muted small">saat ini ${_nf.format(r.cur)}</div>` : ''}` },
      { h: 'Stok', cls: 'num', f: r => `<span class="${r.oh <= r.rop ? 'neg' : ''}">${_nf.format(r.oh)}</span>` }, { h: 'Dipesan', cls: 'num', f: r => _nf.format(r.po) },
      { h: 'Saran pesan', cls: 'num', f: r => r.need ? `<b>${_nf.format(r.need)}</b><div class="muted small">${money(r.need * r.rate)}</div>` : '' },
    ], rows.sort((a, b) => (b.need > 0) - (a.need > 0) || a.it.name.localeCompare(b.it.name)), { empty: 'Belum ada riwayat pemakaian.' });
  }
  const A = abcAnalysis(T), cnt = k => A.rows.filter(r => r.cls === k);
  return head + `<div class="kpis row">${['A', 'B', 'C'].map(k => `<div class="kpi"><span>Kelas ${k}</span><b>${cnt(k).length} produk</b><small>${money(sum(cnt(k), r => r.value))} · ${A.total ? Math.round(sum(cnt(k), r => r.value) / A.total * 100) : 0}% nilai</small></div>`).join('')}
    ${w ? '<div class="kpi"><span>Simpan ke produk</span><b><button class="btn sm" data-abc-save>Simpan kelas ABC</button></b><small>dipakai untuk jadwal stok opname</small></div>' : ''}</div>` + dataTable([
    { h: 'Kelas', f: r => `<span class="pill ${r.cls === 'A' ? 'st-overdue' : r.cls === 'B' ? 'st-partial' : 'st-closed'}">${r.cls}</span>` }, { h: 'Produk', f: r => `<b>${esc(r.it.name)}</b>` },
    { h: 'Keluar 12 bln', cls: 'num', f: r => _nf.format(r.qty) }, { h: 'Nilai pemakaian', cls: 'num', f: r => money(r.value) },
    { h: 'Porsi', cls: 'num', f: r => `<div class="bar-cell"><div class="bar-fill" style="width:${Math.min(100, r.share)}%"></div></div><span class="small">${_nf.format(r.share)}% · kumulatif ${_nf.format(r.cum)}%</span>` },
    { h: 'Stok', cls: 'num', f: r => _nf.format(r.onHand) }, { h: 'Saran opname', f: r => r.cls === 'A' ? 'Bulanan' : r.cls === 'B' ? 'Triwulanan' : 'Tahunan' },
  ], A.rows, { empty: 'Belum ada produk persediaan.' });
}
function invAnalysisXlsx(v) {
  const T = todayISO();
  const sheets = v === 'aging' ? [{ name: 'Umur stok', bold: [0], rows: [['Produk', 'Stok', ...AGE_BUCKETS.map(b => b[1] + ' hari'), 'Nilai'], ...stockAging(T).map(r => [r.it.name, r.qty, ...r.vb, r.value])] }]
    : v === 'slow' ? [{ name: 'Lambat', bold: [0], rows: [['Produk', 'Stok', 'Nilai', 'Keluar terakhir', 'Hari diam', 'Pemakaian 90 hari', 'Status'], ...slowMoving(T).map(r => [r.it.name, r.oh, r.value, r.last || '', r.idle ?? '', r.use, r.status])] }]
    : v === 'reorder' ? [{ name: 'Pesan ulang', bold: [0], rows: [['Produk', 'Pakai/hari', 'Lead time', 'Stok pengaman', 'ROP', 'Stok', 'Dipesan', 'Saran'], ...reorderPlan(T).map(r => [r.it.name, r.mean, r.lt, r.ss, r.rop, r.oh, r.po, r.need])] }]
    : [{ name: 'ABC', bold: [0], rows: [['Kelas', 'Produk', 'Keluar 12 bln', 'Nilai pemakaian', 'Porsi %', 'Kumulatif %'], ...abcAnalysis(T).rows.map(r => [r.cls, r.it.name, r.qty, r.value, r.share, r.cum])] }];
  downloadBlob(`analisis-persediaan-${v}-${T}.xlsx`, xlsxBlob(sheets));
}

/* ---------- RMA & garansi ---------- */
const RMA_ST = { open: ['Dibuka', 'st-open'], received: ['Barang diterima', 'st-partial'], done: ['Selesai', 'st-paid'], rejected: ['Ditolak', 'st-closed'] };
const RMA_ACT = { repair: 'Perbaikan', replace: 'Ganti unit', refund: 'Pengembalian dana', reject: 'Tolak klaim' };
const rmaNo = () => 'RMA-' + (1001 + DB.rmas.reduce((m, r) => Math.max(m, +(String(r.number || '').match(/(\d+)$/) || [0, 0])[1] - 1000), 0));
/* Telusuri nomor seri: asal penerimaan/produksi + riwayat RMA */
function serialTrace(serial) {
  const s = String(serial || '').trim(); if (!s) return null;
  for (const g of DB.goodsReceipts) for (const l of g.lines || []) if ((l.lots || []).some(x => x.lot === s)) return { itemId: l.itemId, src: 'goodsReceipt', doc: g, date: g.date, vendorId: g.vendorId, rmas: DB.rmas.filter(r => r.serial === s) };
  for (const p of DB.productions) if ((p.lots || []).some(x => x.lot === s)) return { itemId: p.itemId, src: 'production', doc: p, date: p.date, vendorId: '', rmas: DB.rmas.filter(r => r.serial === s) };
  const r0 = DB.rmas.find(r => r.serial === s || r.newSerial === s);
  return r0 ? { itemId: r0.itemId, src: 'rma', doc: r0, date: r0.date, vendorId: r0.vendorId || '', rmas: DB.rmas.filter(r => r.serial === s) } : null;
}
const warrantyEnd = (it, saleDate) => saleDate && num(it?.warrantyMonths) ? addDays(addMonthsKeep(saleDate, num(it.warrantyMonths)), -1) : '';
const rmaInWarranty = r => { const e = warrantyEnd(getItem(r.itemId), r.saleDate); return !!e && r.date <= e; };
const rmaCost = r => round2(sum(r.costs || [], c => num(c.amount)) + num(r.replCost));
/* Jurnal penyelesaian: dalam garansi → provisi (jika ada saldo) lalu beban garansi; di luar garansi → HPP jasa */
function rmaResolveOps(r, { date, costs = [], acct, replace = false, newSerial = '', charge = 0, chargeIncome }, alloc = numberAllocator()) {
  const it = getItem(r.itemId), inW = rmaInWarranty({ ...r, date: r.date }), ops = [];
  const cost = round2(sum(costs, c => num(c.amount))), replCost = replace ? round2(unitCost(it)) : 0;
  const expAcct = inW ? sysAcct('warranty_exp').id : sysAcct('cogs').id;
  const provBal = inW ? (balancesMap(null, date)[sysAcct('warranty_prov').id] || 0) : 0;
  const usable = (amt, used) => Math.max(0, Math.min(amt, round2(provBal - used)));
  let usedProv = 0; const upd = { ...r, status: 'done', doneDate: date, costs, replCost, inWarranty: inW };
  if (cost > 0) {
    const fromProv = usable(cost, usedProv); usedProv += fromProv;
    const j = { id: uid(), number: alloc('journal'), date, memo: `Biaya ${RMA_ACT[r.action] || 'RMA'} ${r.number}${r.serial ? ' SN ' + r.serial : ''}`, rmaId: r.id,
      lines: [...(fromProv ? [{ acct: sysAcct('warranty_prov').id, debit: fromProv, credit: 0, desc: 'Pemakaian provisi garansi' }] : []), ...(cost - fromProv > 0 ? [{ acct: expAcct, debit: round2(cost - fromProv), credit: 0, desc: costs.map(c => c.desc).filter(Boolean).join(', ') }] : []), { acct, debit: 0, credit: cost }] };
    ops.push({ coll: 'journals', data: j }); upd.costJournalId = j.id;
  }
  if (replace && it) {
    const fromProv = usable(replCost, usedProv) >= replCost ? replCost : 0; usedProv += fromProv;
    const adj = { id: uid(), number: nextNumber('stockAdjustment'), date, warehouseId: r.warehouseId || defaultWh(), memo: `Unit pengganti ${r.number}`, acct: fromProv > 0 ? sysAcct('warranty_prov').id : expAcct, rmaId: r.id,
      lines: [{ itemId: it.id, counted: '', diff: -1, cost: replCost }] };
    ops.push({ coll: 'stockAdjustments', data: adj }); upd.replAdjId = adj.id; upd.newSerial = newSerial;
  }
  if (!inW && num(charge) > 0) {
    const c = getCustomer(r.customerId) || {};
    const inv = { id: uid(), number: alloc('invoice'), customerId: r.customerId, email: c.email || '', billAddr: c.address || '', date, dueDate: addDays(date, 14), terms: 14, taxRate: 0, discountPct: 0, currency: HOME_CUR, fxRate: 1, created: new Date().toISOString(), memo: `Biaya perbaikan di luar garansi ${r.number}`, rmaId: r.id,
      lines: [{ itemId: '', desc: `Jasa perbaikan ${it?.name || ''}${r.serial ? ' SN ' + r.serial : ''}`, qty: 1, rate: round2(num(charge)), taxable: false, incAcct: chargeIncome || sysAcct('income')?.id }] };
    ops.push({ coll: 'invoices', data: inv }); upd.invoiceId = inv.id;
  }
  ops.push({ coll: 'rmas', data: upd });
  return ops;
}
/* Klaim ke pemasok diterima → mengurangi beban garansi */
function rmaVendorRecoverOps(r, { date, amount, acct }, alloc = numberAllocator()) {
  const j = { id: uid(), number: alloc('journal'), date, memo: `Penggantian klaim garansi dari ${partyName('vendor', r.vendorId)} · ${r.number}`, rmaId: r.id,
    lines: [{ acct, debit: round2(amount), credit: 0 }, { acct: (r.inWarranty ?? rmaInWarranty(r)) ? sysAcct('warranty_exp').id : sysAcct('cogs').id, debit: 0, credit: round2(amount), desc: 'Klaim pemasok' }] };
  return [{ coll: 'journals', data: j }, { coll: 'rmas', data: { ...r, vendorClaim: { ...(r.vendorClaim || {}), status: 'received', amount: round2(amount), date, journalId: j.id } } }];
}
/* Statistik & provisi: tingkat klaim = biaya klaim 12 bln ÷ penjualan barang bergaransi 12 bln */
function warrantyStats(asOf = todayISO()) {
  const from = addDays(asOf, -364), items = DB.items.filter(i => num(i.warrantyMonths) > 0), per = new Map(items.map(i => [i.id, { it: i, sold: 0, sales: 0, claims: 0, cost: 0, days: [], open: 0 }]));
  let exposure = 0;
  for (const d of [...DB.invoices, ...DB.salesReceipts]) for (const l of d.lines || []) {
    const p = per.get(l.itemId); if (!p) continue;
    const q = num(l.qty) * (num(l.uomF) || 1), amt = round2(num(l.qty) * num(l.rate) * fx(d));
    if (d.date >= from && d.date <= asOf) { p.sold += q; p.sales += amt; }
    const end = warrantyEnd(p.it, d.date); if (d.date <= asOf && end >= asOf) exposure += amt;
  }
  for (const r of DB.rmas) { const p = per.get(r.itemId); if (!p) continue; if (r.date >= from && r.date <= asOf) { p.claims++; if (r.status === 'done' && r.inWarranty) p.cost += rmaCost(r) - num(r.vendorClaim?.status === 'received' ? r.vendorClaim.amount : 0); } if (r.doneDate && r.receivedDate) p.days.push(daysBetween(r.receivedDate, r.doneDate)); if (['open', 'received'].includes(r.status)) p.open++; }
  const rows = [...per.values()].map(p => ({ ...p, cost: round2(p.cost), rate: p.sold ? round2(p.claims / p.sold * 100) : 0, tat: p.days.length ? Math.round(sum(p.days, x => x) / p.days.length) : null }));
  const sales = sum(rows, r => r.sales), cost = sum(rows, r => r.cost), costRate = sales ? cost / sales : 0;
  const provBal = balancesMap(null, asOf)[sysAcct('warranty_prov')?.id] || 0;
  return { rows, sales: round2(sales), cost: round2(cost), costRate: round2(costRate * 100), exposure: round2(exposure), required: rp0(exposure * costRate), provBal: round2(provBal) };
}
function warrantyProvisionOp(asOf, st = warrantyStats(asOf), alloc = numberAllocator()) {
  const diff = round2(st.required - st.provBal); if (Math.abs(diff) < 1) return null;
  const P = sysAcct('warranty_prov').id, E = sysAcct('warranty_exp').id;
  return { coll: 'journals', data: { id: uid(), number: alloc('journal'), date: asOf, memo: `Penyesuaian provisi garansi per ${fmtDate(asOf)} (tingkat biaya klaim ${_nf.format(st.costRate)}%)`, warrantyProvision: true,
    lines: diff > 0 ? [{ acct: E, debit: diff, credit: 0 }, { acct: P, debit: 0, credit: diff }] : [{ acct: P, debit: -diff, credit: 0 }, { acct: E, debit: 0, credit: -diff }] } };
}

function pageRma(params) {
  const v = params.v || 'list', w = can('write');
  const seg = `<nav class="seg">${[['list', 'Klaim / RMA'], ['trace', 'Lacak nomor seri'], ['stats', 'Statistik & provisi'], ['setup', 'Masa garansi produk']].map(([k, l]) => `<a href="#/rma?v=${k}" class="${v === k ? 'active' : ''}">${l}</a>`).join('')}</nav>`;
  const open = DB.rmas.filter(r => ['open', 'received'].includes(r.status));
  const head = pageHead('RMA &amp; Garansi', w ? `<button class="btn primary" data-rma-new>${icon('plus', 16)} Klaim baru</button>` : '', 'Retur dan klaim garansi per nomor seri: cek masa garansi otomatis dari tanggal jual, perbaikan atau ganti unit, biaya garansi, klaim balik ke pemasok, dan provisi garansi.') + tabs(SALES_TABS, '#/rma') + seg +
    `<div class="kpis row"><div class="kpi"><span>Klaim terbuka</span><b>${open.length}</b></div><div class="kpi"><span>Dalam garansi</span><b>${open.filter(rmaInWarranty).length}</b></div>
     <div class="kpi"><span>Klaim pemasok menunggu</span><b>${DB.rmas.filter(r => r.vendorClaim?.status === 'claimed').length}</b></div><div class="kpi"><span>Saldo provisi garansi</span><b>${money(balancesMap(null, todayISO())[sysAcct('warranty_prov')?.id] || 0)}</b></div></div>`;
  if (v === 'setup') {
    const list = DB.items.filter(i => ['inventory', 'bundle'].includes(i.type) && i.active !== false);
    return head + '<p class="muted small">Masa garansi dihitung dari tanggal faktur/kuitansi penjualan. Simpan otomatis saat diubah.</p>' + dataTable([
      { h: 'Produk', f: i => `<b>${esc(i.name)}</b><div class="muted small">${itemTracking(i) === 'serial' ? 'dilacak per nomor seri' : ''}</div>` },
      { h: 'Masa garansi (bulan)', cls: 'num', f: i => w ? `<input class="input num" type="number" min="0" data-wty="${i.id}" value="${num(i.warrantyMonths) || ''}" style="max-width:100px">` : _nf.format(num(i.warrantyMonths)) },
      { h: 'Klaim tercatat', cls: 'num', f: i => _nf.format(DB.rmas.filter(r => r.itemId === i.id).length) },
    ], list);
  }
  if (v === 'trace') {
    const s = params.sn || '', t = s ? serialTrace(s) : null;
    return head + `<form class="actions" data-sn-f><input class="input" name="sn" value="${esc(s)}" placeholder="Nomor seri" autofocus><button class="btn primary">Lacak</button></form>` +
      (!s ? '<p class="muted">Masukkan nomor seri untuk melihat asal barang (penerimaan/produksi), pemasok, dan riwayat klaim.</p>' : !t ? '<div class="empty">Nomor seri tidak ditemukan di penerimaan barang, produksi, maupun RMA.</div>' :
        `<div class="card"><h3>${esc(getItem(t.itemId)?.name || '?')} · SN ${esc(s)}</h3><p>Asal: ${t.src === 'goodsReceipt' ? `penerimaan barang <b>${esc(t.doc.number || '')}</b> dari ${esc(partyName('vendor', t.vendorId))}` : t.src === 'production' ? `produksi <b>${esc(t.doc.number || '')}</b>` : 'unit pengganti RMA'} tanggal ${fmtDate(t.date)}</p>
         ${lotBalances(t.itemId).some(b => b.lot === s && b.left > 0) ? '<p><span class="pill st-open">Kemungkinan masih di stok</span> <span class="muted small">(perkiraan FEFO — nomor seri tidak dicatat di faktur)</span></p>' : '<p><span class="pill st-paid">Sudah keluar</span></p>'}
         ${w ? `<button class="btn sm" data-rma-new data-sn="${esc(s)}">Buat klaim untuk nomor seri ini</button>` : ''}</div>` +
        dataTable([{ h: 'RMA', f: r => esc(r.number) }, { h: 'Tanggal', f: r => fmtDate(r.date) }, { h: 'Keluhan', f: r => esc(r.problem || '') }, { h: 'Tindakan', f: r => RMA_ACT[r.action] || '' }, { h: 'Status', f: r => `<span class="pill ${RMA_ST[r.status][1]}">${RMA_ST[r.status][0]}</span>` }], t.rmas, { empty: 'Belum pernah diklaim.' }));
  }
  if (v === 'stats') {
    const st = warrantyStats(), diff = round2(st.required - st.provBal);
    return head + `<div class="kpis row"><div class="kpi"><span>Penjualan bergaransi 12 bln</span><b>${money(st.sales)}</b></div><div class="kpi"><span>Biaya klaim bersih 12 bln</span><b>${money(st.cost)}</b><small>${_nf.format(st.costRate)}% dari penjualan</small></div>
      <div class="kpi"><span>Penjualan masih dalam garansi</span><b>${money(st.exposure)}</b></div><div class="kpi ${Math.abs(diff) >= 1 ? 'warn' : ''}"><span>Provisi yang dibutuhkan</span><b>${money(st.required)}</b><small>saldo ${money(st.provBal)}</small></div></div>
      ${w && Math.abs(diff) >= 1 ? `<div class="actions"><button class="btn primary" data-wty-prov>${diff > 0 ? 'Tambah' : 'Kurangi'} provisi ${money(Math.abs(diff))}</button><span class="muted small">Jurnal Beban Garansi ↔ Provisi Garansi (PSAK 57). Klaim dalam garansi berikutnya dibebankan ke provisi lebih dulu.</span></div>` : ''}` +
      dataTable([{ h: 'Produk', f: r => `<b>${esc(r.it.name)}</b><div class="muted small">garansi ${num(r.it.warrantyMonths)} bln</div>` }, { h: 'Terjual 12 bln', cls: 'num', f: r => _nf.format(r.sold) }, { h: 'Klaim', cls: 'num', f: r => _nf.format(r.claims) },
        { h: 'Tingkat klaim', cls: 'num', f: r => `<span class="${r.rate > 5 ? 'neg' : ''}">${_nf.format(r.rate)}%</span>` }, { h: 'Biaya klaim', cls: 'num', f: r => money(r.cost) }, { h: 'Rata-rata penyelesaian', cls: 'num', f: r => r.tat == null ? '—' : r.tat + ' hari' }, { h: 'Terbuka', cls: 'num', f: r => _nf.format(r.open) }],
        st.rows, { empty: 'Belum ada produk dengan masa garansi. Atur di tab Masa garansi produk.' });
  }
  const f = params.f || 'open', list = DB.rmas.filter(r => f === 'all' || (f === 'open' ? ['open', 'received'].includes(r.status) : r.status === f)).sort((a, b) => b.date.localeCompare(a.date));
  return head + `<nav class="seg sm">${[['open', 'Terbuka'], ['done', 'Selesai'], ['rejected', 'Ditolak'], ['all', 'Semua']].map(([k, l]) => `<a href="#/rma?f=${k}" class="${f === k ? 'active' : ''}">${l}</a>`).join('')}</nav>` + dataTable([
    { h: 'No.', f: r => `<b>${esc(r.number)}</b><div class="muted small">${fmtDate(r.date)}</div>` }, { h: 'Pelanggan', f: r => esc(partyName('customer', r.customerId)) },
    { h: 'Produk / SN', f: r => `${esc(getItem(r.itemId)?.name || '?')}${r.serial ? `<div class="small">SN <a href="#/rma?v=trace&sn=${encodeURIComponent(r.serial)}">${esc(r.serial)}</a></div>` : ''}` },
    { h: 'Garansi', f: r => { const e = warrantyEnd(getItem(r.itemId), r.saleDate); return !r.saleDate ? '<span class="muted">tgl jual?</span>' : rmaInWarranty(r) ? `<span class="pill st-paid">Berlaku</span><div class="muted small">s.d. ${fmtDate(e)}</div>` : `<span class="pill st-overdue">Habis</span>${e ? `<div class="muted small">${fmtDate(e)}</div>` : ''}`; } },
    { h: 'Keluhan', f: r => esc(r.problem || '') }, { h: 'Tindakan', f: r => RMA_ACT[r.action] || '' }, { h: 'Biaya', cls: 'num', f: r => rmaCost(r) ? money(rmaCost(r)) : '' },
    { h: 'Status', f: r => `<span class="pill ${RMA_ST[r.status][1]}">${RMA_ST[r.status][0]}</span>${r.vendorClaim?.status ? `<div class="small">klaim pemasok: ${r.vendorClaim.status === 'received' ? 'diterima ' + money(r.vendorClaim.amount) : 'diajukan'}</div>` : ''}` },
    { h: '', cls: 'right', f: r => !w ? '' : `${r.status === 'open' ? `<button class="btn sm link" data-rma-recv="${r.id}">Terima barang</button>` : ''}${['open', 'received'].includes(r.status) ? `<button class="btn sm link" data-rma-done="${r.id}">Selesaikan</button><button class="btn sm link" data-rma-edit="${r.id}">Ubah</button>` : ''}${r.vendorId && r.status === 'done' && r.inWarranty && r.vendorClaim?.status !== 'received' ? `<button class="btn sm link" data-rma-vc="${r.id}">${r.vendorClaim?.status === 'claimed' ? 'Klaim diterima' : 'Klaim ke pemasok'}</button>` : ''}<button class="btn sm link" data-rma-print="${r.id}">Cetak</button>` },
  ], list, { empty: 'Belum ada klaim.' });
}
function openRma(id, preset = {}) {
  const r = id ? byId('rmas', id) : { number: rmaNo(), date: todayISO(), status: 'open', action: 'repair', ...preset };
  const m = openModal({ title: id ? 'Klaim ' + esc(r.number) : 'Klaim garansi / RMA baru', size: 'lg', body: `<form data-rma-f class="grid g2">
    ${field('Nomor seri', `<div class="actions"><input class="input" name="serial" value="${esc(r.serial || '')}" placeholder="Pindai/ketik nomor seri"><button class="btn sm" type="button" data-rma-trace>Cari</button></div>`)}${field('Tanggal klaim', `<input class="input" type="date" name="date" value="${r.date}">`)}
    ${field('Produk *', `<select class="input" name="itemId">${options(DB.items.filter(i => ['inventory', 'bundle'].includes(i.type)), r.itemId || '', { blank: 'Pilih produk' })}</select>`)}${field('Pelanggan *', `<select class="input" name="customerId">${options(DB.customers.filter(c => !c.donor), r.customerId || '', { blank: 'Pilih pelanggan' })}</select>`)}
    ${field('Faktur penjualan', `<select class="input" name="invoiceId"></select>`)}${field('Tanggal jual', `<input class="input" type="date" name="saleDate" value="${r.saleDate || ''}">`)}
    ${field('Pemasok (untuk klaim balik)', `<select class="input" name="vendorId">${options(DB.vendors, r.vendorId || '', { blank: '—' })}</select>`)}${field('Tindakan yang direncanakan', `<select class="input" name="action">${Object.entries(RMA_ACT).map(([k, l]) => `<option value="${k}" ${r.action === k ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}
    ${field('Keluhan / kerusakan', `<textarea class="input" name="problem" rows="2">${esc(r.problem || '')}</textarea>`, 'span2')}<div class="span2" data-rma-info></div></form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  const f = $('[data-rma-f]', m.el);
  const fillInv = () => {
    const c = f.customerId.value, itId = f.itemId.value, cur = f.invoiceId.value || r.invoiceId || '';
    const docs = [...DB.invoices.map(d => ['invoices', d]), ...DB.salesReceipts.map(d => ['salesReceipts', d])].filter(([, d]) => d.customerId === c && (!itId || (d.lines || []).some(l => l.itemId === itId || expandLine(l).some(x => x.itemId === itId)))).sort((a, b) => b[1].date.localeCompare(a[1].date));
    f.invoiceId.innerHTML = `<option value="">—</option>` + docs.map(([k, d]) => `<option value="${d.id}" data-date="${d.date}" ${d.id === cur ? 'selected' : ''}>${esc(d.number)} · ${fmtDate(d.date)}</option>`).join('');
  };
  const info = () => {
    const it = getItem(f.itemId.value), e = warrantyEnd(it, f.saleDate.value);
    $('[data-rma-info]', m.el).innerHTML = !it ? '' : !num(it.warrantyMonths) ? '<p class="muted small">Produk ini belum punya masa garansi (atur di tab Masa garansi produk).</p>' : !f.saleDate.value ? `<p class="muted small">Garansi ${num(it.warrantyMonths)} bulan — pilih faktur atau isi tanggal jual.</p>` :
      `<p>${f.date.value <= e ? `<span class="pill st-paid">Dalam garansi</span> s.d. ${fmtDate(e)}` : `<span class="pill st-overdue">Garansi habis</span> sejak ${fmtDate(addDays(e, 1))} — perbaikan dapat ditagihkan ke pelanggan`}</p>`;
  };
  const trace = () => {
    const t = serialTrace(f.serial.value); if (!t) { if (f.serial.value.trim()) toast('Nomor seri tidak ditemukan; isi produk secara manual'); return; }
    f.itemId.value = t.itemId; if (t.vendorId) f.vendorId.value = t.vendorId;
    if (t.rmas.filter(x => x.id !== r.id).length) toast(`Nomor seri ini sudah ${t.rmas.length} kali diklaim`);
    fillInv(); info();
  };
  fillInv(); info();
  f.addEventListener('change', e => { const n = e.target.name; if (n === 'customerId' || n === 'itemId') fillInv(); if (n === 'invoiceId') { const o = f.invoiceId.selectedOptions[0]; if (o?.dataset.date) f.saleDate.value = o.dataset.date; } if (n === 'serial') trace(); info(); });
  $('[data-rma-trace]', m.el).onclick = trace;
  $('[data-ok]', m.el).onclick = async () => {
    if (!f.itemId.value || !f.customerId.value) return toast('Pilih produk dan pelanggan', 'err');
    const sn = f.serial.value.trim();
    if (sn && DB.rmas.some(x => x.id !== r.id && x.serial === sn && ['open', 'received'].includes(x.status))) return toast('Nomor seri ini masih punya klaim terbuka', 'err');
    const out = { ...r, id: r.id || uid(), serial: sn, date: f.date.value, itemId: f.itemId.value, customerId: f.customerId.value, invoiceId: f.invoiceId.value, saleDate: f.saleDate.value, vendorId: f.vendorId.value, action: f.action.value, problem: f.problem.value.trim() };
    try { await putRecord('rmas', out); toast('Klaim disimpan'); m.close(); if (currentRoute.path === '/rma' && currentRoute.params.v) location.hash = '#/rma'; else refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function rmaDone(id) {
  const r = byId('rmas', id); if (!r) return;
  const it = getItem(r.itemId), inW = rmaInWarranty(r);
  if (r.action === 'reject') return (async () => { const why = await promptDialog('Alasan klaim ditolak', { title: 'Tolak klaim ' + esc(r.number), okText: 'Tolak' }); if (why == null) return; try { await putRecord('rmas', { ...r, status: 'rejected', doneDate: todayISO(), resolution: why }); refresh(); } catch (e) { toast(errMsg(e), 'err'); } })();
  const row = c => `<tr data-r><td><input class="input" name="desc" value="${esc(c.desc || '')}" placeholder="Suku cadang, jasa teknisi, ongkir…"></td><td style="width:160px"><input class="input num" type="number" name="amount" value="${c.amount || ''}"></td><td><button class="icon-btn" type="button" data-del>${icon('trash', 16)}</button></td></tr>`;
  const m = openModal({ title: `Selesaikan ${esc(r.number)} · ${RMA_ACT[r.action]}`, size: 'lg', body: `<form data-rd-f>
    <p>${inW ? '<span class="pill st-paid">Dalam garansi</span> biaya dibebankan ke provisi garansi (bila ada saldo), sisanya Beban Garansi.' : '<span class="pill st-overdue">Di luar garansi</span> biaya dicatat sebagai HPP dan dapat ditagihkan ke pelanggan.'}</p>
    <div class="grid g2">${field('Tanggal selesai', `<input class="input" type="date" name="date" value="${todayISO()}">`)}${field('Dibayar dari', acctSel('acct', firstBank(), a => ['bank', 'ocl', 'cc'].includes(a.type)))}</div>
    <h4>Biaya</h4><table class="table compact"><tbody data-rows>${row({})}</tbody></table><button class="btn sm" type="button" data-add>${icon('plus', 14)} Tambah biaya</button>
    ${r.action === 'replace' ? `<div class="grid g2">${field('Nomor seri unit pengganti', `<input class="input" name="newSerial" placeholder="opsional">`)}<p class="small">Satu unit ${esc(it?.name || '')} dikeluarkan dari stok (HPP ${money(unitCost(it))}).</p></div>` : ''}
    ${r.action === 'refund' ? '<p class="small">Pengembalian dana: buat <b>nota kredit</b> untuk pelanggan dari menu Penjualan setelah klaim ini diselesaikan.</p>' : ''}
    ${!inW ? field('Tagih pelanggan (faktur jasa perbaikan)', `<input class="input num" type="number" name="charge" placeholder="0">`) : ''}
    ${field('Catatan penyelesaian', `<input class="input" name="resolution">`)}</form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Selesaikan</button>' });
  const f = $('[data-rd-f]', m.el), tb = $('[data-rows]', m.el);
  m.el.addEventListener('click', e => { if (e.target.closest('[data-add]')) tb.insertAdjacentHTML('beforeend', row({})); const d = e.target.closest('[data-del]'); if (d) d.closest('tr').remove(); });
  $('[data-ok]', m.el).onclick = async () => {
    if (!await closeGuard([f.date.value])) return;
    const costs = $$('tr[data-r]', tb).map(tr => ({ desc: $('[name=desc]', tr).value.trim(), amount: rp0($('[name=amount]', tr).value) })).filter(c => c.amount > 0);
    const ops = rmaResolveOps(r, { date: f.date.value, costs, acct: f.acct.value, replace: r.action === 'replace', newSerial: f.newSerial?.value.trim() || '', charge: num(f.charge?.value) });
    const last = ops[ops.length - 1]; last.data.resolution = f.resolution.value.trim();
    try { await commitBatch(ops, 'Selesaikan ' + r.number); toast('Klaim diselesaikan'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function rmaVendorClaim(id) {
  const r = byId('rmas', id); if (!r) return;
  if (r.vendorClaim?.status !== 'claimed') {
    return (async () => { const v = await promptDialog(`Jumlah yang diklaim ke ${esc(partyName('vendor', r.vendorId))}`, { title: 'Klaim garansi ke pemasok', type: 'number', value: rmaCost(r), okText: 'Ajukan' }); if (v == null) return;
      try { await putRecord('rmas', { ...r, vendorClaim: { status: 'claimed', claimed: rp0(v), claimDate: todayISO() } }); toast('Klaim pemasok dicatat'); refresh(); } catch (e) { toast(errMsg(e), 'err'); } })();
  }
  const m = openModal({ title: 'Penggantian dari pemasok · ' + esc(r.number), body: `<form data-vc-f class="grid g2">${field('Tanggal', `<input class="input" type="date" name="date" value="${todayISO()}">`)}${field('Jumlah diterima', `<input class="input num" type="number" name="amount" value="${num(r.vendorClaim.claimed)}">`)}
    ${field('Diterima di', acctSel('acct', firstBank(), a => ['bank', 'oca'].includes(a.type)), 'span2')}<p class="span2 muted small">Bila pemasok memotong tagihan berikutnya, buat nota debit (vendor credit) dan catat di sini dengan akun piutang lain-lain.</p></form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Catat</button>' });
  const f = $('[data-vc-f]', m.el);
  $('[data-ok]', m.el).onclick = async () => { const a = rp0(f.amount.value); if (!(a > 0)) return toast('Isi jumlah', 'err'); try { await commitBatch(rmaVendorRecoverOps(r, { date: f.date.value, amount: a, acct: f.acct.value }), 'Klaim pemasok ' + r.number); toast('Penggantian dicatat'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
}
function rmaPrint(id) {
  const r = byId('rmas', id), it = getItem(r?.itemId); if (!r) return;
  const C = DB.company, e = warrantyEnd(it, r.saleDate);
  openModal({ title: 'Tanda terima ' + esc(r.number), cls: 'printable', size: 'md', body: `<div class="don-rcpt"><h2>${esc(C.name || '')}</h2><p class="muted">${esc(C.address || '')}</p><h3>TANDA TERIMA SERVIS / KLAIM GARANSI</h3>
    <table class="mini"><tr><td>No.</td><td><b>${esc(r.number)}</b></td></tr><tr><td>Tanggal</td><td>${fmtDate(r.date)}</td></tr><tr><td>Pelanggan</td><td>${esc(partyName('customer', r.customerId))}</td></tr>
    <tr><td>Produk</td><td>${esc(it?.name || '')}</td></tr><tr><td>Nomor seri</td><td>${esc(r.serial || '—')}</td></tr><tr><td>Tanggal beli</td><td>${r.saleDate ? fmtDate(r.saleDate) : '—'}</td></tr>
    <tr><td>Garansi</td><td>${e ? (rmaInWarranty(r) ? 'Berlaku s.d. ' : 'Berakhir ') + fmtDate(e) : '—'}</td></tr><tr><td>Keluhan</td><td>${esc(r.problem || '')}</td></tr><tr><td>Status</td><td>${RMA_ST[r.status][0]}${r.resolution ? ' — ' + esc(r.resolution) : ''}</td></tr></table>
    <p class="small muted">Simpan tanda terima ini untuk pengambilan barang. Barang yang tidak diambil 90 hari setelah pemberitahuan selesai di luar tanggung jawab kami.</p>
    <div class="row-between" style="margin-top:40px"><span>Penerima,<br><br><br>(________________)</span><span>Pelanggan,<br><br><br>(________________)</span></div></div>`,
    footer: `<button class="btn" data-close>Tutup</button><button class="btn primary" onclick="window.print()">${icon('print', 16)} Cetak</button>` });
}

CLICK_EXT.push(
  ['[data-ia-xlsx]', x => invAnalysisXlsx(x.dataset.iaXlsx)],
  ['[data-abc-save]', (x, e, { W }) => W(async () => { const ops = abcAnalysis().rows.filter(r => r.it.abc !== r.cls).map(r => ({ coll: 'items', data: { ...r.it, abc: r.cls } })); if (!ops.length) return toast('Kelas ABC sudah terbaru'); try { await commitBatch(ops, 'Kelas ABC'); toast(`${ops.length} produk diperbarui`); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-ro-apply]', (x, e, { W }) => W(async () => {
    const p = currentRoute.params, rows = reorderPlan(todayISO(), { sl: +p.sl || 95, lookback: +p.lb || 90, review: +p.rv || 30 }).filter(r => r.rop !== r.cur);
    if (!rows.length) return toast('Titik pesan ulang sudah sesuai');
    if (!await confirmDialog(`Perbarui stok minimum (titik pesan ulang) ${rows.length} produk?`, { okText: 'Perbarui' })) return;
    try { await commitBatch(rows.map(r => ({ coll: 'items', data: { ...r.it, reorder: r.rop } })), 'Titik pesan ulang'); toast('Titik pesan ulang diperbarui'); refresh(); } catch (err) { toast(errMsg(err), 'err'); }
  })],
  ['[data-ro-po]', (x, e, { W }) => W(async () => {
    const p = currentRoute.params, { ops, skipped } = reorderPOOps(reorderPlan(todayISO(), { sl: +p.sl || 95, lookback: +p.lb || 90, review: +p.rv || 30 }));
    if (!ops.length) return toast(skipped.length ? 'Tentukan pemasok untuk: ' + skipped.join(', ') : 'Tidak ada yang perlu dipesan', 'err');
    try { await commitBatch(ops, 'Draf PO otomatis'); toast(`${ops.length} draf PO dibuat${skipped.length ? ` · ${skipped.length} produk tanpa pemasok dilewati` : ''}`); location.hash = '#/purchase-orders'; } catch (err) { toast(errMsg(err), 'err'); }
  })],
  ['[data-rma-new]', (x, e, { W }) => W(() => { if (x.dataset.sn) { const t = serialTrace(x.dataset.sn); openRma(null, { serial: x.dataset.sn, itemId: t?.itemId, vendorId: t?.vendorId }); } else openRma(null); })],
  ['[data-rma-edit]', (x, e, { W }) => W(() => openRma(x.dataset.rmaEdit))], ['[data-rma-done]', (x, e, { W }) => W(() => rmaDone(x.dataset.rmaDone))],
  ['[data-rma-vc]', (x, e, { W }) => W(() => rmaVendorClaim(x.dataset.rmaVc))], ['[data-rma-print]', x => rmaPrint(x.dataset.rmaPrint)],
  ['[data-rma-recv]', (x, e, { W }) => W(async () => { const r = byId('rmas', x.dataset.rmaRecv); try { await putRecord('rmas', { ...r, status: 'received', receivedDate: todayISO() }); toast('Barang klaim diterima'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-wty-prov]', (x, e, { W }) => W(async () => { const op = warrantyProvisionOp(todayISO()); if (!op) return; try { await commitBatch([op], 'Provisi garansi'); toast('Provisi garansi disesuaikan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
);
document.addEventListener('change', async e => {
  const el = e.target.closest?.('[data-wty],[data-ro-lt]'); if (!el) return;
  const it = getItem(el.dataset.wty || el.dataset.roLt); if (!it) return;
  const patch = el.dataset.wty ? { warrantyMonths: Math.max(0, Math.round(num(el.value))) } : { leadTime: Math.max(1, Math.round(num(el.value))) };
  try { await putRecord('items', { ...it, ...patch }); toast('Disimpan'); if (el.dataset.roLt) refresh(); } catch (err) { toast(errMsg(err), 'err'); }
});
document.addEventListener('submit', e => {
  const f = e.target.closest?.('[data-ro-f],[data-sn-f]'); if (!f) return; e.preventDefault();
  if (f.matches('[data-sn-f]')) setQuery({ sn: f.sn.value.trim() }); else setQuery({ sl: f.sl.value, lb: f.lb.value, rv: f.rv.value });
});
{ const prev = typeof extraTodos === 'function' ? extraTodos : () => [];
  extraTodos = function () {
    const items = prev(), T = todayISO(), old = (DB.rmas || []).filter(r => ['open', 'received'].includes(r.status) && daysBetween(r.date, T) > 14);
    if (old.length) items.push(`${icon('box', 16)} <span><b>${old.length} klaim garansi</b> terbuka lebih dari 14 hari</span><a class="btn sm" href="#/rma">Lihat</a>`);
    return items;
  };
}
INV_TABS.splice(INV_TABS.findIndex(t => t[0] === '#/production') + 1, 0, ['#/mfg', 'Manufaktur'], ['#/inv-analysis', 'Analisis stok']);
SALES_TABS.splice(SALES_TABS.findIndex(t => t[0] === '#/deliveries') + 1, 0, ['#/rma', 'RMA &amp; garansi']);
