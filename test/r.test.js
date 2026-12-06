'use strict';
/* Uji multi-satuan, MRP, permintaan pembelian & RFQ, sesi hitung stok */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { makeContext, runReport } = require('../server/reportvm');

const ctx = makeContext();
const run = code => JSON.parse(JSON.stringify(vm.runInContext(code, ctx)) ?? 'null');
const fresh = () => run(`DB = normalizeDB(buildDemoData()); ensureSysAccounts(DB); _ledger = null; _stock = null; 0`);

test('multi-satuan: stok & HPP dalam satuan dasar, barcode satuan, penerimaan barang dari PO dalam dus', () => {
  fresh();
  const r = run(`(() => {
    const it = DB.items.find(i => i.type === 'inventory'); it.baseUnit = 'pcs'; it.uoms = [{ name: 'dus', factor: 12, barcode: 'DUS-1' }];
    const q0 = qtyOnHand(it), cogs0 = acctBalance(sysAcct('cogs').id);
    DB.invoices.push({ id: 'i1', number: 'INV-X', date: todayISO(), customerId: DB.customers[0].id, taxRate: 0, discountPct: 0, lines: [{ itemId: it.id, qty: 2, rate: 100, uom: 'dus', uomF: 12 }] });
    _ledger = null; _stock = null;
    const q1 = qtyOnHand(it), cogs1 = acctBalance(sysAcct('cogs').id);
    const po = { id: 'po1', number: 'PO-X', date: todayISO(), vendorId: DB.vendors[0].id, status: 'open', taxRate: 0, lines: [{ itemId: it.id, qty: 3, rate: 1200, uom: 'dus', uomF: 12 }] };
    DB.purchaseOrders.push(po);
    DB.goodsReceipts.push({ id: 'g1', number: 'PB-X', date: todayISO(), vendorId: po.vendorId, poId: po.id, lines: [{ itemId: it.id, qty: 24, cost: 100, poLine: 0 }] });
    _ledger = null; _stock = null;
    return { q0, q1, q2: qtyOnHand(it), dcogs: round2(cogs1 - cogs0), cost: num(it.cost), rec: poReceived('po1')[0], code: uomByCode('DUS-1').uom.factor, base: uomByCode(it.sku || it.barcode)?.uom.base, uoms: itemUoms(it).map(u => u.name) };
  })()`);
  assert.equal(r.q1, r.q0 - 24, '2 dus = 24 pcs keluar');
  assert.equal(r.dcogs, Math.round(r.cost * 24 * 100) / 100, 'HPP dihitung per pcs');
  assert.equal(r.q2, r.q1 + 24, 'penerimaan disimpan dalam pcs');
  assert.equal(r.rec, 2, 'diterima 24 pcs = 2 dus dari PO');
  assert.equal(r.code, 12); assert.equal(r.base, true);
  assert.deepEqual(r.uoms, ['pcs', 'dus']);
});

test('MRP: kekurangan dari pesanan, BOM diuraikan ke bahan, stok minimum & PO berjalan diperhitungkan', () => {
  fresh();
  const r = run(`(() => {
    const mk = (name, extra) => { const it = { id: 'x' + name, name, type: 'inventory', active: true, cost: 10, price: 20, qtyStart: 0, reorder: 0, ...extra }; DB.items.push(it); return it; };
    const kayu = mk('Kayu', { qtyStart: 5, reorder: 2 }), paku = mk('Paku', { qtyStart: 100 }), meja = mk('Meja', { qtyStart: 1, bom: [{ itemId: 'xKayu', qty: 4 }, { itemId: 'xPaku', qty: 10 }] });
    _stock = null; _ledger = null;
    DB.salesOrders.push({ id: 's1', number: 'SO-X', date: todayISO(), shipDate: todayISO(), customerId: DB.customers[0].id, status: 'open', lines: [{ itemId: 'xMeja', qty: 6, rate: 1 }] });
    DB.purchaseOrders.push({ id: 'p1', number: 'PO-Y', date: todayISO(), vendorId: DB.vendors[0].id, status: 'open', lines: [{ itemId: 'xKayu', qty: 3, rate: 7 }] });
    const plan = mrpPlan({ safety: true }), g = id => plan.find(x => x.it.id === id);
    const nos = mrpPlan({ safety: false }).find(x => x.it.id === 'xKayu');
    return { meja: g('xMeja'), kayu: g('xKayu'), paku: g('xPaku'), nosShort: nos.short, rate: g('xKayu').rate };
  })()`);
  assert.equal(r.meja.short, 5); assert.equal(r.meja.action, 'make');
  assert.equal(r.kayu.dep, 20, '5 meja × 4 kayu');
  assert.equal(r.kayu.short, 20 + 2 - 5 - 3, 'kebutuhan + stok min − stok − PO');
  assert.equal(r.kayu.action, 'buy'); assert.equal(r.rate, 7, 'harga dari PO terakhir');
  assert.equal(r.paku.short, 0); assert.equal(r.paku.dep, 50);
  assert.equal(r.nosShort, 12);
});

test('RFQ: total per pemasok, pilih termurah per baris memecah PO per pemasok', () => {
  fresh();
  const r = run(`(() => {
    const [a, b] = DB.vendors;
    const req = { id: 'r1', number: 'PR-1', date: todayISO(), status: 'approved', lines: [{ itemId: DB.items[0].id, desc: 'A', qty: 2, estRate: 10 }, { desc: 'B', qty: 3, estRate: 5 }],
      quotes: [{ id: 'q1', vendorId: a.id, rates: [9, 7] }, { id: 'q2', vendorId: b.id, rates: [11, 4] }] };
    const best = awardLines(req, '__best'), one = awardLines(req, 'q1');
    const html = quoteCompare(req);
    const po = draftPO(a.id, [{ itemId: DB.items[0].id, qty: 2, rate: 9 }]);
    return { best: [...best].map(([v, x]) => [v === a.id ? 'a' : 'b', x.lines.map(l => [l.desc, l.rate])]), one: [...one].map(([v, x]) => x.lines.map(l => l.rate)),
      totals: [...html.matchAll(/<b>([\\d.]+)<\\/b>/g)].map(m => m[1]), po: [po.status, po.vendorId === a.id, po.lines[0].qty], total: reqTotal(req), num: nextNumber('requisition') };
  })()`);
  assert.deepEqual(r.best, [['a', [['A', 9]]], ['b', [['B', 4]]]]);
  assert.deepEqual(r.one, [[9, 7]]);
  assert.deepEqual(r.totals, ['39', '34'], 'total penawaran per pemasok');
  assert.deepEqual(r.po, ['open', true, 2]);
  assert.equal(r.total, 35); assert.equal(r.num, 'PR-1001');
});

test('sesi hitung: barcode dus menambah isi dus, kode tak dikenal ditolak, tersimpan di perangkat', () => {
  fresh();
  const r = run(`(() => {
    const it = DB.items.find(i => i.type === 'inventory'); it.uoms = [{ name: 'dus', factor: 24, barcode: 'BOX24' }];
    localStorage.removeItem(countKey());
    const toasts = []; const _t = toast; toast = (m) => toasts.push(m);
    const a = countAdd('BOX24', 1), b = countAdd(it.sku || it.barcode, 3), c = countAdd('TIDAK-ADA', 1);
    toast = _t;
    return { a, b, c, counts: countState().counts[it.id], log: countState().log.length };
  })()`);
  assert.equal(r.a, true); assert.equal(r.b, true); assert.equal(r.c, false);
  assert.equal(r.counts, 27); assert.equal(r.log, 2);
});

test('laporan MRP & permintaan pembelian dapat dijalankan server', () => {
  const data = run(`(() => { DB = normalizeDB(buildDemoData()); ensureSysAccounts(DB); DB.requisitions = [{ id: 'r', number: 'PR-1001', date: todayISO(), status: 'submitted', requester: 'Budi', lines: [{ desc: 'X', qty: 2, estRate: 5 }] }]; return DB; })()`);
  const m = runReport(data, 'mrp_plan', {});
  assert.match(m.csv, /^Produk,Satuan,Pesanan/);
  const q = runReport(data, 'req_list', { p: 'this_year' });
  assert.match(q.csv, /PR-1001,Budi,Menunggu persetujuan,0,10/);
});
