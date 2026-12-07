'use strict';
/* Uji Batch AA: biaya standar & selisih, jadwal kapasitas, analisis persediaan, RMA/garansi */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { makeContext } = require('../server/reportvm');

function ctx() {
  const c = makeContext();
  vm.runInContext(`DB = normalizeDB(buildDemoData()); ensureSysAccounts(DB); _ledger = null; _stock = null;
    var apply = ops => { for (const o of ops) { const L = DB[o.coll], i = L.findIndex(x => x.id === o.data.id); if (i >= 0) L[i] = o.data; else L.push(o.data); } _ledger = null; _stock = null; };
    var mkItem = (id, name, extra) => { const it = { id, name, type: 'inventory', active: true, cost: 0, price: 0, qtyStart: 0, ...extra }; DB.items.push(it); return it; }; 0`, c);
  return code => JSON.parse(JSON.stringify(vm.runInContext(code, c)) ?? 'null');
}

test('biaya standar: BOM + routing, selisih harga/kuantitas/tarif/efisiensi menjumlah ke total', () => {
  const run = ctx();
  const r = run(`(() => {
    DB.workCenters.push({ id: 'w1', name: 'Potong', hoursPerDay: 8, daysPerWeek: 5, eff: 100, machines: 1, labRate: 50000, ovhRate: 20000 }, { id: 'w2', name: 'Rakit', hoursPerDay: 8, daysPerWeek: 5, eff: 100, machines: 1, labRate: 40000, ovhRate: 10000 });
    const kayu = mkItem('kayu', 'Kayu', { cost: 11000, stdPrice: 10000, qtyStart: 500 }), paku = mkItem('paku', 'Paku', { cost: 100, stdPrice: 100, qtyStart: 5000 });
    const meja = mkItem('meja', 'Meja', { cost: 0, bom: [{ itemId: 'kayu', qty: 4 }, { itemId: 'paku', qty: 20 }], routing: [{ wcId: 'w1', setup: 2, run: 0.5 }, { wcId: 'w2', setup: 0, run: 1 }], stdLot: 10 });
    const std = stdCostOf(meja);
    const o = { id: 'mo1', number: 'MO-1001', itemId: 'meja', qty: 10, start: '2026-03-02', due: '2026-03-03', status: 'released', warehouseId: defaultWh() };
    DB.mfgOrders.push(o);
    const sch = mfgSchedule('2026-03-02').rows[0];
    const L = mfgLoad('2026-03-02', 2);
    const ops = moCompleteOps(o, { qty: 10, date: '2026-03-05', lines: [{ itemId: 'kayu', qty: 42 }, { itemId: 'paku', qty: 200 }], labor: [{ wcId: 'w1', hrs: 8, rate: 55000 }, { wcId: 'w2', hrs: 9, rate: 40000 }] });
    apply(ops);
    const p = DB.productions.find(x => x.mfgOrderId === 'mo1'), V = prodVariance(p);
    // pembelian bahan dengan harga di atas standar
    DB.bills.push({ id: 'b1', number: 'B-1', vendorId: DB.vendors[0].id, date: '2026-03-01', dueDate: '2026-03-31', currency: HOME_CUR, fxRate: 1, lines: [{ itemId: 'kayu', qty: 100, rate: 10500 }] }); _ledger = null;
    const pv = purchasePriceVar('2026-03-01', '2026-03-31');
    const b = balancesMap('2026-03-01', '2026-03-31');
    return { std, sch: { finish: sch.finish, ops: sch.ops.map(x => [x.start, x.end, x.hrs]), late: sch.late }, load: L.rows.map(x => [x.cap[0], x.load[0]]),
      mo: DB.mfgOrders[0].status, unit: p.unitCost, over: p.overhead, newCost: DB.items.find(i => i.id === 'meja').cost, V: { ...V.v, total: V.total, std: V.stdTotal, act: V.actual, ops: V.ops.map(o => [o.sh, o.ah, o.rate, o.eff, o.ovh]) },
      pv: pv.map(x => x.v), absorb: b[sysAcct('prod_absorb').id] };
  })()`);
  // std: bahan 4×10.000 + 20×100 = 42.000; jam/unit: potong 0,5 + 2/10 = 0,7 ; rakit 1
  assert.deepEqual(r.std, { mat: 42000, lab: 0.7 * 50000 + 40000, ovh: 0.7 * 20000 + 10000, total: 42000 + 75000 + 24000 });
  // potong 2 + 5 = 7 jam (1 hari), rakit 10 jam (2 hari) → selesai 3 Mar, tepat jatuh tempo
  assert.deepEqual(r.sch.ops, [['2026-03-02', '2026-03-02', 7], ['2026-03-03', '2026-03-04', 10]]);
  assert.equal(r.sch.finish, '2026-03-04'); assert.equal(r.sch.late, true);
  assert.deepEqual(r.load, [[40, 7], [40, 10]]);
  assert.equal(r.mo, 'done');
  // aktual: kayu 42×11.000 + paku 200×100 = 482.000; konversi 8×(55.000+20.000) + 9×(40.000+10.000) = 1.050.000
  assert.equal(r.over, 1050000); assert.equal(r.unit, 153200); assert.equal(r.newCost, 153200);
  const V = r.V;
  assert.equal(V.std, 1410000); assert.equal(V.act, 1532000); assert.equal(V.total, 122000);
  assert.equal(V.price, 42 * 1000, 'selisih harga bahan dipakai'); assert.equal(V.qty, 2 * 10000, 'selisih kuantitas');
  assert.deepEqual(V.ops, [[7, 8, 40000, 50000, 20000], [10, 9, 0, -40000, -10000]]);
  assert.equal(V.other, 0, 'rincian selisih menjumlah tepat ke total');
  assert.deepEqual(r.pv, [50000]);
  assert.equal(r.absorb, -1050000, 'tenaga kerja & overhead dibebankan ke persediaan');
});

test('analisis persediaan: ABC, umur stok FIFO, barang mati, titik pesan ulang + draf PO', () => {
  const run = ctx();
  const r = run(`(() => {
    const T = '2026-06-30', v = DB.vendors[0].id;
    for (const it of DB.items) if (it.type === 'inventory') it.active = false;
    mkItem('x', 'Mahal', { cost: 1000, prefVendor: v, leadTime: 10 }); mkItem('y', 'Sedang', { cost: 1000, prefVendor: v }); mkItem('z', 'Murah', { cost: 10 }); mkItem('d', 'Mati', { cost: 50 });
    DB.company.startDate = '2025-01-01';
    const al = numberAllocator(), c = DB.customers[0].id;
    DB.bills.push({ id: 'b1', number: 'B-1', vendorId: v, date: '2026-01-01', currency: HOME_CUR, fxRate: 1, lines: [{ itemId: 'x', qty: 100, rate: 1000 }, { itemId: 'y', qty: 100, rate: 1000 }, { itemId: 'z', qty: 100, rate: 10 }, { itemId: 'd', qty: 10, rate: 50 }] });
    DB.bills.push({ id: 'b2', number: 'B-2', vendorId: v, date: '2026-06-20', currency: HOME_CUR, fxRate: 1, lines: [{ itemId: 'x', qty: 20, rate: 1000 }] });
    // pemakaian: x 1/hari selama 90 hari terakhir; y 2× 10; z 5
    for (let i = 0; i < 90; i++) DB.salesReceipts.push({ id: 's' + i, number: 'SR-' + i, customerId: c, date: addDays(T, -i), depositAcct: firstBank(), lines: [{ itemId: 'x', qty: 1, rate: 2000 }] });
    DB.invoices.push({ id: 'i1', number: 'INV-x1', customerId: c, date: '2026-02-01', dueDate: '2026-02-01', lines: [{ itemId: 'y', qty: 10, rate: 200 }, { itemId: 'z', qty: 5, rate: 20 }] });
    DB.invoices.push({ id: 'i2', number: 'INV-x2', customerId: c, date: '2026-02-02', dueDate: '2026-02-02', lines: [{ itemId: 'y', qty: 10, rate: 200 }] });
    _ledger = null; _stock = null;
    const A = abcAnalysis(T), ag = stockAging(T), sl = slowMoving(T, 90), ro = reorderPlan(T, { sl: 95, lookback: 90, review: 30 });
    const X = ro.find(x => x.it.id === 'x'), po = reorderPOOps(ro, al);
    return { abc: A.rows.map(x => [x.it.id, x.cls, x.value]), total: A.total,
      ag: ag.map(x => [x.it.id, x.qty, x.b]), sl: sl.map(x => [x.it.id, x.status]),
      X: [X.mean, X.sd, X.lt, X.ss, X.rop, X.oh, X.need], po: po.ops.map(o => [o.data.vendorId === v, o.data.lines.map(l => [l.itemId, l.qty, l.rate]), o.data.status]), skipped: po.skipped };
  })()`);
  assert.deepEqual(r.abc, [['x', 'A', 90000], ['y', 'B', 20000], ['z', 'C', 50], ['d', 'C', 0]]);
  // x: stok 30 = 20 dari 20 Jun (0–30 hari) + 10 dari 1 Jan (180 hari → 91–180)
  assert.deepEqual(r.ag.find(a => a[0] === 'x'), ['x', 30, [20, 0, 10, 0, 0]]);
  assert.deepEqual(r.ag.find(a => a[0] === 'y'), ['y', 80, [0, 0, 80, 0, 0]]);
  assert.deepEqual(r.sl, [['x', 'ok'], ['y', 'slow'], ['z', 'slow'], ['d', 'dead']]);
  // x: 1/hari, σ 0, LT 10 → ROP 10; stok 30 > ROP → belum pesan
  assert.deepEqual(r.X, [1, 0, 10, 0, 10, 30, 0]);
  assert.deepEqual(r.po, [], 'stok masih di atas titik pesan ulang');
});

test('titik pesan ulang memicu draf PO per pemasok; pemasok kosong dilewati', () => {
  const run = ctx();
  const r = run(`(() => {
    const T = '2026-06-30', v = DB.vendors[0].id, c = DB.customers[0].id;
    for (const it of DB.items) if (it.type === 'inventory') it.active = false;
    mkItem('p', 'Pakai cepat', { cost: 500, prefVendor: v, leadTime: 5, qtyStart: 12 }); mkItem('q', 'Tanpa pemasok', { cost: 300, qtyStart: 3 });
    for (let i = 0; i < 90; i++) DB.salesReceipts.push({ id: 's' + i, number: 'SR-' + i, customerId: c, date: addDays(T, -i), depositAcct: firstBank(), lines: [{ itemId: 'p', qty: i % 2 ? 1 : 3, rate: 900 }, { itemId: 'q', qty: i % 30 === 0 ? 1 : 0, rate: 400 }] });
    for (const it of DB.items) if (it.id === 'p') it.qtyStart = 12 + 180; else if (it.id === 'q') it.qtyStart = 3 + 2;
    _ledger = null; _stock = null;
    const ro = reorderPlan(T, { sl: 95, lookback: 90, review: 30 }), P = ro.find(x => x.it.id === 'p'), { ops, skipped } = reorderPOOps(ro);
    return { P: [P.mean, P.sd, P.ss, P.rop, P.oh, P.upTo, P.need], n: ops.length, line: ops[0]?.data.lines[0], skipped };
  })()`);
  // rata-rata 2/hari, σ ≈ 1,01 → SS = ceil(1,65 × 1,01 × √5) = 4; ROP = 10 + 4 = 14; stok 12 → pesan s.d. 14 + 60 = 74 → 62
  assert.equal(r.P[0], 2); assert.equal(r.P[2], 4); assert.equal(r.P[3], 14); assert.equal(r.P[4], 12); assert.equal(r.P[5], 74); assert.equal(r.P[6], 62);
  assert.equal(r.n, 1); assert.deepEqual([r.line.itemId, r.line.qty, r.line.rate], ['p', 62, 500]);
  assert.deepEqual(r.skipped, ['Tanpa pemasok']);
});

test('RMA: masa garansi dari tanggal jual, provisi dipakai dulu, ganti unit, klaim pemasok, tagih di luar garansi', () => {
  const run = ctx();
  const r = run(`(() => {
    const v = DB.vendors[0].id, c = DB.customers[0].id, bank = firstBank();
    const hp = mkItem('hp', 'Ponsel', { cost: 2000000, price: 3000000, tracking: 'serial', warrantyMonths: 12 });
    DB.goodsReceipts.push({ id: 'g1', number: 'GRN-1', vendorId: v, date: '2025-01-05', warehouseId: defaultWh(), lines: [{ itemId: 'hp', qty: 3, cost: 2000000, lots: [{ lot: 'SN1', qty: 1 }, { lot: 'SN2', qty: 1 }, { lot: 'SN3', qty: 1 }] }] });
    DB.invoices.push({ id: 'inv1', number: 'INV-H1', customerId: c, date: '2025-02-10', dueDate: '2025-02-10', lines: [{ itemId: 'hp', qty: 1, rate: 3000000 }] });
    _ledger = null; _stock = null;
    const t = serialTrace('SN1');
    const inW = rmaInWarranty({ itemId: 'hp', saleDate: '2025-02-10', date: '2026-02-09' }), outW = rmaInWarranty({ itemId: 'hp', saleDate: '2025-02-10', date: '2026-02-10' });
    // provisi awal 300.000
    const al = numberAllocator();
    apply([{ coll: 'journals', data: { id: 'jp', number: al('journal'), date: '2025-12-31', lines: [{ acct: sysAcct('warranty_exp').id, debit: 300000, credit: 0 }, { acct: sysAcct('warranty_prov').id, debit: 0, credit: 300000 }] } }]);
    const R1 = { id: 'r1', number: 'RMA-1001', date: '2026-01-15', customerId: c, itemId: 'hp', serial: 'SN1', saleDate: '2025-02-10', vendorId: v, action: 'repair', status: 'received' };
    DB.rmas.push(R1);
    apply(rmaResolveOps(R1, { date: '2026-01-20', costs: [{ desc: 'LCD', amount: 450000 }], acct: bank }, al));
    const after1 = balancesMap(null, '2026-12-31');
    const R1d = DB.rmas.find(x => x.id === 'r1');
    apply(rmaVendorRecoverOps({ ...R1d, vendorClaim: { status: 'claimed' } }, { date: '2026-02-01', amount: 200000, acct: bank }, al));
    const R2 = { id: 'r2', number: 'RMA-1002', date: '2026-01-25', customerId: c, itemId: 'hp', serial: 'SN1', saleDate: '2025-02-10', action: 'replace', status: 'received' };
    DB.rmas.push(R2);
    const stock0 = qtyOnHand(hp);
    apply(rmaResolveOps(R2, { date: '2026-01-26', costs: [], acct: bank, replace: true, newSerial: 'SN2' }, al));
    const stock1 = qtyOnHand(hp);
    const R3 = { id: 'r3', number: 'RMA-1003', date: '2026-03-01', customerId: c, itemId: 'hp', serial: 'SN1', saleDate: '2025-02-10', action: 'repair', status: 'received' };
    DB.rmas.push(R3);
    const ops3 = rmaResolveOps(R3, { date: '2026-03-02', costs: [{ desc: 'Baterai', amount: 150000 }], acct: bank, charge: 250000 }, al); apply(ops3);
    const inv = DB.invoices.find(i => i.rmaId === 'r3'), b = balancesMap(null, '2026-12-31');
    const st = warrantyStats('2026-03-31');
    return { t: [t.itemId, t.vendorId === v, t.src], inW, outW, prov1: after1[sysAcct('warranty_prov').id], exp1: after1[sysAcct('warranty_exp').id],
      exp: b[sysAcct('warranty_exp').id], prov: b[sysAcct('warranty_prov').id], stock: [stock0, stock1], r2: DB.rmas.find(x => x.id === 'r2'), inv: inv && salesTotals(inv).total,
      r3: [DB.rmas.find(x => x.id === 'r3').inWarranty, ops3.map(o => o.coll)], st: { costRate: st.costRate, rows: st.rows.map(x => [x.claims, x.sold, x.cost]) } };
  })()`);
  assert.deepEqual(r.t, ['hp', true, 'goodsReceipt']);
  assert.equal(r.inW, true); assert.equal(r.outW, false);
  // 450.000: 300.000 dari provisi, 150.000 beban (di atas 300.000 pembentukan)
  assert.equal(r.prov1, 0); assert.equal(r.exp1, 450000);
  // klaim pemasok −200.000; ganti unit 2.000.000 ke beban (provisi habis)
  assert.equal(r.exp, 450000 - 200000 + 2000000); assert.equal(r.prov, 0);
  assert.deepEqual(r.stock, [2, 1]); assert.equal(r.r2.newSerial, 'SN2'); assert.equal(r.r2.replCost, 2000000);
  assert.equal(r.inv, 250000); assert.deepEqual(r.r3, [false, ['journals', 'invoices', 'rmas']]);
  assert.deepEqual(r.st.rows, [[3, 0, 450000 - 200000 + 2000000]]);
});
