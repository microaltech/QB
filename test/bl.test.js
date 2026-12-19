'use strict';
/* Uji Batch BL: Pilar 2 (GloBE), XBRL, uji cut-off */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { makeContext } = require('../server/reportvm');

function ctx() {
  const c = makeContext();
  vm.runInContext(`DB = normalizeDB(buildDemoData()); ensureSysAccounts(DB); for (const k of ALL_COLLECTIONS) if (k !== 'accounts' && k !== 'warehouses') DB[k] = [];
    var A = t => DB.accounts.find(a => a.type === t).id, cash = A('bank');
    var apply = ops => { for (const o of ops) { const L = DB[o.coll]; if (o.delete) { const j = L.findIndex(x => x.id === o.id); if (j >= 0) L.splice(j, 1); continue; } const i = L.findIndex(x => x.id === o.data.id); if (i >= 0) L[i] = o.data; else L.push(o.data); } _ledger = null; return ops; };
    var jr = (date, lines) => { DB.journals.push({ id: uid(), number: 'J' + DB.journals.length, date, lines }); _ledger = null; };
    var tb = () => round2(sum(ledger(), r => num(r.dr) - num(r.cr))); 0`, c);
  return code => JSON.parse(JSON.stringify(vm.runInContext(code, c)) ?? 'null');
}

test('Pilar 2: ETR, SBIE, safe harbour, pajak tambahan & akrual', () => {
  const run = ctx();
  const r = run(`(() => {
    const inc = A('income'), exp = A('expense');
    jr('2026-06-30', [{ acct: cash, debit: 1000000000, credit: 0 }, { acct: inc, debit: 0, credit: 1000000000 }]);
    jr('2026-06-30', [{ acct: exp, debit: 400000000, credit: 0 }, { acct: cash, debit: 0, credit: 400000000 }]);
    jr('2026-12-31', [{ acct: sysAcct('tax_cur').id, debit: 132000000, credit: 0 }, { acct: sysAcct('pph29').id, debit: 0, credit: 132000000 }]);
    const L = globeLocal(2026);
    const R = { id: 'g', year: 2027, eurRate: 17000, groupRevenueEur: 900e6, isUpe: true, jurisdictions: [
      { name: 'Indonesia', local: true, qdmtt: true, revenue: 340e9, income: 100e9, taxes: 10e9, payroll: 50e9, tangible: 100e9 },
      { name: 'Singapura', qdmtt: true, revenue: 200e9, income: 50e9, taxes: 9e9, payroll: 10e9, tangible: 0 },
      { name: 'Negara X', qdmtt: false, revenue: 300e9, income: 80e9, taxes: 4e9, payroll: 0, tangible: 0 },
      { name: 'Kecil', qdmtt: false, revenue: 100e9, income: 10e9, taxes: 0, payroll: 0, tangible: 0 } ] };
    const C = globeCalc(R);
    const C26 = globeCalc({ ...R, year: 2026 });
    const C0 = globeCalc({ ...R, groupRevenueEur: 500e6 });
    DB.globeRuns.push(R); apply(globeAccrualOps(R)); const pay = acctBalance(sysAcct('qdmtt_pay').id);
    apply(globeAccrualOps({ ...DB.globeRuns[0] })); const pay2 = acctBalance(sysAcct('qdmtt_pay').id), nj = DB.journals.filter(j => j.globeRunId).length;
    return { L: [L.revenue, L.income, L.taxes], rows: C.rows.map(x => [x.name, x.etr == null ? null : round2(x.etr * 100), x.sbie, x.topup, x.payIdn, x.deMin]), total: C.total, payIdn: C.payIdn, sh26: C26.rows.map(x => x.safe), t26: C26.total, out: C0.total, pay, pay2, nj, tb: tb() };
  })()`);
  assert.deepEqual(r.L, [1000000000, 600000000, 132000000]);
  // Indonesia 2027: SBIE = 50e9×9,2% + 100e9×7,2% = 11,8e9; laba lebih 88,2e9 × 5% = 4,41e9
  assert.deepEqual(r.rows[0], ['Indonesia', 10, 11800000000, 4410000000, 4410000000, false]);
  // Singapura ETR 18% → nihil; Negara X ETR 5% tanpa QDMTT → IIR dibayar UPE di Indonesia: 80e9 × 10% = 8e9
  assert.deepEqual(r.rows[1].slice(0, 4), ['Singapura', 18, 920000000, 0]);
  assert.deepEqual(r.rows[2].slice(3, 5), [8000000000, 8000000000]);
  // Kecil: pendapatan EUR 5,9 jt tetapi laba EUR 0,59 jt → de minimis
  assert.equal(r.rows[3][5], true); assert.equal(r.rows[3][3], 0);
  assert.equal(r.total, 12410000000); assert.equal(r.payIdn, 12410000000);
  // 2026: safe harbour transisi — Indonesia (ETR 10% < 17%, laba > SBIE) tidak lolos; Singapura lolos ETR
  assert.deepEqual(r.sh26, [false, true, false, true]);
  assert.equal(r.out, 0);
  assert.equal(r.pay, 12410000000); assert.equal(r.pay2, 12410000000); assert.equal(r.nj, 1); assert.equal(r.tb, 0);
});

test('XBRL: nilai elemen, neraca seimbang, instance', () => {
  const run = ctx();
  const r = run(`(() => {
    const inc = A('income'), exp = A('expense'), eq = DB.accounts.find(a => a.type === 'equity' && /modal/i.test(a.name)).id, ap = A('ap');
    jr('2025-01-02', [{ acct: cash, debit: 500000000, credit: 0 }, { acct: eq, debit: 0, credit: 500000000 }]);
    jr('2025-05-01', [{ acct: cash, debit: 100000000, credit: 0 }, { acct: inc, debit: 0, credit: 100000000 }]);
    jr('2026-03-01', [{ acct: cash, debit: 300000000, credit: 0 }, { acct: inc, debit: 0, credit: 300000000 }]);
    jr('2026-04-01', [{ acct: exp, debit: 120000000, credit: 0 }, { acct: ap, debit: 0, credit: 120000000 }]);
    const X = xbrlValues('2026-01-01', '2026-12-31'), xml = xbrlInstance(2026);
    DB.company.xbrlMap = { [exp]: 'SellingExpenses' }; const Y = xbrlValues('2026-01-01', '2026-12-31');
    return { cash: X.V.CashAndCashEquivalents, re: X.V.RetainedEarnings, cap: X.V.IssuedCapital, rev: X.V.SalesAndRevenue, T: [X.T.Assets, X.T.LiabilitiesAndEquity, X.T.ProfitLoss], chk: xbrlChecks(X).filter(c => c[0] === 'err').length,
      xml: [/<idx-cor:SalesAndRevenue contextRef="CurrentYearDuration" unitRef="IDR" decimals="0">300000000</.test(xml), /<idx-cor:SalesAndRevenue contextRef="PriorYearDuration"[^>]*>100000000</.test(xml), /<idx-cor:Assets contextRef="CurrentYearInstant"[^>]*>900000000</.test(xml), (xml.match(/<xbrli:context /g) || []).length],
      sell: Y.V.SellingExpenses, ga: Y.V.GeneralAndAdministrativeExpenses };
  })()`);
  assert.equal(r.cash, 900000000); assert.equal(r.cap, 500000000); assert.equal(r.re, 280000000); assert.equal(r.rev, 300000000);
  assert.deepEqual(r.T, [900000000, 900000000, 180000000]); assert.equal(r.chk, 0);
  assert.deepEqual(r.xml, [true, true, true, 4]);
  assert.equal(r.sell, 120000000); assert.equal(r.ga, 0);
});

test('cut-off: surat jalan, faktur dini, tagihan beban, akrual & pembalik', () => {
  const run = ctx();
  const r = run(`(() => {
    const cu = { id: 'c1', name: 'PT Beli' }, ve = { id: 'v1', name: 'CV Jasa' }; DB.customers.push(cu); DB.vendors.push(ve);
    const it = { id: 'i1', name: 'Barang', type: 'inventory', price: 50000, cost: 30000, incomeAcct: A('income'), active: true }; DB.items.push(it);
    DB.deliveries.push({ id: 'd1', number: 'SJ-1', date: '2026-11-28', customerId: 'c1', lines: [{ itemId: 'i1', qty: 10 }] });
    DB.deliveries.push({ id: 'd2', number: 'SJ-2', date: '2026-12-03', customerId: 'c1', lines: [{ itemId: 'i1', qty: 4 }], invoiceId: 'inv2' });
    DB.invoices.push({ id: 'inv2', number: 'INV-2', date: '2026-11-29', customerId: 'c1', taxRate: 0, lines: [{ itemId: 'i1', qty: 4, rate: 50000, noStock: true }] });
    DB.bills.push({ id: 'b1', number: 'BL-9', date: '2026-12-04', vendorId: 'v1', taxRate: 0, lines: [{ acct: A('expense'), desc: 'Jasa November', qty: 1, rate: 7500000 }] });
    DB.bills.push({ id: 'b2', number: 'BL-10', date: '2026-12-20', vendorId: 'v1', taxRate: 0, lines: [{ acct: A('expense'), qty: 1, rate: 1000000 }] });
    _ledger = null;
    const F = cutoffFindings('2026-11-30', 7);
    apply(cutoffAccrualOps('2026-11-30', F));
    const nov = balancesMap(null, '2026-11-30'), dec = balancesMap(null, '2026-12-01');
    return { kinds: F.map(f => [f.kind, f.amount]), unb: nov[sysAcct('unbilled_ar').id], acc: nov[sysAcct('accrued_exp').id], unb2: dec[sysAcct('unbilled_ar').id], acc2: dec[sysAcct('accrued_exp').id], runs: DB.cutoffRuns.length, rev: DB.journals.filter(j => j.reversalOf).length, tb: tb() };
  })()`);
  assert.deepEqual(r.kinds, [['unbilled', 500000], ['early', 200000], ['bill', 7500000]]);
  assert.equal(r.unb, 300000); assert.equal(r.acc, 7500000);
  assert.equal(r.unb2, 0); assert.equal(r.acc2, 0); assert.equal(r.runs, 1); assert.equal(r.rev, 1); assert.equal(r.tb, 0);
});
