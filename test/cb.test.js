'use strict';
/* Uji Batch CB: pelayaran & bongkar muat */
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
    apply(indAcctOps('pelayaran')); apply(indAcctOps('pbm')); DB.company.taxRate = 11; 0`, c);
  return code => JSON.parse(JSON.stringify(vm.runInContext(code, c)) ?? 'null');
}

test('Pelayaran: freight + demurrage, time charter dengan off-hire, despatch, PPh 15 dipotong/disetor, laba & TCE; PBM: shift, TKBM & alat, tagihan, PPh 23, produktivitas', () => {
  const run = ctx();
  const r = run(`(() => { const C = DB.customers, V = DB.vendors;
  const eNew = err(() => vyVoyageOps({ vessel: 'X', type: 'time', customerId: C[0].id, start: '2026-11-01' }));
  const v1 = apply(vyVoyageOps({ vessel: 'MV Bahari Jaya', type: 'voyage', customerId: C[0].id, from: 'Samarinda', to: 'Cilegon', start: '2026-11-01', end: '2026-11-10', cargo: 'Batu bara', unit: 'MT', qty: 7500, rate: 120000, laytime: 72, demRate: 25e6 }))[0].data;
  apply(vyCostOps(byId('vyVoyages', v1.id), { date: '2026-11-02', kind: 'bunker', amount: 150e6, bank: cash }));
  apply(vyCostOps(byId('vyVoyages', v1.id), { date: '2026-11-05', kind: 'port', amount: 40e6, vendorId: V[0].id }));
  apply(vyCostOps(byId('vyVoyages', v1.id), { date: '2026-11-06', kind: 'agency', amount: 10e6, bank: cash }));
  const eCost = err(() => vyCostOps(byId('vyVoyages', v1.id), { date: '2026-11-06', kind: 'other', amount: 1 }));
  const o1 = apply(vyInvoiceOps(byId('vyVoyages', v1.id), { date: '2026-11-12', used: 96, withheld: true, bupot: 'BP-15-001' })), i1 = o1[0].data;
  const eTwice = err(() => vyInvoiceOps(byId('vyVoyages', v1.id), { date: '2026-11-12' })), eClosed = err(() => vyCostOps(byId('vyVoyages', v1.id), { date: '2026-11-13', kind: 'other', amount: 1, bank: cash }));
  const P1 = vyPL(byId('vyVoyages', v1.id)), i1t = salesTotals(i1), i1b = invoiceBalance(i1);
  const v2 = apply(vyVoyageOps({ vessel: 'TB Sinar 8 / BG 3008', type: 'time', customerId: C[1].id, start: '2026-11-01', hireRate: 30e6 }))[0].data;
  const eEnd = err(() => vyInvoiceOps(byId('vyVoyages', v2.id), { date: '2026-11-30' }));
  apply([{ coll: 'vyVoyages', data: { ...byId('vyVoyages', v2.id), end: '2026-11-30' } }]);
  const i2 = apply(vyInvoiceOps(byId('vyVoyages', v2.id), { date: '2026-11-30', offhire: 36, withheld: false }))[0].data;
  const pph15 = bal('vy_pph15'), ePay = err(() => vyPphPayOps({ date: '2026-12-10', amount: 1e9, bank: cash }));
  apply(vyPphPayOps({ date: '2026-12-10', amount: pph15, bank: cash, ref: 'NTPN' }));
  const v3 = apply(vyVoyageOps({ vessel: 'KM Nusa', type: 'voyage', customerId: C[2].id, start: '2026-12-01', end: '2026-12-04', lumpsum: 500e6, laytime: 48, demRate: 10e6 }))[0].data;
  const i3 = apply(vyInvoiceOps(byId('vyVoyages', v3.id), { date: '2026-12-05', used: 36, withheld: true }))[0].data;
  /* PBM */
  const eJob = err(() => pbmJobOps({ vessel: 'X', customerId: C[0].id, plan: 0, rate: 1 }));
  const j = apply(pbmJobOps({ vessel: 'MV Bahari Jaya', customerId: C[0].id, date: '2026-12-01', activity: 'Bongkar', cargo: 'Batu bara', unit: 'ton', plan: 10000, rate: 25000, tkbmRate: 8000, eqRate: 500000 }))[0].data;
  apply(pbmShiftOps(byId('pbmJobs', j.id), { date: '2026-12-01', shift: 'I', qty: 4000, gangs: 2, hours: 8, eqHours: 8 }));
  apply(pbmShiftOps(byId('pbmJobs', j.id), { date: '2026-12-01', shift: 'II', qty: 5000, gangs: 3, hours: 8, eqHours: 10 }));
  const eOver = err(() => pbmShiftOps(byId('pbmJobs', j.id), { date: '2026-12-02', shift: 'I', qty: 2500 }));
  const pi = apply(pbmInvoiceOps(byId('pbmJobs', j.id), { date: '2026-12-02', taxRate: 11 }))[0].data;
  const eInv2 = err(() => pbmInvoiceOps(byId('pbmJobs', j.id), { date: '2026-12-02' }));
  const owed = bal('pbm_pay'); apply(pbmPayOps({ date: '2026-12-05', amount: owed, bank: cash, pph23: 2 }));
  return { eNew, P1, i1t, i1b, eCost, eTwice, eClosed, i2: { t: salesTotals(i2), q: i2.lines[0].qty }, eEnd, pph15, ePay, i3: { t: salesTotals(i3), lines: i3.lines.map(l => l.rate) }, v3pph: byId('vyVoyages', v3.id).pph15,
    eJob, eOver, pi: salesTotals(pi), eInv2, owed, S: pbmStats(byId('pbmJobs', j.id)), end: ['vy_pph15', 'vy_freight', 'vy_hire', 'vy_demurrage', 'vy_cost', 'vy_despatch', 'vy_pph15_exp', 'pbm_pay', 'pbm_tkbm', 'pbm_equip', 'pbm_rev', 'pph23'].map(k => bal(k)), tb: tb() }; })()`);
  assert.match(r.eNew, /hire/);
  assert.equal(r.i1t.total, 925e6); assert.equal(r.i1b, 925e6 - 11.1e6, 'PPh 15 1,2% dipotong pencharter'); assert.match(r.eCost, /pemasok atau akun bank/); assert.match(r.eTwice, /sudah ditagih/); assert.match(r.eClosed, /ditutup/);
  assert.deepEqual([r.P1.rev, r.P1.cost, r.P1.pph, r.P1.net, r.P1.days, r.P1.tce], [925e6, 200e6, 11.1e6, 713.9e6, 10, 72.5e6]);
  assert.match(r.eEnd, /tanggal selesai/); assert.equal(r.i2.q, 28.5); assert.equal(r.i2.t.total, 855e6); assert.equal(r.pph15, 10.26e6); assert.match(r.ePay, /hanya/);
  assert.deepEqual(r.i3.lines, [500e6, -2.5e6]); assert.equal(r.i3.t.total, 497.5e6); assert.equal(r.v3pph, 5970000);
  assert.match(r.eJob, /rencana/); assert.match(r.eOver, /melebihi rencana/); assert.equal(r.pi.total, 249750000); assert.match(r.eInv2, /belum ditagih/); assert.equal(r.owed, 81e6);
  assert.deepEqual([r.S.done, r.S.pct, r.S.prod, r.S.rev, r.S.cost, r.S.margin], [9000, 90, 225, 225e6, 81e6, 144e6]);
  assert.deepEqual(r.end, [0, 1400e6, 855e6, 25e6, 200e6, 2.5e6, 11.1e6 + 10.26e6 + 5.97e6, 0, 72e6, 9e6, 225e6, 1.62e6]);
  assert.equal(r.tb, 0);
});
