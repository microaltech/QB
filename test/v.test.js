'use strict';
/* Uji Batch V: pinjaman, sewa PSAK 73, deposito, giro, alokasi biaya (mesin klien di VM) */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { makeContext } = require('../server/reportvm');

const ctx = makeContext();
const run = code => JSON.parse(JSON.stringify(vm.runInContext(code, ctx)) ?? 'null');
const fresh = () => run(`DB = normalizeDB(buildDemoData()); ensureSysAccounts(DB); _ledger = null; 0`);
const tb = `(() => { let d = 0, c = 0; for (const x of ledger()) { d += x.dr; c += x.cr; } return Math.round((d - c) * 100); })()`;

test('pinjaman: anuitas, flat, pokok tetap, bunga saja', () => {
  fresh();
  const r = run(`(() => {
    const base = { principal: 120000000, rate: 12, term: 12, startDate: '2026-01-10', firstDue: '2026-02-10' };
    const a = loanSchedule({ ...base, method: 'annuity' }), f = loanSchedule({ ...base, method: 'flat' }), d = loanSchedule({ ...base, method: 'declining' }), b = loanSchedule({ ...base, method: 'bullet' });
    const P = s => s.reduce((x, y) => x + y.prin, 0);
    return { aPay: a.slice(0, 11).map(x => x.pay), aPrin: P(a), aLast: a.at(-1).bal, aInt1: a[0].int, fInt: f.map(x => x.int), fPrin: P(f), dInt: [d[0].int, d[11].int], bPrin: b.map(x => x.prin),
      due: [a[0].due, a[11].due], eff: Math.round(effRate({ ...base, method: 'flat' }) * 10) / 10 };
  })()`);
  assert.ok(r.aPay.every(p => p === 10661855), 'angsuran anuitas tetap');
  assert.equal(r.aPrin, 120000000); assert.equal(r.aLast, 0); assert.equal(r.aInt1, 1200000);
  assert.ok(r.fInt.every(x => x === 1200000)); assert.equal(r.fPrin, 120000000);
  assert.deepEqual(r.dInt, [1200000, 100000]);
  assert.deepEqual(r.bPrin, [...Array(11).fill(0), 120000000]);
  assert.deepEqual(r.due, ['2026-02-10', '2027-01-10']);
  assert.ok(r.eff > 21 && r.eff < 22.5, 'bunga efektif flat 12% ≈ 21,5% ' + r.eff);
});

test('pinjaman: jurnal pencairan & angsuran seimbang, sisa pokok, bagian lancar', () => {
  fresh();
  const r = run(`(() => {
    const L = { id: 'L1', name: 'KMK', method: 'annuity', principal: 60000000, rate: 10, term: 24, startDate: '2026-01-05', firstDue: '2026-02-05', recordDisb: true, disbAcct: firstBank(), payAcct: firstBank() };
    DB.loans.push(L);
    const ops = loanOps(L, '2026-06-30');
    DB.journals.push(...ops.map(o => o.data)); _ledger = null;
    const s = bankLoanStatus(L, '2026-06-30');
    const again = loanOps(L, '2026-06-30').length;
    return { n: ops.length, seqs: ops.map(o => o.data.loanSeq), bal: s.bal, cur: s.cur, lt: s.lt, liab: acctBalance(loanLiab(), null, '2026-06-30'), again, tb: ${tb} };
  })()`);
  assert.equal(r.n, 6); assert.deepEqual(r.seqs, [0, 1, 2, 3, 4, 5]);
  assert.equal(r.again, 0, 'tidak dicatat dua kali');
  assert.equal(r.tb, 0);
  assert.equal(r.bal, r.cur + r.lt);
  assert.ok(r.liab > r.bal - 1 && r.liab >= r.bal, 'saldo akun utang mencakup sisa pokok pinjaman ini');
  assert.ok(r.cur > 0 && r.lt > 0);
});

test('sewa PSAK 73: nilai kini, liabilitas habis di akhir, penyusutan = aset hak guna', () => {
  fresh();
  const r = run(`(() => {
    const S = { id: 'S1', name: 'Ruko', startDate: '2026-01-01', term: 24, freq: 1, timing: 'advance', payment: 10000000, rate: 12, idc: 2000000 };
    const c = leaseCalc(S), a = leaseCalc({ ...S, timing: 'arrears' }), q = leaseCalc({ ...S, freq: 3, term: 36, payment: 30000000 }), y = leaseCalc({ ...S, freq: 12, term: 30, payment: 100000000, timing: 'arrears' });
    const sm = (rows, k) => rows.reduce((x, r) => x + r[k], 0);
    DB.leases.push(S);
    const ops = leaseOps(S, '2026-03-31'); DB.journals.push(...ops.map(o => o.data)); _ledger = null;
    const st = leaseStatus(S, '2026-03-31');
    return { pv: c.pv, rou: c.rou, end: c.rows.at(-1).bal, dep: sm(c.rows, 'dep'), pay: sm(c.rows, 'pay'), intPlusPv: sm(c.rows, 'int') + c.pv, aPv: a.pv, aEnd: a.rows.at(-1).bal, aPay: sm(a.rows, 'pay'), aInt: sm(a.rows, 'int'),
      qEnd: q.rows.at(-1).bal, qPays: q.rows.filter(r => r.pay).length, qPay: sm(q.rows, 'pay'), qInt: sm(q.rows, 'int'), qPv: q.pv, yPays: y.rows.filter(r => r.pay).map(r => r.t), yEnd: y.rows.at(-1).bal,
      n: ops.length, liab: acctBalance(sysAcct('lease_liab').id, null, '2026-03-31'), stLiab: st.liab, rouNet: st.rouNet, rouBal: acctBalance(sysAcct('rou').id, null, '2026-03-31') + acctBalance(sysAcct('rou_dep').id, null, '2026-03-31'), tb: ${tb} };
  })()`);
  assert.ok(r.pv > 21e7 && r.pv < 2.2e8, 'PV 24 x 10jt di muka @12% ≈ 214,6 jt: ' + r.pv);
  assert.equal(r.rou, r.pv + 2000000);
  assert.equal(r.end, 0); assert.equal(r.dep, r.rou); assert.equal(r.pay, 240000000);
  assert.equal(r.intPlusPv, r.pay, 'bunga + PV = total pembayaran');
  assert.ok(r.aPv < r.pv); assert.equal(r.aEnd, 0); assert.equal(r.aPay, 240000000); assert.equal(r.aInt + r.aPv, r.aPay);
  assert.equal(r.qEnd, 0); assert.equal(r.qPays, 12); assert.equal(r.qInt + r.qPv, r.qPay);
  assert.deepEqual(r.yPays, [12, 24, 30], 'pembayaran tahunan di akhir + sisa periode'); assert.equal(r.yEnd, 0);
  assert.equal(r.n, 4); assert.equal(r.tb, 0);
  assert.equal(r.liab, r.stLiab); assert.equal(Math.round(r.rouBal), r.rouNet);
});

test('alokasi biaya: tetap & proporsional pendapatan, jalankan ulang mengganti jurnal', () => {
  fresh();
  const r = run(`(() => {
    DB.journals = []; DB.invoices = []; DB.salesReceipts = []; DB.bills = []; DB.expenses = []; DB.payruns = []; DB.deposits = []; DB.payments = []; DB.billPayments = []; DB.creditMemos = []; DB.vendorCredits = []; DB.expenseClaims = []; DB.transfers = []; DB.stockAdjustments = [];
    DB.classes = [{ id: 'L1', kind: 'location', name: 'Jakarta' }, { id: 'L2', kind: 'location', name: 'Surabaya' }];
    const rent = DB.accounts.find(a => a.code === '6-6100').id, inc = DB.accounts.find(a => a.code === '4-4000').id, bank = firstBank();
    DB.journals.push({ id: 'j1', number: 'JU-1', date: '2026-11-05', lines: [{ acct: rent, debit: 9000000, credit: 0 }, { acct: bank, debit: 0, credit: 9000000 }] });
    DB.journals.push({ id: 'j2', number: 'JU-2', date: '2026-11-10', lines: [{ acct: bank, debit: 40000000, credit: 0 }, { acct: inc, debit: 0, credit: 30000000, locationId: 'L1' }, { acct: inc, debit: 0, credit: 10000000, locationId: 'L2' }] });
    _ledger = null;
    const fixed = { id: 'R1', name: 'Sewa', dim: 'location', basis: 'fixed', accts: [rent], targets: [{ classId: 'L1', pct: 60 }, { classId: 'L2', pct: 40 }] };
    const rev = { ...fixed, id: 'R2', basis: 'revenue' };
    DB.allocRules.push(fixed, rev);
    const p1 = allocPreview(fixed, '2026-11'), p2 = allocPreview(rev, '2026-11');
    const ops = allocOps(rev, '2026-11'); DB.journals.push(ops[0].data); _ledger = null;
    const loc = id => ledger().filter(x => x.acct === rent && x.loc === id).reduce((a, x) => a + x.dr - x.cr, 0);
    const p3 = allocPreview(rev, '2026-11');
    const ops2 = allocOps(rev, '2026-11');
    return { p1: p1.rows[0].parts.map(x => x.amount), p2: p2.rows[0].parts.map(x => x.amount), L1: loc('L1'), L2: loc('L2'), un: loc(''), p3done: p3.done.length, p3pool: p3.rows.length, ops2: ops2.map(o => o.delete ? 'del' : 'new'), tb: ${tb} };
  })()`);
  assert.deepEqual(r.p1, [5400000, 3600000]);
  assert.deepEqual(r.p2, [6750000, 2250000]);
  assert.equal(r.L1, 6750000); assert.equal(r.L2, 2250000); assert.equal(r.un, 0);
  assert.equal(r.p3done, 1); assert.equal(r.p3pool, 1, 'pratinjau mengabaikan jurnal alokasi sendiri');
  assert.deepEqual(r.ops2, ['del', 'new']);
  assert.equal(r.tb, 0);
});

test('giro & deposito: pembayaran ke akun giro, cair via transfer, saldo kembali nol', () => {
  fresh();
  const r = run(`(() => {
    const inv = DB.invoices.find(d => invoiceBalance(d) > 0 && (d.currency || 'IDR') === 'IDR'), bal = invoiceBalance(inv), G = sysAcct('giro_in').id, bank = firstBank();
    DB.payments.push({ id: 'gp', number: 'PAY-G', customerId: inv.customerId, date: '2026-11-01', depositAcct: G, amount: bal, applied: [{ docId: inv.id, amount: bal }], giroId: 'g1' });
    _ledger = null;
    const after = invoiceBalance(inv), held = acctBalance(G, null, '2026-11-30');
    DB.transfers.push({ id: 't1', number: 'TRF-G', date: '2026-12-01', fromAcct: G, toAcct: bank, amount: bal }); _ledger = null;
    const cleared = acctBalance(G, null, '2026-12-31');
    const d = { amount: 100000000, rate: 5, placeDate: '2026-01-01', maturity: '2026-04-01' };
    return { after, held: Math.round(held - bal), cleared, int: depInterest(d), tb: ${tb} };
  })()`);
  assert.equal(r.after, 0); assert.equal(r.held, 0); assert.equal(r.cleared, 0);
  assert.equal(r.int, Math.round(100000000 * 0.05 * 90 / 365));
  assert.equal(r.tb, 0);
});
