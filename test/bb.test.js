'use strict';
/* Uji Batch BB: kanal & reseller, tender tertutup, HET */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { makeContext } = require('../server/reportvm');

function ctx() {
  const c = makeContext();
  vm.runInContext(`DB = normalizeDB(buildDemoData()); ensureSysAccounts(DB); for (const k of ALL_COLLECTIONS) if (!['accounts', 'warehouses', 'items', 'customers', 'vendors'].includes(k)) DB[k] = [];
    var put = ops => { for (const o of ops) { const L = DB[o.coll]; const i = L.findIndex(x => x.id === o.data.id); if (i >= 0) L[i] = o.data; else L.push(o.data); } _ledger = null; };
    var inc = DB.accounts.find(a => a.type === 'income').id; var tb = () => round2(sum(ledger(), x => x.dr - x.cr));
    DB.items.push({ id: 'g', name: 'Minyak goreng 1L', type: 'service', price: 14000, het: 15700, incomeAcct: inc, active: true }, { id: 'x', name: 'Kaos', type: 'service', price: 50000, incomeAcct: inc, active: true });
    DB.customers.push({ id: 'c1', name: 'Reseller A', channel: 'reseller', active: true }, { id: 'c2', name: 'Toko B', active: true }, { id: 'c3', name: 'Reseller C', channel: 'reseller', tierId: 't2', active: true });
    DB.vendors.push({ id: 'v1', name: 'PT Satu', active: true }, { id: 'v2', name: 'PT Dua', active: true }, { id: 'v3', name: 'PT Tiga', active: true });
    var inv = (id, cust, date, lines, extra = {}) => DB.invoices.push({ id, number: id, date, dueDate: date, customerId: cust, taxRate: 11, currency: HOME_CUR, fxRate: 1, lines: lines.map(([itemId, qty, rate]) => ({ itemId, qty, rate, taxable: true, incAcct: inc })), ...extra }); 0`, c);
  return code => JSON.parse(JSON.stringify(vm.runInContext(code, c)) ?? 'null');
}

test('kanal: margin per kanal, kanal dokumen menimpa pelanggan, tingkat reseller dari omzet 3 bulan', () => {
  const run = ctx();
  const r = run(`(() => {
    DB.company.reseller = { months: 3, tiers: [{ id: 't1', name: 'Silver', minSales: 0, priceListId: 'p1' }, { id: 't2', name: 'Gold', minSales: 5000000, priceListId: 'p2' }] };
    inv('i1', 'c1', '2026-05-10', [['x', 100, 45000]]); inv('i2', 'c2', '2026-05-11', [['x', 10, 50000]]); inv('i3', 'c2', '2026-05-12', [['x', 4, 50000]], { channel: 'online' });
    inv('i0', 'c3', '2026-01-05', [['x', 200, 45000]]); _ledger = null;
    const M = channelMargin('2026-05-01', '2026-05-31').map(m => [m.ch, m.rev, m.n]);
    const R = resellerReview('2026-05-31').map(x => [x.c.id, x.sales, x.cur?.id || '', x.next?.id || '', x.move]);
    const ops = tierOps(DB.customers.find(c => c.id === 'c1'), DB.company.reseller.tiers[1]);
    return { M, R, pl: ops[0].data.priceListId, tf: tierFor(4999999)?.name };
  })()`);
  assert.deepEqual(r.M, [['reseller', 4500000, 1], ['direct', 500000, 1], ['online', 200000, 1]]);
  assert.deepEqual(r.R, [['c1', 4500000, '', 't1', 'up'], ['c3', 0, 't2', 't1', 'down']]);
  assert.equal(r.pl, 'p2');
  assert.equal(r.tf, 'Silver');
});

test('tender: segel, skor berbobot (harga relatif terendah), gugur, pemenang jadi PO', () => {
  const run = ctx();
  const r = run(`(() => {
    const t = { id: 'T1', number: 'TDR-1', title: 'Kertas', date: '2026-06-01', closeAt: '2026-06-08T14:00', status: 'opened', invited: ['v1', 'v2', 'v3'], lines: [{ itemId: 'x', desc: 'Kaos', qty: 100 }, { desc: 'Sablon', qty: 100 }],
      criteria: [{ name: 'Harga', weight: 60, kind: 'price' }, { name: 'Mutu', weight: 40, kind: 'manual' }],
      bids: [{ id: 'b1', vendorId: 'v1', at: '2026-06-02T10:00', rates: [40000, 10000], days: 5, scores: { 1: 70 } }, { id: 'b2', vendorId: 'v2', at: '2026-06-03T10:00', rates: [42000, 8000], days: 10, scores: { 1: 95 } }, { id: 'b3', vendorId: 'v3', at: '2026-06-03T11:00', rates: [30000, 5000], days: 3, scores: { 1: 99 }, disq: 'Dokumen tidak lengkap' }] };
    DB.tenders.push(t);
    const S = tenderScore(t).map(x => [x.b.vendorId, x.tot, x.s, x.score, x.rank]);
    const sealed = [tdSealed({ status: 'open' }), tdSealed(t)];
    const ops = tenderAwardOps(t, S[0][0]); put(ops);
    const po = DB.purchaseOrders[0];
    return { S, sealed, po: [po.vendorId, po.lines.map(l => [l.qty, l.rate]), po.tenderId], st: DB.tenders[0].status, poId: DB.tenders[0].poId === po.id };
  })()`);
  // v1 & v2 sama-sama 5.000.000 → harga 100; mutu 70 vs 95
  assert.deepEqual(r.S, [['v2', 5000000, [100, 95], 98, 1], ['v1', 5000000, [100, 70], 88, 2]]);
  assert.deepEqual(r.sealed, [true, false]);
  assert.deepEqual(r.po, ['v2', [[100, 42000], [100, 8000]], 'T1']);
  assert.equal(r.st, 'awarded');
  assert.equal(r.poId, true);
});

test('HET: harga per satuan dasar termasuk PPN & diskon, satuan alternatif, laporan pelanggaran', () => {
  const run = ctx();
  const r = run(`(() => {
    inv('h1', 'c2', '2026-07-01', [['g', 10, 14000], ['g', 1, 14500]]);               // 15.540 ok; 16.095 > 15.700
    inv('h2', 'c2', '2026-07-02', [['g', 1, 14500]], { discountPct: 5 });             // 15.290 ok
    DB.invoices.push({ id: 'h3', number: 'h3', date: '2026-07-03', customerId: 'c2', taxRate: 11, currency: HOME_CUR, fxRate: 1, lines: [{ itemId: 'g', qty: 2, uom: 'dus', uomF: 12, rate: 174000, taxable: true }] }); // 16.095/L
    const B = hetBreaches(DB.invoices.map(d => ['invoice', d])).map(b => [b.d.id, b.price, b.over, b.pct, b.qty]);
    return { B };
  })()`);
  assert.deepEqual(r.B, [['h1', 16095, 395, 2.5, 1], ['h3', 16095, 395, 2.5, 24]]);
});
