'use strict';
/* Uji Batch DM: pabrik batako/paving & galian C */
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
    apply(indAcctOps('btp')); apply(indAcctOps('glc')); DB.company.taxRate = 11; 0`, c);
  return code => JSON.parse(JSON.stringify(vm.runInContext(code, c)) ?? 'null');
}


test('Batako/paving: bahan rata-rata, stok mundur, masa curing, susut pecah, penjualan dengan ongkos kirim; Galian C: tiket rit, Pajak MBLB & provisi reklamasi per m³, tutup bulan alokasi alat berat, setoran setelah akhir bulan, pemakaian provisi', () => {
  const run = ctx();
  const r = run(`(() => { const C = DB.customers; let n = 0; const al = () => { const k = {}; return t => (t + '-' + (k[t] = (k[t] || 0) + 1)) + '-' + (++n); };
    const o = {};
    apply(btpBuyOps({ date: '2026-11-01', kind: 'cement', qty: 100, amount: 6500000, bank: cash }, al()));
    apply(btpBuyOps({ date: '2026-11-01', kind: 'sand', qty: 10, amount: 2500000, bank: cash }, al()));
    apply(btpBuyOps({ date: '2026-11-01', kind: 'dust', qty: 8, amount: 1600000, bank: cash }, al()));
    apply(btpRunOps({ date: '2026-11-02', product: 'batako', units: 2000, cement: 20, sand: 4, dust: 2, labor: 600000, bank: cash }, al()));
    apply(btpRunOps({ date: '2026-11-03', product: 'paving', units: 100, cement: 30, sand: 3, dust: 4, labor: 500000, bank: cash }, al()));
    o.e1 = err(() => btpRunOps({ date: '2026-11-01', product: 'batako', units: 10, sand: 5, bank: cash }, al()));
    o.runs = DB.btpRuns.map(x => [x.mat, x.cost, x.unitCost, x.ready]);
    const R = i => DB.btpRuns[i];
    o.e2 = err(() => btpReleaseOps(R(0), { date: '2026-11-10', broken: 0 }, al()));
    apply(btpReleaseOps(R(0), { date: '2026-11-16', broken: 50 }, al()));
    apply(btpReleaseOps(R(1), { date: '2026-12-01', broken: 2.5 }, al()));
    o.rel = [R(0), R(1)].map(x => [x.good, x.brokenCost, x.goodCost]);
    apply(btpSellOps({ date: '2026-11-20', customerId: C[0].id, product: 'batako', qty: 1500, price: 3500, trips: 2, tripRate: '' }, al()));
    o.inv1 = DB.invoices[DB.invoices.length - 1].lines.map(l => [l.qty, l.rate]);
    o.e3 = err(() => btpSellOps({ date: '2026-11-21', customerId: C[0].id, product: 'batako', qty: 500, price: 3500 }, al()));
    o.e4 = err(() => btpSellOps({ date: '2026-11-25', customerId: C[1].id, product: 'paving', qty: 10, price: 65000 }, al()));
    apply(btpSellOps({ date: '2026-12-05', customerId: C[1].id, product: 'paving', qty: 97.5, price: 65000, trips: 0 }, al()));
    o.outs = DB.btpOuts.map(x => x.cost);
    o.bbal = Object.fromEntries(['btp_raw', 'btp_cure', 'btp_fg', 'btp_sale', 'btp_ship', 'btp_cogs', 'btp_broken'].map(k => [k, bal(k)]));

    apply(glcTicketOps({ date: '2026-11-05', customerId: C[0].id, material: 'sirtu', truck: 'engkel', trips: 10, price: '', plate: 'AB 1234 XY' }, al()));
    apply(glcTicketOps({ date: '2026-11-10', customerId: C[1].id, material: 'pasir', truck: 'tronton', trips: 3 }, al()));
    apply(glcTicketOps({ date: '2026-11-20', customerId: C[2].id, material: 'batu', truck: 'engkel', trips: 5, price: 210000 }, al()));
    o.tk = DB.glcTickets.map(k => [k.m3, k.amount, k.mblb, k.recl]);
    apply(glcEquipOps({ date: '2026-11-05', kind: 'bbm', amount: 3000000, bank: cash }, al()));
    apply(glcEquipOps({ date: '2026-11-15', kind: 'sewa', amount: 4200000, memo: 'PC200', bank: cash }, al()));
    o.e5 = err(() => glcCloseOps('2026-11', '2026-11-29', al()));
    apply(glcCloseOps('2026-11', '2026-11-30', al()));
    o.close = (c => [c.m3, c.equip, c.perM3])(DB.glcCloses[0]);
    o.e6 = err(() => glcTicketOps({ date: '2026-11-30', customerId: C[0].id, material: 'sirtu', truck: 'engkel', trips: 1 }, al()));
    o.e7 = err(() => glcEquipOps({ date: '2026-11-28', kind: 'bbm', amount: 1, bank: cash }, al()));
    o.e8 = err(() => glcPayMblbOps({ date: '2026-11-29', month: '2026-11', bank: cash }, al()));
    apply(glcPayMblbOps({ date: '2026-12-10', month: '2026-11', bank: cash }, al()));
    o.e9 = err(() => glcPayMblbOps({ date: '2026-12-11', month: '2026-11', bank: cash }, al()));
    apply(glcTicketOps({ date: '2026-12-02', customerId: C[0].id, material: 'sirtu', truck: 'tronton', trips: 2 }, al()));
    o.e10 = err(() => glcPayMblbOps({ date: '2026-12-10', month: '2026-12', bank: cash }, al()));
    apply(glcReclOps({ date: '2026-12-05', amount: 250000, memo: 'Penanaman lereng', bank: cash }, al()));
    o.e11 = err(() => glcReclOps({ date: '2026-12-06', amount: 100000, memo: 'Timbun', bank: cash }, al()));
    o.nov = (m => [m.trips, m.m3, m.sales, m.mblb, m.recl, m.equip])(glcMonth('2026-11'));
    o.gbal = Object.fromEntries(['glc_equip', 'glc_mblb', 'glc_recl', 'glc_sale', 'glc_cogs', 'glc_reclexp', 'glc_mblbexp'].map(k => [k, bal(k)]));
    o.tb = tb();
    return o; })()`);
  assert.equal(r.e1, "Stok Pasir hanya 3 m³");
  assert.deepEqual(r.runs, [[2700000, 3300000, 1650, "2026-11-16"], [3500000, 4000000, 40000, "2026-12-01"]]);
  assert.equal(r.e2, "Masa curing CTK-0001 sampai 16/11/2026");
  assert.deepEqual(r.rel, [[1950, 82500, 3217500], [97.5, 100000, 3900000]]);
  assert.deepEqual(r.inv1, [[1500, 3500], [2, 250000]]);
  assert.equal(r.e3, "Stok Batako hanya 450 biji");
  assert.equal(r.e4, "Stok Paving K-300 hanya 0 m²");
  assert.deepEqual(r.outs, [2475000, 3900000]);
  assert.deepEqual(r.bbal, {"btp_raw": 4400000, "btp_cure": 0, "btp_fg": 742500, "btp_sale": 11587500, "btp_ship": 500000, "btp_cogs": 6375000, "btp_broken": 182500});
  assert.deepEqual(r.tk, [[40, 4800000, 480000, 100000], [36, 6480000, 576000, 90000], [20, 4200000, 360000, 50000]]);
  assert.equal(r.e5, "Bulan 2026-11 ditutup setelah akhir bulan");
  assert.deepEqual(r.close, [96, 7200000, 75000]);
  assert.equal(r.e6, "Bulan 2026-11 sudah ditutup");
  assert.equal(r.e7, "Bulan 2026-11 sudah ditutup");
  assert.equal(r.e8, "Pajak MBLB 2026-11 disetor setelah akhir bulan");
  assert.equal(r.e9, "Pajak MBLB 2026-11 sudah disetor");
  assert.equal(r.e10, "Pajak MBLB 2026-12 disetor setelah akhir bulan");
  assert.equal(r.e11, "Provisi reklamasi hanya Rp 50.000");
  assert.deepEqual(r.nov, [18, 96, 15480000, 1416000, 240000, 7200000]);
  assert.deepEqual(r.gbal, {"glc_equip": 0, "glc_mblb": 288000, "glc_recl": 50000, "glc_sale": 18360000, "glc_cogs": 7200000, "glc_reclexp": 300000, "glc_mblbexp": 1704000});
  assert.deepEqual(r.tb, 0);
});
