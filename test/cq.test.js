'use strict';
/* Uji Batch CQ: agen LPG & depot air minum */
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
    apply(indAcctOps('lpg')); apply(indAcctOps('galon')); DB.company.taxRate = 11; 0`, c);
  return code => JSON.parse(JSON.stringify(vm.runInContext(code, c)) ?? 'null');
}


test('Kemasan isi ulang: aset tabung rata-rata, kuota pengisian, jaminan pinjam/kembali, HET & stok, rusak/hilang dengan jaminan hangus', () => {
  const run = ctx();
  const r = run(`(() => { const C = DB.customers, V = DB.vendors, d = '2026-12-05';
  DB.company.refill = { lpg: { quota: 500 } };
  apply(rflPkgBuyOps('lpg', { date: d, vendorId: V[0].id, qty: 100, price: 200000 })); apply(rflPkgBuyOps('lpg', { date: d, vendorId: V[0].id, qty: 50, price: 230000 }));
  apply(rflRestockOps('lpg', { date: d, vendorId: V[1].id, qty: 300, price: 15000 }));
  const eQuota = err(() => rflRestockOps('lpg', { date: d, vendorId: V[1].id, qty: 250, price: 15000 }));
  apply(rflRestockOps('lpg', { date: d, vendorId: V[1].id, qty: 200, price: 16500 }));
  apply(rflLendOps('lpg', { date: d, customerId: C[0].id, qty: 10, deposit: '', bank: cash })); apply(rflLendOps('lpg', { date: d, customerId: C[1].id, qty: 5, deposit: 100000, bank: cash }));
  const eLend = err(() => rflLendOps('lpg', { date: d, customerId: C[2].id, qty: 200, bank: cash }));
  const s1 = salesTotals(apply(rflSellOps('lpg', { date: d, customerId: C[0].id, qty: 8, price: '' }))[0].data).total;
  const eHet = err(() => rflSellOps('lpg', { date: d, customerId: C[1].id, qty: 1, price: 20000 })), eStock = err(() => rflSellOps('lpg', { date: d, customerId: C[1].id, qty: 600, price: 18000 }));
  apply(rflSellOps('lpg', { date: d, customerId: C[1].id, qty: 2, price: 19000 }));
  const ret = apply(rflReturnOps('lpg', { date: d, customerId: C[0].id, qty: 4, bank: cash })).pop().data.amount;
  const eRet = err(() => rflReturnOps('lpg', { date: d, customerId: C[1].id, qty: 6, bank: cash }));
  const l1 = apply(rflLostOps('lpg', { date: d, customerId: C[1].id, qty: 2 })).pop().data, l2 = apply(rflLostOps('lpg', { date: d, customerId: C[0].id, qty: 6 })).pop().data;
  const eGal = err(() => rflLendOps('galon', { date: d, customerId: C[0].id, qty: 3, bank: cash }));
  apply(rflPkgBuyOps('galon', { date: d, vendorId: V[0].id, qty: 20, price: 40000 })); apply(rflLendOps('galon', { date: d, customerId: C[0].id, qty: 3, bank: cash }));
  apply(rflReturnOps('galon', { date: d, customerId: C[0].id, qty: 3, bank: cash }));
  const S = rflStats('lpg', '2026-12');
  return { eQuota, eLend, s1, eHet, eStock, ret, eRet, l1: [l1.amount, l1.cost], l2: [l2.amount, l2.cost], eGal, held: [rflHeld('lpg', C[0].id), rflHeld('lpg', C[1].id), rflHeld('galon')],
    S: [S.owned, S.out, S.home, S.pkgValue, S.stock, S.stockValue, S.deposits, S.soldQty, S.sales, S.margin, S.restocked, S.quota, S.lost],
    lpg: ['lpg_pkg', 'lpg_stock', 'lpg_dep', 'lpg_rev', 'lpg_cogs', 'lpg_loss', 'galon_dep', 'galon_pkg'].map(bal), tb: tb() }; })()`);
  assert.match(r.eQuota, /kuota alokasi .*500 \(terpakai 300\)/); assert.match(r.eLend, /hanya 135/); assert.equal(r.s1, 144000);
  assert.match(r.eHet, /melebihi HET/); assert.match(r.eStock, /hanya 492/); assert.equal(r.ret, 600000); assert.match(r.eRet, /hanya memegang 5/);
  assert.deepEqual(r.l1, [200000, 420000]); assert.deepEqual(r.l2, [900000, 1260000]); assert.match(r.eGal, /hanya 0/); assert.deepEqual(r.held, [0, 3, 0]);
  assert.deepEqual(r.S, [142, 3, 139, 29820000, 490, 7644000, 300000, 10, 182000, 26000, 500, 500, 8]);
  assert.deepEqual(r.lpg, [29820000, 7644000, 300000, 182000, 156000, 580000, 0, 800000]); assert.equal(r.tb, 0);
});
