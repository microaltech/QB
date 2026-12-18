'use strict';
/* Uji Batch DC: pabrik tahu & tempe, bakery titip jual */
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
    apply(indAcctOps('thu')); apply(indAcctOps('bak')); DB.company.taxRate = 11; 0`, c);
  return code => JSON.parse(JSON.stringify(vm.runInContext(code, c)) ?? 'null');
}


test('Tahu/tempe: kedelai rata-rata, masakan & rendemen, ampas produk sampingan, jual & afkir; Bakery: produksi, titip, rekap laku/basi, BS, retur per toko', () => {
  const run = ctx();
  const r = run(`(() => { const C = DB.customers, V = DB.vendors; let n = 0; const al = () => { const k = {}; return t => (t + '-' + (k[t] = (k[t] || 0) + 1)) + '-' + (++n); };
    const o = {};
    apply(thuBuyOps({ date: '2026-11-01', vendorId: V[0].id, kg: 1000, price: 11000 }, al()));
    apply(thuBuyOps({ date: '2026-11-05', vendorId: V[0].id, kg: 500, price: 11600 }, al()));
    apply(thuRunOps({ date: '2026-11-02', product: 'tahu', soyKg: 200, output: 96, okara: 240, otherCost: 600000, bank: cash }, al()));
    o.e1 = err(() => thuRunOps({ date: '2026-11-03', product: 'tahu', soyKg: 2000, output: 1 }, al()));
    apply(thuRunOps({ date: '2026-11-06', product: 'tempe', soyKg: 100, output: 22, otherCost: 300000, bank: cash }, al()));
    o.runs = DB.thuRuns.map(x => [x.soyCost, x.cost, x.unit, x.yield, x.yieldPct]);
    o.soy = thuSoy();
    apply(thuSellOps({ date: '2026-11-07', customerId: C[0].id, items: [{ product: 'tahu', qty: 80, price: 40000 }, { product: 'tempe', qty: 10, price: 80000 }], okara: 200, okaraPrice: 500 }, al()));
    o.sale = [salesTotals(DB.invoices[0]).total, DB.thuSales[0].items.map(i => i.cost)];
    o.e2 = err(() => thuSellOps({ date: '2026-11-08', customerId: C[0].id, items: [], okara: 100, okaraPrice: 500 }, al()));
    o.e3 = err(() => thuSellOps({ date: '2026-11-08', customerId: C[0].id, items: [{ product: 'tahu', qty: 20, price: 1 }] }, al()));
    o.e4 = err(() => thuSellOps({ date: '2026-11-08', customerId: C[0].id, items: [{ product: 'tahu', qty: 1, price: 0 }] }, al()));
    apply(thuWasteOps({ date: '2026-11-08', product: 'tahu', qty: 16, reason: 'asam' }, al()));
    o.ts = thuStats();
    o.tbal = { soy: bal('thu_soy'), fg: bal('thu_fg'), sale: bal('thu_sale'), okara: bal('thu_okara'), cogs: bal('thu_cogs'), waste: bal('thu_waste') };

    apply(bakProdOps({ date: '2026-11-10', bank: cash, items: [{ product: 'tawar', qty: 100, cost: 800000 }, { product: 'manis', qty: 300, cost: 750000 }, { product: 'donat', qty: 200, cost: 400000 }] }, al()));
    o.e5 = err(() => bakProdOps({ date: '2026-11-10', bank: cash, items: [{ product: 'tawar', qty: 1, cost: 0 }] }, al()));
    apply(bakDropOps({ date: '2026-11-10', customerId: C[0].id, items: [{ product: 'tawar', qty: 40 }, { product: 'manis', qty: 100 }] }, al()));
    apply(bakDropOps({ date: '2026-11-10', customerId: C[1].id, items: [{ product: 'donat', qty: 100 }, { product: 'manis', qty: 50 }] }, al()));
    o.e6 = err(() => bakDropOps({ date: '2026-11-11', customerId: C[1].id, items: [{ product: 'tawar', qty: 70 }] }, al()));
    const D = i => DB.bakDrops[i];
    o.e7 = err(() => bakSettleOps(D(0), { date: '2026-11-12', returned: { tawar: 41 } }, al()));
    apply(bakSettleOps(D(0), { date: '2026-11-12', returned: { tawar: 4, manis: 30 } }, al()));
    o.set1 = [D(0).revenue, D(0).cogs, D(0).bs, salesTotals(DB.invoices[DB.invoices.length - 1]).total];
    o.e8 = err(() => bakSettleOps(D(0), { date: '2026-11-13', returned: {} }, al()));
    o.late = bakOverdue('2026-11-15').map(d => d.number);
    apply(bakSettleOps(D(1), { date: '2026-11-15', returned: { donat: 10, manis: 50 } }, al()));
    o.set2 = [D(1).revenue, D(1).cogs, D(1).bs];
    o.stores = bakStoreStats().map(x => [x.qty, x.sold, x.returned, x.retPct, x.revenue, x.bs]);
    o.stock = ['tawar', 'manis', 'donat'].map(p => bakStock(p));
    o.bbal = { fg: bal('bak_fg'), consign: bal('bak_consign'), sale: bal('bak_sale'), cogs: bal('bak_cogs'), bs: bal('bak_bs') };
    o.tb = tb();
    return o; })()`);
  assert.equal(r.e1, "Stok kedelai hanya 800 kg");
  assert.deepEqual(r.runs, [[2200000, 2800000, 29166.67, 0.48, 96], [1123077, 1423077, 64685.32, 0.22, 88]]);
  assert.deepEqual(r.soy, {"qty": 1200, "value": 13476923, "avg": 11230.77});
  assert.deepEqual(r.sale, [4100000, [2333333.6, 646853.2]]);
  assert.equal(r.e2, "Stok ampas hanya 40 kg");
  assert.equal(r.e3, "Stok Tahu hanya 16 papan");
  assert.equal(r.e4, "Isi harga Tahu");
  assert.deepEqual(r.ts, {"tahu": {"runs": 1, "soy": 200, "output": 96, "yield": 0.48, "unit": 29166.67, "waste": 16, "stock": {"qty": 0, "value": 0, "avg": 0}}, "tempe": {"runs": 1, "soy": 100, "output": 22, "yield": 0.22, "unit": 64685.32, "waste": 0, "stock": {"qty": 12, "value": 776223.8, "avg": 64685.32}}});
  assert.deepEqual(r.tbal, {"soy": 13476923, "fg": 776223.8, "sale": 4000000, "okara": 100000, "cogs": 2980186.8, "waste": 466666.4});
  assert.equal(r.e5, "Isi biaya produksi Roti tawar");
  assert.equal(r.e6, "Stok Roti tawar hanya 60 pcs");
  assert.equal(r.e7, "Sisa Roti tawar 0–40");
  assert.deepEqual(r.set1, [819000, 463000, 107000, 819000]);
  assert.equal(r.e8, "Titipan TTP-0001 sudah direkap");
  assert.deepEqual(r.late, ["TTP-0002"]);
  assert.deepEqual(r.set2, [315000, 180000, 145000]);
  assert.deepEqual(r.stores, [[150, 90, 60, 40, 315000, 145000], [140, 106, 34, 24.29, 819000, 107000]]);
  assert.deepEqual(r.stock, [{"qty": 60, "value": 480000, "avg": 8000}, {"qty": 150, "value": 375000, "avg": 2500}, {"qty": 100, "value": 200000, "avg": 2000}]);
  assert.deepEqual(r.bbal, {"fg": 1055000, "consign": 0, "sale": 1134000, "cogs": 643000, "bs": 252000});
  assert.deepEqual(r.tb, 0);
});
