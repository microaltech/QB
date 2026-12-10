'use strict';
/* Uji Batch BE: biaya produk bersama & sampingan, recording kandang/kolam (FCR, deplesi, IP, HPP/kg), OEE mesin */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { makeContext } = require('../server/reportvm');

function ctx() {
  const c = makeContext();
  vm.runInContext(`DB = normalizeDB(buildDemoData()); ensureSysAccounts(DB); for (const k of ALL_COLLECTIONS) if (k !== 'accounts' && k !== 'warehouses') DB[k] = [];
    for (const o of indAcctOps('agri')) DB.accounts.push(o.data);
    const inv = (id, name, cost, q) => DB.items.push({ id, name, type: 'inventory', cost, qtyStart: q, active: true });
    inv('tbs', 'TBS sawit', 2000, 1000); inv('cpo', 'CPO', 0, 0); inv('pk', 'Inti sawit', 0, 0); inv('sh', 'Cangkang', 0, 0); inv('feed', 'Pakan BR-1', 8000, 5000); inv('ayam', 'Ayam hidup', 0, 0);
    var put = ops => { for (const o of ops) { const L = DB[o.coll], i = L.findIndex(x => x.id === o.data.id); if (i >= 0) L[i] = o.data; else L.push(o.data); } _ledger = null; _stock = null; }; 0`, c);
  return c;
}
const run = (c, code) => JSON.parse(vm.runInContext(`JSON.stringify(${code})`, c));

test('produk bersama: alokasi unit, nilai jual, NRV; produk sampingan; jurnal & stok', () => {
  const c = ctx();
  const r = run(c, `(() => {
    const base = { id: 'r1', number: 'JP-0001', date: '2026-03-01', warehouseId: defaultWh(), inputs: [{ itemId: 'tbs', qty: 1000, cost: 2000 }], conv: 500000,
      outputs: [{ itemId: 'cpo', kind: 'joint', qty: 200, price: 12000, splitPrice: 10000, further: 100000 }, { itemId: 'pk', kind: 'joint', qty: 50, price: 6000 }, { itemId: 'sh', kind: 'by', qty: 100, price: 600, further: 10000 }] };
    const res = {};
    for (const m of ['units', 'sales', 'nrv']) { const A = jpAlloc({ ...base, method: m }); res[m] = [A.jc, A.byNrv, A.net, ...A.outs.map(o => o.cost)]; res.incr = A.outs.map(o => o.incr); }
    put(jpSaveOps({ ...base, method: 'nrv' }));
    const L = ledger().filter(x => x.type === 'jointRun'), bal = a => round2(sum(L.filter(x => x.acct === sysAcct(a).id), x => x.dr - x.cr));
    return { ...res, inv: bal('inventory'), abs: bal('prod_absorb'), tb: round2(sum(L, x => x.dr - x.cr)), q: ['tbs', 'cpo', 'sh'].map(i => qtyOnHand(getItem(i))), avg: getItem('cpo').cost };
  })()`);
  assert.deepEqual(r.units, [2500000, 50000, 2450000, 1960000, 490000, 50000]);
  assert.deepEqual(r.sales, [2500000, 50000, 2450000, 2130434.78, 319565.22, 50000]);
  assert.deepEqual(r.nrv, [2500000, 50000, 2450000, 2167307.69, 282692.31, 50000]);
  assert.deepEqual(r.incr, [300000, null, null]);
  assert.equal(r.inv, 500000); assert.equal(r.abs, -500000); assert.equal(r.tb, 0);
  assert.deepEqual(r.q, [0, 200, 100]); assert.equal(r.avg, 10836.54);
});

test('recording kandang: pakan dari gudang, deplesi, FCR, IP, ADG, HPP per kg', () => {
  const c = ctx();
  const r = run(c, `(() => {
    let cy = { id: 'cy1', name: 'Broiler K2', kind: 'livestock', start: '2026-01-01', units: 1000, unitLabel: 'ekor', unit: 'kg', status: 'open', moves: [], fvs: [], harvests: [] }; DB.agriCycles.push(cy);
    put(growLogOps(byId('agriCycles', 'cy1'), { date: '2026-01-10', deaths: 20, feedKg: 500, feedItemId: 'feed', initWt: 0.04 }));
    put(growLogOps(byId('agriCycles', 'cy1'), { date: '2026-02-05', deaths: 10, feedKg: 2800, avgWt: 2 }));
    const P = growPerf(byId('agriCycles', 'cy1'), '2026-02-05'), bio = round2(sum(ledger().filter(x => x.acct === sysAcct('bio_asset').id), x => x.dr - x.cr));
    return { P: [P.placed, P.dead, P.mort, P.live, P.age, P.feed, P.kgOut, P.gain, P.fcr, P.ip, P.adg, P.cost, P.hppKg], heads: cycleStatus(byId('agriCycles', 'cy1')).heads, feed: qtyOnHand(getItem('feed')), bio };
  })()`);
  assert.deepEqual(r.P, [1000, 30, 3, 970, 35, 3300, 1940, 1900, 1.737, 319, 56, 4000000, 2061.86]);
  assert.equal(r.heads, 970); assert.equal(r.feed, 4500); assert.equal(r.bio, 4000000);
});

test('OEE: ketersediaan × kinerja × kualitas dan six big losses', () => {
  const c = ctx();
  const r = run(c, `(() => {
    const a = { plannedMin: 480, idealSec: 30, total: 700, rejStart: 10, rejProd: 20, stops: [{ cat: 'breakdown', min: 40 }, { cat: 'setup', min: 20 }, { cat: 'minor', min: 15 }] };
    const b = { plannedMin: 480, idealSec: 30, total: 900, rejStart: 0, rejProd: 0, stops: [] };
    const x = oeeCalc(a), g = oeeAgg([a, b]);
    return { x: [x.run, x.ideal, +x.A.toFixed(4), +x.P.toFixed(4), +x.Q.toFixed(4), +x.oee.toFixed(4)], loss: x.loss, g: [g.plan, g.run, g.ideal, +g.oee.toFixed(4)] };
  })()`);
  assert.deepEqual(r.x, [420, 350, 0.875, 0.8333, 0.9571, 0.6979]);
  assert.deepEqual(r.loss, { breakdown: 40, setup: 20, minor: 15, speed: 55, rejStart: 5, rejProd: 10 });
  assert.deepEqual(r.g, [960, 900, 800, 0.8177]);
});
