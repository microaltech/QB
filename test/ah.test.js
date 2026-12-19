'use strict';
/* Uji Batch AH: restoran (pisah tagihan, service charge, PBJT, KDS), sekolah (SPP, beasiswa, tunggakan), waralaba (royalti) */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { makeContext } = require('../server/reportvm');

function ctx() {
  const c = makeContext();
  vm.runInContext(`DB = normalizeDB(buildDemoData()); ensureSysAccounts(DB); for (const k of ALL_COLLECTIONS) if (k !== 'accounts') DB[k] = []; _ledger = null;
    for (const k of ['resto', 'school', 'franchise']) for (const o of indAcctOps(k)) DB.accounts.push(o.data); 0`, c);
  return code => JSON.parse(JSON.stringify(vm.runInContext(code, c)) ?? 'null');
}

test('restoran: service charge masuk dasar PBJT, pisah per menu dan bagi rata', () => {
  const run = ctx();
  const r = run(`(() => {
    DB.company.resto = { svcPct: 5, svcTaxable: true };
    DB.company.pbjt = { enabled: true, pos: true, rate: 10, since: '2026-01' };
    const o = { id: 'o', tableId: 't', status: 'open', lines: [{ id: 'a', name: 'Nasi goreng', qty: 2, rate: 30000, kst: 'served' }, { id: 'b', name: 'Es teh', qty: 3, rate: 10000, kst: 'served' }, { id: 'c', name: 'Sate', qty: 1, rate: 50000, kst: 'void' }] };
    const full = restoBillLines(o, { a: 2, b: 3, c: 1 });
    const t = salesTotals({ lines: full, discountPct: 0, taxRate: posTax().rate });
    const svc = full.find(l => l.restoSvc);
    const part = restoBillLines(o, { b: 1 });
    const eq = restoSplitEqual(o, 3);
    o.lines[0].paidQty = 2;
    return { n: full.length, svc: [svc.rate, svc.taxable, svc.incAcct === sysAcct('svc_resto').id], t: [t.subtotal, t.tax, t.total], tax: posTax(), part: part.map(l => [l.desc, l.qty, l.rate]),
      eq: eq.map(x => [x.a, x.b]), eqSum: [eq.reduce((s, x) => s + x.a, 0), eq.reduce((s, x) => s + x.b, 0)], tot: restoOrderTotals(o).sub };
  })()`);
  assert.equal(r.n, 3); // void tidak ikut
  assert.deepEqual(r.svc, [4500, true, true]);
  // subtotal 90.000 + service 4.500 = 94.500; PBJT 10% = 9.450
  assert.deepEqual(r.t, [94500, 9450, 103950]);
  assert.equal(r.tax.kind, 'pbjt');
  assert.deepEqual(r.part, [['Es teh', 1, 10000], ['Service charge 5%', 1, 500]]);
  assert.deepEqual(r.eqSum, [2, 3]);
  assert.deepEqual(r.eq[0], [0.6667, 1]);
  assert.equal(r.tot, 30000);
});

test('restoran: struk mencatat pendapatan service charge & PBJT terutang; antrean dapur', () => {
  const run = ctx();
  const r = run(`(() => {
    DB.company.resto = { svcPct: 10 };
    DB.company.pbjt = { enabled: true, pos: true, rate: 10, since: '2026-01' };
    const bank = DB.accounts.find(a => a.type === 'bank');
    DB.customers.push({ id: 'w', name: 'Umum', posDefault: true });
    const o = { id: 'o', lines: [{ id: 'a', name: 'Bakso', qty: 4, rate: 25000, kst: 'served' }] };
    const lines = restoBillLines(o, { a: 4 }).map(({ restoSvc, ...l }) => l);
    DB.salesReceipts.push({ id: 's', number: 'SR-1', date: '2026-11-10', customerId: 'w', depositAcct: bank.id, taxRate: 10, taxKind: 'pbjt', lines, restoOrderId: 'o' });
    _ledger = null;
    const bm = balancesMap('2026-01-01', '2026-12-31');
    const now = Date.parse('2026-11-10T12:30:00Z');
    DB.restoOrders.push({ id: 'x', tableId: 't1', status: 'open', openedAt: '2026-11-10T12:00:00Z', lines: [{ id: '1', name: 'A', qty: 1, kst: 'sent', sentAt: '2026-11-10T12:05:00Z' }, { id: '2', name: 'B', qty: 1, kst: 'ready', sentAt: '2026-11-10T12:01:00Z' }, { id: '3', name: 'C', qty: 1, kst: 'new' }, { id: '4', name: 'D', qty: 1, kst: 'sent', sentAt: '2026-11-10T12:20:00Z' }] });
    return { svc: bm[sysAcct('svc_resto').id], pbjt: bm[sysAcct('pbjt').id], ppn: ppnTax(DB.salesReceipts[0]), q: kdsQueue(now).map(x => x.l.name + ':' + x.age) };
  })()`);
  assert.equal(r.svc, 10000);
  assert.equal(r.pbjt, 11000);
  assert.equal(r.ppn, 0);
  assert.deepEqual(r.q, ['A:25', 'D:10', 'B:29']);
});

test('sekolah: SPP per kelas, biaya tahunan & uang pangkal, beasiswa, tagihan bulanan & tunggakan', () => {
  const run = ctx();
  const r = run(`(() => {
    DB.company.school = { dueDay: 10, fees: [
      { id: 'spp', name: 'SPP', amount: 500000, freq: 'monthly', classes: '' },
      { id: 'lab', name: 'Praktikum', amount: 100000, freq: 'monthly', classes: '10, 11' },
      { id: 'keg', name: 'Uang kegiatan', amount: 1200000, freq: 'yearly', month: '07' },
      { id: 'pgk', name: 'Uang pangkal', amount: 5000000, freq: 'once' } ] };
    DB.customers.push({ id: 'p1', name: 'Wali A' }, { id: 'p2', name: 'Wali B' });
    DB.students.push({ id: 's1', name: 'Andi', cls: '10A', customerId: 'p1', entry: '2026-07-14', schol: { pct: 50, name: 'Prestasi' } });
    DB.students.push({ id: 's2', name: 'Budi', cls: '7B', customerId: 'p2', entry: '2025-07-01', schol: { amount: 100000, until: '2026-08' } });
    const jul1 = schoolBillLines(DB.students[0], '2026-07').map(l => [l.desc, l.rate]);
    const sep2 = schoolBillLines(DB.students[1], '2026-09').map(l => l.rate);
    const aug2 = schoolBillLines(DB.students[1], '2026-08').map(l => l.rate);
    const ops = schoolBillOps('2026-08');
    for (const o of ops) DB.invoices.push(o.data);
    const again = schoolBillOps('2026-08').length;
    const bank = DB.accounts.find(a => a.type === 'bank');
    const i2 = DB.invoices.find(i => i.schoolStudentId === 's2');
    DB.payments.push({ id: 'pay', date: '2026-08-05', customerId: 'p2', depositAcct: bank.id, amount: 400000, applied: [{ docId: i2.id, amount: 400000 }] });
    _ledger = null;
    const bm = balancesMap('2026-01-01', '2026-12-31');
    return { jul1, sep2, aug2, n: ops.length, again, tax: ops.map(o => o.data.taxRate), due: ops[0].data.dueDate, ar: schoolArrears('2026-12-07').map(a => [a.cls, a.out, a.late]),
      inc: bm[sysAcct('school_inc').id], schol: -bm[sysAcct('school_schol').id] };
  })()`);
  assert.deepEqual(r.jul1, [['SPP Juli 2026', 500000], ['Praktikum Juli 2026', 100000], ['Uang kegiatan', 1200000], ['Uang pangkal', 5000000], ['Beasiswa Prestasi 50%', -300000]]);
  assert.deepEqual(r.sep2, [500000]);
  assert.deepEqual(r.aug2, [500000, -100000]);
  assert.equal(r.n, 2);
  assert.equal(r.again, 0);
  assert.deepEqual(r.tax, [0, 0]);
  assert.equal(r.due, '2026-08-10');
  assert.deepEqual(r.ar, [['7B', 0, 0], ['10A', 300000, 1]]);
  assert.equal(r.inc, 1100000);
  assert.equal(r.schol, 400000);
});

test('waralaba: royalti persen vs minimum, dana pemasaran ke kewajiban, outlet belum lapor', () => {
  const run = ctx();
  const r = run(`(() => {
    DB.company.taxRate = 11;
    DB.customers.push({ id: 'c1', name: 'PT Outlet Satu' }, { id: 'c2', name: 'CV Outlet Dua' }, { id: 'c3', name: 'Outlet Tiga' });
    DB.franchisees.push({ id: 'f1', outlet: 'Bandung', customerId: 'c1', royaltyPct: 5, mktPct: 2, minRoyalty: 2000000, start: '2025-01-01', active: true });
    DB.franchisees.push({ id: 'f2', outlet: 'Bogor', customerId: 'c2', royaltyPct: 5, mktPct: 2, minRoyalty: 2000000, start: '2025-01-01', active: true });
    DB.franchisees.push({ id: 'f3', outlet: 'Depok', customerId: 'c3', royaltyPct: 5, mktPct: 0, start: '2025-01-01', active: true });
    DB.outletReports.push({ id: 'r1', franchiseeId: 'f1', month: '2026-10', gross: 105000000, returns: 3000000, discounts: 2000000 });
    DB.outletReports.push({ id: 'r2', franchiseeId: 'f2', month: '2026-10', gross: 30000000 });
    const c1 = franCalc(DB.franchisees[0], DB.outletReports[0]), c2 = franCalc(DB.franchisees[1], DB.outletReports[1]);
    const ops = franBillOps('2026-10');
    for (const o of ops) { const L = DB[o.coll], i = L.findIndex(x => x.id === o.data.id); if (i >= 0) L[i] = o.data; else L.push(o.data); }
    _ledger = null;
    const bm = balancesMap('2026-01-01', '2026-12-31');
    return { c1: [c1.net, c1.roy, c1.mkt, c1.minApplied], c2: [c2.roy, c2.mkt, c2.minApplied], inv: ops.filter(o => o.coll === 'invoices').map(o => [o.data.date, salesTotals(o.data).total]),
      linked: DB.outletReports.every(r => r.invoiceId), again: franBillOps('2026-10').length, missing: franMissing('2026-10').map(f => f.outlet),
      roy: bm[sysAcct('royalty_inc').id], mkt: bm[sysAcct('mkt_fund').id] };
  })()`);
  assert.deepEqual(r.c1, [100000000, 5000000, 2000000, false]);
  assert.deepEqual(r.c2, [2000000, 600000, true]);
  assert.deepEqual(r.inv, [['2026-10-31', 7770000], ['2026-10-31', 2886000]]);
  assert.equal(r.linked, true);
  assert.equal(r.again, 0);
  assert.deepEqual(r.missing, ['Depok']);
  assert.equal(r.roy, 7000000);
  assert.equal(r.mkt, 2600000);
});
