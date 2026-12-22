'use strict';
/* Uji Batch AU: tukar faktur, kolektor lapangan, rebate volume, klaim principal */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { makeContext } = require('../server/reportvm');

function ctx() {
  const c = makeContext();
  vm.runInContext(`DB = normalizeDB(buildDemoData()); ensureSysAccounts(DB); for (const k of ALL_COLLECTIONS) if (k !== 'accounts' && k !== 'warehouses') DB[k] = [];
    DB.customers.push({ id: 'c1', name: 'Hypermart', terms: 30 }, { id: 'c2', name: 'Toko Jaya' }); DB.vendors.push({ id: 'v1', name: 'PT Principal' }); DB.employees.push({ id: 'e1', name: 'Budi', active: true });
    DB.items.push({ id: 'i1', name: 'Sabun', type: 'service' }, { id: 'i2', name: 'Sampo', type: 'service' });
    var put = ops => { for (const o of ops) { const L = DB[o.coll]; const i = L.findIndex(x => x.id === o.data.id); if (i >= 0) L[i] = o.data; else L.push(o.data); } _ledger = null; };
    var bal = sys => { const a = sysAcct(sys).id; return round2(sum(ledger().filter(x => x.acct === a), x => x.dr - x.cr)); };
    var abal = id => round2(sum(ledger().filter(x => x.acct === id), x => x.dr - x.cr));
    var tb = () => round2(sum(ledger(), x => x.dr - x.cr));
    var bank = DB.accounts.find(a => a.type === 'bank').id; var AR = sysAcct('ar').id;
    var inv = (id, cust, date, lines, extra = {}) => ({ id, number: 'INV-' + id, date, dueDate: addDays(date, 30), terms: 30, customerId: cust, taxRate: 11, discountPct: 0, currency: 'IDR', fxRate: 1, lines: lines.map(([itemId, qty, rate]) => ({ itemId, desc: '', qty, rate, taxable: true })), ...extra });
    _ledger = null; 0`, c);
  return code => JSON.parse(JSON.stringify(vm.runInContext(code, c)) ?? 'null');
}

test('tukar faktur: jadwal hari tertentu, jatuh tempo dihitung ulang dari tanggal tukar faktur', () => {
  const run = ctx();
  const r = run(`(() => {
    const c = DB.customers[DB.customers.length - 2]; c.tf = { days: [2], fromTf: true };
    put([{ coll: 'invoices', data: inv('a', 'c1', '2026-07-01', [['i1', 10, 100000]]) }, { coll: 'invoices', data: inv('b', 'c1', '2026-07-03', [['i1', 5, 100000]]) }, { coll: 'invoices', data: inv('c', 'c2', '2026-07-03', [['i1', 1, 100000]]) }]);
    const next = tfNext(c, '2026-07-09'), pend1 = tfPending('c1').map(i => i.id);
    const tt = tfMakeTT('c1', next, ['a', 'b']); put([{ coll: 'tfReceipts', data: tt }]);
    const pend2 = tfPending('c1').length, total = tfTotal(tt);
    put(tfReceiveOps(tt, { date: '2026-07-14', by: 'Bu Sari', no: 'TT/AP/77' }));
    const a = DB.invoices.find(i => i.id === 'a');
    return { next, pend1, pend2, total, due: a.dueDate, orig: a.dueDateOrig, tfDate: a.tfDate, st: DB.tfReceipts[0].status, after: tfPending('c1').length, custs: tfCustomers().map(c => c.id) };
  })()`);
  assert.equal(r.next, '2026-07-14'); // Selasa berikutnya
  assert.deepEqual(r.pend1, ['a', 'b']);
  assert.equal(r.pend2, 0);
  assert.equal(r.total, 1665000);
  assert.deepEqual([r.due, r.orig, r.tfDate, r.st, r.after], ['2026-08-13', '2026-07-31', '2026-07-14', 'received', 0]);
  assert.deepEqual(r.custs, ['c1']);
});

test('kolektor: tunai, transfer, giro & janji bayar; selisih setoran ke piutang kolektor; komisi', () => {
  const run = ctx();
  const r = run(`(() => {
    put([{ coll: 'invoices', data: inv('a', 'c1', '2026-06-01', [['i1', 10, 100000]]) }, { coll: 'invoices', data: inv('b', 'c2', '2026-06-02', [['i1', 5, 100000]]) }, { coll: 'invoices', data: inv('c', 'c2', '2026-06-03', [['i1', 2, 100000]]) }, { coll: 'invoices', data: inv('d', 'c1', '2026-06-04', [['i1', 1, 100000]]) }]);
    const R = { id: 'r1', number: 'DT-0001', date: '2026-07-10', collectorId: 'e1', commPct: 2, status: 'open', items: ['a', 'b', 'c', 'd'].map(id => ({ invoiceId: id, due: invoiceBalance(DB.invoices.find(i => i.id === id)) })) };
    put([{ coll: 'collectRuns', data: R }]);
    const busy = crBusy().size;
    const items = [{ ...R.items[0], result: 'paid', got: 1110000, method: 'Tunai' }, { ...R.items[1], result: 'partial', got: 300000, method: 'Transfer Bank' }, { ...R.items[2], result: 'paid', got: 222000, method: 'Cek / Giro', giroNo: 'GR-1', giroDue: '2026-08-10' }, { ...R.items[3], result: 'promise', got: 0, method: 'Tunai', note: '20/7' }];
    const b0 = abal(bank);
    const ops = collectCloseOps(R, { date: '2026-07-10', depositAcct: bank, bankAcct: bank, cashIn: 1100000, items }); put(ops);
    const run1 = DB.collectRuns[0], c = collectCalc(run1);
    const perf = collectPerf('2026-07-01', '2026-07-31')[0], j = collectCommJournal('2026-07');
    return { busy, pays: DB.payments.length, giro: DB.instruments.map(g => [g.kind, g.number, g.amount, g.status]), c, bal: ['a', 'b', 'c', 'd'].map(id => invoiceBalance(DB.invoices.find(i => i.id === id))),
      short: bal('coll_short'), bankDelta: round2(abal(bank) - b0), giroIn: bal('giro_in'), tb: tb(), st: run1.status, perf, jl: j.lines.map(l => [l.debit, l.credit]) };
  })()`);
  assert.equal(r.busy, 4);
  assert.equal(r.pays, 3);
  assert.deepEqual(r.giro, [['giro_in', 'GR-1', 222000, 'held']]);
  assert.deepEqual([r.c.exp, r.c.got, r.c.cash, r.c.transfer, r.c.giro, r.c.short], [1110000 + 555000 + 222000 + 111000, 1632000, 1110000, 300000, 222000, 10000]);
  assert.deepEqual(r.bal, [0, 255000, 0, 111000]);
  assert.equal(r.short, 10000);
  assert.equal(r.bankDelta, 1110000 + 300000 - 10000);
  assert.equal(r.giroIn, 222000);
  assert.equal(r.tb, 0);
  assert.equal(r.st, 'closed');
  assert.deepEqual([r.perf.visits, r.perf.hit, r.perf.comm], [4, 3, Math.round(1632000 * 0.02)]);
  assert.deepEqual(r.jl, [[32640, 0], [0, 32640]]);
});

test('rebate: tier retroaktif, cadangan bulanan, penyelesaian dengan nota kredit & kredit pemasok', () => {
  const run = ctx();
  const r = run(`(() => {
    put([{ coll: 'invoices', data: inv('a', 'c1', '2026-01-15', [['i1', 100, 1000000]]) }, { coll: 'invoices', data: inv('b', 'c1', '2026-02-10', [['i1', 50, 1000000], ['i2', 10, 500000]]) }, { coll: 'invoices', data: inv('x', 'c2', '2026-02-10', [['i1', 999, 1000000]]) }]);
    const p = { id: 'p1', name: 'Target 2026', side: 'customer', partyId: 'c1', from: '2026-01-01', to: '2026-03-31', basis: 'value', itemIds: ['i1'], tiers: [{ min: 50000000, pct: 1 }, { min: 120000000, pct: 2 }, { min: 200000000, pct: 3 }], status: 'active' };
    put([{ coll: 'rebatePrograms', data: p }]);
    const e1 = rebateEarned(p, '2026-01-31'), j1 = rebateAccrualJournal(p, '2026-01'); put([{ coll: 'journals', data: j1 }]);
    const e2 = rebateEarned(p, '2026-02-28'), j2 = rebateAccrualJournal(p, '2026-02'); put([{ coll: 'journals', data: j2 }]);
    const again = rebateAccrualJournal(p, '2026-02');
    const acc = rebateAccrued(p), liab = bal('rebate_liab');
    put([{ coll: 'creditMemos', data: { id: 'cm', number: 'CM1', date: '2026-03-05', customerId: 'c1', taxRate: 11, discountPct: 0, applied: [], lines: [{ itemId: 'i1', qty: 40, rate: 1000000, taxable: true }] } }]);
    const fin = rebateEarned(p);
    const ops = rebateSettleOps(p, { date: '2026-04-05' }); put(ops);
    const cm = ops[0].data;
    const v = { id: 'p2', name: 'Rebate beli', side: 'vendor', partyId: 'v1', from: '2026-01-01', to: '2026-12-31', basis: 'qty', itemIds: [], tiers: [{ min: 100, pct: 2.5 }] };
    put([{ coll: 'bills', data: { id: 'bl', number: 'B1', date: '2026-05-01', vendorId: 'v1', taxRate: 11, currency: 'IDR', fxRate: 1, lines: [{ acct: DB.accounts.find(a => a.type === 'cogs').id, qty: 120, rate: 50000, taxable: true }] } }, { coll: 'rebatePrograms', data: v }]);
    const ve = rebateEarned(v, '2026-05-31'), vj = rebateAccrualJournal(v, '2026-05'); put([{ coll: 'journals', data: vj }]);
    const vrc = bal('rebate_rcv'); const vops = rebateSettleOps(v, { date: '2027-01-05' }); put(vops);
    return { e1: [e1.value, e1.pct, e1.amount, e1.next], e2: [e2.value, e2.pct, e2.amount], j1: j1.lines.map(l => [l.debit, l.credit]), j2: j2.lines.map(l => l.debit + l.credit), again, acc, liab, fin: [fin.value, fin.pct, fin.amount],
      cm: [salesTotals(cm).total, cm.lines.map(l => l.rate)], liabAfter: bal('rebate_liab'), salesRebate: bal('rebate_sales'), st: DB.rebatePrograms[0].status, ve: [ve.qty, ve.pct, ve.amount], vrc, vcr: purchaseTotals(vops[0].data).payable, rcvAfter: bal('rebate_rcv'), tb: tb() };
  })()`);
  assert.deepEqual(r.e1, [100000000, 1, 1000000, { min: 120000000, pct: 2, gap: 20000000 }]);
  assert.deepEqual(r.e2, [150000000, 2, 3000000]);
  assert.deepEqual(r.j1, [[1000000, 0], [0, 1000000]]);
  assert.deepEqual(r.j2, [2000000, 2000000]);
  assert.equal(r.again, null);
  assert.deepEqual([r.acc, r.liab], [3000000, -3000000]);
  assert.deepEqual(r.fin, [110000000, 1, 1100000]); // retur turunkan tier ke 1%
  assert.deepEqual(r.cm, [1100000, [3000000, -1900000]]);
  assert.equal(r.liabAfter, 0);
  assert.equal(r.salesRebate, 1100000);
  assert.equal(r.st, 'settled');
  assert.deepEqual(r.ve, [120, 2.5, 150000]);
  assert.equal(r.vrc, 150000);
  assert.equal(r.vcr, 150000);
  assert.equal(r.rcvAfter, 0);
  assert.equal(r.tb, 0);
});

test('klaim principal: hitung dari penjualan produk program, ajukan, cair sebagian (potong tagihan), sisa dibebankan, umur klaim', () => {
  const run = ctx();
  const r = run(`(() => {
    put([{ coll: 'invoices', data: inv('a', 'c1', '2026-03-05', [['i1', 100, 20000], ['i2', 10, 30000]], { discountPct: 10 }) }, { coll: 'salesReceipts', data: { ...inv('s', 'c2', '2026-03-20', [['i1', 20, 20000]]), depositAcct: bank } }, { coll: 'invoices', data: inv('z', 'c2', '2026-04-02', [['i1', 999, 20000]]) }]);
    const c = { id: 'k1', number: 'KP-0001', vendorId: 'v1', program: 'Diskon Ramadan', from: '2026-03-01', to: '2026-03-31', kind: 'pct', value: 5, itemIds: ['i1'], status: 'draft' };
    const k = claimCalc(c), ku = claimCalc({ ...c, kind: 'unit', value: 1500 }), kf = claimCalc({ ...c, kind: 'fixed', value: 2500000 });
    const C = { ...c, amount: k.amount, base: k }; put([{ coll: 'principalClaims', data: C }]);
    put(claimSubmitOps(C, '2026-04-05'));
    const rcv = bal('claim_rcv'), aging = claimAging('2026-05-20').map(a => a.amount);
    const ops = claimSettleOps(DB.principalClaims[0], { date: '2026-05-20', mode: 'offset', amount: 100000, closeRest: true }); put(ops);
    const cl = DB.principalClaims[0];
    return { k, ku: ku.amount, kf: kf.amount, rcv, aging, kinds: ops.map(o => o.coll), rcvAfter: bal('claim_rcv'), loss: bal('claim_loss'), inc: bal('claim_inc'), st: [cl.status, cl.paid, cl.rejected], ap: bal('ap'), tb: tb() };
  })()`);
  assert.deepEqual([r.k.qty, r.k.value, r.k.amount], [120, 100 * 20000 * 0.9 + 20 * 20000, Math.round((1800000 + 400000) * 0.05)]);
  assert.equal(r.ku, 120 * 1500);
  assert.equal(r.kf, 2500000);
  assert.equal(r.rcv, 110000);
  assert.deepEqual(r.aging, [0, 110000, 0, 0]); // 45 hari
  assert.deepEqual(r.kinds, ['vendorCredits', 'journals', 'principalClaims']);
  assert.equal(r.rcvAfter, 0);
  assert.equal(r.loss, 10000);
  assert.equal(r.inc, -110000);
  assert.deepEqual(r.st, ['paid', 100000, 10000]);
  assert.equal(r.ap, 100000); // kredit pemasok mengurangi utang (saldo debit)
  assert.equal(r.tb, 0);
});
