'use strict';
/* Uji Batch BN: usaha pergadaian, perusahaan pembiayaan */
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
    apply(indAcctOps('pawn')); apply(indAcctOps('mfin')); 0`, c);
  return code => JSON.parse(JSON.stringify(vm.runInContext(code, c)) ?? 'null');
}

test('Gadai: taksiran & LTV, sewa modal per 15 hari, tebus, perpanjang, lelang', () => {
  const run = ctx();
  const r = run(`(() => {
    const cfg = { ...pawnCfg(), goldPrice: 1600000 };
    const g = { kind: 'gold', karat: 18, netWeight: 10 };
    const ap = pawnAppraise(g, cfg), max = pawnMaxLoan(g, cfg), adm = pawnAdm(max, cfg);
    const p = { id: 'p1', number: 'SBG-1', date: '2026-01-01', customer: 'Siti', desc: 'Kalung', ...g, appraisal: ap, principal: 10000000, adm: pawnAdm(10000000, cfg), rate: 1.2, tenor: 120, dueDate: '2026-05-01' };
    apply(pawnOpenOps(p, cash));
    const per = [pawnPeriods('2026-01-01', '2026-01-01'), pawnPeriods('2026-01-01', '2026-01-16'), pawnPeriods('2026-01-01', '2026-01-17'), pawnPeriods('2026-01-01', '2026-03-02')];
    const fee = pawnFee(DB.pawnLoans[0], '2026-01-20');
    const st = [pawnState(DB.pawnLoans[0], '2026-04-28'), pawnState(DB.pawnLoans[0], '2026-05-03'), pawnState(DB.pawnLoans[0], '2026-05-09')];
    // perpanjang 2026-04-30 dengan cicil pokok 2 jt: sewa 8 periode × 120.000
    apply(pawnExtendOps(DB.pawnLoans[0], { date: '2026-04-30', pay: 2000000 }, cash, cfg));
    const ext = DB.pawnLoans[0];
    apply(pawnRedeemOps(ext, '2026-05-20', cash));
    const red = DB.pawnLoans[0].events.at(-1);
    // lelang: kelebihan & kerugian
    const q = { id: 'p2', number: 'SBG-2', date: '2026-01-01', customer: 'Budi', desc: 'HP', kind: 'phone', appraisal: 5000000, principal: 3000000, adm: 15000, rate: 1.2, tenor: 120, dueDate: '2026-05-01' };
    apply(pawnOpenOps(q, cash));
    const C1 = pawnAuctionCalc(DB.pawnLoans[1], { date: '2026-05-20', proceeds: 4000000 }, cfg), C2 = pawnAuctionCalc(DB.pawnLoans[1], { date: '2026-05-20', proceeds: 2500000 }, cfg);
    apply(pawnAuctionOps(DB.pawnLoans[1], { date: '2026-05-20', proceeds: 4000000 }, cash, cfg));
    const sur = bal('pawn_surplus');
    apply(pawnSurplusPayOps(DB.pawnLoans[1], '2026-05-25', cash));
    return { ap, max, adm, per, fee, st, ext: [ext.principal, ext.since, ext.dueDate, ext.events.at(-1).fee, ext.events.at(-1).adm], red: [red.fee, red.amount], C1, C2, sur, sur2: bal('pawn_surplus'), loan: bal('pawn_loan'), inc: bal('pawn_inc'), adm2: bal('pawn_adm'), tb: tb() };
  })()`);
  // 10 g × 18/24 × 1.600.000 = 12.000.000; LTV 90% = 10.800.000; adm 0,5% = 54.000
  assert.deepEqual([r.ap, r.max, r.adm], [12000000, 10800000, 54000]);
  assert.deepEqual(r.per, [1, 1, 2, 4]);
  assert.equal(r.fee, 240000);
  assert.deepEqual(r.st, ['due', 'overdue', 'auction']);
  // 119 hari → 8 periode × 120.000 = 960.000; adm 0,5% × 8 jt = 40.000
  assert.deepEqual(r.ext, [8000000, '2026-04-30', '2026-08-28', 960000, 40000]);
  // 20 hari → 2 periode × 96.000
  assert.deepEqual(r.red, [192000, 8192000]);
  // lelang 4 jt − bea 2% = 3.920.000; pokok 3 jt; sewa 10 periode × 36.000 = 360.000; kelebihan 560.000
  assert.deepEqual([r.C1.net, r.C1.toP, r.C1.toFee, r.C1.surplus, r.C1.loss], [3920000, 3000000, 360000, 560000, 0]);
  assert.deepEqual([r.C2.net, r.C2.toP, r.C2.toFee, r.C2.surplus, r.C2.loss], [2450000, 2450000, 0, 0, 550000]);
  assert.equal(r.sur, 560000);
  assert.equal(r.sur2, 0);
  assert.equal(r.loan, 0);
  assert.equal(r.inc, 240000 + 960000 + 192000 + 360000 - 240000);
  assert.equal(r.adm2, 50000 + 40000 + 15000);
  assert.equal(r.tb, 0);
});

test('Pembiayaan: angsuran flat, EIR, akru, denda, kolektibilitas, ECL, pelunasan, tarik unit', () => {
  const run = ctx();
  const r = run(`(() => {
    const c0 = mfBuild({ otr: 25000000, dp: 5000000, tenor: 12, flat: 12, adminFee: 500000, dealerCost: 1000000, date: '2026-01-10' });
    const c = { ...c0, id: 'm1', number: 'PK-1', customer: 'Andi', asset: 'Motor' };
    apply(mfOpenOps(c, cash)); apply(mfDealerPayOps(DB.finContracts[0], '2026-01-12', cash));
    const sch = c.schedule, sumInt = sum(sch, s => s.int);
    // bayar angsuran 1 tepat waktu, angsuran 2 terlambat 10 hari
    apply(mfPayOps(DB.finContracts[0], { k: 1, date: '2026-02-10' }, cash));
    const pc = mfPayCalc(DB.finContracts[0], 1, '2026-03-20');
    apply(mfPayOps(DB.finContracts[0], { k: 1, date: '2026-03-20' }, cash));
    const fee1 = bal('mf_fee');
    // akru angsuran 3–5 tanpa bayar → DPD per 2026-06-15
    apply(mfAccrueOps(DB.finContracts[0], '2026-06-15'));
    const m = DB.finContracts[0], dpd = mfDpd(m, '2026-06-15'), col = mfCol(dpd), carry = mfCarrying(m), recv = bal('mf_recv');
    const E = mfEclCalc('2026-06-15'); apply(mfEclOps('2026-06-15')); const allow = bal('mf_allow');
    // non-accrual: per 2026-09-15 tunggakan sejak 10/04 > 90 hari → akru berhenti
    const acc2 = mfAccrueOps(DB.finContracts[0], '2026-09-15').filter(o => o.coll === 'journals').length;
    // tarik unit lalu jual agunan
    apply(mfAccrueOps(DB.finContracts[0], '2026-07-10'));
    const cr = mfCarrying(DB.finContracts[0]);
    apply(mfRepoOps(DB.finContracts[0], { date: '2026-07-20', fv: 12000000 }));
    apply(mfRepoSellOps(DB.finContracts[0], { date: '2026-08-01', proceeds: 12500000 }, cash));
    const after = [bal('mf_recv'), bal('mf_ayda'), bal('mf_repo_gain'), DB.finContracts[0].status];
    // kontrak kedua: pelunasan dipercepat
    const d0 = mfBuild({ otr: 12000000, dp: 2000000, tenor: 6, flat: 10, adminFee: 0, dealerCost: 0, date: '2026-01-01' });
    apply(mfOpenOps({ ...d0, id: 'm2', number: 'PK-2', customer: 'B', asset: 'HP', bpkb: { no: 'X1', status: 'vault' } }, cash));
    apply(mfPayOps(DB.finContracts[1], { k: 2, date: '2026-03-01' }, cash));
    const P = mfPayoffCalc(DB.finContracts[1], '2026-03-16');
    apply(mfPayoffOps(DB.finContracts[1], '2026-03-16', cash));
    const d = DB.finContracts[1];
    return { fin: c.financed, inst: c.inst, ni: c.ni, eirY: c.eirYear, last: sch.at(-1), sumInt, gross: c.inst * 12 - c.ni, pen: pc.pen, fee1, dpd, col, carry, recv, E: [E.need, E.adj], allow, acc2, cr, after,
      P: [P.carry, P.broken, P.fee, P.total], d: [d.status, d.bpkb.status, d.paid], recvEnd: bal('mf_recv'), tb: tb() };
  })()`);
  // pokok 20 jt; angsuran flat = 20 jt × 1,12 / 12 = 1.866.667 → 1.867.000
  assert.equal(r.fin, 20000000);
  assert.equal(r.inst, 1867000);
  assert.equal(r.ni, 20500000);
  assert.ok(r.eirY > 18 && r.eirY < 20, 'EIR ' + r.eirY);
  assert.equal(r.last.bal, 0);
  assert.equal(r.sumInt, r.gross);
  // angsuran 2 jatuh tempo 10/03, dibayar 20/03 → 10 hari × 0,2% × 1.867.000
  assert.equal(r.pen, 37340);
  assert.equal(r.fee1, 37340);
  assert.equal(r.dpd, 66);
  assert.equal(r.col, 2);
  assert.equal(r.carry, r.recv);
  assert.equal(r.E[0], Math.round(r.carry * 0.05));
  assert.equal(r.allow, -r.E[0]);
  assert.equal(r.acc2, 0);
  assert.deepEqual(r.after.slice(0, 2), [0, 0]);
  assert.equal(r.after[2], 500000);
  assert.equal(r.after[3], 'closed');
  assert.equal(r.P[3], round2(r.P[0] + r.P[1] + r.P[2]));
  assert.equal(r.P[2], Math.round(r.P[0] * 0.03));
  assert.ok(r.P[1] > 0);
  assert.deepEqual(r.d, ['paidoff', 'ready', 6]);
  assert.equal(r.recvEnd, 0);
  assert.equal(r.tb, 0);
  function round2(x) { return Math.round(x * 100) / 100; }
});
