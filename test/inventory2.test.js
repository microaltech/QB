'use strict';
/* Uji penerimaan barang + tagihan (GRNI & selisih harga), lot FEFO, produksi BOM, biaya pendaratan, laporan */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { makeContext } = require('../server/reportvm');
const { runReport } = require('../server/reportvm');

const ctx = makeContext();
const run = code => JSON.parse(JSON.stringify(vm.runInContext(code, ctx)));
run(`DB = normalizeDB(buildDemoData()); ensureSysAccounts(DB); _ledger = null; _stock = null; 0`);
const bal = code => run(`(() => { _ledger = null; _stock = null; const a = sysAcct('${code}').id; return round2(ledger().filter(p => p.acct === a).reduce((s, p) => s + p.dr - p.cr, 0)); })()`);
const tb = () => run(`(() => { _ledger = null; const L = ledger(); return round2(L.reduce((s, p) => s + p.dr - p.cr, 0)); })()`);

test('penerimaan barang menambah stok & GRNI; tagihan menolkan GRNI dengan selisih harga ke persediaan', () => {
  const r = run(`(() => {
    const it = DB.items.find(i => i.type === 'inventory'), v = DB.vendors[0];
    const q0 = qtyOnHand(it), inv0 = acctBalance(sysAcct('inventory').id);
    DB.goodsReceipts.push({ id: 'g1', number: 'PB-1', date: '2026-05-02', vendorId: v.id, warehouseId: defaultWh(), lines: [{ itemId: it.id, desc: it.name, qty: 10, cost: 100000, lots: [{ lot: 'A', exp: '2027-01-31', qty: 4 }, { lot: 'B', exp: '2026-12-31', qty: 6 }] }] });
    _ledger = null; _stock = null;
    const q1 = qtyOnHand(it);
    DB.bills.push({ id: 'b1', number: 'BILL-G', date: '2026-05-05', vendorId: v.id, taxRate: 11, grnIds: ['g1'], lines: [{ itemId: it.id, desc: it.name, qty: 10, rate: 105000, taxable: true, noStock: true, grnLine: 'g1:0' }] });
    DB.goodsReceipts[DB.goodsReceipts.length - 1].billId = 'b1';
    _ledger = null; _stock = null;
    return { q0, q1, q2: qtyOnHand(it), dInv: round2(acctBalance(sysAcct('inventory').id) - inv0) };
  })()`);
  assert.equal(r.q1 - r.q0, 10);
  assert.equal(r.q2, r.q1, 'tagihan dari penerimaan tidak menambah stok lagi');
  assert.equal(bal('grni'), 0);
  assert.equal(r.dInv, 1050000, 'persediaan = biaya terima + selisih harga');
  assert.equal(tb(), 0);
});

test('lot: sisa dialokasikan FEFO', () => {
  const r = run(`(() => {
    const it = DB.items.find(i => i.type === 'inventory');
    const all = lotBalances(it.id);
    return { A: all.find(x => x.lot === 'A'), B: all.find(x => x.lot === 'B'), oh: qtyOnHand(it) };
  })()`);
  assert.equal(r.A.left, 4, 'lot yang kedaluwarsa paling akhir masih tersisa');
  assert.ok(r.B.left <= 6);
  const rep = runReport(run(`(() => DB)()`), 'lot_exp', { asOf: '2026-12-01' });
  assert.match(rep.html, /A/);
});

test('produksi: bahan berkurang, produk jadi bertambah, overhead diserap', () => {
  const r = run(`(() => {
    const [fin, m1, m2] = DB.items.filter(i => i.type === 'inventory');
    fin.bom = [{ itemId: m1.id, qty: 2 }, { itemId: m2.id, qty: 1 }]; fin.bomOverhead = 5000;
    const q = [fin, m1, m2].map(i => qtyOnHand(i));
    const lines = fin.bom.map(c => ({ itemId: c.itemId, qty: c.qty * 3, cost: unitCost(getItem(c.itemId)) }));
    DB.productions.push({ id: 'p1', number: 'PRD-1', date: '2026-05-10', itemId: fin.id, qty: 3, warehouseId: defaultWh(), lines, overhead: 15000, unitCost: round2((lines.reduce((a, l) => a + l.qty * l.cost, 0) + 15000) / 3) });
    _ledger = null; _stock = null;
    const q2 = [fin, m1, m2].map(i => qtyOnHand(i));
    return { d: q2.map((x, i) => round2(x - q[i])) };
  })()`);
  assert.deepEqual(r.d, [3, -6, -3]);
  assert.equal(bal('prod_absorb'), -15000);
  assert.equal(tb(), 0);
});

test('biaya pendaratan: dialokasikan sebanding nilai dan dijurnal ke persediaan', () => {
  const r = run(`(() => {
    const [a, b] = DB.items.filter(i => i.type === 'inventory');
    DB.goodsReceipts.push({ id: 'g2', number: 'PB-2', date: '2026-05-11', vendorId: DB.vendors[0].id, warehouseId: defaultWh(), lines: [{ itemId: a.id, qty: 10, cost: 30000 }, { itemId: b.id, qty: 10, cost: 10000 }] });
    const al = landedAlloc(['g2'], 100000, 'value'), alq = landedAlloc(['g2'], 100000, 'qty');
    const inv0 = (_ledger = null, acctBalance(sysAcct('inventory').id));
    DB.landedCosts.push({ id: 'l1', number: 'LC-1', date: '2026-05-12', amount: 100000, acct: DB.accounts.find(x => x.type === 'expense').id, method: 'value', grnIds: ['g2'], alloc: al });
    _ledger = null;
    return { al: al.map(x => x.share), alq: alq.map(x => x.share), d: round2(acctBalance(sysAcct('inventory').id) - inv0) };
  })()`);
  assert.deepEqual(r.al, [75000, 25000]);
  assert.deepEqual(r.alq, [50000, 50000]);
  assert.equal(r.d, 100000);
  assert.equal(tb(), 0);
});

test('laporan pencocokan 3 arah, laba per produk & pelanggan berjalan', () => {
  const data = run(`(() => {
    const po = DB.purchaseOrders.find(p => p.lines.some(l => getItem(l.itemId)?.type === 'inventory'));
    const i = po.lines.findIndex(l => getItem(l.itemId)?.type === 'inventory');
    DB.goodsReceipts.push({ id: 'g3', number: 'PB-3', date: po.date, vendorId: po.vendorId, poId: po.id, warehouseId: defaultWh(), lines: [{ itemId: po.lines[i].itemId, qty: 1, cost: po.lines[i].rate, poLine: i }] });
    return DB;
  })()`);
  const from = '2000-01-01', to = '2999-12-31';
  const m = runReport(data, 'match3', { from, to, period: 'custom' });
  assert.match(m.html, /Belum diterima lengkap|Belum ditagih|Cocok/);
  assert.match(runReport(data, 'item_profit', { from, to, period: 'custom' }).html, /Margin/);
  assert.match(runReport(data, 'cust_profit', { from, to, period: 'custom' }).html, /Laba kotor/);
});
