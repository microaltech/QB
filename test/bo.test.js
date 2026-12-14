'use strict';
/* Uji Batch BO: metode ekuitas, provisi & kontinjensi */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { makeContext } = require('../server/reportvm');

function ctx() {
  const c = makeContext();
  vm.runInContext(`DB = normalizeDB(buildDemoData()); ensureSysAccounts(DB); for (const k of ALL_COLLECTIONS) if (!['accounts', 'warehouses'].includes(k)) DB[k] = [];
    var A = t => DB.accounts.find(a => a.type === t).id, cash = A('bank');
    var apply = ops => { for (const o of ops) { const L = DB[o.coll]; if (o.delete) { const j = L.findIndex(x => x.id === o.id); if (j >= 0) L.splice(j, 1); continue; } const i = L.findIndex(x => x.id === o.data.id); if (i >= 0) L[i] = o.data; else L.push(o.data); } _ledger = null; return ops; };
    var tb = () => round2(sum(ledger(), r => num(r.dr) - num(r.cr)));
    var bal = k => acctBalance(sysAcct(k).id); 0`, c);
  return code => JSON.parse(JSON.stringify(vm.runInContext(code, c)) ?? 'null');
}

test('Metode ekuitas: goodwill/diskon, bagian laba & PKL, eliminasi, rugi dibatasi, penurunan nilai, pelepasan', () => {
  const run = ctx();
  const r = run(`(() => {
    const X = () => DB.associates[0];
    apply(assocOpenOps({ id: 'a1', name: 'PT Asosiasi', kind: 'assoc', date: '2025-01-01', pct: 30, cost: 400000000, fvNet: 1200000000 }, cash));
    const g = [X().goodwill, X().bargain];
    // 2025: laba 200 jt, PKL 10 jt, dividen 50 jt, laba belum terealisasi 20 jt
    apply(assocPeriodOps(X(), { date: '2025-12-31', label: '2025', profit: 200000000, oci: 10000000, dividend: 50000000, unrealized: 20000000 }, cash));
    const c1 = assocCarrying(X()), m1 = X().moves[0];
    // 2026: rugi besar 1,6 M → bagian 480 jt melebihi nilai tercatat; eliminasi dibalik (persediaan terjual)
    apply(assocPeriodOps(X(), { date: '2026-12-31', label: '2026', profit: -1600000000, oci: 0, dividend: 0, unrealized: 0 }, cash));
    const c2 = assocCarrying(X()), unrec = X().unrecognized;
    // 2027: laba 100 jt → bagian 30 jt menutup rugi belum diakui dulu
    const p3 = assocPeriodCalc(X(), { profit: 100000000, oci: 0, dividend: 0, unrealized: 0 });
    // perusahaan kedua: pembelian dengan diskon, penurunan nilai & pemulihan, pelepasan
    apply(assocOpenOps({ id: 'a2', name: 'PT JV', kind: 'jv', date: '2025-01-01', pct: 50, cost: 90000000, fvNet: 200000000 }, cash));
    const Y = () => DB.associates[1], bargain = Y().bargain, cy = assocCarrying(Y());
    apply(assocPeriodOps(Y(), { date: '2025-12-31', profit: 40000000, oci: 6000000, dividend: 0, unrealized: 0 }, cash));
    apply(assocImpairOps(Y(), { date: '2026-01-31', recoverable: 100000000 }));
    const imp = assocCarrying(Y());
    apply(assocImpairOps(Y(), { date: '2026-02-28', recoverable: 200000000 }));
    const rec = assocCarrying(Y());
    apply(assocDisposeOps(Y(), { date: '2026-03-31', proceeds: 150000000 }, cash));
    return { g, c1, m1: [m1.share, m1.oci, m1.div], c2, unrec, p3: [p3.share, p3.unrec], bargain, cy, imp, rec, disp: Y().disposal, inv: bal('assoc_inv'), oci: bal('assoc_oci'), tb: tb() };
  })()`);
  // bagian NW 360 jt → goodwill 40 jt
  assert.deepEqual(r.g, [40000000, 0]);
  // bagian laba 60 jt − eliminasi 6 jt = 54 jt; PKL 3 jt; dividen 15 jt
  assert.deepEqual(r.m1, [54000000, 3000000, 15000000]);
  assert.equal(r.c1, 442000000);
  // 2026: bagian rugi 480 jt + pembalikan eliminasi 6 jt → −474 jt; dibatasi 442 jt; 32 jt tidak diakui
  assert.equal(r.c2, 0);
  assert.equal(r.unrec, 32000000);
  assert.deepEqual(r.p3, [0, 2000000]);
  // JV: bagian NW 100 jt > biaya 90 jt → diskon 10 jt
  assert.equal(r.bargain, 10000000);
  assert.equal(r.cy, 100000000);
  // 100 + 20 + 3 = 123 jt → turun ke 100 jt; pemulihan dibatasi 23 jt
  assert.equal(r.imp, 100000000);
  assert.equal(r.rec, 123000000);
  assert.deepEqual([r.disp.carry, r.disp.gain, r.disp.oci], [123000000, 27000000, 3000000]);
  assert.equal(r.inv, 0);
  assert.equal(r.oci, 3000000);
  assert.equal(r.tb, 0);
});

test('Provisi: probable vs possible, diskonto, akresi, reklasifikasi, pemakaian, CALK', () => {
  const run = ctx();
  const r = run(`(() => {
    const P = () => DB.provisions[0];
    const p = { id: 'p1', number: 'PV-1', title: 'Gugatan pemasok', kind: 'litigation', prob: 'probable', date: '2026-01-01', best: 110000000, expected: '2028-01-01', rate: 10, status: 'open', moves: [] };
    const pv0 = provPV(p, '2026-01-01');
    apply(provMeasureOps(p, '2026-01-01'));
    const s1 = [bal('prov_lt'), bal('prov_st'), bal('prov_exp')];
    // setahun kemudian: akresi 10% dan pindah ke jangka pendek (≤ 12 bulan)
    apply(provMeasureOps(P(), '2027-01-01'));
    const s2 = [bal('prov_lt'), bal('prov_st'), bal('prov_accr'), provBal(P())];
    // estimasi naik ke 120 jt
    apply(provMeasureOps({ ...P(), best: 120000000 }, '2027-01-01'));
    const s3 = provBal(DB.provisions[0]);
    // bayar 100 jt, selesai → sisa 20 jt dibalik
    apply(provUseOps(P(), { date: '2027-06-30', amount: 100000000, final: true }, cash));
    const s4 = [bal('prov_st'), P().status];
    // kontinjensi: possible tidak dibukukan
    const q = { id: 'p2', number: 'PV-2', title: 'Sengketa pajak', kind: 'tax', prob: 'possible', date: '2027-01-01', best: 50000000, low: 30000000, high: 70000000, status: 'open', moves: [] };
    DB.provisions.push(q); const qOps = provMeasureOps(q, '2027-01-01').filter(o => o.coll === 'journals').length;
    // probable lalu turun ke possible → dibalik
    apply(provMeasureOps({ ...q, id: 'p3', number: 'PV-3', prob: 'probable', kind: 'warranty' }, '2027-02-01'));
    const w1 = provBal(DB.provisions[2]);
    apply(provMeasureOps({ ...DB.provisions[2], prob: 'possible' }, '2027-03-01'));
    const R = provRollforward('2027-01-01', '2027-12-31'), note = provNote(2027);
    return { pv0, s1, s2, s3, s4, qOps, w1, w2: provBal(DB.provisions[2]), R, hasCont: note.includes('Sengketa pajak'), exp: bal('prov_exp'), tb: tb() };
  })()`);
  // 110 jt / 1,1^2 = 90.909.091 (2 tahun ≈ 730 hari / 365,25 hari → 1,9986 tahun)
  assert.ok(Math.abs(r.pv0 - 90909091) < 20000, 'pv ' + r.pv0);
  assert.deepEqual(r.s1, [r.pv0, 0, r.pv0]);
  assert.equal(r.s2[0], 0);
  assert.equal(r.s2[1], r.s2[3]);
  assert.ok(Math.abs(r.s2[2] - r.pv0 * 0.1) < 30000, 'akresi ' + r.s2[2]);
  // sisa < 12 bulan → tidak didiskonto lagi: 110 jt
  assert.equal(r.s2[3], 110000000);
  assert.equal(r.s3, 120000000);
  assert.deepEqual(r.s4, [0, 'settled']);
  assert.equal(r.qOps, 0);
  assert.equal(r.w1, 50000000);
  assert.equal(r.w2, 0);
  assert.equal(r.R.litigation.close, 0);
  assert.equal(r.R.litigation.use, -100000000);
  assert.equal(r.R.litigation.rel, -20000000);
  assert.deepEqual([r.R.warranty.add, r.R.warranty.rel], [50000000, -50000000]);
  assert.ok(r.hasCont);
  assert.equal(r.tb, 0);
});
