'use strict';
/* Uji Batch AQ: PSAK 24, revaluasi PSAK 16, pengembangan & kapitalisasi bunga, segmen, laba per saham, arus kas langsung */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { makeContext } = require('../server/reportvm');

function ctx() {
  const c = makeContext();
  vm.runInContext(`DB = normalizeDB(buildDemoData()); ensureSysAccounts(DB); for (const k of ALL_COLLECTIONS) if (k !== 'accounts' && k !== 'warehouses') DB[k] = [];
    DB.customers.push({ id: 'c1', name: 'Toko A' }); DB.vendors.push({ id: 'v1', name: 'PT Pemasok' });
    var put = ops => { for (const o of ops) { const L = DB[o.coll]; const i = L.findIndex(x => x.id === o.data.id); if (i >= 0) L[i] = o.data; else L.push(o.data); } _ledger = null; };
    var bal = sys => { const a = sysAcct(sys).id; return round2(sum(ledger().filter(x => x.acct === a), x => x.dr - x.cr)); };
    var A = code => DB.accounts.find(a => a.code === code).id;
    var jr = (date, lines, extra = {}) => put([{ coll: 'journals', data: { id: uid(), number: 'J' + Math.random(), date, lines, ...extra } }]);
    var bank = DB.accounts.find(a => a.type === 'bank').id; _ledger = null; 0`, c);
  return code => JSON.parse(JSON.stringify(vm.runInContext(code, c)) ?? 'null');
}

test('PSAK 24: DBO projected unit credit, penilaian pertama ke saldo laba, berikutnya biaya bunga & OCI', () => {
  const run = ctx();
  const r = run(`(() => {
    DB.company.psak24 = { discount: 7, salaryInc: 5, turnover: 0, retireAge: 56, defaultAge: 35 };
    DB.employees.push({ id: 'e1', name: 'Budi', joinDate: '2016-12-31', birthDate: '1980-12-31', base: 10000000, allowance: 0, active: true }, { id: 'e2', name: 'Sari', joinDate: '2024-12-31', base: 6000000, allowance: 0, active: true });
    const x = dbEmployee(DB.employees[0], '2026-12-31');
    const P1 = dbPostCalc('2026-12-31'); put([{ coll: 'journals', data: dbJournal(P1) }]);
    const liab1 = -bal('emp_benefit');
    DB.employees[0].base = 11000000;
    const P2 = dbPostCalc('2027-12-31'), j2 = dbJournal(P2); put([{ coll: 'journals', data: j2 }]);
    const e2 = dbEmployee(DB.employees[1], '2026-12-31');
    return { x: [Math.round(x.age), Math.round(x.s), Math.round(x.n), x.benefit, x.dbo, x.csc], e2: [e2.noBirth, Math.round(e2.age)], P1: [P1.first, P1.adj, P1.csc, P1.opening, P1.oci], liab1, dbo1: P1.dbo,
      P2: [P2.first, P2.csc, P2.interest, round2(P2.pl + P2.oci - P2.adj)], liab2: -bal('emp_benefit'), dbo2: P2.dbo, exp: bal('db_exp'), oci: bal('db_remeas'), ret: bal('retained') };
  })()`);
  const W = 10000000 * Math.pow(1.05, 10), benefit = Math.round(9 * W * 1.75 + 7 * W);
  assert.deepEqual(r.x.slice(0, 4), [46, 10, 10, benefit]);
  assert.equal(r.x[4], Math.round(benefit / 20 * Math.pow(1.07, -10) * 10));
  assert.equal(r.x[5], Math.round(benefit / 20 * Math.pow(1.07, -10)));
  assert.deepEqual(r.e2, [true, 35]);
  assert.equal(r.P1[0], true);
  assert.equal(r.liab1, r.dbo1);
  assert.equal(r.P1[3], r.P1[1] - r.P1[2]);
  assert.equal(r.P1[4], 0);
  assert.equal(r.P2[0], false);
  assert.equal(r.P2[2], Math.round(r.dbo1 * 0.07));
  assert.equal(r.P2[3], 0);
  assert.equal(r.liab2, r.dbo2);
  assert.ok(r.oci > 0, 'kenaikan gaji di atas asumsi → kerugian aktuarial');
  assert.equal(Math.round(r.exp + r.oci + r.ret), Math.round(r.dbo2));
});

test('Revaluasi PSAK 16: surplus, penurunan memakai surplus lalu rugi, penyusutan dihitung ulang, pemindahan surplus, pelepasan seimbang', () => {
  const run = ctx();
  const r = run(`(() => {
    const fa = DB.accounts.find(a => a.type === 'fa' && !/akumulasi/i.test(a.name)).id, acc = DB.accounts.find(a => /akumulasi penyusutan/i.test(a.name)).id, ex = DB.accounts.find(a => a.type === 'expense').id;
    let a = { id: 'as1', name: 'Gedung', acquisitionDate: '2025-01-01', cost: 120000000, salvage: 0, lifeMonths: 120, method: 'sl', assetAcct: fa, accumAcct: acc, expenseAcct: ex, active: true };
    DB.assets.push(a); put(depreciationOps('2025-12'));
    const c0 = assetCarrying(a, '2025-12-31').carrying;
    const up = revalCalc(a, '2025-12-31', 132000000); put(revalOps(a, '2025-12-31', 132000000, { appraiser: 'KJPP X' })); a = byId('assets', 'as1');
    const dep26 = assetSchedule(a).find(s => s.month === '2026-01').amount;
    put(depreciationOps('2026-12'));
    const excess = revalExcessDep(a, 2026); put(revalXferOps(2026)); a = byId('assets', 'as1');
    const sur1 = revalSurplus(a), car = assetCarrying(a, '2026-12-31').carrying;
    const dn = revalCalc(a, '2026-12-31', car - sur1 - 5000000); put(revalOps(a, '2026-12-31', car - sur1 - 5000000)); a = byId('assets', 'as1');
    const back = revalCalc(a, '2026-12-31', assetCarrying(a, '2026-12-31').carrying + 8000000);
    const dj = disposalJournal(a, '2027-01-15', 100000000, bank);
    const dr = round2(sum(dj.lines, l => num(l.debit))), cr = round2(sum(dj.lines, l => num(l.credit)));
    return { c0, up: [up.change, up.oci, up.pl], dep26, excess, sur1, dn: [dn.oci, dn.pl], surAfter: revalSurplus(a), back: [back.pl, back.oci], loss: bal('reval_loss'), adj: bal('reval_adj'), dj: [dr, cr], hasSur: dj.lines.some(l => l.acct === sysAcct('reval_adj').id) };
  })()`);
  assert.equal(r.c0, 108000000);
  assert.deepEqual(r.up, [24000000, 24000000, 0]);
  assert.equal(r.dep26, Math.round(132000000 / 108));
  assert.equal(r.excess, 12 * (Math.round(132000000 / 108) - 1000000));
  assert.equal(r.sur1, 24000000 - r.excess);
  assert.deepEqual(r.dn, [-r.sur1, 5000000]);
  assert.equal(r.surAfter, 0);
  assert.deepEqual(r.back, [-5000000, 3000000]);
  assert.equal(r.loss, 5000000);
  assert.equal(r.dj[0], r.dj[1]);
  assert.equal(r.hasSur, true);
});

test('Pengembangan & konstruksi: biaya riset tetap beban, kapitalisasi biaya & bunga pinjaman, aset dicatat saat selesai', () => {
  const run = ctx();
  const r = run(`(() => {
    const ex = DB.accounts.find(a => a.type === 'expense').id, I = interestExp();
    const cls = { id: 'pj1', name: 'ADP-001', kind: 'project', active: true }; DB.classes.push(cls);
    const p = { id: 'd1', number: 'ADP-001', name: 'Aplikasi', kind: 'intangible', projectId: 'pj1', devFrom: '2026-03-01', loanIds: ['L1'], genRate: 12, caps: [], status: 'open' };
    DB.devProjects.push(p); DB.loans.push({ id: 'L1', name: 'KI', principal: 50000000, intAcct: I });
    jr('2026-02-10', [{ acct: ex, debit: 10000000, credit: 0, projectId: 'pj1' }, { acct: bank, debit: 0, credit: 10000000 }]);
    jr('2026-04-10', [{ acct: ex, debit: 60000000, credit: 0, projectId: 'pj1' }, { acct: bank, debit: 0, credit: 60000000 }]);
    jr('2026-05-31', [{ acct: I, debit: 2000000, credit: 0 }, { acct: bank, debit: 0, credit: 2000000 }], { loanId: 'L1' });
    const pend = adpCostPending(p, '2026-05-31');
    put(adpCapOps(p, '2026-04-30', null));
    const Q = adpInterest(byId('devProjects', 'd1'), '2026-05-01', '2026-05-31');
    put(adpCapOps(byId('devProjects', 'd1'), '2026-05-31', Q));
    const bal1 = adpBalance(byId('devProjects', 'd1'));
    put(adpCompleteOps(byId('devProjects', 'd1'), '2026-06-30', { lifeMonths: 48 }));
    const as = DB.assets[0], d = byId('devProjects', 'd1');
    return { pend, Q: [Q.avg, Q.specific, Q.general, Q.limit, Q.total], bal1, expLeft: round2(sum(ledger().filter(x => x.acct === ex && x.proj === 'pj1'), x => x.dr - x.cr)), intLeft: round2(sum(ledger().filter(x => x.acct === I), x => x.dr - x.cr)),
      as: [as.cost, as.assetAcct === sysAcct('intangible').id, as.accumAcct === sysAcct('intangible_acc').id, as.lifeMonths], st: d.status, devBal: adpBalance(d), sch: assetSchedule(as)[0].amount };
  })()`);
  assert.deepEqual(r.pend.map(x => x.amount), [60000000]);
  assert.equal(r.Q[0], 60000000);
  assert.equal(r.Q[1], 2000000);
  assert.equal(r.Q[2], Math.round(10000000 * 0.12 * 31 / 365));
  assert.equal(r.Q[3], 2000000);
  assert.equal(r.Q[4], 2000000);
  assert.equal(r.bal1, 62000000);
  assert.equal(r.expLeft, 10000000);
  assert.equal(r.intLeft, 0);
  assert.deepEqual(r.as, [62000000, true, true, 48]);
  assert.equal(r.st, 'done');
  assert.equal(r.devBal, 0);
  assert.equal(r.sch, Math.round(62000000 / 48));
});

test('Laporan segmen, laba per saham tertimbang, arus kas metode langsung', () => {
  const run = ctx();
  const r = run(`(() => {
    DB.classes.push({ id: 'L1', name: 'Jakarta', kind: 'location' }, { id: 'L2', name: 'Bandung', kind: 'location' }, { id: 'L3', name: 'Kios', kind: 'location' });
    const inc = DB.accounts.find(a => a.type === 'income').id, ex = DB.accounts.find(a => a.type === 'expense' && !/gaji|bunga/i.test(a.name)).id, ar = DB.accounts.find(a => a.type === 'ar').id, ap = DB.accounts.find(a => a.type === 'ap').id;
    const sal = DB.accounts.find(a => a.type === 'expense' && /gaji/i.test(a.name)).id, cap = sysAcct('capital').id;
    jr('2026-03-01', [{ acct: bank, debit: 80000000, credit: 0, locationId: 'L1' }, { acct: inc, debit: 0, credit: 80000000, locationId: 'L1' }]);
    jr('2026-03-02', [{ acct: ar, debit: 18000000, credit: 0, locationId: 'L2' }, { acct: inc, debit: 0, credit: 18000000, locationId: 'L2' }]);
    jr('2026-03-03', [{ acct: bank, debit: 2000000, credit: 0, locationId: 'L3' }, { acct: inc, debit: 0, credit: 2000000, locationId: 'L3' }]);
    jr('2026-03-04', [{ acct: ex, debit: 30000000, credit: 0, locationId: 'L1' }, { acct: bank, debit: 0, credit: 30000000 }]);
    jr('2026-03-05', [{ acct: sal, debit: 5000000, credit: 0 }, { acct: bank, debit: 0, credit: 5000000 }]);
    jr('2026-04-01', [{ acct: bank, debit: 10000000, credit: 0 }, { acct: ar, debit: 0, credit: 10000000 }]);
    jr('2026-04-02', [{ acct: ex, debit: 4000000, credit: 0 }, { acct: ap, debit: 0, credit: 4000000 }]);
    jr('2026-04-03', [{ acct: ap, debit: 4000000, credit: 0 }, { acct: bank, debit: 0, credit: 4000000 }]);
    jr('2026-07-01', [{ acct: bank, debit: 50000000, credit: 0 }, { acct: cap, debit: 0, credit: 50000000 }]);
    jr('2026-08-01', [{ acct: bank, debit: 11100000, credit: 0 }, { acct: inc, debit: 0, credit: 10000000 }, { acct: sysAcct('vat_out')?.id || DB.accounts.find(a => /ppn keluaran/i.test(a.name)).id, debit: 0, credit: 1100000 }]);
    jr('2026-08-02', [{ acct: sal, debit: 10000000, credit: 0 }, { acct: sysAcct('pph21').id, debit: 0, credit: 500000 }, { acct: bank, debit: 0, credit: 9500000 }]);
    jr('2026-08-15', [{ acct: sysAcct('pph21').id, debit: 500000, credit: 0 }, { acct: bank, debit: 0, credit: 500000 }]);
    DB.shareMoves.push({ id: 's1', date: '2020-01-01', holderId: 'h1', shares: 1000 }, { id: 's2', date: '2026-07-02', holderId: 'h2', shares: 500 });
    const S = segmentReport('2026-01-01', '2026-12-31', 'loc'), E = epsCalc('2026-01-01', '2026-12-31'), C = cfDirect('2026-01-01', '2026-12-31');
    return { seg: S.rows.map(x => [x.name, x.rev, x.result, x.reportable]), cover: Math.round(S.cover), eps: [E.ni, Math.round(E.W.avg), Math.round(E.basic)], C: [C.v.cust, C.v.supp, C.v.emp, C.v.opx, C.v.eq, C.op, C.fin, round2(C.end - C.start - C.op - C.inv - C.fin), C.v.tax] };
  })()`);
  assert.deepEqual(r.seg.slice(0, 3), [['Jakarta', 80000000, 50000000, true], ['Bandung', 18000000, 18000000, true], ['Kios', 2000000, 2000000, false]]);
  assert.equal(r.seg.at(-1)[0], 'Tidak dialokasikan');
  assert.equal(r.cover, 98);
  const days = 365, avg = (1000 * days + 500 * 183) / days;
  assert.equal(r.eps[0], 61000000);
  assert.equal(r.eps[1], Math.round(avg));
  assert.equal(r.eps[2], Math.round(61000000 / avg));
  assert.deepEqual(r.C.slice(0, 5), [103100000, -4000000, -14500000, -30000000, 50000000]);
  assert.equal(r.C[8], -500000);
  assert.equal(r.C[5], 54100000);
  assert.equal(r.C[6], 50000000);
  assert.equal(r.C[7], 0);
});
