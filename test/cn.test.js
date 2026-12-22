'use strict';
/* Uji Batch CN: koperasi susu & kemitraan broiler */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { makeContext } = require('../server/reportvm');

function ctx() {
  const c = makeContext();
  vm.runInContext(`DB = normalizeDB(buildDemoData()); ensureSysAccounts(DB); for (const k of ALL_COLLECTIONS) if (!['accounts', 'warehouses', 'customers', 'vendors'].includes(k)) DB[k] = [];
    var cash = DB.accounts.find(a => a.type === 'bank').id;
    var apply = ops => { for (const o of ops) { const L = DB[o.coll]; if (o.delete) { const j = L.findIndex(x => x.id === o.id); if (j >= 0) L.splice(j, 1); continue; } const i = L.findIndex(x => x.id === o.data.id); if (i >= 0) L[i] = o.data; else L.push(o.data); } _ledger = null; _stock = null; return ops; };
    var tb = () => round2(sum(ledger(), r => num(r.dr) - num(r.cr)));
    var bal = k => acctBalance(sysAcct(k).id);
    var err = f => { try { f(); return ''; } catch (e) { return e.message; } };
    apply(indAcctOps('susu')); apply(indAcctOps('broiler')); DB.company.taxRate = 11; 0`, c);
  return code => JSON.parse(JSON.stringify(vm.runInContext(code, c)) ?? 'null');
}


test('Koperasi susu: harga per mutu, TPC ditolak, stok & penjualan IPS, pakan & kredit sapi, tutup periode berpotongan; broiler: sapronak, panen, FCR/IP/bonus, rugi plasma', () => {
  const run = ctx();
  const r = run(`(() => { const C = DB.customers, V = DB.vendors, eq = DB.accounts.find(a => a.type === 'equity').id;
  const it = (id, name, cost) => ({ coll: 'items', data: { id, name, type: 'inventory', cost, price: 0, active: true } });
  apply([it('KONS', 'Konsentrat', 3000), it('DOC', 'DOC broiler', 6000), it('PKN', 'Pakan broiler', 7500), it('AYM', 'Ayam hidup', 0),
    { coll: 'stockAdjustments', data: { id: 'SA0', number: 'SA-0', date: '2026-10-01', warehouseId: defaultWh()?.id, acct: eq, lines: [{ itemId: 'KONS', counted: '', diff: 1000, cost: 3000 }, { itemId: 'DOC', counted: '', diff: 6000, cost: 6000 }, { itemId: 'PKN', counted: '', diff: 20000, cost: 7500 }] } }]);
  const dep = (v, d, s, l, fat, ts, tpc) => apply(dyDepositOps({ vendorId: v, session: s, liters: l, fat, ts, tpc }, { date: d }))[0].data;
  const p = [dep(V[0].id, '2026-12-01', 'pagi', 100, 3.8, 11.8, 500000), dep(V[0].id, '2026-12-01', 'sore', 80, 3.4, 11.5, 2000000), dep(V[1].id, '2026-12-01', 'pagi', 50, 3.5, 11.5, 6000000), dep(V[1].id, '2026-12-02', 'pagi', 200, 3.6, 11.0, 0)].map(x => [x.price, x.value, x.rejected]);
  const eDup = err(() => dyDepositOps({ vendorId: V[0].id, session: 'pagi', liters: 1, fat: 3, ts: 11 }, { date: '2026-12-01' }));
  const st0 = dyStock(), eSell = err(() => dySellOps({ customerId: C[0].id, liters: 400, price: 7500 }, { date: '2026-12-03' }));
  const sale = salesTotals(apply(dySellOps({ customerId: C[0].id, liters: 300, price: 7500 }, { date: '2026-12-03' }))[0].data).total;
  apply(dyFeedOps({ vendorId: V[0].id, itemId: 'KONS', qty: 50, rate: 4000 }, { date: '2026-12-04' }));
  apply(dyLoanOps({ vendorId: V[1].id, amount: 2400000, periods: 24 }, { date: '2026-12-04', bank: cash }));
  const P = apply(dyPeriodOps('2026-12-01', '2026-12-15', { date: '2026-12-15' })).find(o => o.coll === 'dyPeriods').data.farmers.map(f => [f.liters, f.rejected, f.gross, f.saving, f.inst, f.feed, f.net]);
  const ePer = err(() => dyPeriodOps('2026-12-01', '2026-12-15', { date: '2026-12-15' }));
  apply(dyPayOps(V[0].id, { date: '2026-12-16', bank: cash }));
  const ePay = err(() => dyPayOps(V[0].id, { date: '2026-12-16', bank: cash }));
  const dy = ['dy_rec', 'coop_mand', 'dy_pay', 'dy_milk_cost', 'dy_rev', 'dy_feed_rev', 'dy_feed_cogs'].map(bal), loan = DB.dyLoans[0].paid;
  /* Broiler */
  const c1 = apply(broCycleOps({ vendorId: V[2].id, capacity: 5000, liveBuy: 20000 }, { date: '2026-11-01' }))[0].data;
  const eOpen = err(() => broCycleOps({ vendorId: V[2].id, capacity: 1, liveBuy: 1 }, { date: '2026-11-02' }));
  apply(broSupplyOps(c1, { kind: 'doc', itemId: 'DOC', qty: 5000, price: 7000 }, { date: '2026-11-01' }));
  const eCap = err(() => broSupplyOps(byId('broCycles', c1.id), { kind: 'doc', itemId: 'DOC', qty: 300, price: 7000 }, { date: '2026-11-01' }));
  apply(broSupplyOps(byId('broCycles', c1.id), { kind: 'feed', itemId: 'PKN', qty: 15000, price: 8500 }, { date: '2026-11-02' }));
  const eHv = err(() => broHarvestOps(byId('broCycles', c1.id), { itemId: 'AYM', heads: 6000, kg: 1 }, { date: '2026-12-06' }));
  apply(broHarvestOps(byId('broCycles', c1.id), { itemId: 'AYM', heads: 4750, kg: 9500 }, { date: '2026-12-06' }));
  const k1 = apply(broSettleOps(byId('broCycles', c1.id), { date: '2026-12-07' }))[1].data.result;
  const c2 = apply(broCycleOps({ vendorId: V[3].id, capacity: 1000, liveBuy: 18000 }, { date: '2026-11-01' }))[0].data;
  const eSet = err(() => broSettleOps(c2, { date: '2026-12-07' }));
  apply(broSupplyOps(c2, { kind: 'doc', itemId: 'DOC', qty: 1000, price: 7000 }, { date: '2026-11-01' }));
  apply(broSupplyOps(byId('broCycles', c2.id), { kind: 'feed', itemId: 'PKN', qty: 3000, price: 8500 }, { date: '2026-11-02' }));
  apply(broHarvestOps(byId('broCycles', c2.id), { itemId: 'AYM', heads: 800, kg: 1400 }, { date: '2026-12-11' }));
  DB.company.broiler = { lossBorne: 'plasma' };
  const k2 = apply(broSettleOps(byId('broCycles', c2.id), { date: '2026-12-12' }))[1].data.result;
  apply(broPayOps(V[2].id, { date: '2026-12-13', bank: cash }));
  const B = broStats();
  return { p, eDup, st0, eSell, sale, P, ePer, ePay, dy, loan, eOpen, eCap, eHv, k1: [k1.mort, k1.bw, k1.fcr, k1.age, k1.ip, k1.bonus, k1.net], eSet, k2: [k2.ip, k2.bonus, k2.net, k2.lossBorne], ayam: [qtyOnHand(getItem('AYM')), getItem('AYM').cost], B: [B.open, B.settled, B.fcr, B.ip], bro: ['bro_rec', 'bro_harvest', 'bro_pay', 'bro_input_rev', 'bro_cogs', 'bro_bonus', 'bro_loss'].map(bal), tb: tb() }; })()`);
  assert.deepEqual(r.p, [[6800, 680000, false], [6240, 499200, false], [0, 0, true], [6360, 1272000, false]]);
  assert.match(r.eDup, /sudah ada/); assert.equal(r.st0, 380); assert.match(r.eSell, /hanya 380 liter/); assert.equal(r.sale, 2250000);
  assert.deepEqual(r.P, [[180, 0, 1179200, 9000, 0, 200000, 970200], [200, 50, 1272000, 10000, 100000, 0, 1162000]]);
  assert.match(r.ePer, /belum diperhitungkan/); assert.match(r.ePay, /Tidak ada pembayaran/);
  assert.deepEqual(r.dy, [2300000, 19000, 1162000, 2451200, 2250000, 200000, 150000]); assert.equal(r.loan, 100000);
  assert.match(r.eOpen, /siklus berjalan/); assert.match(r.eCap, /kapasitas/); assert.match(r.eHv, /melebihi DOC/);
  assert.deepEqual(r.k1, [5, 2, 1.58, 35, 344, 1425000, 28925000]); assert.match(r.eSet, /Belum ada panen/);
  assert.deepEqual(r.k2, [164, 0, -7300000, 'plasma']); assert.deepEqual(r.ayam, [10900, 19743.12]);
  assert.deepEqual(r.B, [0, 2, 1.65, 254]);
  assert.deepEqual(r.bro, [7300000, 0, 0, 195000000, 171000000, 1425000, 0]); assert.equal(r.tb, 0);
});
