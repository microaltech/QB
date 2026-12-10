'use strict';
/* Uji Batch AV: kawasan berikat/KITE (IT Inventory) & freight forwarder */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { makeContext } = require('../server/reportvm');

function ctx(mods) {
  const c = makeContext();
  vm.runInContext(`DB = normalizeDB(buildDemoData()); ensureSysAccounts(DB); for (const k of ALL_COLLECTIONS) if (k !== 'accounts' && k !== 'warehouses') DB[k] = [];
    DB.company.industries = {}; for (const m of ${JSON.stringify(mods)}) { DB.company.industries[m] = true; for (const o of indAcctOps(m)) DB.accounts.push(o.data); }
    DB.company.startDate = '2026-01-01';
    DB.customers.push({ id: 'c1', name: 'PT Importir' }); DB.vendors.push({ id: 'v1', name: 'Pelayaran Samudra' }, { id: 'v2', name: 'Supplier LN' });
    DB.items.push({ id: 'r1', name: 'Kain katun', sku: 'RM-01', type: 'inventory', unit: 'm', cost: 20000, qtyStart: 100, kbCat: 'raw' }, { id: 'f1', name: 'Kemeja', sku: 'FG-01', type: 'inventory', unit: 'pcs', cost: 60000, qtyStart: 0, bom: [{ itemId: 'r1', qty: 2 }] });
    var put = ops => { for (const o of ops) { const L = DB[o.coll]; const i = L.findIndex(x => x.id === o.data.id); if (i >= 0) L[i] = o.data; else L.push(o.data); } _ledger = null; };
    var bal = sys => { const a = sysAcct(sys).id; return round2(sum(ledger().filter(x => x.acct === a), x => x.dr - x.cr)); };
    var tb = () => round2(sum(ledger(), x => x.dr - x.cr));
    var bank = DB.accounts.find(a => a.type === 'bank').id; DB.company.defaultTax = 11; _ledger = null; 0`, c);
  return code => JSON.parse(JSON.stringify(vm.runInContext(code, c)) ?? 'null');
}

test('IT Inventory: register pemasukan/pengeluaran per dokumen BC dan mutasi per kategori dengan stok opname', () => {
  const run = ctx(['bonded']);
  const r = run(`(() => {
    put([{ coll: 'bills', data: { id: 'b1', number: 'B1', date: '2026-03-05', vendorId: 'v2', taxRate: 0, currency: 'IDR', fxRate: 1, lines: [{ itemId: 'r1', qty: 500, rate: 20000 }] } },
      { coll: 'productions', data: { id: 'p1', number: 'P1', date: '2026-03-10', itemId: 'f1', qty: 200, lines: [{ itemId: 'r1', qty: 400 }] } },
      { coll: 'invoices', data: { id: 'i1', number: 'I1', date: '2026-03-20', customerId: 'c1', taxRate: 0, discountPct: 0, lines: [{ itemId: 'f1', qty: 150, rate: 100000 }] } },
      { coll: 'stockAdjustments', data: { id: 'sa', number: 'SA', date: '2026-03-31', lines: [{ itemId: 'r1', system: 200, counted: 195, diff: -5 }] } },
      { coll: 'bondedDocs', data: { id: 'd1', bc: '2.3', aju: 'A1', regNo: '000123', regDate: '2026-03-05', party: 'Supplier LN', currency: 'USD', lines: [{ itemId: 'r1', qty: 500, value: 650 }], duty: { bm: 1000000, ppn: 2000000, pph: 500000 } } },
      { coll: 'bondedDocs', data: { id: 'd2', bc: '3.0', aju: 'A2', regNo: '000777', regDate: '2026-03-20', party: 'Buyer JP', lines: [{ itemId: 'f1', qty: 120, value: 9000 }] } }]);
    return { inn: bcRegister('in', '2026-03-01', '2026-03-31').map(x => [x.bc, x.regNo, x.sku, x.qty, x.cur, x.value]), out: bcRegister('out', '2026-03-01', '2026-03-31').map(x => [x.bc, x.qty]),
      raw: bcMutation('raw', '2026-03-01', '2026-03-31'), fg: bcMutation('fg', '2026-03-01', '2026-03-31'), febRaw: bcMutation('raw', '2026-02-01', '2026-02-28') };
  })()`);
  assert.deepEqual(r.inn, [['BC 2.3', '000123', 'RM-01', 500, 'USD', 650]]);
  assert.deepEqual(r.out, [['BC 3.0', 120]]);
  const raw = r.raw[0];
  assert.deepEqual([raw.open, raw.inq, raw.outq, raw.adj, raw.close, raw.opname, raw.diff, raw.docIn], [100, 500, 400, -5, 195, 195, 0, 500]);
  const fg = r.fg[0];
  assert.deepEqual([fg.open, fg.inq, fg.outq, fg.close, fg.docOut], [0, 200, 150, 50, 120]); // selisih dokumen ekspor vs penjualan buku
  assert.deepEqual(r.febRaw.map(x => [x.open, x.close]), [[100, 100]]);
});

test('KITE: realisasi bahan impor lewat ekspor barang jadi (konversi BOM, FIFO), sisa bea & pajak, batas waktu', () => {
  const run = ctx(['bonded']);
  const r = run(`(() => {
    put([{ coll: 'bondedDocs', data: { id: 'k1', bc: '2.0K', regNo: 'K-1', regDate: '2026-01-10', lines: [{ itemId: 'r1', qty: 300, value: 3000 }], duty: { bm: 3000000, ppn: 6000000, pph: 0 } } },
      { coll: 'bondedDocs', data: { id: 'k2', bc: '2.0K', regNo: 'K-2', regDate: '2026-02-10', lines: [{ itemId: 'r1', qty: 200, value: 2000 }], duty: { bm: 2000000, ppn: 4000000, pph: 0 } } },
      { coll: 'bondedDocs', data: { id: 'e1', bc: '3.0', regNo: 'PEB-1', regDate: '2026-03-01', lines: [{ itemId: 'f1', qty: 100 }] } },
      { coll: 'bondedDocs', data: { id: 'e2', bc: '3.0', regNo: 'PEB-2', regDate: '2026-04-01', lines: [{ itemId: 'f1', qty: 150 }] } }]);
    const a = kiteRealize('2026-06-30'), b = kiteRealize('2027-01-15');
    return { a: a.map(k => [k.doc.regNo, k.qty, k.used, k.left, k.dutyLeft, k.deadline, k.status, k.exports.map(e => e.peb + ':' + e.qty)]), b: b.map(k => k.status) };
  })()`);
  assert.deepEqual(r.a, [['K-1', 300, 300, 0, 0, '2027-01-10', 'done', ['PEB-1:200', 'PEB-2:100']], ['K-2', 200, 200, 0, 0, '2027-02-10', 'done', ['PEB-2:200']]]);
  const run2 = ctx(['bonded']);
  const r2 = run2(`(() => {
    put([{ coll: 'bondedDocs', data: { id: 'k1', bc: '2.0K', regNo: 'K-1', regDate: '2026-01-10', lines: [{ itemId: 'r1', qty: 300, value: 3000 }], duty: { bm: 3000000, ppn: 6000000, pph: 0 } } },
      { coll: 'bondedDocs', data: { id: 'e1', bc: '3.0', regNo: 'PEB-1', regDate: '2026-03-01', lines: [{ itemId: 'f1', qty: 50 }] } }]);
    return [kiteRealize('2026-06-30'), kiteRealize('2026-12-01'), kiteRealize('2027-02-01')].map(L => [L[0].left, L[0].dutyLeft, L[0].status]);
  })()`);
  assert.deepEqual(r2, [[200, 6000000, 'open'], [200, 6000000, 'soon'], [200, 6000000, 'overdue']]);
});

test('freight forwarder: biaya jasa vs dana talangan, PPN besaran tertentu 1,1%, margin per job', () => {
  const run = ctx(['freight']);
  const r = run(`(() => {
    const pj = newProject('JOB-1'); DB.classes.push(pj);
    const j = { id: 'j1', number: 'JOB-0001', customerId: 'c1', dir: 'import', mode: 'sea', pol: 'Shanghai', pod: 'Tanjung Priok', ppnMode: 'besaran', projectId: pj.id, status: 'open', charges: [{ desc: 'Ocean freight', kind: 'svc', cost: 15000000, sell: 18000000 }, { desc: 'PPJK', kind: 'svc', cost: 0, sell: 2000000 }, { desc: 'Bea masuk', kind: 'reimb', cost: 25000000, sell: 0 }] };
    put([{ coll: 'freightJobs', data: j }]);
    put(ffCostOps(j, { vendorId: 'v1', date: '2026-05-02', lines: [{ desc: 'Ocean freight', kind: 'svc', amount: 15000000 }, { desc: 'THC', kind: 'reimb', amount: 3000000 }] }));
    put(ffCostOps(j, { vendorId: 'v1', date: '2026-05-03', lines: [{ desc: 'Bea masuk & PDRI', kind: 'reimb', amount: 25000000 }] }));
    const before = ffCalc(j);
    const ops = ffBillOps(j, { date: '2026-05-10', svc: [{ desc: 'Ocean freight', amount: 18000000 }, { desc: 'PPJK', amount: 2000000 }], reimb: [{ desc: 'THC + bea masuk', amount: 28000000 }] }); put(ops);
    const inv = ops[0].data, t = salesTotals(inv), after = ffCalc(j);
    const jn = { ...j, id: 'j2', ppnMode: 'normal' };
    return { before: [before.cost, before.reimbOpen, before.estRev, before.estMargin], rate: inv.taxRate, t: [t.subtotal, t.tax, t.total], after: [after.rev, after.cost, after.margin, after.reimbOpen, after.reimbBilled], reimbBal: bal('ff_reimb'), rev: bal('ff_rev'), rates: [ffRate(jn), ffRate({ ppnMode: 'none' })], tb: tb() };
  })()`);
  assert.deepEqual(r.before, [15000000, 28000000, 20000000, 5000000]);
  assert.equal(r.rate, 1.1);
  assert.deepEqual(r.t, [48000000, 220000, 48220000]); // PPN 1,1% hanya atas jasa
  assert.deepEqual(r.after, [20000000, 15000000, 5000000, 0, 28000000]);
  assert.equal(r.reimbBal, 0);
  assert.equal(r.rev, -20000000);
  assert.deepEqual(r.rates, [11, 0]);
  assert.equal(r.tb, 0);
});
