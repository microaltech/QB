'use strict';
/* Uji Batch AM: kontraktor (RAB, opname, termin, retensi, PPh 4(2)) & developer properti */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { makeContext } = require('../server/reportvm');

function ctx() {
  const c = makeContext();
  vm.runInContext(`DB = normalizeDB(buildDemoData()); ensureSysAccounts(DB); for (const k of ALL_COLLECTIONS) if (k !== 'accounts') DB[k] = [];
    for (const k of ['construct', 'developer']) for (const o of indAcctOps(k)) DB.accounts.push(o.data);
    DB.customers.push({ id: 'c1', name: 'PT Pemberi Kerja' }); _ledger = null;
    var put = ops => { for (const o of ops) { const L = DB[o.coll], i = L.findIndex(x => x.id === o.data.id); if (i >= 0) L[i] = o.data; else L.push(o.data); } _ledger = null; }; 0`, c);
  return code => JSON.parse(JSON.stringify(vm.runInContext(code, c)) ?? 'null');
}
const bal = (run, sys) => run(`(() => { const a = sysAcct('${sys}').id; return round2(sum(ledger().filter(x => x.acct === a), x => x.dr - x.cr)); })()`);

test('Kontraktor: uang muka, termin dengan potongan UM & retensi, PPh 4(2), pelepasan retensi', () => {
  const run = ctx();
  const r = run(`(() => {
    DB.classes.push({ id: 'p1', name: 'Gedung', kind: 'project' });
    const c = { id: 'k1', name: 'Gedung', customerId: 'c1', projectId: 'p1', dpPct: 20, retPct: 5, qual: 'exec_mid', ppn: 11, terms: 30,
      rab: [{ id: 'r1', desc: 'Pondasi', qty: 1, price: 400000000, cost: 300000000, acct: '' }, { id: 'r2', desc: 'Struktur', qty: 1, price: 600000000, cost: 450000000, acct: '' }], opnames: [] };
    DB.consProjects.push(c);
    const dp = consInvoice(c, 'dp', '2026-01-10', { gross: 200000000 }); put([{ coll: 'invoices', data: dp }]);
    c.opnames.push({ id: 'o1', date: '2026-03-31', pct: { r1: 100, r2: 50 } });
    const T = consTermin(c, '2026-03-31');
    const t1 = consInvoice(c, 'termin', '2026-03-31', { ...T, no: 1, overall: T.P.overall }); put([{ coll: 'invoices', data: t1 }]);
    const pph = consPphDoc(c, t1, '2026-04-20'); put([{ coll: 'creditMemos', data: pph }]);
    c.opnames.push({ id: 'o2', date: '2026-06-30', pct: { r1: 100, r2: 100 } });
    const T2 = consTermin(c, '2026-06-30');
    const t2 = consInvoice(c, 'termin', '2026-06-30', { ...T2, no: 2, overall: T2.P.overall }); put([{ coll: 'invoices', data: t2 }]);
    const ret = consInvoice(c, 'ret', '2026-09-30', { gross: round2(sum(consBills(c), i => num(i.consRet))) }); put([{ coll: 'invoices', data: ret }]);
    return { T: [T.P.overall, T.gross, T.dp, T.ret, T.net], t1: salesTotals(t1), pph: pph.lines[0].rate, bal1: invoiceBalance(t1), T2: [T2.gross, T2.dp, T2.ret], retTot: salesTotals(ret).total, after: consTermin(c, '2026-12-31').gross };
  })()`);
  assert.deepEqual(r.T, [70, 700000000, 140000000, 35000000, 525000000]);
  assert.equal(r.t1.subtotal, 525000000);
  assert.equal(r.t1.tax, Math.round(560000000 * 0.11)); // retensi tidak mengurangi DPP
  assert.equal(r.pph, Math.round(560000000 * 0.0265));
  assert.equal(r.bal1, r.t1.total - r.pph);
  assert.deepEqual(r.T2, [300000000, 60000000, 15000000]);
  assert.equal(r.retTot, 50000000);
  assert.equal(r.after, 0);
  assert.equal(bal(run, 'cons_dp'), 0);
  assert.equal(bal(run, 'ret_recv'), 0);
  assert.equal(bal(run, 'cons_rev'), -1000000000);
  assert.equal(bal(run, 'pph_cons'), Math.round(560000000 * 0.0265));
});

test('Kontraktor: realisasi biaya bertanda proyek vs RAP', () => {
  const run = ctx();
  const r = run(`(() => {
    const ex = DB.accounts.find(a => a.type === 'expense'), bank = DB.accounts.find(a => a.type === 'bank') || DB.accounts.find(a => a.type === 'oca');
    DB.consProjects.push({ id: 'k1', name: 'X', customerId: 'c1', projectId: 'p1', rab: [{ id: 'r1', desc: 'a', qty: 2, price: 100, cost: 60, acct: ex.id }] });
    put([{ coll: 'journals', data: { id: 'j1', number: 'J1', date: '2026-02-01', lines: [{ acct: ex.id, debit: 150, credit: 0, projectId: 'p1' }, { acct: bank.id, debit: 0, credit: 150 }] } }]);
    const K = consCost(DB.consProjects[0]); return [K.total, K.rap, K.by[ex.id], K.rapBy[ex.id]];
  })()`);
  assert.deepEqual(r, [150, 120, 150, 120]);
});

test('Developer: jadwal bayar KPR & bertahap, uang muka penjualan, serah terima, PPh final per bulan', () => {
  const run = ctx();
  const sch = run(`devSchedule({ date: '2026-01-05', price: 500000000, discount: 0, bookingFee: 5000000, dpPct: 20, dpN: 3, scheme: 'kpr', firstDue: '2026-02-05' })`);
  assert.deepEqual(sch.map(x => [x.id, x.due, x.amount]), [['bf', '2026-01-05', 5000000], ['dp0', '2026-02-05', 31666666], ['dp1', '2026-03-05', 31666666], ['dp2', '2026-04-05', 31666668], ['kpr', '2026-05-05', 400000000]]);
  const cash = run(`devSchedule({ date: '2026-01-05', price: 300000000, bookingFee: 0, dpPct: 0, scheme: 'cash', instN: 4, firstDue: '2026-02-05' })`);
  assert.deepEqual(cash.map(x => x.amount), [75000000, 75000000, 75000000, 75000000]);
  const r = run(`(() => {
    const bank = DB.accounts.find(a => a.type === 'bank');
    DB.devUnits.push({ id: 'u1', code: 'A-01', price: 500000000, cost: 320000000, status: 'booked' });
    const s = { id: 's1', unitId: 'u1', customerId: 'c1', date: '2026-01-05', price: 500000000, discount: 0, ppn: 11, bookingFee: 5000000, dpPct: 20, dpN: 3, scheme: 'kpr', firstDue: '2026-02-05', pphRate: 2.5 };
    s.schedule = devSchedule(s); DB.devSales.push(s);
    put(devBillOps(s, s.schedule.slice(0, 2), '2026-01-05'));
    const I = devInvs(s); put([{ coll: 'payments', data: { id: 'pay1', number: 'P1', date: '2026-01-20', customerId: 'c1', depositAcct: bank.id, amount: salesTotals(I[0]).total + salesTotals(I[1]).total, applied: I.map(i => ({ docId: i.id, amount: salesTotals(i).total })) } }]);
    const adv = (() => { const a = sysAcct('dev_adv').id; return round2(sum(ledger().filter(x => x.acct === a), x => x.dr - x.cr)); })();
    const M = devPphMonth('2026-01'); const j = devPphJournal('2026-01'); put([{ coll: 'journals', data: j }]);
    put(devHandoverOps(DB.devSales[0], '2026-06-30'));
    return { adv, pph: [M.rows[0].base, M.total], posted: !!devPphMonth('2026-01').posted, unit: DB.devUnits[0].status, St: devStatus(DB.devSales[0]) };
  })()`);
  assert.equal(r.adv, -36666666);
  assert.deepEqual(r.pph, [36666666, Math.round(36666666 * 0.025)]);
  assert.ok(r.posted);
  assert.equal(r.unit, 'handed');
  assert.equal(bal(run, 'dev_adv'), 0);
  assert.equal(bal(run, 'dev_unbilled'), 500000000 - 36666666);
  assert.equal(bal(run, 'dev_rev'), -500000000);
  assert.equal(bal(run, 'dev_cogs'), 320000000);
  assert.equal(bal(run, 'pph_dev'), Math.round(36666666 * 0.025));
  // tagihan setelah serah terima mengurangi piutang belum ditagih
  run(`put(devBillOps(DB.devSales[0], DB.devSales[0].schedule.slice(2), '2026-07-01'))`);
  assert.equal(bal(run, 'dev_unbilled'), 0);
  assert.equal(run(`bphtbCalc(500000000)`), 21000000);
});
