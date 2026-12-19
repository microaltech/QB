/* =========================================================
   Batch CI — Penggilingan padi (RMU) & sistem resi gudang (SRG)
   1. Penggilingan padi: pembelian gabah dari petani dengan refraksi kadar air & hampa/kotoran terhadap standar
      (berat bersih = bruto × (100 − KA)/(100 − KA standar) × (1 − kelebihan hampa)), tagihan pemasok ke persediaan gabah
      dengan HPP rata-rata; proses giling: gabah keluar, beras (produk utama) + dedak/menir/sekam (produk sampingan)
      masuk, biaya konversi (listrik, upah, BBM) dikapitalisasi, produk sampingan dinilai pada harga jual (NRV) dan sisa
      biaya bersama menjadi HPP beras; rendemen, susut proses, HPP per kg; jasa giling (maklon) untuk petani
   2. Sistem resi gudang (pengelola gudang): penerimaan komoditas titipan dengan nomor resi, biaya bongkar masuk,
      sewa simpan per kg per bulan (bulan berjalan dihitung penuh) ditagih bulanan, resi dijaminkan ke bank/lembaga
      keuangan (plafon % nilai, hak jaminan dicatat), pembebasan jaminan, pengeluaran sebagian/seluruh barang dengan
      pelunasan sewa simpan & biaya bongkar keluar; komoditas titipan bukan aset pengelola gudang
   ========================================================= */
Object.assign(IND_MODS, {
  rmu: ['Penggilingan padi (RMU)', 'Pembelian gabah dengan refraksi kadar air & hampa, proses giling dengan produk sampingan, rendemen, susut, HPP beras per kg, jasa giling (maklon).', '#/ricemill'],
  srg: ['Sistem resi gudang', 'Penerimaan komoditas titipan dengan resi, sewa simpan bulanan, resi sebagai jaminan pinjaman, pengeluaran barang dengan pelunasan sewa.', '#/srg'],
});
Object.assign(IND_ACCTS, {
  rmu: [['4-4055', 'Pendapatan Jasa Giling (Maklon)', 'income', 'rm_maklon'], ['5-5052', 'Biaya Konversi Penggilingan', 'cogs', 'rm_conv']],
  srg: [['4-4056', 'Pendapatan Sewa Simpan Gudang SRG', 'income', 'srg_rev'], ['4-4057', 'Pendapatan Bongkar Muat Gudang', 'income', 'srg_handling']],
});
const rmuA = k => sysAcct(k)?.id || '';
const rmuJ = (date, memo, lines, extra, alloc) => ({ id: uid(), number: alloc('journal'), date, memo, created: new Date().toISOString(), ...extra, lines: lines.map(l => ({ ...l, debit: round2(l.debit || 0), credit: round2(l.credit || 0) })).filter(l => l.debit || l.credit) });

/* ---------- Penggilingan padi ---------- */
const RMU_DEF = { stdKa: 14, stdHampa: 3, maklonFee: 150 };
const rmuCfg = () => ({ ...RMU_DEF, ...(DB.company.ricemill || {}) });
/* Berat bersih setelah refraksi: kadar air di atas standar dan hampa/kotoran di atas standar */
function rmuNet(gross, ka, hampa, cfg = rmuCfg()) {
  const g = num(gross), k = num(ka), h = num(hampa);
  const fa = k > num(cfg.stdKa) ? (100 - k) / (100 - num(cfg.stdKa)) : 1, fh = 1 - Math.max(0, h - num(cfg.stdHampa)) / 100;
  return Math.round(g * fa * fh);
}
function rmuBuyOps(d, { date }, alloc = numberAllocator(), cfg = rmuCfg()) {
  const g = num(d.gross), k = num(d.ka), h = num(d.hampa), p = round2(num(d.price));
  if (!d.vendorId || !d.itemId || !(g > 0) || !(p > 0)) throw new Error('Isi petani/pemasok, barang gabah, berat bruto, dan harga per kg');
  if (k < 0 || k >= 100 || h < 0 || h >= 100) throw new Error('Kadar air dan hampa 0–99%');
  const net = rmuNet(g, k, h, cfg); if (!(net > 0)) throw new Error('Berat bersih setelah refraksi nol');
  const it = getItem(d.itemId), bill = { id: uid(), number: alloc('bill'), date, dueDate: date, vendorId: d.vendorId, refNo: '', taxRate: 0, currency: HOME_CUR, fxRate: 1, memo: `Gabah ${partyName('vendors', d.vendorId)} — bruto ${_nf.format(g)} kg, KA ${k}%, hampa ${h}%`, created: new Date().toISOString(),
    rmuBuy: { gross: g, ka: k, hampa: h, net, price: p }, lines: [{ itemId: d.itemId, desc: `${it.name} — bersih ${_nf.format(net)} kg (refraksi ${_nf.format(g - net)} kg)`, qty: net, rate: p, taxable: false }] };
  const on = Math.max(0, qtyOnHand(it)), avg = round2((on * num(it.cost) + net * p) / (on + net));
  return [{ coll: 'bills', data: bill }, { coll: 'items', data: { ...it, cost: avg } }];
}
/* Proses giling: produk sampingan dinilai harga jual per kg, sisa biaya bersama (gabah + konversi) ke produk utama */
function rmuRunOps(d, { date, bank = '', warehouseId = defaultWh()?.id }, alloc = numberAllocator()) {
  const qIn = num(d.qtyIn), conv = round2(num(d.conv)), gab = getItem(d.gabahItemId), main = getItem(d.mainItemId);
  if (!gab || !main || !(qIn > 0)) throw new Error('Isi gabah yang digiling, jumlahnya, dan produk utama (beras)');
  const mainQ = num(d.mainQty); if (!(mainQ > 0)) throw new Error('Isi hasil beras');
  if (conv > 0 && !bank) throw new Error('Pilih akun kas untuk biaya konversi');
  const on = qtyOnHand(gab); if (qIn > on) throw new Error(`Stok ${gab.name} hanya ${_nf.format(on)} kg`);
  const by = (d.byproducts || []).filter(b => b.itemId && num(b.qty) > 0).map(b => { const it = getItem(b.itemId); return { itemId: b.itemId, qty: num(b.qty), price: round2(num(b.price || it?.price)) }; });
  if (by.some(b => b.itemId === d.mainItemId || b.itemId === d.gabahItemId)) throw new Error('Produk sampingan tidak boleh sama dengan beras/gabah');
  const outQ = mainQ + sum(by, b => b.qty), susut = round2(qIn - outQ); if (susut < 0) throw new Error(`Hasil ${_nf.format(outQ)} kg melebihi gabah ${_nf.format(qIn)} kg`);
  const inCost = round2(qIn * num(gab.cost)), byVal = round2(sum(by, b => b.qty * b.price)), mainVal = round2(inCost + conv - byVal);
  if (!(mainVal > 0)) throw new Error('Nilai produk sampingan melebihi biaya bersama — turunkan harga produk sampingan');
  const mainCost = round2(mainVal / mainQ), n = DB.rmRuns.filter(r => r.date.slice(0, 7) === date.slice(0, 7)).length + 1;
  const run = { id: uid(), number: `GIL-${date.slice(2, 7).replace('-', '')}-${String(n).padStart(3, '0')}`, date, gabahItemId: d.gabahItemId, qtyIn: qIn, mainItemId: d.mainItemId, mainQty: mainQ, byproducts: by, conv, inCost, mainCost, susut, rendemen: round2(mainQ / qIn * 100), susutPct: round2(susut / qIn * 100), memo: d.memo || '' }, ops = [];
  if (conv > 0) { const j = rmuJ(date, `Biaya konversi giling ${run.number}`, [{ acct: rmuA('rm_conv'), debit: conv }, { acct: bank, credit: conv }], { rmRunId: run.id }, alloc); run.convJournalId = j.id; ops.push({ coll: 'journals', data: j }); }
  const adj = { id: uid(), number: alloc('stockAdjustment'), date, warehouseId, acct: rmuA('rm_conv'), memo: `Giling ${run.number}: ${_nf.format(qIn)} kg gabah → ${_nf.format(mainQ)} kg beras (rendemen ${_nf.format(run.rendemen)}%)`, rmRunId: run.id, created: new Date().toISOString(),
    lines: [{ itemId: gab.id, counted: '', diff: -qIn, cost: num(gab.cost) }, { itemId: main.id, counted: '', diff: mainQ, cost: mainCost }, ...by.map(b => ({ itemId: b.itemId, counted: '', diff: b.qty, cost: b.price }))] };
  run.adjId = adj.id; ops.push({ coll: 'stockAdjustments', data: adj });
  const avgIn = (it, q, c) => { const o = Math.max(0, qtyOnHand(it)); return round2((o * num(it.cost) + q * c) / (o + q)); };
  ops.push({ coll: 'items', data: { ...main, cost: avgIn(main, mainQ, mainCost) } });
  for (const b of by) { const it = getItem(b.itemId); ops.push({ coll: 'items', data: { ...it, cost: avgIn(it, b.qty, b.price) } }); }
  return [...ops, { coll: 'rmRuns', data: run }];
}
function rmuMaklonOps(d, { date, taxRate = 0 }, alloc = numberAllocator(), cfg = rmuCfg()) {
  const kg = num(d.kg), fee = round2(num(d.fee || cfg.maklonFee)); if (!d.customerId || !(kg > 0) || !(fee > 0)) throw new Error('Isi petani, berat gabah, dan tarif giling per kg');
  return [{ coll: 'invoices', data: ind3Inv(d.customerId, date, [{ itemId: '', desc: `Jasa giling ${_nf.format(kg)} kg gabah × ${money(fee)}${d.memo ? ' — ' + d.memo : ''}`, qty: kg, rate: fee, taxable: taxRate > 0, incAcct: rmuA('rm_maklon') }], { taxRate, rmMaklon: { kg, fee } }, alloc) }];
}
function rmuStats(month = todayISO().slice(0, 7)) {
  const B = DB.bills.filter(b => b.rmuBuy && b.date.slice(0, 7) === month), R = DB.rmRuns.filter(r => r.date.slice(0, 7) === month), M = DB.invoices.filter(i => i.rmMaklon && i.date.slice(0, 7) === month);
  const gross = sum(B, b => b.rmuBuy.gross), net = sum(B, b => b.rmuBuy.net), qIn = sum(R, r => r.qtyIn), mainQ = sum(R, r => r.mainQty);
  return { buys: B.length, gross, net, refPct: gross ? round2((gross - net) / gross * 100) : 0, avgPrice: net ? round2(sum(B, b => b.rmuBuy.net * b.rmuBuy.price) / net) : 0, runs: R.length, qIn, mainQ, rendemen: qIn ? round2(mainQ / qIn * 100) : 0, susutPct: qIn ? round2(sum(R, r => r.susut) / qIn * 100) : 0, hpp: mainQ ? round2(sum(R, r => r.mainCost * r.mainQty) / mainQ) : 0, maklonKg: sum(M, i => i.rmMaklon.kg) };
}

/* ---------- Sistem resi gudang ---------- */
const SRG_DEF = { feeKgMonth: 25, handlingIn: 20, handlingOut: 20, ltvPct: 70, capacity: 1500000 };
const srgCfg = () => ({ ...SRG_DEF, ...(DB.company.srg || {}) });
const srgMonths = (from, to) => { const out = []; let m = from.slice(0, 7); while (m <= to.slice(0, 7)) { out.push(m); m = addMonths(m + '-01', 1).slice(0, 7); } return out; };
function srgDepositOps(d, { date, taxRate = 0 }, alloc = numberAllocator(), cfg = srgCfg()) {
  const q = num(d.qty), v = round2(num(d.price)); if (!d.depositorId || !d.commodity || !(q > 0) || !(v > 0)) throw new Error('Isi penyimpan, komoditas, berat, dan harga acuan per kg');
  const stored = sum(DB.srgReceipts.filter(r => r.status === 'stored'), r => r.qty); if (stored + q > num(cfg.capacity)) throw new Error(`Kapasitas gudang ${_nf.format(cfg.capacity)} kg — sisa ${_nf.format(num(cfg.capacity) - stored)} kg`);
  const r = { id: uid(), number: `RG-${date.slice(2, 7).replace('-', '')}-${String(DB.srgReceipts.filter(x => x.date.slice(0, 7) === date.slice(0, 7)).length + 1).padStart(4, '0')}`, date, status: 'stored', depositorId: d.depositorId, commodity: d.commodity, grade: d.grade || '', qty: q, qtyIn: q, price: v, feeRate: num(d.feeRate || cfg.feeKgMonth), billed: [], lien: null, outs: [] }, ops = [];
  const h = round2(q * num(cfg.handlingIn)); if (h > 0) { const inv = ind3Inv(d.depositorId, date, [{ itemId: '', desc: `Bongkar masuk ${r.commodity} ${_nf.format(q)} kg — resi ${r.number}`, qty: q, rate: num(cfg.handlingIn), taxable: taxRate > 0, incAcct: rmuA('srg_handling') }], { taxRate, srgReceiptId: r.id }, alloc); r.inInvoiceId = inv.id; ops.push({ coll: 'invoices', data: inv }); }
  return [...ops, { coll: 'srgReceipts', data: r }];
}
/* Sewa simpan: per bulan atau bagiannya, atas berat tersimpan; bulan yang sudah ditagih tidak ditagih lagi */
function srgFeeLines(r, upto) { return srgMonths(r.date, upto).filter(m => !r.billed.includes(m)).map(m => ({ month: m, amt: round2(r.qty * r.feeRate) })); }
function srgFeeOps(month, { date, taxRate = 0 }, alloc = numberAllocator()) {
  const ops = []; for (const r of DB.srgReceipts.filter(r => r.status === 'stored' && r.date.slice(0, 7) <= month)) {
    const L = srgFeeLines(r, month + '-01'); if (!L.length) continue;
    ops.push({ coll: 'invoices', data: ind3Inv(r.depositorId, date, L.map(l => ({ itemId: '', desc: `Sewa simpan ${periodName(l.month)} — resi ${r.number} ${r.commodity} ${_nf.format(r.qty)} kg × ${money(r.feeRate)}`, qty: 1, rate: l.amt, taxable: taxRate > 0, incAcct: rmuA('srg_rev') })), { taxRate, srgReceiptId: r.id }, alloc) });
    ops.push({ coll: 'srgReceipts', data: { ...r, billed: [...r.billed, ...L.map(l => l.month)] } });
  }
  if (!ops.length) throw new Error(`Tidak ada sewa simpan yang perlu ditagih untuk ${periodName(month)}`);
  return ops;
}
function srgPledgeOps(r, { date, lender, amount }, cfg = srgCfg()) {
  if (r.status !== 'stored') throw new Error('Resi sudah tidak aktif'); if (r.lien) throw new Error(`Resi sudah dijaminkan ke ${r.lien.lender}`);
  const a = round2(num(amount)), max = Math.floor(r.qty * r.price * num(cfg.ltvPct) / 100); if (!lender || !(a > 0)) throw new Error('Isi penerima jaminan dan nilai pinjaman');
  if (a > max) throw new Error(`Pinjaman maksimal ${cfg.ltvPct}% nilai barang = ${money(max)}`);
  return [{ coll: 'srgReceipts', data: { ...r, lien: { lender, amount: a, date } } }];
}
function srgReleaseOps(r, { date }) { if (!r.lien) throw new Error('Resi tidak sedang dijaminkan'); return [{ coll: 'srgReceipts', data: { ...r, lien: null, liens: [...(r.liens || []), { ...r.lien, released: date }] } }]; }
/* Pengeluaran barang: sewa simpan sampai bulan pengeluaran dilunasi dalam faktur yang sama + bongkar keluar */
function srgWithdrawOps(r, { date, qty, taxRate = 0 }, alloc = numberAllocator(), cfg = srgCfg()) {
  if (r.status !== 'stored') throw new Error('Barang sudah dikeluarkan seluruhnya');
  if (r.lien) throw new Error(`Resi dijaminkan ke ${r.lien.lender} — bebaskan jaminan terlebih dahulu`);
  const q = num(qty || r.qty); if (!(q > 0) || q > r.qty) throw new Error(`Berat keluar 1–${_nf.format(r.qty)} kg`);
  if (date < r.date) throw new Error('Tanggal keluar sebelum tanggal masuk');
  const L = srgFeeLines(r, date), lines = L.map(l => ({ itemId: '', desc: `Sewa simpan ${periodName(l.month)} — resi ${r.number} ${_nf.format(r.qty)} kg × ${money(r.feeRate)}`, qty: 1, rate: l.amt, taxable: taxRate > 0, incAcct: rmuA('srg_rev') }));
  if (num(cfg.handlingOut) > 0) lines.push({ itemId: '', desc: `Bongkar keluar ${r.commodity} ${_nf.format(q)} kg — resi ${r.number}`, qty: q, rate: num(cfg.handlingOut), taxable: taxRate > 0, incAcct: rmuA('srg_handling') });
  const ops = [], left = round2(r.qty - q); let inv = null;
  if (lines.length) { inv = ind3Inv(r.depositorId, date, lines, { taxRate, srgReceiptId: r.id }, alloc); ops.push({ coll: 'invoices', data: inv }); }
  return [...ops, { coll: 'srgReceipts', data: { ...r, qty: left, status: left > 0 ? 'stored' : 'out', billed: [...r.billed, ...L.map(l => l.month)], outs: [...r.outs, { date, qty: q, invoiceId: inv?.id || '' }] } }];
}
function srgStats(asOf = todayISO(), cfg = srgCfg()) {
  const S = DB.srgReceipts.filter(r => r.status === 'stored'), kg = sum(S, r => r.qty), byC = {};
  for (const r of S) byC[r.commodity] = round2((byC[r.commodity] || 0) + r.qty);
  const I = DB.invoices.filter(i => i.srgReceiptId);
  return { receipts: S.length, kg, util: num(cfg.capacity) ? round2(kg / num(cfg.capacity) * 100) : 0, value: round2(sum(S, r => r.qty * r.price)), pledged: S.filter(r => r.lien).length, loans: round2(sum(S.filter(r => r.lien), r => r.lien.amount)), byC, ar: round2(sum(I, invoiceBalance)), rev: round2(sum(I.filter(i => i.date.slice(0, 7) === asOf.slice(0, 7)), i => salesTotals(i).total - salesTotals(i).tax)) };
}

/* ---------- Halaman ---------- */
function pageRicemill() {
  const head = pageHead('Penggilingan Padi', '', 'Pembelian gabah dengan refraksi kadar air & hampa, proses giling dengan produk sampingan, rendemen, susut, HPP beras per kg, dan jasa giling (maklon).') + indTabs('#/ricemill');
  if (!indOn('rmu')) return head + indGate('rmu');
  const w = can('write'), mo = todayISO().slice(0, 7), K = rmuStats(mo), c = rmuCfg(), R = DB.rmRuns.slice().sort((a, b) => b.number.localeCompare(a.number)).slice(0, 30), B = DB.bills.filter(b => b.rmuBuy).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 20);
  return head + `<div class="filters">${w ? `<button class="btn primary" data-rmu-buy>${icon('plus', 16)} Beli gabah</button><button class="btn" data-rmu-run>Proses giling</button><button class="btn" data-rmu-maklon>Jasa giling (maklon)</button>` : ''}${can('admin') ? `<button class="btn" data-rmu-cfg>${icon('gear', 16)} Pengaturan</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Gabah dibeli ${periodName(mo)}</span><b>${_nf.format(K.net)} kg</b><small>bruto ${_nf.format(K.gross)} kg · refraksi ${_nf.format(K.refPct)}%</small></div><div class="kpi"><span>Harga rata-rata</span><b>${money(K.avgPrice)}/kg</b></div><div class="kpi"><span>Rendemen</span><b>${_nf.format(K.rendemen)}%</b><small>${K.runs} proses · ${_nf.format(K.qIn)} kg gabah</small></div><div class="kpi ${K.susutPct > 3 ? 'warn' : ''}"><span>Susut proses</span><b>${_nf.format(K.susutPct)}%</b></div><div class="kpi"><span>HPP beras</span><b>${money(K.hpp)}/kg</b><small>maklon ${_nf.format(K.maklonKg)} kg</small></div></div>` +
    `<h3>Proses giling</h3>` + dataTable([{ h: 'Proses', f: r => `<b>${esc(r.number)}</b><div class="muted small">${fmtDate(r.date)}</div>` }, { h: 'Gabah', cls: 'num', f: r => `${_nf.format(r.qtyIn)} kg<div class="muted small">${money(r.inCost)}</div>` }, { h: 'Beras', cls: 'num', f: r => `${_nf.format(r.mainQty)} kg<div class="muted small">rendemen ${_nf.format(r.rendemen)}%</div>` },
      { h: 'Produk sampingan', f: r => r.byproducts.map(b => `${esc(getItem(b.itemId)?.name || '')} ${_nf.format(b.qty)} kg`).join(', ') }, { h: 'Susut', cls: 'num', f: r => `${_nf.format(r.susut)} kg<div class="muted small">${_nf.format(r.susutPct)}%</div>` }, { h: 'Konversi', cls: 'num', f: r => money(r.conv) }, { h: 'HPP beras/kg', cls: 'num', f: r => `<b>${money(r.mainCost)}</b>` }], R, { empty: 'Belum ada proses giling.' }) +
    `<h3>Pembelian gabah</h3>` + dataTable([{ h: 'Tagihan', f: b => `<b>${esc(b.number)}</b> ${esc(partyName('vendors', b.vendorId))}<div class="muted small">${fmtDate(b.date)}</div>` }, { h: 'Bruto', cls: 'num', f: b => `${_nf.format(b.rmuBuy.gross)} kg` }, { h: 'KA / hampa', f: b => `${b.rmuBuy.ka}% / ${b.rmuBuy.hampa}%` }, { h: 'Bersih', cls: 'num', f: b => `<b>${_nf.format(b.rmuBuy.net)} kg</b>` }, { h: 'Harga', cls: 'num', f: b => money(b.rmuBuy.price) }, { h: 'Nilai', cls: 'num', f: b => money(b.rmuBuy.net * b.rmuBuy.price) }], B, { empty: 'Belum ada pembelian gabah.' }) +
    `<p class="muted small">Standar kadar air ${_nf.format(c.stdKa)}% dan hampa/kotoran ${_nf.format(c.stdHampa)}%; kelebihannya dipotong dari berat bayar. Gabah dan beras medium/premium tidak dikenai PPN (barang kebutuhan pokok). Produk sampingan dinilai pada harga jualnya; sisa biaya gabah dan biaya konversi menjadi HPP beras, sehingga susut proses ikut terserap ke HPP.</p>`;
}
function pageSrg() {
  const head = pageHead('Sistem Resi Gudang', '', 'Pengelola gudang SRG: penerimaan komoditas titipan dengan nomor resi, sewa simpan bulanan, resi sebagai jaminan pinjaman, dan pengeluaran barang dengan pelunasan sewa simpan.') + indTabs('#/srg');
  if (!indOn('srg')) return head + indGate('srg');
  const w = can('write'), K = srgStats(), c = srgCfg(), R = DB.srgReceipts.slice().sort((a, b) => b.number.localeCompare(a.number)).slice(0, 50);
  return head + `<div class="filters">${w ? `<button class="btn primary" data-srg-in>${icon('plus', 16)} Terima barang</button><button class="btn" data-srg-fee>Tagih sewa simpan</button>` : ''}${can('admin') ? `<button class="btn" data-srg-cfg>${icon('gear', 16)} Pengaturan</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Resi aktif</span><b>${K.receipts}</b><small>${Object.entries(K.byC).map(([k, v]) => `${esc(k)} ${_nf.format(v)} kg`).join(' · ')}</small></div><div class="kpi ${K.util > 90 ? 'warn' : ''}"><span>Terisi</span><b>${_nf.format(K.util)}%</b><small>${_nf.format(K.kg)} dari ${_nf.format(c.capacity)} kg</small></div><div class="kpi"><span>Nilai barang titipan</span><b>${money(K.value)}</b></div><div class="kpi"><span>Resi dijaminkan</span><b>${K.pledged}</b><small>pinjaman ${money(K.loans)}</small></div><div class="kpi"><span>Piutang sewa</span><b>${money(K.ar)}</b><small>pendapatan bulan ini ${money(K.rev)}</small></div></div>` +
    dataTable([{ h: 'Resi', f: r => `<b>${esc(r.number)}</b> ${esc(partyName('customers', r.depositorId))}<div class="muted small">${fmtDate(r.date)}</div>` }, { h: 'Komoditas', f: r => `${esc(r.commodity)}${r.grade ? ` <span class="muted small">${esc(r.grade)}</span>` : ''}` }, { h: 'Berat', cls: 'num', f: r => `${_nf.format(r.qty)} kg${r.qty !== r.qtyIn ? `<div class="muted small">masuk ${_nf.format(r.qtyIn)} kg</div>` : ''}` },
      { h: 'Nilai', cls: 'num', f: r => money(r.qty * r.price) }, { h: 'Sewa ditagih s.d.', f: r => r.billed.length ? periodName(r.billed.slice().sort().pop()) : '—' },
      { h: 'Status', f: r => r.status === 'out' ? '<span class="pill">Keluar</span>' : r.lien ? `<span class="pill st-partial">Dijaminkan</span><div class="muted small">${esc(r.lien.lender)} ${money(r.lien.amount)}</div>` : '<span class="pill st-paid">Tersimpan</span>' },
      { h: '', cls: 'right', f: r => !w || r.status !== 'stored' ? '' : r.lien ? `<button class="btn sm" data-srg-rel="${r.id}">Bebaskan jaminan</button>` : `<button class="btn sm" data-srg-pledge="${r.id}">Jaminkan</button><button class="btn sm primary" data-srg-out="${r.id}">Keluarkan</button>` }], R, { empty: 'Belum ada resi.' }) +
    `<p class="muted small">Sewa simpan ${money(c.feeKgMonth)}/kg/bulan (bulan berjalan dihitung penuh), bongkar masuk ${money(c.handlingIn)}/kg, bongkar keluar ${money(c.handlingOut)}/kg. Resi dapat dijaminkan hingga ${_nf.format(c.ltvPct)}% nilai barang; barang tidak dapat dikeluarkan selama hak jaminan belum dibebaskan. Komoditas titipan milik penyimpan dan tidak dicatat sebagai persediaan pengelola gudang.</p>`;
}

const rmuBanks = () => DB.accounts.filter(a => a.type === 'bank' && a.active !== false);
const rmuModal = (title, body, run) => { const m = openModal({ title, body: `<form data-cif class="grid g3" onsubmit="return false">${body}</form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  $('[data-ok]', m.el).onclick = async () => { const f = $('[data-cif]', m.el); try { const [ops, label, msg, date] = run(f); if (date && !await closeGuard([date])) return; if (ops.length) await commitBatch(ops, label); m.close(); toast(msg); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }; return m; };
const rmuDate = (n = 'date', l = 'Tanggal', v = todayISO()) => field(l, `<input class="input" type="date" name="${n}" value="${v}">`);
const rmuBank = () => field('Akun kas / bank', `<select class="input" name="bank">${options(rmuBanks(), rmuBanks()[0]?.id, { label: acctLabel })}</select>`);
const rmuNum = (label, name, val = '', step = 'any') => field(label, `<input class="input num" type="number" step="${step}" name="${name}" value="${val}">`);
const rmuItem = (name, label, blank = 'Pilih') => field(label, `<select class="input" name="${name}">${options(DB.items.filter(i => i.type === 'inventory' && i.active !== false), '', { blank })}</select>`);
const rmuCust = (name, label) => field(label, `<select class="input" name="${name}">${options(DB.customers.filter(c => c.active !== false), '', { blank: 'Pilih' })}</select>`);
CLICK_EXT.push(
  ['[data-rmu-buy]', (x, e, { W }) => W(() => { const c = rmuCfg(); rmuModal('Pembelian gabah', `${rmuDate()}${field('Petani / pemasok *', `<select class="input" name="vendorId">${options(DB.vendors.filter(v => v.active !== false), '', { blank: 'Pilih' })}</select>`)}${rmuItem('itemId', 'Barang gabah *')}${rmuNum('Berat bruto (kg) *', 'gross')}${rmuNum(`Kadar air (%) — standar ${c.stdKa}`, 'ka', c.stdKa)}${rmuNum(`Hampa/kotoran (%) — standar ${c.stdHampa}`, 'hampa', c.stdHampa)}${rmuNum('Harga per kg bersih *', 'price')}`,
    f => [rmuBuyOps({ vendorId: f.vendorId.value, itemId: f.itemId.value, gross: f.gross.value, ka: f.ka.value, hampa: f.hampa.value, price: f.price.value }, { date: f.date.value }), 'Pembelian gabah', `Gabah dibeli — berat bersih ${_nf.format(rmuNet(f.gross.value, f.ka.value, f.hampa.value))} kg`, f.date.value]); })],
  ['[data-rmu-run]', (x, e, { W }) => W(() => rmuModal('Proses giling', `${rmuDate()}${rmuItem('gab', 'Gabah *')}${rmuNum('Gabah digiling (kg) *', 'qtyIn')}${rmuItem('main', 'Produk utama (beras) *')}${rmuNum('Hasil beras (kg) *', 'mainQty')}${rmuNum('Biaya konversi (listrik, upah, BBM)', 'conv')}
      ${[1, 2, 3].map(i => `${rmuItem('b' + i, `Produk sampingan ${i}`, '— tanpa —')}${rmuNum('Berat (kg)', 'bq' + i)}${rmuNum('Harga jual per kg', 'bp' + i)}`).join('')}${rmuBank()}`,
    f => [rmuRunOps({ gabahItemId: f.gab.value, qtyIn: f.qtyIn.value, mainItemId: f.main.value, mainQty: f.mainQty.value, conv: f.conv.value, byproducts: [1, 2, 3].map(i => ({ itemId: f['b' + i].value, qty: f['bq' + i].value, price: f['bp' + i].value })) }, { date: f.date.value, bank: f.bank.value }), 'Proses giling', 'Proses giling dicatat', f.date.value]))],
  ['[data-rmu-maklon]', (x, e, { W }) => W(() => rmuModal('Jasa giling (maklon)', `${rmuDate()}${rmuCust('customerId', 'Petani *')}${rmuNum('Berat gabah (kg) *', 'kg')}${rmuNum('Tarif per kg', 'fee', rmuCfg().maklonFee)}${rmuNum('PPN (%)', 'tax', 0)}${field('Keterangan', '<input class="input" name="memo">')}`,
    f => [rmuMaklonOps({ customerId: f.customerId.value, kg: f.kg.value, fee: f.fee.value, memo: f.memo.value.trim() }, { date: f.date.value, taxRate: num(f.tax.value) }), 'Jasa giling', 'Faktur jasa giling dibuat', f.date.value]))],
  ['[data-rmu-cfg]', (x, e, { A }) => A(() => { const c = rmuCfg(); rmuModal('Pengaturan penggilingan', `${rmuNum('Standar kadar air (%)', 'ka', c.stdKa)}${rmuNum('Standar hampa/kotoran (%)', 'h', c.stdHampa)}${rmuNum('Tarif maklon per kg', 'fee', c.maklonFee)}`,
    f => { saveCompany({ ...DB.company, ricemill: { stdKa: num(f.ka.value), stdHampa: num(f.h.value), maklonFee: num(f.fee.value) } }).then(refresh); return [[], '', 'Disimpan']; }); })],
  ['[data-srg-in]', (x, e, { W }) => W(() => { const c = srgCfg(); rmuModal('Terima barang (resi gudang)', `${rmuDate()}${rmuCust('depositorId', 'Penyimpan *')}${field('Komoditas *', '<input class="input" name="commodity" list="srg-comm" placeholder="Gabah"><datalist id="srg-comm"><option>Gabah</option><option>Beras</option><option>Jagung</option><option>Kopi</option><option>Kakao</option><option>Lada</option><option>Rumput laut</option><option>Garam</option></datalist>')}${field('Mutu / kelas', '<input class="input" name="grade">')}${rmuNum('Berat (kg) *', 'qty')}${rmuNum('Harga acuan per kg *', 'price')}${rmuNum('Sewa simpan per kg/bulan', 'fee', c.feeKgMonth)}${rmuNum('PPN (%)', 'tax', 0)}`,
    f => [srgDepositOps({ depositorId: f.depositorId.value, commodity: f.commodity.value.trim(), grade: f.grade.value.trim(), qty: f.qty.value, price: f.price.value, feeRate: f.fee.value }, { date: f.date.value, taxRate: num(f.tax.value) }), 'Resi gudang', 'Resi gudang diterbitkan', f.date.value]); })],
  ['[data-srg-fee]', (x, e, { W }) => W(() => rmuModal('Tagih sewa simpan', `${field('Bulan', `<input class="input" type="month" name="month" value="${todayISO().slice(0, 7)}">`)}${rmuNum('PPN (%)', 'tax', 0)}`, f => { const d = monthEnd(f.month.value + '-01'); return [srgFeeOps(f.month.value, { date: d, taxRate: num(f.tax.value) }), 'Sewa simpan', 'Sewa simpan ditagih', d]; }))],
  ['[data-srg-pledge]', (x, e, { W }) => W(() => { const r = byId('srgReceipts', x.dataset.srgPledge); rmuModal(`Jaminkan resi ${r.number}`, `${rmuDate()}${field('Penerima jaminan (bank/LKBB) *', '<input class="input" name="lender">', 'span2')}${rmuNum(`Nilai pinjaman (maks. ${money(Math.floor(r.qty * r.price * srgCfg().ltvPct / 100))})`, 'amount')}`,
    f => [srgPledgeOps(r, { date: f.date.value, lender: f.lender.value.trim(), amount: f.amount.value }), 'Resi gudang', 'Hak jaminan dicatat']); })],
  ['[data-srg-rel]', (x, e, { W }) => W(() => { const r = byId('srgReceipts', x.dataset.srgRel); rmuModal(`Bebaskan jaminan ${r.number}`, `${rmuDate()}<p class="small span3">Jaminan ke ${esc(r.lien.lender)} senilai ${money(r.lien.amount)} dibebaskan.</p>`, f => [srgReleaseOps(r, { date: f.date.value }), 'Resi gudang', 'Jaminan dibebaskan']); })],
  ['[data-srg-out]', (x, e, { W }) => W(() => { const r = byId('srgReceipts', x.dataset.srgOut); rmuModal(`Keluarkan barang — ${r.number}`, `${rmuDate()}${rmuNum(`Berat keluar (maks. ${_nf.format(r.qty)} kg)`, 'qty', r.qty)}${rmuNum('PPN (%)', 'tax', 0)}`,
    f => [srgWithdrawOps(r, { date: f.date.value, qty: f.qty.value, taxRate: num(f.tax.value) }), 'Resi gudang', 'Barang dikeluarkan', f.date.value]); })],
  ['[data-srg-cfg]', (x, e, { A }) => A(() => { const c = srgCfg(); rmuModal('Pengaturan resi gudang', `${rmuNum('Sewa simpan per kg/bulan', 'fee', c.feeKgMonth)}${rmuNum('Bongkar masuk per kg', 'hin', c.handlingIn)}${rmuNum('Bongkar keluar per kg', 'hout', c.handlingOut)}${rmuNum('Plafon pinjaman (% nilai)', 'ltv', c.ltvPct)}${rmuNum('Kapasitas gudang (kg)', 'cap', c.capacity)}`,
    f => { saveCompany({ ...DB.company, srg: { feeKgMonth: num(f.fee.value), handlingIn: num(f.hin.value), handlingOut: num(f.hout.value), ltvPct: num(f.ltv.value), capacity: num(f.cap.value) } }).then(refresh); return [[], '', 'Disimpan']; }); })],
);
