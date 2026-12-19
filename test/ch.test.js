'use strict';
/* Uji Batch CH: laboratorium & optik */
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
    apply(indAcctOps('lab')); apply(indAcctOps('optik')); DB.company.taxRate = 11; 0`, c);
  return code => JSON.parse(JSON.stringify(vm.runInContext(code, c)) ?? 'null');
}

test('Lab: katalog & nilai rujukan, order penjamin/diskon, hasil H/L + reagen keluar stok, TAT, jasa perujuk + PPh 21; optik: resep, uang muka, lensa dalam proses, penyerahan dengan BPJS per kelas & syarat', () => {
  const run = ctx();
  const r = run(`(() => { const C = DB.customers, V = DB.vendors, eq = DB.accounts.find(a => a.type === 'equity').id;
  apply([{ coll: 'items', data: { id: 'RG1', name: 'Reagen glukosa', type: 'inventory', cost: 5000, price: 0, active: true } }, { coll: 'items', data: { id: 'FR1', name: 'Frame titanium', type: 'inventory', cost: 150000, price: 400000, active: true } },
    { coll: 'stockAdjustments', data: { id: 'SA0', number: 'SA-0', date: '2026-10-01', warehouseId: defaultWh()?.id, acct: eq, lines: [{ itemId: 'RG1', counted: '', diff: 10, cost: 5000 }, { itemId: 'FR1', counted: '', diff: 2, cost: 150000 }] } }]);
  apply(lbTestOps({ code: 'GLU', name: 'Glukosa puasa', cat: 'kimia', price: 50000, unit: 'mg/dL', lo: 70, hi: 110, reagents: [{ itemId: 'RG1', qty: 1 }] }));
  apply(lbTestOps({ code: 'HB', name: 'Hemoglobin', cat: 'hema', price: 40000, unit: 'g/dL', lo: 12, hi: 16, reagents: [{ itemId: 'RG1', qty: 2 }] }));
  apply(lbTestOps({ code: 'RO', name: 'Rontgen thorax', cat: 'rad', price: 150000 }));
  apply(lbTestOps({ code: 'BIG', name: 'Panel besar', price: 10000, reagents: [{ itemId: 'RG1', qty: 50 }] }));
  const eCode = err(() => lbTestOps({ code: 'GLU', name: 'x', price: 1 }));
  const o1 = apply(lbOrderOps({ patient: 'Ani', payerId: C[0].id, referrerId: V[0].id, tests: ['GLU', 'HB'] }, { date: '2026-11-03' }))[1].data;
  const o2 = apply(lbOrderOps({ patient: 'Budi', payerId: C[1].id, disc: 10, referrerId: V[0].id, tests: ['RO', 'GLU'] }, { date: '2026-11-05' }))[1].data;
  const o3 = apply(lbOrderOps({ patient: 'Cici', payerId: C[0].id, tests: ['HB'] }, { date: '2026-11-06' }))[1].data;
  const o4 = apply(lbOrderOps({ patient: 'Dedi', payerId: C[0].id, tests: ['BIG'] }, { date: '2026-11-06' }))[1].data;
  const eUnk = err(() => lbOrderOps({ patient: 'X', payerId: C[0].id, tests: ['ZZ'] }, { date: '2026-11-06' }));
  const eMiss = err(() => lbResultOps(o1, { date: '2026-11-04', values: { GLU: 150 } }));
  apply(lbResultOps(o1, { date: '2026-11-04', values: { GLU: 150, HB: 11.5 } }));
  apply(lbResultOps(o2, { date: '2026-11-07', values: { RO: 'Normal', GLU: 90 } }));
  apply(lbResultOps(o3, { date: '2026-11-06', values: { HB: 13 } }));
  const eStock = err(() => lbResultOps(o4, { date: '2026-11-07', values: { BIG: 1 } }));
  const eAgain = err(() => lbResultOps(byId('labOrders', o1.id), { date: '2026-11-04', values: { GLU: 1, HB: 1 } }));
  const refc = lbRefCalc('2026-11'); apply(lbRefOps('2026-11', { date: '2026-11-30' }));
  const eRef = err(() => lbRefOps('2026-11', { date: '2026-11-30' }));
  const pj = apply(lbRefPayOps(V[0].id, { date: '2026-12-05', bank: cash }))[0].data;
  const ePay = err(() => lbRefPayOps(V[0].id, { date: '2026-12-05', bank: cash }));
  const K = lbStats('2026-11');
  /* Optik */
  const A = apply(ocOrderOps({ customerId: C[2].id, rx: { od: { sph: -1.5, cyl: -0.5, axis: 180 }, os: { sph: -1.25 }, pd: 62 }, frameItemId: 'FR1', framePrice: 400000, lensDesc: 'Single vision 1.56', lensPrice: 600000, lensVendorId: V[1].id, lensCost: 250000, dp: 300000 }, { date: '2026-11-01', bank: cash })).find(o => o.coll === 'ocOrders').data;
  const eEarly = err(() => ocDeliverOps(A, { date: '2026-11-02' }));
  apply(ocLensReceiveOps(A, { date: '2026-11-08' }));
  const dA = apply(ocDeliverOps(byId('ocOrders', A.id), { date: '2026-11-10' })), invA = dA.find(o => o.coll === 'invoices').data;
  const eTwice = err(() => ocDeliverOps(byId('ocOrders', A.id), { date: '2026-11-11' }));
  const eMin = err(() => ocOrderOps({ customerId: C[3].id, rx: { od: { sph: -0.25 }, os: {} }, lensPrice: 300000, lensVendorId: V[1].id, bpjsClass: 3, bpjsCustomerId: C[4].id }, { date: '2026-11-12' }));
  const B = apply(ocOrderOps({ customerId: C[3].id, rx: { od: { sph: -1 }, os: { sph: -1 } }, lensPrice: 300000, lensVendorId: V[1].id, lensCost: 120000, bpjsClass: 3, bpjsCustomerId: C[4].id }, { date: '2026-11-12' }))[0].data;
  apply(ocLensReceiveOps(B, { date: '2026-11-15' }));
  const dB = apply(ocDeliverOps(byId('ocOrders', B.id), { date: '2026-11-16' })).filter(o => o.coll === 'invoices').map(o => [partyName('customers', o.data.customerId) === partyName('customers', C[4].id), salesTotals(o.data).total]);
  const e2y = err(() => ocOrderOps({ customerId: C[3].id, rx: { od: { sph: -2 } }, lensPrice: 1, lensVendorId: V[1].id, bpjsClass: 3, bpjsCustomerId: C[4].id }, { date: '2028-11-01' }));
  const ok2y = err(() => ocOrderOps({ customerId: C[3].id, rx: { od: { sph: -2 } }, lensPrice: 1, lensVendorId: V[1].id, bpjsClass: 3, bpjsCustomerId: C[4].id }, { date: '2028-11-16' }));
  const S = ocStats('2026-11-20');
  return { eCode, amts: [o1.amount, o2.amount], eUnk, eMiss, res1: byId('labOrders', o1.id).results.map(x => x.flag), res2: byId('labOrders', o2.id).results.map(x => x.flag), stock: qtyOnHand(getItem('RG1')), eStock, eAgain, refc: refc.map(x => [x.base, x.fee, x.orders.length]), eRef, pj: pj.lines.map(l => [l.debit, l.credit]), ePay, K: [K.orders, K.tests, K.pending, K.abnormal, K.tat, K.rev, K.reagent],
    eEarly, invA: [salesTotals(invA).total, invoiceBalance(byId('invoices', invA.id))], warr: byId('ocOrders', A.id).warrantyUntil, eTwice, eMin, dB, e2y, ok2y, S: [S.waiting, S.ready, S.dp, S.bpjsAr, S.month], frame: qtyOnHand(getItem('FR1')),
    bals: ['lb_rev', 'lb_reagent', 'lb_ref', 'lb_ref_pay', 'pph21', 'oc_dp', 'oc_wip', 'oc_rev', 'oc_cogs'].map(bal), tb: tb() }; })()`);
  assert.match(r.eCode, /sudah dipakai/); assert.deepEqual(r.amts, [90000, 180000]); assert.match(r.eUnk, /tidak ada di katalog/); assert.match(r.eMiss, /Isi hasil HB/);
  assert.deepEqual(r.res1, ['H', 'L']); assert.deepEqual(r.res2, ['', '']); assert.equal(r.stock, 4); assert.match(r.eStock, /hanya 4/); assert.match(r.eAgain, /sudah diinput/);
  assert.deepEqual(r.refc, [[270000, 27000, 2]]); assert.match(r.eRef, /Tidak ada rujukan/);
  assert.deepEqual(r.pj, [[27000, 0], [0, 675], [0, 26325]]); assert.match(r.ePay, /Tidak ada jasa/);
  assert.deepEqual(r.K, [4, 6, 1, 2, 1, 320000, 30000]);
  assert.match(r.eEarly, /belum diterima/); assert.deepEqual(r.invA, [1000000, 700000]); assert.equal(r.warr, '2027-05-10'); assert.match(r.eTwice, /sudah diserahkan/);
  assert.match(r.eMin, /tidak memenuhi syarat/); assert.deepEqual(r.dB, [[false, 135000], [true, 165000]]);
  assert.match(r.e2y, /sekali per 2 tahun/); assert.equal(r.ok2y, '');
  assert.deepEqual(r.S, [0, 0, 0, 165000, 2]); assert.equal(r.frame, 1);
  assert.deepEqual(r.bals, [320000, 30000, 27000, 0, 675, 0, 0, 900000, 370000]);
  assert.equal(r.tb, 0);
});
