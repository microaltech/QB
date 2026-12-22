'use strict';
/* Uji Batch AO: konsolidasi lanjutan, forward/swap valas, restitusi PPN, SPT OP */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { makeContext } = require('../server/reportvm');

function ctx() {
  const c = makeContext();
  vm.runInContext(`DB = normalizeDB(buildDemoData()); ensureSysAccounts(DB); for (const k of ALL_COLLECTIONS) if (k !== 'accounts') DB[k] = [];
    var put = ops => { for (const o of ops) { const L = DB[o.coll], i = L.findIndex(x => x.id === o.data.id); if (i >= 0) L[i] = o.data; else L.push(o.data); } _ledger = null; };
    var bal = sys => { const a = sysAcct(sys).id; return round2(sum(ledger().filter(x => x.acct === a), x => x.dr - x.cr)); }; _ledger = null; 0`, c);
  return code => JSON.parse(JSON.stringify(vm.runInContext(code, c)) ?? 'null');
}

test('Konsolidasi lanjutan: goodwill, KNP proporsional, laba belum terealisasi dalam persediaan', () => {
  const run = ctx();
  const r = run(`(() => {
    const res = { companies: [{ name: 'Induk' }, { name: 'Anak' }], bs: { asset: [{ v: [1000, 500], total: 1500 }], liability: [{ v: [200, 100], total: 300 }], equity: [{ v: [800, 400], total: 1200 }] }, net: [100, 50], netTotal: 150 };
    const A = consolAdvanced(res, { subs: [{ name: 'Anak', pct: 80, cost: 400, eqAcq: 350, fvAdj: 50 }], urp: [{ seller: 'Induk', buyer: 'Anak', inv: 100, gm: 20 }] });
    const up = consolAdvanced(res, { subs: [{ name: 'Anak', pct: 80, cost: 400, eqAcq: 350, fvAdj: 50 }], urp: [{ seller: 'Anak', buyer: 'Induk', inv: 100, gm: 20 }] });
    const bp = consolAdvanced(res, { subs: [{ name: 'Anak', pct: 100, cost: 300, eqAcq: 350, fvAdj: 0 }] });
    return { s: A.subs[0], A: [A.assets, A.equity, A.nci, A.parentEquity, A.net, A.nciPL, A.parentNet, A.urpT], up: [up.nci, up.nciPL, up.parentEquity], bp: [bp.subs[0].bargain, bp.net], bal: A.entries.map(e => [sum(e.lines, l => l[1]), sum(e.lines, l => l[2])]) };
  })()`);
  assert.deepEqual([r.s.goodwill, r.s.nciAcq, r.s.post, r.s.nci, r.s.nciPL], [80, 80, 50, 90, 10]);
  assert.deepEqual(r.A, [1210, 910, 90, 820, 130, 10, 120, 20]);
  assert.deepEqual(r.up, [86, 6, 824]); // penjualan ke atas: KNP ikut menanggung 20%
  assert.deepEqual(r.bp, [50, 200]);
  for (const [d, c] of r.bal) assert.equal(d, c);
});

test('Forward valas: mark-to-market ke laba rugi, penyelesaian neto; lindung nilai arus kas lewat OCI lalu direklasifikasi', () => {
  for (const hedge of ['', 'cf']) {
    const run = ctx();
    const r = run(`(() => {
      let d = { id: 'f1', number: 'FX-001', kind: 'forward', dir: 'buy', currency: 'USD', notional: 100000, rate: 16000, tradeDate: '2026-09-01', maturity: '2026-12-01', hedge: '${hedge}', marks: [] };
      const m1 = fxdMarkJournal(d, '2026-09-30', 16200); put([{ coll: 'journals', data: m1.j }]); d = { ...d, marks: [m1.mark] };
      const a1 = [bal('deriv_asset'), bal('deriv_gain'), bal('hedge_oci')];
      const m2 = fxdMarkJournal(d, '2026-10-31', 15900); put([{ coll: 'journals', data: m2.j }]); d = { ...d, marks: [...d.marks, m2.mark] };
      const a2 = [bal('deriv_asset'), bal('deriv_liab'), bal('deriv_gain'), bal('hedge_oci')];
      const bank = firstBank(), b0 = (() => round2(sum(ledger().filter(x => x.acct === bank), x => x.dr - x.cr)))();
      put([{ coll: 'journals', data: fxdSettleJournal(d, '2026-12-01', 15950, bank) }]);
      return { a1, a2, end: [bal('deriv_asset'), bal('deriv_liab'), bal('deriv_gain'), bal('hedge_oci')], cash: round2(sum(ledger().filter(x => x.acct === bank), x => x.dr - x.cr)) - b0 };
    })()`);
    if (!hedge) { assert.deepEqual(r.a1, [20000000, -20000000, 0]); assert.deepEqual(r.a2, [0, -10000000, 10000000, 0]); }
    else { assert.deepEqual(r.a1, [20000000, 0, -20000000]); assert.deepEqual(r.a2, [0, -10000000, 0, 10000000]); }
    assert.deepEqual(r.end, [0, 0, 5000000, 0]);
    assert.equal(r.cash, -5000000);
  }
});

test('Swap: kaki dekat menukar rekening; restitusi PPN: piutang, koreksi SKP, pencairan', () => {
  const run = ctx();
  const r = run(`(() => {
    const j = fxdNearJournal({ id: 's', number: 'SW', notional: 1000, nearRate: 16000, dir: 'buy', currency: 'USD', tradeDate: '2026-10-01' }, 'a', 'b');
    const x = { id: 'v1', period: '2026-08', amount: 10000000, route: 'small', filed: '2026-09-20', status: 'filed', docs: [] };
    const F = vrFileOps(x); put(F.ops);
    put([{ coll: 'journals', data: vrSkpJournal(x, '2026-10-15', 9000000) }, { coll: 'journals', data: vrPaidJournal(x, '2026-10-25', 9000000, firstBank()) }]);
    return { near: j.lines.map(l => [l.acct, l.debit, l.credit]), flag: F.comp.restitusi['2026-08'], due: vrDue(x), bal: [bal('vat_refund'), bal('vat_refund_loss'), bal('vat_in')] };
  })()`);
  assert.deepEqual(r.near, [['a', 16000000, 0], ['b', 0, 16000000]]); // kaki dekat menjual USD (posisi jauh beli)
  assert.equal(r.flag, true);
  assert.equal(r.due, '2026-10-20');
  assert.deepEqual(r.bal, [0, 1000000, -10000000]);
});

test('SPT OP: norma penghitungan, PTKP, zakat, tarif Pasal 17, kredit pajak, formulir; PP 55 final', () => {
  const run = ctx();
  const r = run(`(() => {
    const a = opCompute(2025, { ...opCfg(2025), status: 'K/1', method: 'norma', nppn: 30, bruto: 1000000000, zakat: 2500000, pph25: 10000000 });
    const b = opCompute(2025, { ...opCfg(2025), status: 'TK/0', method: 'final', bruto: 800000000, employ: { bruto: 0, neto: 0, pph21: 0 } });
    const c = opCompute(2025, { ...opCfg(2025), status: 'TK/0', method: 'none', employ: { bruto: 120000000, neto: 114000000, pph21: 3000000 } });
    return { a: [a.bizNet, a.ptkp, a.pkp, a.tax, a.due, a.form, a.pph25Next], b: [b.bizNet, b.finalTax, b.form], c: [c.pkp, c.tax, c.due, c.form] };
  })()`);
  assert.deepEqual(r.a, [300000000, 63000000, 234500000, 29175000, 19175000, '1770', 2431250]);
  assert.deepEqual(r.b, [0, 1500000, '1770']);
  assert.deepEqual(r.c, [60000000, 3000000, 0, '1770 S']);
});
