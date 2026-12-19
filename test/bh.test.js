'use strict';
/* Uji Batch BH: covenant pinjaman, metrik langganan (MRR/churn/NRR/kohort), tindak lanjut opname aset */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { makeContext } = require('../server/reportvm');

function ctx() {
  const c = makeContext();
  vm.runInContext(`DB = normalizeDB(buildDemoData()); ensureSysAccounts(DB); for (const k of ALL_COLLECTIONS) if (k !== 'accounts' && k !== 'warehouses') DB[k] = [];
    var A = t => DB.accounts.find(a => a.type === t).id, cash = A('bank'), inc = A('income'), exp = A('expense'), ap = A('ap'), ltl = A('ltl'), eq = A('equity');
    var apply = ops => { for (const o of ops) { const L = DB[o.coll], i = L.findIndex(x => x.id === o.data.id); if (i >= 0) L[i] = o.data; else L.push(o.data); } _ledger = null; return ops; };
    var tb = () => round2(sum(ledger(), r => num(r.dr) - num(r.cr)));
    var jr = (id, date, lines) => { DB.journals.push({ id, number: id, date, lines }); _ledger = null; }; 0`, c);
  return code => JSON.parse(JSON.stringify(vm.runInContext(code, c)) ?? 'null');
}

test('covenant: EBITDA TTM, DSCR, DER, rasio lancar, status & peringatan, proyeksi tren', () => {
  const run = ctx();
  const r = run(`(() => {
    jr('M', '2025-01-01', [{ acct: cash, debit: 1000000000 }, { acct: eq, credit: 1000000000 }]);
    jr('L', '2025-01-02', [{ acct: cash, debit: 600000000 }, { acct: ltl, credit: 600000000 }]);
    DB.loans.push({ id: 'ln1', name: 'KI Bank X', principal: 600000000, rate: 0, term: 60, method: 'equal', startDate: '2025-01-02', firstDue: '2025-02-02' });
    jr('S', '2025-06-30', [{ acct: cash, debit: 500000000 }, { acct: inc, credit: 500000000 }]);
    jr('E', '2025-07-31', [{ acct: exp, debit: 250000000 }, { acct: cash, credit: 250000000 }]);
    jr('P', '2025-12-15', [{ acct: cash, debit: 50000000 }, { acct: ap, credit: 50000000 }]);
    const M = covMetrics('2025-12-31');
    const cv = { metric: 'dscr', threshold: 1.25, warnPct: 10 }, de = { metric: 'der', threshold: 0.5, warnPct: 10 }, cr = { metric: 'cr', threshold: 30, warnPct: 10 };
    const proj = covProject({ metric: 'dscr', threshold: 1 }, [2, 1.8, 1.6, 1.4]);
    return { ebitda: M.ebitda, ds: M.ds, dscr: M.dscr, der: M.der, cr: M.cr, eq: M.equity, debt: M.debt, cash: M.cash,
      e1: covEval(cv, M).st, e2: covEval(de, M).st, e3: covEval(cr, M).st, proj: proj.periods, ends: covMonthEnds('2025-12-15', 4, true), endsM: covMonthEnds('2025-12-31', 2, false) };
  })()`);
  // 11 angsuran × 10 jt (Feb–Des) = 110 jt; EBITDA 250 jt → DSCR 2,2727
  assert.equal(r.ebitda, 250000000); assert.equal(r.ds, 110000000); assert.equal(r.dscr, 2.2727);
  assert.equal(r.debt, 600000000); assert.equal(r.eq, 1250000000);
  // liabilitas = sisa ltl 600 jt (angsuran belum dijurnal) + AP 50 jt = 650 jt → DER 0,52 (dilanggar ≤ 0,5)
  assert.equal(r.der, 0.52); assert.equal(r.e1, 'ok'); assert.equal(r.e2, 'breach');
  assert.equal(r.cash, 1900000000); assert.equal(r.cr, 38); assert.equal(r.e3, 'ok');
  assert.equal(r.proj, 2);
  assert.deepEqual(r.ends, ['2024-12-31', '2025-03-31', '2025-06-30', '2025-09-30']);
  assert.deepEqual(r.endsM, ['2025-11-30', '2025-12-31']);
  const r2 = run(`covEval({ metric: 'cr', threshold: 36, warnPct: 10 }, covMetrics('2025-12-31')).st`);
  assert.equal(r2, 'warn');
});

test('metrik langganan: MRR per bulan, pergerakan, churn, NRR, kohort', () => {
  const run = ctx();
  const r = run(`(() => {
    DB.subscriptions.push({ id: 's1', customerId: 'c1', interval: 'monthly' }, { id: 's2', customerId: 'c2', interval: 'yearly' }, { id: 's3', customerId: 'c3', interval: 'monthly' });
    const inv = (id, sub, cust, date, rate, memo = 'Langganan') => DB.invoices.push({ id, number: id, subscriptionId: sub, customerId: cust, date, memo, taxRate: 11, lines: [{ qty: 1, rate, taxable: true }] });
    inv('i1', 's1', 'c1', '2026-01-05', 1000000); inv('i2', 's1', 'c1', '2026-02-05', 1000000); inv('i3', 's1', 'c1', '2026-03-05', 1500000); inv('i3p', 's1', 'c1', '2026-02-20', 200000, 'Prorata ubah paket');
    inv('i4', 's2', 'c2', '2026-02-01', 12000000);
    inv('i5', 's3', 'c3', '2026-01-10', 500000); inv('i6', 's3', 'c3', '2026-03-10', 500000);
    const by = saasMrr(), mv = saasMoves(by, ['2026-01', '2026-02', '2026-03', '2026-04']);
    const co = saasCohorts(by, '2026-04');
    return { jan: by['2026-01'], dec: by['2027-02'] || null, jan27: by['2027-01'], mv: mv.map(x => [x.m, x.end, x.newM, x.react, x.exp, x.contr, x.churn, x.cust]), nrr3: mv[2].nrr, churn2: mv[1].logoChurn, co: co.map(c => [c.m, c.n, c.cols.map(x => x.rev == null ? null : Math.round(x.rev * 1000) / 1000)]) };
  })()`);
  assert.deepEqual(r.jan, { c1: 1000000, c3: 500000 });
  assert.equal(r.dec, null); assert.deepEqual(r.jan27, { c2: 1000000 });
  assert.deepEqual(r.mv, [
    ['2026-01', 1500000, 1500000, 0, 0, 0, 0, 2],
    ['2026-02', 2000000, 1000000, 0, 0, 0, 500000, 2],
    ['2026-03', 3000000, 0, 500000, 500000, 0, 0, 3],
    ['2026-04', 1000000, 0, 0, 0, 0, 2000000, 1]]);
  assert.equal(r.nrr3, 1.25); assert.equal(r.churn2, 0.5);
  assert.deepEqual(r.co, [['2026-01', 2, [1, 0.667, 1.333, 0]], ['2026-02', 1, [1, 1, 1]]]);
});

test('tindak lanjut opname: hapus buku aset hilang, penurunan nilai, mutasi lokasi', () => {
  const run = ctx();
  const r = run(`(() => {
    const fa = DB.accounts.filter(a => a.type === 'fa'), mk = (id, extra = {}) => ({ id, name: 'Aset ' + id, code: id, acquisitionDate: '2025-01-01', cost: 12000000, salvage: 0, lifeMonths: 12, method: 'sl', assetAcct: fa[0].id, accumAcct: fa[1].id, expenseAcct: exp, ...extra });
    jr('B', '2025-01-01', [{ acct: fa[0].id, debit: 36000000 }, { acct: cash, credit: 36000000 }]);
    DB.assets.push(mk('a1', { missing: '2025-06-20' }), mk('a2', { cond: 'broken' }), mk('a3', { cond: 'fair', locationId: 'L1' }), mk('a4'));
    const cands = aaCandidates().map(x => [x.a.id, x.kind]);
    apply(depreciationOps('2025-04'));
    const x1 = { id: 'x1', number: 'TLA-0001', assetId: 'a1', kind: 'writeoff', reason: 'hilang', status: 'approved' };
    apply(aaPostOps(x1, '2025-07-10'));
    const a1 = byId('assets', 'a1');
    const x2 = { id: 'x2', number: 'TLA-0002', assetId: 'a2', kind: 'impair', reason: 'rusak', recoverable: 2000000, status: 'approved' };
    apply(aaPostOps(x2, '2025-04-30'));
    const x3 = { id: 'x3', number: 'TLA-0003', assetId: 'a3', kind: 'transfer', reason: 'pindah', toLoc: 'L2', toCust: 'e9', status: 'approved' };
    apply(aaPostOps(x3, '2025-05-01'));
    const a3 = byId('assets', 'a3');
    return { cands, a1: [!!a1.disposed, a1.active], loss: round2(acctBalance(sysAcct('disposal').id)), acc1: round2(sum(ledger().filter(l => l.acct === fa[1].id && l.date <= '2025-07-10'), l => l.cr - l.dr)),
      imp: byId('assetActions', 'x2').loss, impBal: round2(acctBalance(sysAcct('impair_loss').id)), a3: [a3.locationId, a3.custodianId, a3.transfers.length, byId('assetActions', 'x3').fromLoc], st: DB.assetActions.map(x => x.status), tb: tb() };
  })()`);
  assert.deepEqual(r.cands, [['a1', 'writeoff'], ['a2', 'writeoff'], ['a3', 'repair']]);
  assert.deepEqual(r.a1, [true, false]);
  // a1: 6 bulan susut (Jan–Jun) = 6 jt, nilai buku 6 jt → rugi pelepasan 6 jt
  assert.equal(Math.abs(r.loss), 6000000);
  // a2 per 30/4: 4 bulan susut → tercatat 8 jt, terpulihkan 2 jt → rugi 6 jt
  assert.equal(r.imp, 6000000); assert.equal(r.impBal, 6000000);
  assert.deepEqual(r.a3, ['L2', 'e9', 1, 'L1']);
  assert.deepEqual(r.st, ['posted', 'posted', 'posted']);
  assert.equal(r.tb, 0);
});
