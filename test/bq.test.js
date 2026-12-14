'use strict';
/* Uji Batch BQ: P2P lending, uang elektronik */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { makeContext } = require('../server/reportvm');

function ctx() {
  const c = makeContext();
  vm.runInContext(`DB = normalizeDB(buildDemoData()); ensureSysAccounts(DB); for (const k of ALL_COLLECTIONS) if (!['accounts', 'warehouses'].includes(k)) DB[k] = [];
    var A = t => DB.accounts.find(a => a.type === t).id, cash = A('bank');
    var apply = ops => { for (const o of ops) { const L = DB[o.coll]; if (o.delete) { const j = L.findIndex(x => x.id === o.id); if (j >= 0) L.splice(j, 1); continue; } const i = L.findIndex(x => x.id === o.data.id); if (i >= 0) L[i] = o.data; else L.push(o.data); } _ledger = null; return ops; };
    var tb = () => round2(sum(ledger(), r => num(r.dr) - num(r.cr)));
    var bal = k => acctBalance(sysAcct(k).id);
    apply(indAcctOps('p2p')); apply(indAcctOps('emoney')); 0`, c);
  return code => JSON.parse(JSON.stringify(vm.runInContext(code, c)) ?? 'null');
}

test('P2P: escrow, pendanaan, pencairan, pembagian angsuran dengan PPh 23/26, denda, TKB90, sapu escrow', () => {
  const run = ctx();
  const r = run(`(() => {
    DB.p2pLenders.push({ id: 'L1', name: 'Andi', resident: true, moves: [] }, { id: 'L2', name: 'Fund SG', resident: false, treaty: 10, moves: [] });
    apply(p2pTopupOps(DB.p2pLenders[0], { date: '2026-01-01', amount: 8000000 })); apply(p2pTopupOps(DB.p2pLenders[1], { date: '2026-01-01', amount: 5000000 }));
    let x = { id: 'x1', number: 'PJ-1', date: '2026-01-02', borrower: 'Warung Bu Siti', amount: 10000000, tenor: 2, rate: 24, feePct: 5, fundings: [], status: 'listing' };
    let e1 = ''; try { p2pFund(x, 'L2', 6000000); } catch (e) { e1 = e.message; }
    x = p2pFund(x, 'L1', 6000000); x = p2pFund(x, 'L2', 4000000); DB.p2pLoans.push(x);
    const balAfterFund = [p2pLenderBal(DB.p2pLenders[0]), p2pLenderBal(DB.p2pLenders[1])];
    apply(p2pDisburseOps(DB.p2pLoans[0], '2026-01-05'));
    const y = DB.p2pLoans[0], sch = y.schedule.map(s => [s.due, s.inst, s.int, s.prin]);
    const C = p2pPayCalc(y, '2026-02-05');
    apply(p2pPayOps(y, '2026-02-05'));
    const C2 = p2pPayCalc(DB.p2pLoans[0], '2026-03-15');
    const tkbMid = p2pTkb('2026-06-30');
    apply(p2pPayOps(DB.p2pLoans[0], '2026-03-15'));
    const lb = [p2pLenderBal(DB.p2pLenders[0]), p2pLenderBal(DB.p2pLenders[1])];
    const plat = DB.p2pLoans[0].platformInEscrow;
    apply(p2pSweepOps('2026-03-31', cash));
    return { e1, balAfterFund, fee: y.fee, sch, C: C.split, svc: C.svc, t23: C.t23, t26: C.t26, pen: [C2.late, C2.pen], tkbMid, lb, plat, st: DB.p2pLoans[0].status, esc: bal('p2p_escrow'), funds: bal('p2p_funds'), inc: [bal('p2p_fee'), bal('p2p_svc')], pph: [bal('pph23'), bal('pph26')], tb: tb() };
  })()`);
  assert.match(r.e1, /tidak cukup/);
  assert.deepEqual(r.balAfterFund, [2000000, 1000000]);
  assert.equal(r.fee, 500000);
  // anuitas 2% per bulan: 10 jt → 5.150.495
  assert.deepEqual(r.sch[0], ['2026-02-05', 5150495, 200000, 4950495]);
  // L1 60%: pokok 2.970.297, bunga 120.000, biaya layanan 20% 24.000, PPh 23 15% × 96.000 = 14.400
  assert.deepEqual(r.C[0], { lenderId: 'L1', prin: 2970297, int: 120000, fee: 24000, tax: 14400, taxKind: 'pph23', net: 3051897 });
  // L2 40% luar negeri tarif P3B 10%: bunga 80.000, biaya 16.000, PPh 26 6.400
  assert.deepEqual([r.C[1].int, r.C[1].fee, r.C[1].tax, r.C[1].taxKind], [80000, 16000, 6400, 'pph26']);
  assert.deepEqual([r.svc, r.t23, r.t26], [40000, 14400, 6400]);
  // angsuran 2 jatuh tempo 05/03, dibayar 15/03: 10 hari × 0,1% × angsuran
  assert.equal(r.pen[0], 10);
  assert.equal(r.pen[1], Math.round(r.sch[1][1] * 0.001 * 10));
  // 30/06 tunggakan > 90 hari → TWP90 100%
  assert.equal(r.tkbMid.tkb, 0);
  assert.equal(r.st, 'repaid');
  assert.equal(r.esc, round2(r.funds));
  assert.equal(r.funds, round2(r.lb[0] + r.lb[1]));
  assert.ok(r.inc[0] === 500000 && r.inc[1] > 40000);
  assert.equal(r.tb, 0);
  function round2(x) { return Math.round(x * 100) / 100; }
});

test('Uang elektronik: impor harian, float, MDR, penyelesaian merchant, penempatan', () => {
  const run = ctx();
  const r = run(`(() => {
    const csv = '01/12/2026;topup;100.000.000;500;0\\n01/12/2026;cashout;20.000.000;100;\\n01/12/2026;merchant;30.000.000;900;\\n01/12/2026;transfer;5.000.000;50;\\n02/12/2026;settle;30.000.000;12;';
    DB.company.emoney = { mdr: 0.7, cashoutFee: 2500, minGiro: 30, placements: [] };
    const R = ueParse(csv + '\\nbaris rusak'); apply(ueDayOps(R));
    const again = ueParse(csv).length;
    const P = uePlacement('2026-12-31');
    return { n: R.length, again, float: bal('em_float'), merch: bal('em_merchant'), mdr: bal('em_mdr'), fee: bal('em_fee'), bank: bal('em_bank'), P: [P.float, P.tot, P.cover, P.giroPct, P.ok], days: DB.ueDays.length, tb: tb() };
  })()`);
  assert.equal(r.n, 5);
  assert.equal(r.again, 0);
  // float: 100 − (20 + biaya 250 rb) − 30 = 49,75 jt
  assert.equal(r.float, 49750000);
  assert.equal(r.merch, 0);
  assert.equal(r.mdr, 210000);
  assert.equal(r.fee, 250000);
  // bank: 100 − 20 − (30 − 0,21) = 50,21 jt
  assert.equal(r.bank, 50210000);
  assert.deepEqual(r.P, [49750000, 50210000, 100.9, 100.9, true]);
  assert.equal(r.days, 2);
  assert.equal(r.tb, 0);
});
