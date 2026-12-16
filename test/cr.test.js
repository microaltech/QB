'use strict';
/* Uji Batch CR: pelelangan ikan & rumah potong hewan */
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
    apply(indAcctOps('tpi')); apply(indAcctOps('rph')); DB.company.taxRate = 11; 0`, c);
  return code => JSON.parse(JSON.stringify(vm.runInContext(code, c)) ?? 'null');
}


test('TPI: pemenang lelang, retribusi, utang nelayan & dana paceklik; RPH: jasa potong & pemeriksaan, rendemen, hasil sampingan, kurban kelompok', () => {
  const run = ctx();
  const r = run(`(() => { const C = DB.customers, V = DB.vendors, d = '2026-12-10';
  const l1 = apply(tpiLotOps({ date: d, vendorId: V[0].id, species: 'Tongkol', kg: 100, bids: [{ customerId: C[0].id, price: 20000 }, { customerId: C[1].id, price: 22000 }, { customerId: C[2].id, price: 21000 }] }));
  const lot1 = l1.pop().data, inv1 = salesTotals(l1[0].data).total;
  apply(tpiLotOps({ date: d, vendorId: V[0].id, species: 'Cakalang', kg: 50, bids: [{ customerId: C[0].id, price: 30000 }, { customerId: '', price: 99999 }] }));
  const lot3 = apply(tpiLotOps({ date: d, vendorId: V[1].id, species: 'Tongkol', kg: 40, bids: [{ customerId: C[0].id, price: 25000 }, { customerId: C[2].id, price: 25000 }] })).pop().data;
  const eBid = err(() => tpiLotOps({ date: d, vendorId: V[1].id, species: 'X', kg: 1, bids: [] }));
  const paid = apply(tpiPayOps(V[0].id, { date: d, bank: cash })).pop().data.amount, ePay = err(() => tpiPayOps(V[0].id, { date: d, bank: cash }));
  const eSave = err(() => tpiSaveOutOps(V[0].id, { date: d, amount: 50000, bank: cash })); apply(tpiSaveOutOps(V[0].id, { date: d, amount: 30000, bank: cash }));
  const T = tpiStats('2026-12');
  /* RPH */
  const job = apply(rphJobOps({ date: d, customerId: C[0].id, lines: [{ species: 'sapi', heads: 3, condemned: 1, liveKg: 1200, carcassKg: 600 }, { species: 'kambing', heads: 5, liveKg: 150, carcassKg: 75 }, { species: 'babi', heads: '' }] }))[0].data;
  const eAfkir = err(() => rphJobOps({ date: d, customerId: C[0].id, lines: [{ species: 'sapi', heads: 3, condemned: 4 }] })), eKarkas = err(() => rphJobOps({ date: d, customerId: C[0].id, lines: [{ species: 'sapi', heads: 1, liveKg: 100, carcassKg: 200 }] }));
  apply(rphByprodOps({ date: d, customerId: C[1].id, desc: 'Darah', qty: 100, price: 5000 }));
  const G = () => byId('rphKurban', gid), gid = apply(rphKurbanOps({ date: d, type: 'sapi', est: 21e6 }))[0].data.id;
  for (let i = 0; i < 6; i++) apply(rphJoinOps(G(), { date: d, name: 'P' + i, amount: 3200000, bank: cash }));
  const eEarly = err(() => rphBuyOps(G(), { date: d, vendorId: V[2].id, price: 21e6 }));
  apply(rphJoinOps(G(), { date: d, name: 'P6', amount: 3150000, bank: cash }));
  const eFull = err(() => rphJoinOps(G(), { date: d, name: 'P7', amount: 1, bank: cash }));
  apply(rphBuyOps(G(), { date: d, vendorId: V[2].id, price: 21e6 }));
  const g1 = apply(rphSettleOps(G(), { date: d, bank: cash })).pop().data;
  const kid = apply(rphKurbanOps({ date: d, type: 'kambing' }))[0].data.id, K = () => byId('rphKurban', kid);
  apply(rphJoinOps(K(), { date: d, name: 'Q', amount: 2500000, bank: cash }));
  const eOver = err(() => rphBuyOps(K(), { date: d, vendorId: V[2].id, price: 2600000 }));
  apply(rphBuyOps(K(), { date: d, vendorId: V[2].id, price: 2400000 })); const g2 = apply(rphSettleOps(K(), { date: d, bank: cash })).pop().data;
  const R = rphStats('2026-12');
  return { lot1: [lot1.customerId === C[1].id, lot1.gross, lot1.buyerLevy, lot1.sellerLevy, lot1.saving, lot1.net], inv1, tie: lot3.customerId === C[0].id, eBid, paid, ePay, eSave,
    T: [T.lots, T.kg, T.value, T.levy, T.owed, T.saving, T.species.map(s => [s.species, s.lots, s.kg, s.value, s.avg])],
    job: salesTotals(byId('invoices', job.id)).total, eAfkir, eKarkas, eEarly, eFull, g1: [g1.fee, g1.refund, g1.members.map(m => m.refund)], eOver, g2: [g2.fee, g2.refund],
    R: [R.heads, R.condemned, R.rev, R.byprod, R.kurban, R.groups, R.species.map(s => [s.species, s.yield])], acc: ['tpi_pay', 'tpi_save', 'tpi_fee', 'rph_rev', 'rph_byprod', 'rph_kurban'].map(bal), tb: tb() }; })()`);
  assert.deepEqual(r.lot1, [true, 2200000, 44000, 66000, 22000, 2112000]); assert.equal(r.inv1, 2244000); assert.equal(r.tie, true); assert.match(r.eBid, /minimal satu/);
  assert.equal(r.paid, 3552000); assert.match(r.ePay, /Tidak ada/); assert.match(r.eSave, /Rp.37\.000/);
  assert.deepEqual(r.T, [3, 190, 4700000, 235000, 960000, 17000, [['Tongkol', 2, 140, 3200000, 22857.14], ['Cakalang', 1, 50, 1500000, 30000]]]);
  assert.equal(r.job, 775000); assert.match(r.eAfkir, /0–3/); assert.match(r.eKarkas, /melebihi berat hidup/); assert.match(r.eEarly, /6 dari 7/); assert.match(r.eFull, /sudah penuh/);
  assert.deepEqual(r.g1, [1050000, 300000, [50000, 50000, 50000, 50000, 50000, 50000, 0]]); assert.match(r.eOver, /melebihi total titipan/); assert.deepEqual(r.g2, [50000, 50000]);
  assert.deepEqual(r.R, [8, 1, 775000, 500000, 0, 0, [['sapi', 50], ['kambing', 50]]]); assert.deepEqual(r.acc, [960000, 17000, 235000, 1875000, 500000, 0]); assert.equal(r.tb, 0);
});
