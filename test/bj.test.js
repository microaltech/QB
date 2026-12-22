'use strict';
/* Uji Batch BJ: pertambangan (royalti, pengupasan, provisi reklamasi), klaim BPJS INA-CBG, rencana biaya SDM */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { makeContext } = require('../server/reportvm');

function ctx() {
  const c = makeContext();
  vm.runInContext(`DB = normalizeDB(buildDemoData()); ensureSysAccounts(DB); for (const k of ALL_COLLECTIONS) if (k !== 'accounts' && k !== 'warehouses') DB[k] = [];
    var A = t => DB.accounts.find(a => a.type === t).id, cash = A('bank');
    var apply = ops => { for (const o of ops) { const L = DB[o.coll]; if (o.delete) { const j = L.findIndex(x => x.id === o.id); if (j >= 0) L.splice(j, 1); continue; } const i = L.findIndex(x => x.id === o.data.id); if (i >= 0) L[i] = o.data; else L.push(o.data); } _ledger = null; return ops; };
    var tb = () => round2(sum(ledger(), r => num(r.dr) - num(r.cr))); 0`, c);
  return code => JSON.parse(JSON.stringify(vm.runInContext(code, c)) ?? 'null');
}

test('royalti berjenjang & aset pengupasan', () => {
  const run = ctx();
  const r = run(`(() => {
    apply(indAcctOps('mining')); DB.company.mining = { srPlan: 5 };
    const rates = [mineRoyRate({ grade: 4000 }), mineRoyRate({ grade: 4500 }), mineRoyRate({ grade: 6000 }), mineRoyRate({ grade: 4500, method: 'underground' }), mineRoyRate({ grade: 4500, rateOverride: 3 })];
    apply(minePeriodOps({ id: 'p1', period: '2026-01', grade: 5000, minedT: 10000, obBcm: 80000, stripCost: 800000000, soldT: 9000, price: 1000000 }));
    const p1 = DB.minePeriods[0], strip1 = acctBalance(sysAcct('mine_strip').id);
    apply(minePeriodOps({ id: 'p2', period: '2026-02', grade: 5000, minedT: 10000, obBcm: 30000, stripCost: 300000000, soldT: 10000, price: 1000000 }));
    const p2 = DB.minePeriods[1];
    return { rates, roy1: p1.roy, sr1: p1.sr, cap1: p1.cap, strip1, sr2: p2.sr, am2: p2.amort, strip2: acctBalance(sysAcct('mine_strip').id), pay: acctBalance(sysAcct('mine_roy_pay').id), tb: tb() };
  })()`);
  assert.deepEqual(r.rates, [5, 7, 10, 6, 3]);
  assert.equal(r.roy1, 630000000); assert.equal(r.sr1, 8);
  assert.equal(r.cap1, 300000000); assert.equal(r.strip1, 300000000);
  // SR 3 < 5: amortisasi 10.000 t × 2 bcm/t × 10.000/bcm = 200 jt
  assert.equal(r.sr2, 3); assert.equal(r.am2, 200000000); assert.equal(r.strip2, 100000000);
  assert.equal(r.pay, 1330000000); assert.equal(r.tb, 0);
});

test('provisi reklamasi: PV, akresi, penyusutan, ukur ulang, realisasi', () => {
  const run = ctx();
  const r = run(`(() => {
    apply(indAcctOps('mining'));
    const R = { id: 'r1', name: 'Pit A', date: '2026-01-01', closeDate: '2028-01-01', estCost: 1000000000, infl: 0, disc: 12 };
    apply(rehabOpenOps(R)); let x = DB.mineRehabs[0]; const pv = x.pv0;
    apply(rehabRunOps(x, '2026-03')); x = DB.mineRehabs[0];
    const prov3 = x.prov, asset3 = x.asset, nj = DB.journals.length;
    apply(rehabRemeasureOps(x, { date: '2026-03-31', estCost: 500000000 })); const y = DB.mineRehabs[0];
    apply(rehabSpendOps(y, { date: '2026-04-10', amount: 10000000, acct: cash })); const z = DB.mineRehabs[0];
    return { pv, prov3, asset3, nj, through: x.through, provY: y.prov, assetY: y.asset, provZ: z.prov, glProv: acctBalance(sysAcct('mine_rehab').id), glAsset: acctBalance(sysAcct('mine_rehab_asset').id), tb: tb() };
  })()`);
  const pv = Math.round(1e9 / Math.pow(1.12, 730 / 365.25));
  assert.equal(r.pv, pv);
  let prov = pv, asset = pv;
  for (const left of [24, 23, 22]) { prov += Math.round(prov * 0.01); asset -= Math.round(asset / left); }
  assert.equal(r.prov3, prov); assert.equal(r.asset3, asset); assert.equal(r.through, '2026-03'); assert.equal(r.nj, 4);
  // estimasi turun → provisi turun, aset berkurang (tidak sampai negatif)
  assert.ok(r.provY < r.prov3); assert.equal(Math.round(r.provY - r.prov3), Math.round(r.assetY - r.asset3));
  assert.equal(r.provZ, Math.round((r.provY - 10000000) * 100) / 100);
  assert.equal(Math.round(r.glProv), Math.round(r.provZ)); assert.equal(Math.round(r.glAsset), Math.round(r.assetY));
  assert.equal(r.tb, 0);
});

test('klaim BPJS INA-CBG: faktur, verifikasi, pembayaran', () => {
  const run = ctx();
  const r = run(`(() => {
    DB.company.industries = { ...(DB.company.industries || {}), clinic: true };
    apply(indAcctOps('clinic'));
    DB.patients.push({ id: 'pt', mrn: 'RM1', name: 'Ani', insurer: 'BPJS' });
    const v = { id: 'v1', patientId: 'pt', date: '2026-05-02', services: [{ desc: 'Konsultasi', rate: 150000 }, { desc: 'Tindakan', rate: 250000 }], rx: [] }; DB.visits.push(v);
    const v2 = { id: 'v2', patientId: 'pt', date: '2026-05-03', services: [{ desc: 'Konsultasi', rate: 150000 }], rx: [] }; DB.visits.push(v2);
    apply(bpjsClaimOps(v, { sep: 'S1', cbg: 'Q-5-44-0', tariff: 320000 }));
    apply(bpjsClaimOps(DB.visits.find(x => x.id === 'v2'), { sep: 'S2', cbg: 'Q-5-44-0', tariff: 200000 }));
    const [c1, c2] = DB.bpjsClaims, inv1 = byId('invoices', c1.invoiceId), cust = getCustomer(inv1.customerId);
    const t1 = salesTotals(inv1).total, diff1 = acctBalance(sysAcct('bpjs_cbg').id);
    apply(bpjsVerifyOps({ ...c1, status: 'submitted' }, { date: '2026-05-25', approved: 300000 }));
    apply(bpjsVerifyOps({ ...c2, status: 'submitted' }, { date: '2026-05-25', approved: 200000 }));
    const bal1 = invoiceBalance(inv1);
    apply(bpjsPayOps(DB.bpjsClaims.filter(c => c.status === 'verified'), { date: '2026-06-10', acct: cash }));
    return { nCust: DB.customers.length, bpjs: cust.bpjs, t1, diff1, rs: c1.rsTariff, d1: c1.diff, cut: DB.bpjsClaims[0].cut, bal1, st: DB.bpjsClaims.map(c => c.status), pay: DB.payments[0].amount, bal: DB.bpjsClaims.map(c => invoiceBalance(byId('invoices', c.invoiceId))), visit: DB.visits[0].status, diffEnd: acctBalance(sysAcct('bpjs_cbg').id), tb: tb() };
  })()`);
  assert.equal(r.nCust, 1); assert.equal(r.bpjs, true);
  assert.equal(r.t1, 320000); assert.equal(r.rs, 400000); assert.equal(r.d1, -80000);
  assert.equal(r.diff1, -80000 + 50000);
  assert.equal(r.cut, 20000); assert.equal(r.bal1, 300000);
  assert.deepEqual(r.st, ['paid', 'paid']); assert.equal(r.pay, 500000); assert.deepEqual(r.bal, [0, 0]);
  assert.equal(r.visit, 'billed'); assert.equal(r.diffEnd, -50000); assert.equal(r.tb, 0);
});

test('rencana biaya SDM: kenaikan, rekrutmen, keluar, THR & anggaran', () => {
  const run = ctx();
  const r = run(`(() => {
    DB.employees.push({ id: 'e1', name: 'A', dept: 'Ops', base: 10000000, allowance: 0, ptkp: 'TK/0', joinDate: '2020-01-01', active: true },
      { id: 'e2', name: 'B', dept: 'Ops', base: 5000000, allowance: 0, ptkp: 'TK/0', joinDate: '2020-01-01', active: true },
      { id: 'e3', name: 'C', dept: 'Sales', base: 8000000, allowance: 0, ptkp: 'TK/0', joinDate: '2020-01-01', active: true });
    const plan = { id: 'w1', name: 'Dasar', year: 2027, raisePct: 10, raiseMonth: 1, deptRaise: { Sales: 0 }, thrMonth: 3, bonusMonths: 0, bonusMonth: 12,
      hires: [{ dept: 'Sales', position: 'AE', base: 6000000, allowance: 0, count: 2, month: 7 }], exits: [{ employeeId: 'e2', month: 6 }] };
    const R = wfCompute(plan), ops = R.list.find(x => x.dept === 'Ops'), sales = R.list.find(x => x.dept === 'Sales');
    const B = wfBudgetOp(plan, R).data;
    return { hc: R.byMonth.map(x => x.hc), opsThr: ops.thr, salesThr: sales.thr, opsJan: ops.m[0].gross, salesDec: sales.m[11].gross, raise: ops.raise, salesRaise: sales.raise,
      cost: R.total.cost, chk: round2(R.total.gross + R.total.employer), budSal: B.amounts[salaryAcctId()].reduce((a, b) => a + b, 0), gross: R.total.gross, keys: Object.keys(B.amounts).length };
  })()`);
  assert.deepEqual(r.hc, [3, 3, 3, 3, 3, 3, 4, 4, 4, 4, 4, 4]);
  // THR Maret: Ops 11 jt + 5,5 jt; Sales 8 jt (rekrutmen baru belum masuk)
  assert.equal(r.opsThr, 16500000); assert.equal(r.salesThr, 8000000);
  assert.equal(r.opsJan, 16500000); assert.equal(r.salesDec, 8000000 + 12000000);
  assert.equal(r.raise, 1000000 * 12 + 500000 * 6); assert.equal(r.salesRaise, 0);
  assert.equal(r.cost, r.chk); assert.equal(r.budSal, Math.round(r.gross)); assert.equal(r.keys, 2);
});
