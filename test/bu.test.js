'use strict';
/* Uji Batch BU: BPR */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { makeContext } = require('../server/reportvm');

function ctx() {
  const c = makeContext();
  vm.runInContext(`DB = normalizeDB(buildDemoData()); ensureSysAccounts(DB); for (const k of ALL_COLLECTIONS) if (!['accounts', 'warehouses', 'customers'].includes(k)) DB[k] = [];
    var cash = DB.accounts.find(a => a.type === 'bank').id;
    var apply = ops => { for (const o of ops) { const L = DB[o.coll]; if (o.delete) { const j = L.findIndex(x => x.id === o.id); if (j >= 0) L.splice(j, 1); continue; } const i = L.findIndex(x => x.id === o.data.id); if (i >= 0) L[i] = o.data; else L.push(o.data); } _ledger = null; return ops; };
    var tb = () => round2(sum(ledger(), r => num(r.dr) - num(r.cr)));
    var bal = k => acctBalance(sysAcct(k).id);
    var err = f => { try { f(); return ''; } catch (e) { return e.message; } };
    apply(indAcctOps('bpr')); 0`, c);
  return code => JSON.parse(JSON.stringify(vm.runInContext(code, c)) ?? 'null');
}

test('BPR: tabungan & deposito dengan bunga harian dan PPh final, kredit anuitas & provisi, kolektibilitas, PPAP, hapus buku, premi LPS, rasio', () => {
  const run = ctx();
  const r = run(`(() => { const C = DB.customers;
  const A = { id: 'A', number: 'TAB-000001', kind: 'tab', customerId: C[0].id, rate: 3, openDate: '2026-03-01', term: 0, maturity: '', moves: [], status: 'open' };
  apply(bprMoveOps(A, { date: '2026-03-01', kind: 'dep', amount: 10000000, bank: cash }));
  apply(bprMoveOps(byId('bprAccounts','A'), { date: '2026-03-16', kind: 'dep', amount: 5000000, bank: cash }));
  const D = { id: 'D', number: 'DEP-000001', kind: 'dep', customerId: C[1].id, rate: 6, openDate: '2026-03-01', term: 3, maturity: '2026-06-01', moves: [], status: 'open' };
  apply(bprMoveOps(D, { date: '2026-03-01', kind: 'dep', amount: 50000000, bank: cash }));
  const eOver = err(() => bprMoveOps(byId('bprAccounts','A'), { date: '2026-03-20', kind: 'wd', amount: 99000000 }));
  const eEarly = err(() => bprMoveOps(byId('bprAccounts','D'), { date: '2026-04-01', kind: 'wd', amount: 1000000 }));
  const l1 = apply(bprLoanOps({ id: 'L1', number: 'KRD-1', customerId: C[0].id, start: '2026-01-10', principal: 12000000, tenor: 12, rate: 18, feePct: 1, collateral: 5000000, bank: cash })).at(-1).data;
  apply(bprPayOps(byId('bprLoans','L1'), { date: '2026-02-10', amount: l1.schedule[0].inst, bank: cash }));
  const l2 = apply(bprLoanOps({ id: 'L2', number: 'KRD-2', customerId: C[1].id, start: '2025-06-01', principal: 6000000, tenor: 6, rate: 24, feePct: 0, collateral: 0, bank: cash })).at(-1).data;
  const eOverPay = err(() => bprPayOps(byId('bprLoans','L1'), { date: '2026-03-01', amount: 99000000 }));
  const eWo = err(() => bprWriteOffOps(byId('bprLoans','L1'), '2026-03-31'));
  const dpd = [bprDpd(byId('bprLoans','L1'), '2026-03-31'), bprColl(byId('bprLoans','L1'), '2026-03-31'), bprDpd(byId('bprLoans','L2'), '2026-03-31'), bprColl(byId('bprLoans','L2'), '2026-03-31')];
  const m = apply(bprMonthOps('2026-03'))[0].data;
  const eDup = err(() => bprMonthOps('2026-03')), eFut = err(() => bprMonthOps('2027-01'));
  const wo = apply(bprWriteOffOps(byId('bprLoans','L2'), '2026-04-05'))[0].data;
  apply(bprPayOps(byId('bprLoans','L2'), { date: '2026-04-10', amount: 1000000, bank: cash }));
  const lps = apply(bprLpsOps('2026', 1, '2026-07-01', cash))[0].data;
  const eLps = err(() => bprLpsOps('2026', 1, '2026-07-02', cash));
  return { l1: [l1.fee, l1.schedule[0], l1.schedule.at(-1)], l1pay: byId('bprLoans','L1').payments, eOver, eEarly, eOverPay, eWo, dpd, m: m.lines.map(l => [l.debit, l.credit, l.desc||'']), ppap: m.bprPpap,
    acc: [bprBal(byId('bprAccounts','A')), bprBal(byId('bprAccounts','D')), byId('bprLoans','L1').feeAmort], eDup, eFut, wo: wo.lines.map(l => [l.debit, l.credit]), lps: [lps.memo, lps.lines.map(l=>[l.debit,l.credit])], eLps,
    bals: ['bpr_loan','bpr_ppap','bpr_sav','bpr_dep','bpr_fee_def','bpr_int_inc','bpr_fee','bpr_int_exp','bpr_ppap_exp','bpr_lps','bpr_recov'].map(k => [k, bal(k)]), pph42: acctBalance(sysAcct('pph42').id), ratios: bprRatios('2026-04-30'), tb: tb() }; })()`);
  assert.deepEqual(r.l1[0], 120000); assert.deepEqual([r.l1[1].int, r.l1[1].prin, r.l1[1].inst, r.l1[2].bal], [180000, 920160, 1100160, 0]);
  assert.deepEqual([r.l1pay[0].prin, r.l1pay[0].int], [920160, 180000]);
  assert.match(r.eOver, /Saldo hanya/); assert.match(r.eEarly, /seluruhnya/); assert.match(r.eOverPay, /Melebihi/); assert.match(r.eWo, /Macet/);
  assert.deepEqual(r.dpd, [21, 'L', 273, 'M']);
  assert.deepEqual(r.m.map(l => [l[0], l[1]]), [[286850, 0], [0, 25644], [0, 203836], [0, 57370], [10000, 0], [0, 10000], [6055399, 0], [0, 6055399]]);
  assert.equal(r.ppap, 6055399); assert.deepEqual(r.acc, [15025644, 50203836, 10000]);
  assert.match(r.eDup, /sudah ditutup/); assert.match(r.eFut, /belum berjalan/); assert.match(r.eLps, /sudah dibayar/);
  assert.deepEqual(r.wo, [[6000000, 0], [0, 6000000]]);
  assert.deepEqual(r.lps[1], [[43486, 0], [0, 43486]]);
  assert.deepEqual(Object.fromEntries(r.bals), { bpr_loan: 11079840, bpr_ppap: -55399, bpr_sav: 15025644, bpr_dep: 50203836, bpr_fee_def: 110000, bpr_int_inc: 180000, bpr_fee: 10000, bpr_int_exp: 286850, bpr_ppap_exp: 6055399, bpr_lps: 43486, bpr_recov: 1000000 });
  assert.equal(r.pph42, 57370);
  assert.deepEqual([r.ratios.dpk, r.ratios.loans, r.ratios.ldr, r.ratios.req, r.ratios.by], [65229480, 11079840, 16.99, 182395, { DPK: 11079840 }]);
  assert.equal(r.tb, 0);
});
