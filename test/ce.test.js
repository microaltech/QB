'use strict';
/* Uji Batch CE: cukai hasil tembakau & MMEA */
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
    apply(indAcctOps('rokok')); apply(indAcctOps('mmea')); DB.company.taxRate = 11; 0`, c);
  return code => JSON.parse(JSON.stringify(vm.runInContext(code, c)) ?? 'null');
}

test('Rokok: pita cukai CK-1 tunai/penundaan dengan pajak rokok & PPN HT, pelekatan rata-rata, pita rusak, pelunasan FIFO, HTP; MMEA: golongan, cukai per liter, izin pembeli', () => {
  const run = ctx();
  const r = run(`(() => { const C = DB.customers;
  apply([{ coll: 'items', data: { id: 'R1', name: 'Kretek 12', type: 'inventory', cost: 0, price: 25000, active: true } }, { coll: 'items', data: { id: 'W1', name: 'Whisky 620 ml', type: 'inventory', cost: 200000, price: 350000, active: true } },
    { coll: 'stockAdjustments', data: { id: 'SA0', number: 'SA-0', date: '2026-10-01', warehouseId: defaultWh()?.id, acct: DB.accounts.find(a => a.type === 'equity').id, lines: [{ itemId: 'W1', counted: '', diff: 10, cost: 200000 }] } }]);
  const eP = err(() => exProductOps({ name: 'X', kind: 'ZZ', isi: 12, hje: 1, tarif: 1 }));
  const p0 = apply(exProductOps({ name: 'Kretek Jaya 12', kind: 'SKM', tier: 'I', isi: 12, hje: 2000, tarif: 1231, itemId: 'R1' }))[0].data;
  const eDupItem = err(() => exProductOps({ name: 'Y', kind: 'SKT', isi: 12, hje: 1000, tarif: 100, itemId: 'R1' }));
  const c1 = exCalc(p0, 1000);
  apply(exOrderOps(p0, { date: '2026-11-02', qty: 1000, bank: cash }));
  apply(exOrderOps(byId('exProducts', p0.id), { date: '2026-11-20', qty: 500, deferred: true }));
  const eBank = err(() => exOrderOps(byId('exProducts', p0.id), { date: '2026-11-20', qty: 1 }));
  apply(exUseOps(byId('exProducts', p0.id), { date: '2026-11-25', qty: 600 }));
  apply(exUseOps(byId('exProducts', p0.id), { date: '2026-11-26', qty: 100, waste: true, note: 'sobek' }));
  const eUse = err(() => exUseOps(byId('exProducts', p0.id), { date: '2026-11-27', qty: 801 }));
  apply(exUseOps(byId('exProducts', p0.id), { date: '2026-11-28', qty: 800 }));
  const pz = byId('exProducts', p0.id);
  apply(exPayOps({ date: '2026-12-10', amount: 5e6, bank: cash }));
  const ePay = err(() => exPayOps({ date: '2026-12-10', amount: 5e6, bank: cash }));
  const D = exDeferred('2027-01-15');
  apply([{ coll: 'invoices', data: ind3Inv(C[0].id, '2026-12-01', [{ itemId: 'R1', desc: 'Kretek', qty: 10, rate: 22000, taxable: false }], {}) }]);
  const htp = exHtp(byId('exProducts', p0.id), '2026-12-01', '2026-12-31');
  /* MMEA */
  const eAbv = err(() => mmProductOps({ name: 'Spiritus', itemId: 'W1', vol: 1, abv: 70 }));
  const m0 = apply(mmProductOps({ name: 'Whisky Nusantara', itemId: 'W1', vol: 0.62, abv: 40 }))[0].data;
  apply(mmReleaseOps(m0, { date: '2026-12-01', qty: 100, bank: cash })); apply(mmReleaseOps(byId('mmProducts', m0.id), { date: '2026-12-02', qty: 50, deferred: true }));
  apply(mmLicenseOps({ customerId: C[0].id, type: 'skpla', number: 'SKPL-1', expires: '2027-06-30' }));
  apply(mmLicenseOps({ customerId: C[1].id, type: 'hrb', number: 'HRB-1', expires: '2026-11-30' }));
  apply(mmLicenseOps({ customerId: C[2].id, type: 'dist', number: 'DST-1', expires: '2027-12-31' }));
  const sell = (c, q) => err(() => apply(mmSellOps(C[c].id, { date: '2026-12-05', lines: [{ productId: m0.id, qty: q }], taxRate: 11 })));
  const eA = sell(0, 1), eExp = sell(1, 1), eNone = sell(3, 1), eStock = sell(2, 11), ok = sell(2, 4);
  const rep = mmReport('2026-12-01', '2026-12-31');
  return { eP, eDupItem, c1, eBank, eUse, end: [pz.stampQty, pz.stampVal], moves: pz.moves.filter(m => m.kind !== 'order').map(m => m.value), ePay, D: D.map(d => [d.due, d.open]), htp, eAbv, m0: [m0.gol, m0.tarif], eA, eExp, eNone, eStock, ok, rep: rep.map(x => [x.gol, x.qty, x.liters, x.amount]),
    bals: ['ex_stamp', 'ex_pay', 'ex_cogs', 'ex_waste', 'mm_cukai', 'mm_pay'].map(bal), tb: tb() }; })()`);
  assert.match(r.eP, /Isi nama/); assert.match(r.eDupItem, /sudah dipakai/);
  assert.deepEqual(r.c1, { btg: 12000, cukai: 14772000, pr: 1477200, ppnHt: 2376000, total: 18625200 });
  assert.match(r.eBank, /akun bank/); assert.match(r.eUse, /hanya 800 keping/);
  assert.deepEqual(r.end, [0, 0]); assert.deepEqual(r.moves, [11175120, 1862520, 14900160]);
  assert.match(r.ePay, /hanya/); assert.deepEqual(r.D, [['2027-01-19', 4312600]]);
  assert.equal(r.htp.perBtg, 1833.33); assert.equal(r.htp.low, true);
  assert.match(r.eAbv, /55%/); assert.deepEqual(r.m0, ['C', 139000]);
  assert.match(r.eA, /tidak mencakup Golongan C/); assert.match(r.eExp, /berakhir/); assert.match(r.eNone, /belum memiliki izin/); assert.match(r.eStock, /Stok .* hanya 10/); assert.equal(r.ok, '');
  assert.deepEqual(r.rep, [['C', 4, 2.48, 1400000]]);
  assert.deepEqual(r.bals, [0, 4312600, 11175120 + 14900160 + 220000 * 0, 1862520, 8618000 + 4309000, 4309000]);
  assert.equal(r.tb, 0);
});
