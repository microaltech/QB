'use strict';
/* Uji Batch AP: helpdesk SLA, kontrol kualitas, arsip dokumen, travel/umrah */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { makeContext } = require('../server/reportvm');

function ctx() {
  const c = makeContext();
  vm.runInContext(`DB = normalizeDB(buildDemoData()); ensureSysAccounts(DB); for (const k of ALL_COLLECTIONS) if (k !== 'accounts' && k !== 'warehouses') DB[k] = [];
    for (const o of indAcctOps('travel')) DB.accounts.push(o.data);
    DB.customers.push({ id: 'c1', name: 'Toko A' }); DB.vendors.push({ id: 'v1', name: 'PT Pemasok' }, { id: 'v2', name: 'CV Lain' });
    DB.items.push({ id: 'i1', name: 'Kain', type: 'inventory', cost: 10000, price: 15000, qc: true, active: true, taxable: true }, { id: 'i2', name: 'Benang', type: 'inventory', cost: 2000, active: true });
    var put = ops => { for (const o of ops) { const L = DB[o.coll]; if (o.delete) { DB[o.coll] = L.filter(x => x.id !== o.id); continue; } const i = L.findIndex(x => x.id === o.data.id); if (i >= 0) L[i] = o.data; else L.push(o.data); } _ledger = null; _stock = null; };
    var bal = sys => { const a = sysAcct(sys).id; return round2(sum(ledger().filter(x => x.acct === a), x => x.dr - x.cr)); }; _ledger = null; 0`, c);
  return code => JSON.parse(JSON.stringify(vm.runInContext(code, c)) ?? 'null');
}

test('Helpdesk: SLA tanggapan & penyelesaian, jeda menunggu pelanggan, eskalasi, statistik', () => {
  const run = ctx();
  const r = run(`(() => {
    const base = Date.parse('2026-12-01T08:00:00Z'), at = h => new Date(base + h * 3600e3).toISOString();
    let t = { id: 't1', number: 'TK-1', created: at(0), priority: 'P2', status: 'open', category: 'Pengiriman', assignee: 'Ani', log: [] };
    const s0 = ticketSla(t, base + 5 * 3600e3);
    t = ticketApply(t, { reply: 'Sedang kami cek' }, at(2), 'Ani');
    t = ticketApply(t, { status: 'pending' }, at(10), 'Ani');
    const sP = ticketSla(t, base + 30 * 3600e3);
    t = ticketApply(t, { status: 'progress' }, at(30), 'Ani');
    t = ticketApply(t, { status: 'resolved' }, at(40), 'Ani');
    const s1 = ticketSla(t);
    const late = ticketSla({ created: at(0), priority: 'P1', status: 'open' }, base + 13 * 3600e3);
    DB.tickets.push(t, { id: 't2', created: at(0), priority: 'P3', status: 'open', category: 'Pengiriman' });
    const S = hdStats('2026-11-01', '2026-12-31');
    return { s0: [s0.respBreach, s0.level], st: t.status, fr: t.firstResp, pause: t.pauseMs / 3600e3, sP: [sP.level, sP.resolveDue], s1: [s1.respH, s1.resolveH, s1.resolveBreach], late: [late.level, late.warn], S: [S.n, S.resolved, S.met, S.byCat[0]] };
  })()`);
  assert.deepEqual(r.s0, [true, 0]);
  assert.equal(r.st, 'resolved');
  assert.equal(r.fr, '2026-12-01T10:00:00.000Z');
  assert.equal(r.pause, 20);
  assert.equal(r.sP[0], 0);
  assert.equal(r.sP[1], '2026-12-03T04:00:00.000Z'); // batas 24 jam + jeda 20 jam
  assert.deepEqual(r.s1, [2, 20, false]);
  assert.deepEqual(r.late, [2, false]);
  assert.deepEqual(r.S, [2, 1, 100, ['Pengiriman', 2]]);
});

test('QC: inspeksi penerimaan — terima sebagian & retur ke pemasok, karantina lalu lepas/musnahkan, laporan cacat per pemasok', () => {
  const run = ctx();
  const r = run(`(() => {
    put([{ coll: 'goodsReceipts', data: { id: 'g1', number: 'PB-1', date: '2026-12-01', vendorId: 'v1', warehouseId: 'main', lines: [{ itemId: 'i1', qty: 100, cost: 10000 }, { itemId: 'i2', qty: 50, cost: 2000 }] } },
      { coll: 'goodsReceipts', data: { id: 'g2', number: 'PB-2', date: '2026-12-02', vendorId: 'v2', warehouseId: 'main', lines: [{ itemId: 'i1', qty: 40, cost: 10000 }] } }]);
    const pend = qcPending().map(p => p.number);
    const p1 = qcPending()[0]; put(qcOps({ ...p1, defects: [{ code: 'Rusak fisik', qty: 8 }], disp: 'partial', rejQty: 8, rejAct: 'return' }, '2026-12-02'));
    const afterRet = [qtyOnHand(getItem('i1'), 'main'), DB.vendorCredits.length, purchaseTotals(DB.vendorCredits[0]).subtotal];
    const p2 = qcPending()[0]; put(qcOps({ ...p2, defects: [{ code: 'Kemasan rusak', qty: 40 }], disp: 'quarantine' }, '2026-12-03'));
    const q2 = DB.qcInspections[1], qWh = q2.qWh, hold = [qtyOnHand(getItem('i1'), 'main'), qtyOnHand(getItem('i1'), qWh), DB.warehouses.find(w => w.id === qWh).kind, q2.status];
    put(qcReleaseOps(q2, 'scrap', '2026-12-04'));
    const end = [qtyOnHand(getItem('i1'), qWh), DB.qcInspections[1].status, DB.qcInspections[1].rejected, DB.stockAdjustments.length];
    const R = qcVendorReport('2026-01-01', '2026-12-31').map(x => [x.vendorId, x.lots, x.qty, x.rej, Math.round(x.rate * 10) / 10, x.top]);
    return { pend, afterRet, hold, end, left: qcPending().length, R };
  })()`);
  assert.deepEqual(r.pend, ['PB-1', 'PB-2']); // benang tidak wajib QC
  assert.deepEqual(r.afterRet, [132, 1, 80000]);
  assert.deepEqual(r.hold, [92, 40, 'qc', 'hold']);
  assert.deepEqual(r.end, [0, 'done', 40, 1]);
  assert.equal(r.left, 0);
  assert.deepEqual(r.R, [['v2', 1, 40, 40, 100, 'Kemasan rusak'], ['v1', 1, 100, 8, 8, 'Rusak fisik']]);
});

test('QC: karantina dilepas kembali ke gudang asal', () => {
  const run = ctx();
  const r = run(`(() => {
    put([{ coll: 'goodsReceipts', data: { id: 'g1', number: 'PB-1', date: '2026-12-01', vendorId: 'v1', warehouseId: 'main', lines: [{ itemId: 'i1', qty: 30, cost: 10000 }] } }]);
    put(qcOps({ ...qcPending()[0], disp: 'quarantine', defects: [] }, '2026-12-02')); put(qcReleaseOps(DB.qcInspections[0], 'release', '2026-12-03'));
    return [qtyOnHand(getItem('i1'), 'main'), DB.qcInspections[0].accepted, DB.qcInspections[0].rejected, DB.qcInspections[0].decision];
  })()`);
  assert.deepEqual(r, [30, 30, 0, 'release']);
});

test('Arsip: indeks lampiran transaksi & dokumen, masa simpan 10 tahun, transaksi tanpa bukti', () => {
  const run = ctx();
  const r = run(`(() => {
    const ex = DB.accounts.find(a => a.type === 'expense').id;
    DB.bills.push({ id: 'b1', number: 'BILL-1', date: '2026-06-01', vendorId: 'v1', taxRate: 0, lines: [{ acct: ex, qty: 1, rate: 5000000 }], attachments: [{ name: 'faktur.pdf', size: 2048, url: 'x' }] },
      { id: 'b2', number: 'BILL-2', date: '2026-07-01', vendorId: 'v1', taxRate: 0, lines: [{ acct: ex, qty: 1, rate: 2500000 }] }, { id: 'b3', number: 'BILL-3', date: '2026-07-02', vendorId: 'v1', taxRate: 0, lines: [{ acct: ex, qty: 1, rate: 500000 }] });
    DB.archiveDocs.push({ id: 'd1', title: 'NIB', category: 'Perizinan (NIB, izin usaha)', date: '2020-03-01', expiry: '2027-01-15', attachments: [{ name: 'nib.pdf', size: 1000 }] }, { id: 'd2', title: 'Akta pendirian', date: '2015-01-01', permanent: true, attachments: [] });
    const I = arcIndex();
    return { I: I.map(x => [x.kind, x.number || x.title, x.party, x.keep]), miss: arcMissing(1000000, '2026-01-01').map(x => x.d.number) };
  })()`);
  assert.deepEqual(r.I, [['txn', 'BILL-1', 'PT Pemasok', '2036-12-31'], ['doc', 'NIB', '', '2030-12-31'], ['doc', 'Akta pendirian', '', '']]);
  assert.deepEqual(r.miss, ['BILL-2']);
});

test('Travel: harga per kamar, cicilan s.d. H-30, faktur ke uang muka peserta, PPN besaran tertentu, pengakuan pendapatan & biaya', () => {
  const run = ctx();
  const r = run(`(() => {
    DB.classes.push({ id: 'pj', name: 'UMR-1', kind: 'project' });
    const p = { id: 'p1', code: 'UMR-1', name: 'Umrah Maret', kind: 'umrah', depart: '2027-03-10', ret: '2027-03-21', quota: 2, price: 30000000, surcharge: { quad: 0, triple: 1500000, double: 3500000 }, dp: 5000000, projectId: 'pj', budget: [{ desc: 'Tiket', per: 'pax', amount: 12000000 }, { desc: 'Bus', per: 'group', amount: 4000000 }] };
    DB.tourPackages.push(p);
    const j = { id: 'j1', packageId: 'p1', name: 'Siti', customerId: 'c1', room: 'double', discount: 500000, date: '2026-12-05', passportExp: '2027-08-01', docs: [0, 1] };
    j.schedule = paxSchedule(p, j); DB.pilgrims.push(j);
    put(paxBillOps(p, j, j.schedule, '2026-12-05'));
    const bank = firstBank(), I = paxInvs(j);
    put([{ coll: 'payments', data: { id: 'pay', number: 'P1', date: '2026-12-06', customerId: 'c1', depositAcct: bank, amount: sum(I, i => salesTotals(i).total), applied: I.map(i => ({ docId: i.id, amount: salesTotals(i).total })) } },
      { coll: 'journals', data: { id: 'jw', number: 'J1', date: '2027-01-10', lines: [{ acct: sysAcct('tour_wip').id, debit: 20000000, credit: 0, projectId: 'pj' }, { acct: bank, debit: 0, credit: 20000000 }] } }]);
    const St = paxStatus(p, j), S = tourSummary(p), adv = bal('tour_adv');
    put(tourRecognizeOps(p, p.ret));
    const tour = { ...p, id: 'p2', kind: 'tour' }, inv = paxBillOps(tour, { ...j, id: 'j2' }, [{ id: 'dp', due: '2026-12-05', desc: 'DP', amount: 1000000 }], '2026-12-05')[0].data;
    return { sch: j.schedule.map(x => [x.due, x.amount]), St: [St.price, St.paid, St.due, St.passOk], S: [S.n, S.seats, S.budget, S.cost, S.rooms], adv, after: [bal('tour_adv'), bal('tour_rev'), bal('tour_wip'), bal('tour_cogs')], tourTax: salesTotals(inv).tax };
  })()`);
  assert.deepEqual(r.sch, [['2026-12-05', 5000000], ['2027-01-05', 14000000], ['2027-02-08', 14000000]]);
  assert.deepEqual(r.St, [33000000, 33000000, 0, false]); // paspor < 6 bulan setelah pulang
  assert.deepEqual(r.S, [1, 1, 16000000, 20000000, [['double', 1, 1]]]);
  assert.equal(r.adv, -33000000);
  assert.deepEqual(r.after, [0, -33000000, 0, 20000000]);
  assert.equal(r.tourTax, 11000);
});
