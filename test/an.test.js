'use strict';
/* Uji Batch AN: armada, sales kanvas, rak & picking */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { makeContext } = require('../server/reportvm');

function ctx() {
  const c = makeContext();
  vm.runInContext(`DB = normalizeDB(buildDemoData()); ensureSysAccounts(DB); for (const k of ALL_COLLECTIONS) if (k !== 'accounts' && k !== 'warehouses') DB[k] = [];
    DB.customers.push({ id: 'c1', name: 'Toko A' }, { id: 'c2', name: 'Toko B' }); DB.employees.push({ id: 'e1', name: 'Joko', active: true });
    DB.items.push({ id: 'i1', name: 'Sabun', type: 'inventory', price: 5000, cost: 3000, qtyStart: 100, active: true }, { id: 'i2', name: 'Sampo', type: 'inventory', price: 12000, cost: 8000, qtyStart: 50, active: true });
    DB.vehicles.push({ id: 'v1', plate: 'B 1 AB', kmStart: 10000, svcKm: 5000, svcMonths: 6, since: '2026-07-01', kirDue: '2026-12-20', active: true });
    var put = ops => { for (const o of ops) { const L = DB[o.coll]; if (o.delete) { DB[o.coll] = L.filter(x => x.id !== o.id); continue; } const i = L.findIndex(x => x.id === o.data.id); if (i >= 0) L[i] = o.data; else L.push(o.data); } _ledger = null; _stock = null; };
    var bal = sys => { const a = sysAcct(sys).id; return round2(sum(ledger().filter(x => x.acct === a), x => x.dr - x.cr)); }; _ledger = null; 0`, c);
  return code => JSON.parse(JSON.stringify(vm.runInContext(code, c)) ?? 'null');
}

test('Armada: uang jalan & pertanggungjawaban, biaya per km, pengingat KIR & servis', () => {
  const run = ctx();
  const r = run(`(() => {
    const bank = firstBank();
    const t = { id: 't1', number: 'TRP-0001', date: '2026-11-02', vehicleId: 'v1', driverId: 'e1', kmStart: 10000, kmEnd: 10400, allowance: 1000000, payAcct: bank,
      costs: [{ kind: 'fuel', amount: 600000, liters: 50 }, { kind: 'toll', amount: 250000 }, { kind: 'other', amount: 300000 }], status: 'open' };
    const j1 = tripAdvJournal(t); put([{ coll: 'journals', data: j1 }, { coll: 'trips', data: t }]);
    const adv1 = bal('trip_adv');
    const j2 = tripSettleJournal(t, '2026-11-03'); put([{ coll: 'journals', data: j2 }]);
    put(vehLogOps({ id: 'l1', vehicleId: 'v1', kind: 'service', date: '2026-11-10', km: 10450, desc: 'Ganti oli', cost: 450000, payAcct: bank }));
    const S = fleetStats('2026-01-01', '2026-12-31')[0];
    const R0 = vehReminders('2026-12-08').map(x => x.kind);
    put([{ coll: 'trips', data: { id: 't2', number: 'TRP-0002', date: '2026-11-20', vehicleId: 'v1', kmStart: 10450, kmEnd: 15000, costs: [] } }]);
    const R1 = vehReminders('2026-12-08').map(x => [x.kind, x.km || x.due]);
    return { adv1, adv2: bal('trip_adv'), fuel: bal('fuel'), toll: bal('toll'), other: bal('trip_other'), maint: bal('veh_maint'), cashLine: j2.lines.find(l => l.acct === bank), S: [S.km, S.fuel, S.kml, S.total, Math.round(S.perKm)], R0, R1, odo: vehOdo(DB.vehicles[0]) };
  })()`);
  assert.equal(r.adv1, 1000000);
  assert.equal(r.adv2, 0);
  assert.deepEqual([r.fuel, r.toll, r.other, r.maint], [600000, 250000, 300000, 450000]);
  assert.deepEqual([r.cashLine.debit, r.cashLine.credit], [0, 150000]); // kekurangan dibayar
  assert.deepEqual(r.S, [400, 600000, 8, 1600000, 4000]);
  assert.deepEqual(r.R0, ['kirDue']);
  assert.deepEqual(r.R1, [['kirDue', '2026-12-20'], ['svcKm', 15450]]);
  assert.equal(r.odo, 15000);
});

test('Sales kanvas: muat ke gudang mobil, jual tunai/kredit, tagih piutang, tutup rute dengan selisih stok & kas', () => {
  const run = ctx();
  const r = run(`(() => {
    const run0 = { id: 'r1', number: 'KNV-0001', date: '2026-12-01', salesId: 'e1', vehicleId: 'v1', fromWh: 'main', load: [{ itemId: 'i1', qty: 40 }, { itemId: 'i2', qty: 10 }] };
    put(canvasLoadOps(run0)); const R = DB.canvasRuns[0], van = R.whId;
    const afterLoad = [qtyOnHand(getItem('i1'), 'main'), qtyOnHand(getItem('i1'), van), DB.warehouses.find(w => w.id === van).kind];
    put([{ coll: 'salesReceipts', data: { id: 's1', number: 'SR-1', date: '2026-12-01', customerId: 'c1', taxRate: 0, discountPct: 0, warehouseId: van, canvasRunId: 'r1', depositAcct: sysAcct('van_cash').id, lines: [{ itemId: 'i1', qty: 20, rate: 5000 }] } },
      { coll: 'invoices', data: { id: 'iv1', number: 'INV-1', date: '2026-12-01', dueDate: '2026-12-15', customerId: 'c2', taxRate: 0, discountPct: 0, warehouseId: van, canvasRunId: 'r1', lines: [{ itemId: 'i2', qty: 5, rate: 12000 }] } },
      { coll: 'invoices', data: { id: 'iv0', number: 'INV-0', date: '2026-11-01', dueDate: '2026-11-15', customerId: 'c1', taxRate: 0, discountPct: 0, lines: [{ desc: 'lama', qty: 1, rate: 30000 }] } },
      { coll: 'payments', data: { id: 'p1', number: 'PAY-1', date: '2026-12-01', customerId: 'c1', depositAcct: sysAcct('van_cash').id, amount: 30000, applied: [{ docId: 'iv0', amount: 30000 }], canvasRunId: 'r1' } }]);
    const rec = canvasRecap(R), C = canvasCash(R);
    put(canvasCloseOps(R, { i1: 19, i2: 5 }, { amount: 125000, bankAcct: firstBank(), shortAcct: DB.accounts.find(a => a.type === 'oe').id }, '2026-12-01'));
    return { afterLoad, rec: rec.map(x => [x.itemId, x.loaded, x.sold, x.expected]), C: [C.cash, C.credit, C.collected, C.expected],
      main: [qtyOnHand(getItem('i1'), 'main'), qtyOnHand(getItem('i2'), 'main')], van: [qtyOnHand(getItem('i1'), van), qtyOnHand(getItem('i2'), van)], vanCash: bal('van_cash'), st: DB.canvasRuns[0].status, diff: DB.canvasRuns[0].cashDiff, adj: DB.stockAdjustments[0].lines[0].diff };
  })()`);
  assert.deepEqual(r.afterLoad, [60, 40, 'van']);
  assert.deepEqual(r.rec, [['i1', 40, 20, 20], ['i2', 10, 5, 5]]);
  assert.deepEqual(r.C, [100000, 60000, 30000, 130000]);
  assert.deepEqual(r.main, [79, 45]);
  assert.deepEqual(r.van, [0, 0]);
  assert.equal(r.vanCash, 0);
  assert.equal(r.st, 'closed');
  assert.equal(r.diff, 5000);
  assert.equal(r.adj, -1);
});

test('Picking: sisa pesanan digabung per barang dan diurutkan menurut jalur rak', () => {
  const run = ctx();
  const r = run(`(() => {
    DB.bins.push({ id: 'b1', warehouseId: 'main', code: 'A-01', seq: 10 }, { id: 'b2', warehouseId: 'main', code: 'B-05', seq: 5 });
    getItem('i1').bins = { main: 'A-01' }; getItem('i2').bins = { main: 'B-05' };
    DB.items.push({ id: 'i3', name: 'Odol', type: 'inventory', qtyStart: 2, active: true });
    DB.salesOrders.push({ id: 'so1', number: 'SO-1', date: '2026-12-01', customerId: 'c1', lines: [{ itemId: 'i1', qty: 10 }, { itemId: 'i2', qty: 3 }] },
      { id: 'so2', number: 'SO-2', date: '2026-12-02', customerId: 'c2', lines: [{ itemId: 'i1', qty: 5 }, { itemId: 'i3', qty: 4 }] });
    DB.deliveries.push({ id: 'd1', soId: 'so1', date: '2026-12-02', lines: [{ itemId: 'i1', qty: 4, soLine: 0 }] }); _ledger = null; _stock = null;
    return pickList(['so1', 'so2']).map(x => [x.itemId, x.bin, x.qty, x.orders.length, x.short]);
  })()`);
  assert.deepEqual(r, [['i2', 'B-05', 3, 1, 0], ['i1', 'A-01', 11, 2, 0], ['i3', '', 4, 1, 2]]);
});
