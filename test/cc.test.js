'use strict';
/* Uji Batch CC: MLM & penerbit */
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
    apply(indAcctOps('mlm')); apply(indAcctOps('penerbit')); DB.company.taxRate = 0; 0`, c);
  return code => JSON.parse(JSON.stringify(vm.runInContext(code, c)) ?? 'null');
}

test('MLM: jaringan, tutup poin, bonus sponsor/level/peringkat, PPh 21 kumulatif, pembayaran; penerbit: oplah, uang muka royalti, titip jual & retur, laporan royalti, cadangan retur', () => {
  const run = ctx();
  const r = run(`(() => { const C = DB.customers, V = DB.vendors, inc = DB.accounts.find(a => a.type === 'income' && !a.sys) || DB.accounts.find(a => a.type === 'income');
  const buy = (cu, date, amt) => apply([{ coll: 'invoices', data: ind3Inv(cu, date, [{ itemId: '', desc: 'Produk', qty: 1, rate: amt, taxable: false, incAcct: inc.id }], {}) }]);
  const A = apply(mlmJoinOps({ name: 'Ani', customerId: C[0].id, npwp: '1' }, { date: '2026-11-01' })).find(o => o.coll === 'mlmMembers').data;
  const eSp = err(() => mlmJoinOps({ name: 'X', customerId: C[1].id }, { date: '2026-11-01' }));
  const B = apply(mlmJoinOps({ name: 'Budi', customerId: C[1].id, sponsorId: A.id }, { date: '2026-11-01' })).find(o => o.coll === 'mlmMembers').data;
  const Cc = apply(mlmJoinOps({ name: 'Citra', customerId: C[2].id, sponsorId: A.id }, { date: '2026-11-01', starter: false })).find(o => o.coll === 'mlmMembers').data;
  const D = apply(mlmJoinOps({ name: 'Dodi', customerId: C[3].id, sponsorId: B.id }, { date: '2026-11-01' })).find(o => o.coll === 'mlmMembers').data;
  const eDup = err(() => mlmJoinOps({ name: 'Y', customerId: C[3].id, sponsorId: A.id }, { date: '2026-11-01' }));
  buy(C[0].id, '2026-11-05', 150000); buy(C[1].id, '2026-11-06', 2e6); buy(C[2].id, '2026-11-07', 50000); buy(C[3].id, '2026-11-08', 1e6);
  const calc = mlmCalc('2026-11'), rows = Object.fromEntries(calc.rows.map(x => [x.m.name, [x.pv, x.q, x.gpv, x.rank, x.sponsor, x.level, x.lead, x.gross]]));
  const run1 = apply(mlmRunOps('2026-11', { date: '2026-11-30' }))[1].data;
  const eRun = err(() => mlmRunOps('2026-11', { date: '2026-11-30' }));
  buy(C[0].id, '2026-12-05', 150000); buy(C[1].id, '2026-12-06', 2e6);
  const run2 = apply(mlmRunOps('2026-12', { date: '2026-12-31' }))[1].data;
  apply(mlmPayOps(byId('mlmRuns', run1.id), { date: '2026-12-05', bank: cash }));
  const ePay = err(() => mlmPayOps(byId('mlmRuns', run1.id), { date: '2026-12-05', bank: cash }));
  const reg = bal('mlm_reg');
  /* Penerbit */
  apply([{ coll: 'items', data: { id: 'B1', name: 'Novel Senja', type: 'inventory', cost: 0, price: 100000, active: true } }]);
  const eT = err(() => ryTitleOps({ title: 'X', authorId: V[1].id, itemId: 'B1', royaltyPct: 60 }));
  const t = apply(ryTitleOps({ title: 'Novel Senja', isbn: '978-623-000', authorId: V[1].id, itemId: 'B1', listPrice: 100000, royaltyPct: 10, basis: 'list' }))[0].data;
  apply(ryPrintOps(byId('ryTitles', t.id), { date: '2026-12-01', vendorId: V[0].id, qty: 1000, unitCost: 15000 }));
  const cost1 = getItem('B1').cost;
  apply(ryAdvanceOps(byId('ryTitles', t.id), { date: '2026-12-01', amount: 2e6, bank: cash }));
  apply([{ coll: 'invoices', data: ind3Inv(C[4].id, '2026-12-05', [{ itemId: 'B1', desc: 'Novel Senja', qty: 100, rate: 65000, taxable: false }], {}) }]);
  apply(ryConsignOps(byId('ryTitles', t.id), { date: '2026-12-06', storeId: C[5].id, kind: 'ship', qty: 300 }));
  const eShip = err(() => ryConsignOps(byId('ryTitles', t.id), { date: '2026-12-06', storeId: C[5].id, kind: 'ship', qty: 5000 }));
  const sold = apply(ryConsignOps(byId('ryTitles', t.id), { date: '2026-12-20', storeId: C[5].id, kind: 'sold', qty: 120, discPct: 35 }))[0].data;
  apply(ryConsignOps(byId('ryTitles', t.id), { date: '2026-12-21', storeId: C[5].id, kind: 'return', qty: 30 }));
  const eRet = err(() => ryConsignOps(byId('ryTitles', t.id), { date: '2026-12-21', storeId: C[5].id, kind: 'return', qty: 200 }));
  const stock1 = qtyOnHand(getItem('B1')), consBal = ryConsBal(byId('ryTitles', t.id));
  apply(ryPrintOps(byId('ryTitles', t.id), { date: '2026-12-22', vendorId: V[0].id, qty: 500, unitCost: 18000 }));
  const cost2 = getItem('B1').cost;
  const S = rySales(byId('ryTitles', t.id), '2026-01-01', '2026-12-31');
  apply(ryStatementOps(byId('ryTitles', t.id), { from: '2026-01-01', to: '2026-12-31', date: '2026-12-31' }));
  const eOv = err(() => ryStatementOps(byId('ryTitles', t.id), { from: '2026-06-01', to: '2026-12-31', date: '2026-12-31' }));
  const st = byId('ryTitles', t.id).statements[0];
  apply(ryPayOps(byId('ryTitles', t.id), { date: '2026-12-31', bank: cash }));
  apply(ryReserveOps('2026-12', { date: '2026-12-31', pct: 20 }));
  const eRes = err(() => ryReserveOps('2026-12', { date: '2026-12-31' }));
  return { eSp, eDup, rows, bv: calc.bv, ratio: calc.ratio, run1: { gross: run1.gross, pph: run1.pph, rows: run1.rows.map(x => [x.gross, x.pph]) }, eRun, run2: run2.rows.map(x => [x.gross, x.pph]), ePay, reg,
    eT, cost1, sold: salesTotals(sold).total, eShip, eRet, stock1, consBal, cost2, S, st: [st.qty, st.base, st.royalty, st.recoup, st.payable], eOv, eRes,
    end: ['mlm_pay', 'mlm_bonus', 'ry_adv', 'ry_consign', 'ry_pay', 'ry_refund', 'ry_sales', 'ry_retres', 'ry_exp', 'ry_cogs', 'pph21', 'pph23'].map(k => bal(k)), tb: tb() }; })()`);
  assert.match(r.eSp, /Pilih sponsor/); assert.match(r.eDup, /sudah terdaftar/);
  assert.deepEqual(r.rows, { Ani: [150, true, 3200, 'Silver', 205000, 132500, 32000, 369500], Budi: [2000, true, 3000, 'Silver', 100000, 50000, 30000, 180000], Citra: [50, false, 50, '', 0, 0, 0, 0], Dodi: [1000, true, 1000, 'Silver', 0, 0, 10000, 10000] });
  assert.equal(r.bv, 3.2e6); assert.equal(r.ratio, 17.48);
  assert.deepEqual(r.run1, { gross: 559500, pph: 13987, rows: [[369500, 9237], [180000, 4500], [10000, 250]] }); assert.match(r.eRun, /sudah dihitung/);
  assert.deepEqual(r.run2, [[321500, 8038], [20000, 500]], 'PPh 21 kumulatif setahun'); assert.match(r.ePay, /sudah dibayar/); assert.equal(r.reg, 450000, '3 starter kit');
  assert.match(r.eT, /Royalti/); assert.equal(r.cost1, 15000); assert.equal(r.sold, 7.8e6); assert.match(r.eShip, /hanya/); assert.match(r.eRet, /hanya 150/);
  assert.equal(r.stock1, 630); assert.equal(r.consBal, 150); assert.equal(r.cost2, round2((630 * 15000 + 500 * 18000) / 1130));
  assert.deepEqual([r.S.qty, r.S.direct, r.S.consign], [220, 100, 120]); assert.deepEqual(r.st, [220, 22e6, 2.2e6, 2e6, 200000]); assert.match(r.eOv, /tumpang tindih/); assert.match(r.eRes, /sudah dicatat/);
  assert.deepEqual(r.end, [321500 + 20000, 559500 + 341500, 0, 2.25e6, 0, 1.3e6, 7.8e6, -1.3e6, 2.2e6, 1.8e6, 13987, 300000 + 30000]);
  assert.equal(r.tb, 0);
});
function round2(x) { return Math.round(x * 100) / 100; }
