'use strict';
/* Uji Batch CI: penggilingan padi & sistem resi gudang */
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
    apply(indAcctOps('rmu')); apply(indAcctOps('srg')); DB.company.taxRate = 11; 0`, c);
  return code => JSON.parse(JSON.stringify(vm.runInContext(code, c)) ?? 'null');
}


test('RMU: refraksi KA & hampa, HPP rata-rata gabah, giling dengan produk sampingan NRV, rendemen & susut, maklon; SRG: resi, sewa simpan bulanan, jaminan, pengeluaran sebagian', () => {
  const run = ctx();
  const r = run(`(() => { const C = DB.customers, V = DB.vendors;
  const it = (id, name, price) => ({ coll: 'items', data: { id, name, type: 'inventory', cost: 0, price, active: true } });
  apply([it('GB', 'Gabah GKP', 0), it('BR', 'Beras medium', 12000), it('DD', 'Dedak', 3000), it('MN', 'Menir', 5000), it('SK', 'Sekam', 300)]);
  const net1 = rmuNet(10000, 20, 5), netStd = rmuNet(5000, 13, 2);
  apply(rmuBuyOps({ vendorId: V[0].id, itemId: 'GB', gross: 10000, ka: 20, hampa: 5, price: 6000 }, { date: '2026-11-02' }));
  const c1 = getItem('GB').cost;
  apply(rmuBuyOps({ vendorId: V[1].id, itemId: 'GB', gross: 5000, ka: 13, hampa: 2, price: 6600 }, { date: '2026-11-03' }));
  const c2 = getItem('GB').cost, eBuy = err(() => rmuBuyOps({ vendorId: V[0].id, itemId: 'GB', gross: 0, price: 1 }, { date: '2026-11-03' }));
  const by = [{ itemId: 'DD', qty: 800, price: 3000 }, { itemId: 'MN', qty: 500 }, { itemId: 'SK', qty: 2000, price: 300 }];
  const eStock = err(() => rmuRunOps({ gabahItemId: 'GB', qtyIn: 99999, mainItemId: 'BR', mainQty: 1, byproducts: [] }, { date: '2026-11-05', bank: cash }));
  const eOver = err(() => rmuRunOps({ gabahItemId: 'GB', qtyIn: 1000, mainItemId: 'BR', mainQty: 1200, byproducts: [] }, { date: '2026-11-05', bank: cash }));
  const eNrv = err(() => rmuRunOps({ gabahItemId: 'GB', qtyIn: 100, mainItemId: 'BR', mainQty: 50, byproducts: [{ itemId: 'DD', qty: 40, price: 900000 }] }, { date: '2026-11-05', bank: cash }));
  const run1 = apply(rmuRunOps({ gabahItemId: 'GB', qtyIn: 10000, mainItemId: 'BR', mainQty: 6200, conv: 3000000, byproducts: by }, { date: '2026-11-05', bank: cash })).find(o => o.coll === 'rmRuns').data;
  apply(rmuMaklonOps({ customerId: C[0].id, kg: 2000 }, { date: '2026-11-06' }));
  const K = rmuStats('2026-11');
  const onGB = qtyOnHand(getItem('GB')), onBR = qtyOnHand(getItem('BR')), onSK = qtyOnHand(getItem('SK'));
  /* SRG */
  apply(srgDepositOps({ depositorId: C[0].id, commodity: 'Gabah', qty: 50000, price: 6000 }, { date: '2026-10-10' }));
  apply(srgDepositOps({ depositorId: C[1].id, commodity: 'Jagung', qty: 20000, price: 5000 }, { date: '2026-11-20' }));
  const eCap = err(() => srgDepositOps({ depositorId: C[0].id, commodity: 'Gabah', qty: 2000000, price: 1 }, { date: '2026-11-20' }));
  const [r1, r2] = DB.srgReceipts;
  const fee1 = apply(srgFeeOps('2026-11', { date: '2026-11-30' })).filter(o => o.coll === 'invoices').map(o => salesTotals(o.data).total);
  const eFee = err(() => srgFeeOps('2026-11', { date: '2026-11-30' }));
  const eLtv = err(() => srgPledgeOps(byId('srgReceipts', r1.id), { date: '2026-12-01', lender: 'Bank X', amount: 250000000 }));
  apply(srgPledgeOps(byId('srgReceipts', r1.id), { date: '2026-12-01', lender: 'Bank X', amount: 200000000 }));
  const eLien = err(() => srgWithdrawOps(byId('srgReceipts', r1.id), { date: '2026-12-10', qty: 1000 }));
  const sPl = srgStats('2026-12-15');
  apply(srgReleaseOps(byId('srgReceipts', r1.id), { date: '2026-12-14' }));
  const w1 = apply(srgWithdrawOps(byId('srgReceipts', r1.id), { date: '2026-12-15', qty: 20000 }))[0].data;
  const fee2 = apply(srgFeeOps('2026-12', { date: '2026-12-31' })).filter(o => o.coll === 'invoices').map(o => salesTotals(o.data).total);
  const w2 = apply(srgWithdrawOps(byId('srgReceipts', r1.id), { date: '2026-12-20' }))[0].data;
  const R1 = byId('srgReceipts', r1.id), S = srgStats('2026-12-20');
  return { net1, netStd, c1, c2, eBuy, eStock, eOver, eNrv, run1, K, onGB, onBR, onSK, costBR: getItem('BR').cost, conv: bal('rm_conv'), maklon: bal('rm_maklon'), eCap, fee1, eFee, eLtv, eLien, sPl: [sPl.pledged, sPl.loans], w1: salesTotals(w1).total, fee2, w2: salesTotals(w2).total, R1: [R1.status, R1.qty, R1.outs.length, R1.liens.length], S: [S.receipts, S.kg, S.util], rev: bal('srg_rev'), hand: bal('srg_handling'), tb: tb() }; })()`);
  assert.equal(r.net1, 9116); assert.equal(r.netStd, 5000); assert.equal(r.c1, 6000); assert.equal(r.c2, 6212.52);
  assert.match(r.eBuy, /berat bruto/); assert.match(r.eStock, /14\.116 kg/); assert.match(r.eOver, /melebihi gabah/); assert.match(r.eNrv, /produk sampingan melebihi/);
  assert.equal(r.run1.inCost, 62125200); assert.equal(r.run1.mainCost, 9616.97); assert.equal(r.run1.susut, 500); assert.equal(r.run1.rendemen, 62); assert.equal(r.run1.susutPct, 5);
  assert.deepEqual([r.K.gross, r.K.net, r.K.refPct, r.K.hpp, r.K.maklonKg], [15000, 14116, 5.89, 9616.97, 2000]);
  assert.deepEqual([r.onGB, r.onBR, r.onSK, r.costBR], [4116, 6200, 2000, 9616.97]);
  assert.ok(Math.abs(r.conv) < 20, 'biaya konversi terserap ke persediaan (sisa pembulatan)'); assert.equal(r.maklon, 300000);
  assert.match(r.eCap, /Kapasitas/); assert.deepEqual(r.fee1, [2500000, 500000]); assert.match(r.eFee, /Tidak ada sewa/); assert.match(r.eLtv, /210\.000\.000/); assert.match(r.eLien, /bebaskan jaminan/);
  assert.deepEqual(r.sPl, [1, 200000000]); assert.equal(r.w1, 1650000); assert.deepEqual(r.fee2, [500000]); assert.equal(r.w2, 600000);
  assert.deepEqual(r.R1, ['out', 0, 2, 1]); assert.deepEqual(r.S, [1, 20000, 1.33]); assert.equal(r.rev, 4750000); assert.equal(r.hand, 2400000); assert.equal(r.tb, 0);
});
