'use strict';
/* Uji Batch CJ: operator marketplace & agen properti */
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
    apply(indAcctOps('mkop')); apply(indAcctOps('propagent')); DB.company.taxRate = 11; 0`, c);
  return code => JSON.parse(JSON.stringify(vm.runInContext(code, c)) ?? 'null');
}


test('Marketplace: escrow, biaya layanan + PPN, refund sebagian/penuh, penyelesaian dengan komisi/PPN/PPh 22 & pengecualian, penarikan; agen properti: listing, closing co-broke, komisi agen setelah komisi diterima + PPh 21 kumulatif', () => {
  const run = ctx();
  const r = run(`(() => { const C = DB.customers, V = DB.vendors, d = '2026-12-01';
  DB.company.mkop = { exempt: [V[1].id] };
  const o1 = apply(mkoOrderOps({ sellerId: V[0].id, buyer: 'Ani', goods: 1000000, ship: 20000 }, { date: d, bank: cash }))[1].data;
  const o2 = apply(mkoOrderOps({ sellerId: V[1].id, buyer: 'Budi', goods: 500000, ship: 15000 }, { date: d, bank: cash }))[1].data;
  const o3 = apply(mkoOrderOps({ sellerId: V[0].id, buyer: 'Cici', goods: 200000, ship: 10000 }, { date: d, bank: cash }))[1].data;
  const o4 = apply(mkoOrderOps({ sellerId: V[0].id, buyer: 'Dedi', goods: 300000, ship: 0 }, { date: d, bank: cash }))[1].data;
  const eNew = err(() => mkoOrderOps({ sellerId: V[0].id, buyer: '', goods: 1 }, { date: d, bank: cash }));
  apply(mkoRefundOps(o3, { date: '2026-12-02', amount: 210000, bank: cash, reason: 'Stok habis' }));
  const s3 = byId('mkOrders', o3.id).status, eRef3 = err(() => mkoRefundOps(byId('mkOrders', o3.id), { date: '2026-12-02', amount: 1, bank: cash }));
  const eShip = err(() => mkoShipOps(byId('mkOrders', o1.id), { date: '2026-12-02', awb: '' }));
  apply(mkoShipOps(byId('mkOrders', o1.id), { date: '2026-12-02', awb: 'JNE001' })); apply(mkoShipOps(byId('mkOrders', o2.id), { date: '2026-12-02', awb: 'JNE002' }));
  const eRefMax = err(() => mkoRefundOps(byId('mkOrders', o1.id), { date: '2026-12-03', amount: 2000000, bank: cash }));
  apply(mkoRefundOps(byId('mkOrders', o1.id), { date: '2026-12-03', amount: 100000, bank: cash, reason: 'Barang cacat sebagian' }));
  const eSet4 = err(() => mkoSettleOps(byId('mkOrders', o4.id), { date: '2026-12-05' }));
  const c1 = apply(mkoSettleOps(byId('mkOrders', o1.id), { date: '2026-12-05' }))[1].data.settle;
  const c2 = apply(mkoSettleOps(byId('mkOrders', o2.id), { date: '2026-12-05' }))[1].data.settle;
  const eSet2 = err(() => mkoSettleOps(byId('mkOrders', o2.id), { date: '2026-12-05' }));
  const eWd = err(() => mkoPayoutOps(V[0].id, { date: '2026-12-06', amount: 9999999, bank: cash }));
  apply(mkoPayoutOps(V[0].id, { date: '2026-12-06', bank: cash }));
  const K = mkoStats('2026-12', '2026-12-15');
  const mk = ['mk_escrow', 'mk_seller', 'mk_pph22', 'mk_comm', 'mk_svc'].map(bal);
  /* Agen properti */
  apply(prpListingOps({ ownerId: C[0].id, kind: 'sale', title: 'Rumah Jl. Melati 5', price: 2000000000, agentId: V[2].id, exclusive: true }, { date: '2026-11-30' }));
  apply(prpListingOps({ ownerId: C[1].id, kind: 'rent', title: 'Ruko Blok A1 (1 tahun)', price: 120000000, agentId: V[2].id }, { date: '2026-11-01' }));
  const eL = err(() => prpListingOps({ ownerId: C[0].id, kind: 'x', title: 'a', price: 1 }, { date: d }));
  const [l1, l2] = DB.prpListings, excl = l1.exclUntil, pct2 = l2.commPct;
  const ops1 = apply(prpCloseOps(l1, { date: '2026-12-10', price: 1900000000, buyer: 'Eko', cobrokeId: V[3].id }));
  apply(prpCloseOps(l2, { date: '2026-12-10' }));
  const eClose = err(() => prpCloseOps(byId('prpListings', l1.id), { date: '2026-12-10' }));
  const D1 = byId('prpListings', l1.id).deal, D2 = byId('prpListings', l2.id).deal, inv1 = salesTotals(byId('invoices', D1.invoiceId)).total, bill1 = DB.bills.find(b => b.prpListingId === l1.id);
  const ePay0 = err(() => prpAgentPayOps(V[2].id, { date: '2026-12-11', bank: cash }));
  const P = (inv, n) => apply([{ coll: 'payments', data: { id: 'P' + n, number: 'PAY-' + n, date: '2026-12-12', customerId: inv.customerId, amount: salesTotals(inv).total, method: 'Transfer', depositAcct: cash, currency: HOME_CUR, fxRate: 1, applied: [{ docId: inv.id, amount: salesTotals(inv).total }] } }]);
  P(byId('invoices', D1.invoiceId), 1);
  const p1 = apply(prpAgentPayOps(V[2].id, { date: '2026-12-13', bank: cash }))[0].data.prpPay;
  P(byId('invoices', D2.invoiceId), 2);
  const p2 = apply(prpAgentPayOps(V[2].id, { date: '2026-12-14', bank: cash }))[0].data.prpPay;
  const S = prpStats('2026-12');
  return { s3, eNew, eRef3, eShip, eRefMax, eSet4, c1, c2, eSet2, eWd, K: [K.orders, K.gmv, K.complaints, K.escrow], mk, eL, excl, pct2, D1: [D1.comm, D1.cobroke, D1.office, D1.agentFee], D2: [D2.comm, D2.agentFee], inv1, bill1: bill1 && sum(bill1.lines, l => l.rate), ePay0, p1, p2, S: [S.active, S.closings, S.comm, S.owed, S.awaiting], pa: ['pa_agent_pay', 'pa_rev', 'pa_cobroke', 'pa_agent'].map(bal), tb: tb() }; })()`);
  assert.equal(r.s3, 'refunded'); assert.match(r.eNew, /pembeli/); assert.match(r.eRef3, /sudah diteruskan/); assert.match(r.eShip, /resi/); assert.match(r.eRefMax, /1\.020\.000/); assert.match(r.eSet4, /belum dikirim/); assert.match(r.eSet2, /sudah diselesaikan/); assert.match(r.eWd, /865\.550/);
  assert.deepEqual(r.c1, { held: 920000, goods: 900000, comm: 45000, ppn: 4950, pph22: 4500, net: 865550 });
  assert.deepEqual(r.c2, { held: 515000, goods: 500000, comm: 25000, ppn: 2750, pph22: 0, net: 487250 });
  assert.deepEqual(r.K, [4, 2000000, 2, 300000]); assert.deepEqual(r.mk, [300000, 487250, 4500, 70000, 5856]);
  assert.match(r.eL, /pemilik/); assert.equal(r.excl, '2027-02-28'); assert.equal(r.pct2, 5);
  assert.deepEqual(r.D1, [47500000, 23750000, 23750000, 11875000]); assert.deepEqual(r.D2, [6000000, 3000000]); assert.equal(r.inv1, 52725000); assert.equal(r.bill1, 23750000);
  assert.match(r.ePay0, /Belum ada komisi/); assert.deepEqual([r.p1.gross, r.p1.pph], [11875000, 296875]); assert.deepEqual([r.p2.gross, r.p2.pph], [3000000, 75000]);
  assert.deepEqual(r.S, [0, 2, 29750000, 0, 0]); assert.deepEqual(r.pa, [0, 53500000, 23750000, 14875000]); assert.equal(r.tb, 0);
});
