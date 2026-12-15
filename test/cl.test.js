'use strict';
/* Uji Batch CL: pengelolaan limbah B3 & biro tiket */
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
    apply(indAcctOps('limbah')); apply(indAcctOps('tiket')); DB.company.taxRate = 11; 0`, c);
  return code => JSON.parse(JSON.stringify(vm.runInContext(code, c)) ?? 'null');
}


test('Limbah B3: izin per kode, manifes & tipping fee, cadangan pemulihan, TPS FIFO & batas simpan, pemusnahan; biro tiket: deposit, terbit dari NTA, reschedule, refund dengan penalti, rekonsiliasi', () => {
  const run = ctx();
  const r = run(`(() => { const C = DB.customers, V = DB.vendors;
  apply(wstCodeOps({ code: 'B105d', name: 'Minyak pelumas bekas', fee: 3000, permitNo: 'P-01', permitUntil: '2027-06-30' }));
  apply(wstCodeOps({ code: 'A102d', name: 'Aki bekas', fee: 2000, maxDays: 14, permitNo: 'P-02', permitUntil: '2026-11-30' }));
  apply(wstCodeOps({ code: 'B337', name: 'Limbah medis', fee: 8000 }));
  const eDupCode = err(() => wstCodeOps({ code: 'B105d', name: 'x', fee: 1 }));
  const m1 = apply(wstManifestOps({ generatorId: C[0].id, manifestNo: 'FS-001', lines: [{ code: 'B105d', kg: 1000 }] }, { date: '2026-09-01' }));
  const inv1 = salesTotals(m1[0].data).total;
  apply(wstManifestOps({ generatorId: C[1].id, manifestNo: 'FS-002', lines: [{ code: 'B105d', kg: 500 }, { code: 'A102d', kg: 200 }] }, { date: '2026-11-20' }));
  const eExp = err(() => wstManifestOps({ generatorId: C[1].id, manifestNo: 'FS-003', lines: [{ code: 'A102d', kg: 10 }] }, { date: '2026-12-01' }));
  const eNoPermit = err(() => wstManifestOps({ generatorId: C[1].id, manifestNo: 'FS-004', lines: [{ code: 'B337', kg: 10 }] }, { date: '2026-12-01' }));
  const eDupMnf = err(() => wstManifestOps({ generatorId: C[1].id, manifestNo: 'FS-001', lines: [{ code: 'B105d', kg: 10 }] }, { date: '2026-12-01' }));
  const eOver = err(() => wstDisposeOps({ code: 'B105d', kg: 9999, vendorId: V[0].id, rate: 4000 }, { date: '2026-12-10' }));
  const dsp = apply(wstDisposeOps({ code: 'B105d', kg: 1200, vendorId: V[0].id, rate: 4000, method: 'Insinerasi' }, { date: '2026-12-10' }))[1].data;
  const stock = [wstStock('B105d'), wstStock('A102d')], m2out = DB.wsManifests[1].lines.map(l => l.out);
  apply(wstReserveUseOps({ date: '2026-12-12', amount: 30000, bank: cash, memo: 'Uji tanah' }));
  const eRes = err(() => wstReserveUseOps({ date: '2026-12-12', amount: 999999, bank: cash }));
  const W = wstStats('2026-12-15');
  /* Biro tiket */
  apply(tixTopupOps(V[0].id, { date: '2026-12-01', amount: 10000000, bank: cash })); apply(tixTopupOps(V[1].id, { date: '2026-12-01', amount: 1000000, bank: cash }));
  const t1 = apply(tixIssueOps({ customerId: C[0].id, vendorId: V[0].id, pnr: 'ABC123', route: 'CGK–DPS', nta: 3000000, sell: 3300000 }, { date: '2026-12-02' }));
  const tInv1 = salesTotals(t1[0].data).total;
  const t2 = apply(tixIssueOps({ customerId: C[1].id, vendorId: V[0].id, pnr: 'DEF456', route: 'CGK–KNO', pax: 2, nta: 2000000, sell: 2150000 }, { date: '2026-12-02' }))[1].data;
  const eBal = err(() => tixIssueOps({ customerId: C[0].id, vendorId: V[1].id, pnr: 'KAI1', route: 'GMR–YK', nta: 1500000, sell: 1600000 }, { date: '2026-12-03' }));
  apply(tixIssueOps({ customerId: C[0].id, vendorId: V[1].id, pnr: 'KAI1', route: 'GMR–YK', nta: 600000, sell: 650000 }, { date: '2026-12-03' }));
  const eDupPnr = err(() => tixIssueOps({ customerId: C[0].id, vendorId: V[0].id, pnr: 'ABC123', route: 'x', nta: 1, sell: 1 }, { date: '2026-12-03' }));
  const eSell = err(() => tixIssueOps({ customerId: C[0].id, vendorId: V[0].id, pnr: 'Z1', route: 'x', nta: 100, sell: 90 }, { date: '2026-12-03' }));
  const rs = salesTotals(apply(tixReschedOps(t2, { date: '2026-12-05', newDate: '2026-12-24', fareDiff: 500000, airlineFee: 250000, agentFee: 100000 }))[0].data).total;
  const depAfterRs = tixDepBal(V[0].id);
  const rf = apply(tixRefundOps(byId('txTickets', t1[1].data.id), { date: '2026-12-06', penalty: 600000 }))[1].data.refund;
  const eRf = err(() => tixRefundOps(byId('txTickets', t1[1].data.id), { date: '2026-12-06' }));
  const ePen = err(() => tixRefundOps(byId('txTickets', t2.id), { date: '2026-12-06', penalty: 3000000 }));
  const owed = tixRefundOwed(C[0].id); apply(tixRefundPayOps(C[0].id, { date: '2026-12-07', bank: cash }));
  apply(tixReconOps(V[0].id, { date: '2026-12-31', stmt: 6640000 }));
  const eRec = err(() => tixReconOps(V[0].id, { date: '2026-12-31', stmt: 6640000 }));
  const T = tixStats('2026-12');
  return { eDupCode, inv1, eExp, eNoPermit, eDupMnf, eOver, dsp: [dsp.kg, dsp.lots.length], stock, m2out, eRes, W: [W.manifests, W.inKg, W.outKg, W.cost, W.stock, W.overdue.length, W.expiring.map(x => x.code), W.reserve], ws: ['ws_rev', 'ws_disp', 'ws_res_exp', 'ws_res'].map(bal),
    tInv1, eBal, eDupPnr, eSell, rs, depAfterRs, rf, eRf, ePen, owed, eRec, T: [T.tickets, T.pax, T.sales, T.markup, T.refunds, T.deposits.map(x => x[1]), T.refundOwed], tx: ['tx_dep', 'tx_rev', 'tx_refund_pay', 'tx_diff'].map(bal), tb: tb() }; })()`);
  assert.match(r.eDupCode, /sudah ada/); assert.equal(r.inv1, 3330000); assert.match(r.eExp, /habis 30\/11\/2026/); assert.match(r.eNoPermit, /belum diisi/); assert.match(r.eDupMnf, /sudah dicatat/); assert.match(r.eOver, /1\.500 kg/); assert.match(r.eRes, /55\.000/);
  assert.deepEqual(r.dsp, [1200, 2]); assert.deepEqual(r.stock, [300, 200]); assert.deepEqual(r.m2out, [200, 0], 'FIFO: lot lama habis lebih dulu');
  assert.deepEqual(r.W, [0, 0, 1200, 4800000, 500, 1, ['A102d'], 55000]); assert.deepEqual(r.ws, [4900000, 4800000, 85000, 55000]);
  assert.equal(r.tInv1, 3333000); assert.match(r.eBal, /hanya Rp.1\.000\.000/); assert.match(r.eDupPnr, /sudah diterbitkan/); assert.match(r.eSell, /di bawah NTA/);
  assert.equal(r.rs, 861000); assert.equal(r.depAfterRs, 4250000); assert.deepEqual([r.rf.back, r.rf.fee, r.rf.cust], [2400000, 50000, 2350000]); assert.match(r.eRf, /sudah direfund/); assert.match(r.ePen, /2\.750\.000/);
  assert.equal(r.owed, 2350000); assert.match(r.eRec, /Saldo cocok/); assert.deepEqual(r.T, [3, 4, 6100000, 500000, 1, [6640000, 400000], 0]);
  assert.deepEqual(r.tx, [7040000, 645045, 0, 10000]); assert.equal(r.tb, 0);
});
