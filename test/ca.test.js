'use strict';
/* Uji Batch CA: dealer kendaraan & bengkel resmi */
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
    apply(indAcctOps('dealer')); apply(indAcctOps('atpm')); DB.company.taxRate = 11; 0`, c);
  return code => JSON.parse(JSON.stringify(vm.runInContext(code, c)) ?? 'null');
}

test('Dealer: PPnBM ke harga perolehan, tanda jadi, penjualan dengan BBN titipan & leasing, pencairan, BBN; bengkel: klaim ATPM, masa garansi, keputusan & nota kredit', () => {
  const run = ctx();
  const r = run(`(() => { const C = DB.customers, V = DB.vendors;
  const u1 = apply(vhReceiveOps({ model: 'Avanza', variant: '1.5 G CVT', color: 'Putih', vin: 'mhkaa1ba0rj000001', engine: '2nr1234', year: '2026', dpp: 300e6, ppnbm: 30e6, other: 2e6, offPrice: 340e6 }, { vendorId: V[0].id, date: '2026-10-01' })).find(o => o.coll === 'vhUnits').data;
  const eDup = err(() => vhReceiveOps({ model: 'X', vin: 'MHKAA1BA0RJ000001', engine: 'E', dpp: 1 }, { vendorId: V[0].id, date: '2026-10-01' }));
  const bill = DB.bills[0], bt = salesTotals(bill);
  apply(vhBookOps(byId('vhUnits', u1.id), { date: '2026-11-01', customerId: C[0].id, amount: 10e6, bank: cash }));
  const eBook = err(() => vhBookOps(byId('vhUnits', u1.id), { date: '2026-11-02', customerId: C[1].id, amount: 5e6, bank: cash }));
  const eFin = err(() => vhSaleOps(byId('vhUnits', u1.id), { date: '2026-11-10', price: 340e6, discount: 5e6, bbn: 25e6, leasingId: C[2].id, financed: 400e6 }));
  const eNoLease = err(() => vhSaleOps(byId('vhUnits', u1.id), { date: '2026-11-10', price: 340e6, financed: 1e6 }));
  const so = apply(vhSaleOps(byId('vhUnits', u1.id), { date: '2026-11-10', price: 340e6, discount: 5e6, bbn: 25e6, leasingId: C[2].id, financed: 280e6, refundPct: 3 })), inv = so[0].data;
  const eSold = err(() => vhSaleOps(byId('vhUnits', u1.id), { date: '2026-11-10', customerId: C[0].id, price: 1 }));
  const after = { t: salesTotals(inv), bal: invoiceBalance(inv), dp: bal('vh_dp'), lease: bal('vh_lease_ar'), bbn: bal('vh_bbn'), sales: bal('vh_sales'), cogs: bal('vh_cogs'), stock: bal('vh_stock') };
  apply(vhLeaseCashOps(byId('vhUnits', u1.id), { date: '2026-11-20', refund: 8.4e6, cut: 1e6, bank: cash }));
  const eLease2 = err(() => vhLeaseCashOps(byId('vhUnits', u1.id), { date: '2026-11-21', bank: cash }));
  apply(vhBbnOps(byId('vhUnits', u1.id), { date: '2026-11-25', cost: 23.5e6, bank: cash, ref: 'SKPD-1' }));
  const eBbn2 = err(() => vhBbnOps(byId('vhUnits', u1.id), { date: '2026-11-25', cost: 1, bank: cash }));
  /* Bengkel */
  apply([{ coll: 'items', data: { id: 'P1', name: 'Kampas rem', type: 'inventory', cost: 100000, price: 150000, active: true } }, { coll: 'stockAdjustments', data: { id: 'SA0', number: 'SA-0', date: '2026-10-01', warehouseId: defaultWh()?.id, acct: DB.accounts.find(a => a.type === 'equity').id, lines: [{ itemId: 'P1', counted: '', diff: 10, cost: 100000 }] } }]);
  const eKm = err(() => wrClaimOps({ date: '2026-12-01', type: 'warranty', vin: u1.vin, km: 120000, frt: 1 }, { vendorId: V[0].id }));
  const eOld = err(() => wrClaimOps({ date: '2026-12-01', type: 'warranty', vin: 'OTHER1', km: 10, delivered: '2023-01-01', frt: 1 }, { vendorId: V[0].id }));
  const eNoDl = err(() => wrClaimOps({ date: '2026-12-01', type: 'warranty', vin: 'OTHER1', km: 10, frt: 1 }, { vendorId: V[0].id }));
  const eKsg = err(() => wrClaimOps({ date: '2026-12-01', type: 'ksg', vin: u1.vin, frt: 1, parts: [{ itemId: 'P1', qty: 1 }] }, { vendorId: V[0].id }));
  const eStock = err(() => wrClaimOps({ date: '2026-12-01', type: 'warranty', vin: u1.vin, km: 5000, parts: [{ itemId: 'P1', qty: 20 }] }, { vendorId: V[0].id }));
  const c1 = apply(wrClaimOps({ date: '2026-12-01', type: 'warranty', vin: u1.vin.toLowerCase(), km: 5000, frt: 2, complaint: 'Rem bunyi', parts: [{ itemId: 'P1', qty: 2 }] }, { vendorId: V[0].id })).find(o => o.coll === 'wrClaims').data;
  const c2 = apply(wrClaimOps({ date: '2026-12-02', type: 'campaign', vin: 'OTHER1', km: 30000, frt: 1 }, { vendorId: V[0].id })).find(o => o.coll === 'wrClaims').data;
  const stockP1 = qtyOnHand(getItem('P1'));
  apply(wrDecideOps(byId('wrClaims', c1.id), { date: '2026-12-05', approved: 500000, reason: 'FRT 1,3 jam' }));
  apply(wrDecideOps(byId('wrClaims', c2.id), { date: '2026-12-05', approved: 150000 }));
  const eDec = err(() => wrDecideOps(byId('wrClaims', c2.id), { date: '2026-12-05', approved: 1 }));
  const st = apply(wrSettleOps(DB.wrClaims, { date: '2026-12-10', mode: 'credit', ref: 'CN-ATPM-1' })), vc = st[0].data;
  const eSet = err(() => wrSettleOps(DB.wrClaims, { date: '2026-12-10', mode: 'cash', bank: cash }));
  return { eDup, bt, billLines: bill.lines.length, eBook, eFin, eNoLease, eSold, after, eLease2, eBbn2, eKm, eOld, eNoDl, eKsg, eStock, c1: { labor: c1.labor, pv: c1.partsVal, pc: c1.partsCost, total: c1.total, vin: c1.vin, dl: c1.delivered }, c2total: c2.total, stockP1, eDec, eSet, vcTot: salesTotals(vc).total, hist: wrHistory(u1.vin).length,
    end: ['vh_stock', 'vh_lease_ar', 'vh_lease_inc', 'vh_lease_cost', 'vh_bbn', 'vh_bbn_margin', 'wr_rec', 'wr_income', 'wr_cogs', 'wr_reject'].map(k => bal(k)), st: DB.wrClaims.map(c => c.status), unit: byId('vhUnits', u1.id), stats: vhStats('2026-11-01', '2026-11-30'), tb: tb() }; })()`);
  assert.equal(r.bt.total, Math.round(302e6 * 1.11 + 30e6)); assert.equal(r.billLines, 3); assert.match(r.eDup, /sudah terdaftar/);
  assert.match(r.eBook, /sudah dipesan/); assert.match(r.eFin, /maksimal/); assert.match(r.eNoLease, /leasing/); assert.match(r.eSold, /sudah terjual/);
  /* OTR = 335 jt × 1,11 + BBN 25 jt = 396,85 jt; tanda jadi 10 jt & pokok leasing 280 jt diterapkan */
  assert.equal(r.after.t.total, 396.85e6); assert.equal(r.after.bal, 106.85e6); assert.equal(r.after.dp, 0); assert.equal(r.after.lease, 280e6); assert.equal(r.after.bbn, 25e6);
  assert.equal(r.after.sales, 335e6); assert.equal(r.after.cogs, 332e6); assert.equal(r.after.stock, 0);
  assert.match(r.eLease2, /Tidak ada pencairan/); assert.match(r.eBbn2, /sudah dibayar/);
  assert.match(r.eKm, /melebihi batas garansi/); assert.match(r.eOld, /Masa garansi berakhir/); assert.match(r.eNoDl, /tanggal penyerahan/); assert.match(r.eKsg, /hanya menagih jasa/); assert.match(r.eStock, /hanya 10/);
  assert.deepEqual(r.c1, { labor: 300000, pv: 300000, pc: 200000, total: 600000, vin: 'MHKAA1BA0RJ000001', dl: '2026-11-10' }); assert.equal(r.c2total, 150000); assert.equal(r.stockP1, 8);
  assert.match(r.eDec, /sudah diputuskan/); assert.equal(r.vcTot, 650000); assert.match(r.eSet, /Tidak ada klaim/); assert.equal(r.hist, 1);
  assert.deepEqual(r.end, [0, 0, 8.4e6, 1e6, 0, 1.5e6, 0, 750000, 200000, 100000]); assert.deepEqual(r.st, ['settled', 'settled']);
  assert.equal(r.unit.leasing.received, 280e6); assert.equal(r.unit.bbnStatus, 'process'); assert.equal(r.stats.sold, 1); assert.equal(r.stats.gp, 3e6); assert.equal(r.stats.lease, 1);
  assert.equal(r.tb, 0);
});
