'use strict';
/* Uji Batch BX: ekspedisi/kurir & gudang 3PL */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { makeContext } = require('../server/reportvm');

function ctx() {
  const c = makeContext();
  vm.runInContext(`DB = normalizeDB(buildDemoData()); ensureSysAccounts(DB); for (const k of ALL_COLLECTIONS) if (!['accounts', 'warehouses', 'customers', 'vendors'].includes(k)) DB[k] = [];
    var cash = DB.accounts.find(a => a.type === 'bank').id;
    var apply = ops => { for (const o of ops) { const L = DB[o.coll]; if (o.delete) { const j = L.findIndex(x => x.id === o.id); if (j >= 0) L.splice(j, 1); continue; } const i = L.findIndex(x => x.id === o.data.id); if (i >= 0) L[i] = o.data; else L.push(o.data); } _ledger = null; _stock = null; return ops; };
    var tb = () => round2(sum(ledger(), r => num(r.dr) - num(r.cr)));
    var bal = k => acctBalance(sysAcct(k).id);
    var err = f => { try { f(); return ''; } catch (e) { return e.message; } };
    apply(indAcctOps('kurir')); apply(indAcctOps('tpl')); 0`, c);
  return code => JSON.parse(JSON.stringify(vm.runInContext(code, c)) ?? 'null');
}

test('Kurir: berat volumetrik, tarif zona, PPN besaran, COD per kurir & pembayaran ke pengirim, komisi agen, klaim, tagihan bulanan; gudang 3PL palet-hari', () => {
  const run = ctx();
  const r = run(`(() => { const C = DB.customers, V = DB.vendors; DB.company.taxRate = 11;
  const ck = [crChargeKg(1.2, 0, 0, 0), crChargeKg(1.4, 0, 0, 0), crChargeKg(2, 40, 30, 20), crChargeKg(0.2, 0, 0, 0)];
  const q = crQuote({ zone: 'B', kg: 2, l: 40, w: 30, h: 20, insured: true, declared: 2000000, cod: 500000, agentId: 'x' });
  const eZone = err(() => crQuote({ zone: 'Z', kg: 1 })), eCons = err(() => crBookOps({ date: '2026-12-01', shipperId: C[0].id, kg: 1, zone: 'A' }));
  const b = (id, o) => apply(crBookOps({ id, date: '2026-12-01', shipperId: C[0].id, consignee: 'Dewi', zone: 'A', kg: 1, payer: 'cash', ...o }, { bank: cash })).at(-1).data;
  const s1 = b('S1', { kg: 2, l: 40, w: 30, h: 20, zone: 'B', cod: 500000, agentId: V[0].id, insured: true, declared: 2000000 });
  const s2 = b('S2', { cod: 300000 }), s3 = b('S3', { payer: 'account', shipperId: C[1].id, zone: 'C', kg: 3 }), s4 = b('S4', { payer: 'account', shipperId: C[1].id, declared: 1500000 });
  const j1 = DB.journals.find(j => j.crId === 'S1').lines.map(l => [l.debit, l.credit]);
  const eCour = err(() => crStatusOps(byId('crShipments', 'S1'), 'delivered', { date: '2026-12-02' }));
  apply(crStatusOps(byId('crShipments', 'S1'), 'delivered', { date: '2026-12-02', courier: 'Joko' }));
  apply(crStatusOps(byId('crShipments', 'S2'), 'delivered', { date: '2026-12-02', courier: 'Joko' }));
  apply(crStatusOps(byId('crShipments', 'S3'), 'delivered', { date: '2026-12-03', courier: 'Andi' }));
  apply(crStatusOps(byId('crShipments', 'S4'), 'lost', { date: '2026-12-04' }));
  const eAgain = err(() => crStatusOps(byId('crShipments', 'S1'), 'returned', { date: '2026-12-05' }));
  const eDepHigh = err(() => crDepositOps('Joko', { date: '2026-12-03', amount: 900000 }));
  const dep = apply(crDepositOps('Joko', { date: '2026-12-03', amount: 750000, bank: cash }))[0].data; const short1 = crCourierShort('Joko');
  const eDepNone = err(() => crDepositOps('Joko', { date: '2026-12-04', amount: 1 }));
  const eSh = err(() => crShortOps('Joko', { date: '2026-12-04', amount: 60000 })); apply(crShortOps('Joko', { date: '2026-12-04', amount: 30000, mode: 'cash', bank: cash })); apply(crShortOps('Joko', { date: '2026-12-04', amount: 20000, mode: 'writeoff' })); const short2 = crCourierShort('Joko'), eSh2 = err(() => crShortOps('Joko', { date: '2026-12-04', amount: 1 }));
  const rem = apply(crRemitOps(C[0].id, { date: '2026-12-05', bank: cash }))[0].data.lines.map(l => [l.debit, l.credit]);
  const cl = byId('crShipments', 'S4').claim; apply(crClaimOps(byId('crShipments', 'S4'), { date: '2026-12-06', bank: cash }));
  const inv = apply(crInvoiceOps(C[1].id, '2026-12', '2026-12-31'))[0].data; const it = salesTotals(inv);
  const owed = crAgentOwed(V[0].id); const ap = apply(crAgentPayOps(V[0].id, { date: '2026-12-10', bank: cash }))[0].data.lines.map(l => [l.debit, l.credit]);
  const eAg = err(() => crAgentPayOps(V[0].id, { date: '2026-12-11' }));
  /* 3PL */
  apply([{ coll: 'customers', data: { ...C[2], tpl: { palletDay: 5000, inPallet: 20000, outPallet: 15000, min: 3000000 } } }]);
  const mv = (d, k, sku, qty, pal) => apply(tplMoveOps({ date: d, customerId: C[2].id, kind: k, sku, desc: sku, qty, pallets: pal }));
  mv('2026-11-01', 'in', 'SKU-A', 1000, 10); mv('2026-11-11', 'in', 'SKU-B', 500, 4); mv('2026-11-21', 'out', 'SKU-A', 400, 4);
  const eOut = err(() => tplMoveOps({ date: '2026-11-22', customerId: C[2].id, kind: 'out', sku: 'SKU-B', qty: 600, pallets: 1 }));
  const bill = tplBill(C[2].id, '2026-11'); const ti = apply(tplInvoiceOps(C[2].id, '2026-11', '2026-12-01'))[0].data;
  const eDup = err(() => tplInvoiceOps(C[2].id, '2026-11', '2026-12-02')), eLate = err(() => tplMoveOps({ date: '2026-11-25', customerId: C[2].id, kind: 'in', sku: 'X', qty: 1, pallets: 1 }));
  return { ck, q, eZone, eCons, s: [s1.ck, s1.total, s2.total, s3.total, s4.awb.length], j1, eCour, eAgain, eDepHigh, dep: [dep.crShort, dep.lines.map(l => [l.debit, l.credit])], eDepNone, short: short1, eSh, short2, eSh2, rem, cl, inv: [inv.lines.length, it.dpp, it.tax, it.total], owed, ap, eAg,
    bill, ti: ti.lines.map(l => [l.rate, l.incAcct === sysAcct('tpl_storage').id]), eOut, eDup, eLate, stock: tplStock(C[2].id),
    bals: ['cr_cod_rec', 'cr_cod_pay', 'cr_agent_pay', 'cr_rev', 'cr_agent', 'cr_claim', 'tpl_storage', 'tpl_handling'].map(k => [k, bal(k)]), tb: tb() }; })()`);
  assert.deepEqual(r.ck, [1, 2, 4, 1]);
  assert.deepEqual(r.q, { ck: 4, ongkir: 56000, ins: 4000, base: 60000, tax: 660, total: 60660, codFee: 10000, agent: 5600 });
  assert.match(r.eZone, /zona/); assert.match(r.eCons, /penerima/); assert.match(r.eCour, /kurir/); assert.match(r.eAgain, /sudah terkirim/); assert.match(r.eDepHigh, /antara/); assert.match(r.eDepNone, /Tidak ada COD/); assert.match(r.eAg, /Tidak ada komisi/);
  assert.deepEqual(r.s, [4, 60660, 9099, 97056, 12]);
  assert.deepEqual(r.j1, [[60660, 0], [0, 60000], [0, 660], [5600, 0], [0, 5600]]);
  assert.deepEqual(r.dep, [50000, [[750000, 0], [0, 750000]]]); assert.equal(r.short, 50000); assert.match(r.eSh, /antara/); assert.equal(r.short2, 0); assert.match(r.eSh2, /tidak punya/);
  assert.deepEqual(r.rem, [[800000, 0], [0, 783824], [0, 16000], [0, 176]]);
  assert.equal(r.cl, 90000); assert.deepEqual(r.inv, [1, 96000, 1056, 97056]);
  assert.equal(r.owed, 5600); assert.deepEqual(r.ap, [[5600, 0], [0, 5488], [0, 112]]);
  assert.deepEqual([r.bill.palletDays, r.bill.pin, r.bill.pout, r.bill.storage, r.bill.hin, r.bill.hout, r.bill.topup, r.bill.total], [340, 14, 4, 1700000, 280000, 60000, 960000, 3000000]);
  assert.deepEqual(r.ti, [[1700000, true], [280000, false], [60000, false], [960000, true]]);
  assert.match(r.eOut, /hanya 500/); assert.match(r.eDup, /sudah ditagih/); assert.match(r.eLate, /sudah ditagih/);
  assert.deepEqual(r.stock.map(s => [s.sku, s.qty, s.pallets]), [['SKU-A', 600, 6], ['SKU-B', 500, 4]]);
  assert.deepEqual(Object.fromEntries(r.bals), { cr_cod_rec: 0, cr_cod_pay: 0, cr_agent_pay: 0, cr_rev: 181000, cr_agent: 5600, cr_claim: 110000, tpl_storage: 2660000, tpl_handling: 340000 });
  assert.equal(r.tb, 0);
});
