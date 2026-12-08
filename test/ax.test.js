'use strict';
/* Uji Batch AX: usulan belanja modal (NPV/IRR/payback/PI, persetujuan bertingkat, realisasi) & titik impas */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { makeContext } = require('../server/reportvm');

function ctx() {
  const c = makeContext();
  vm.runInContext(`DB = normalizeDB(buildDemoData()); ensureSysAccounts(DB); for (const k of ALL_COLLECTIONS) if (k !== 'accounts' && k !== 'warehouses') DB[k] = [];
    DB.customers.push({ id: 'c1', name: 'PT Klien' });
    var bank = DB.accounts.find(a => a.type === 'bank').id, inc = DB.accounts.find(a => a.type === 'income').id, cogs = DB.accounts.find(a => a.type === 'cogs').id, exp = DB.accounts.find(a => a.type === 'expense').id, fa = DB.accounts.find(a => a.type === 'fa').id;
    var jr = (id, date, lines, extra = {}) => { DB.journals.push({ id, number: id, date, lines, ...extra }); _ledger = null; }; 0`, c);
  return code => JSON.parse(JSON.stringify(vm.runInContext(code, c)) ?? 'null');
}

test('fungsi keuangan: NPV, IRR, payback, arus kas setelah pajak dengan penghematan pajak penyusutan', () => {
  const run = ctx();
  const r = run(`({ npv: npvOf(10, [-1000, 500, 500, 500]), irr: irrOf([-1000, 500, 500, 500]), none: irrOf([100, 200]), pb: paybackOf([-1000, 400, 400, 400]), never: paybackOf([-1000, 100, 100]), dpb: paybackOf([-1000, 600, 600], 10),
    e: capexEval({ amount: 100000000, life: 5, salvage: 0, inflow: 40000000, outflow: 10000000, rate: 12, taxRate: 22 }),
    g: capexFlows({ amount: 50000000, life: 3, salvage: 5000000, inflow: 30000000, outflow: 0, growth: 10, taxRate: 22 }).rows.map(x => [x.inflow, x.dep, x.cf]),
    m: capexFlows({ amount: 10, life: 2, flows: [{ inflow: 8, outflow: 0 }, { inflow: 9, outflow: 1 }], taxRate: 0 }).cfs })`);
  assert.ok(Math.abs(r.npv - 243.43) < 0.01);
  assert.ok(Math.abs(r.irr - 23.375) < 0.01);
  assert.equal(r.none, null);
  assert.equal(r.pb, 2.5);
  assert.equal(r.never, null);
  assert.ok(Math.abs(r.dpb - (1 + (1000 - 600 / 1.1) / (600 / 1.21))) < 1e-9);
  // EBITDA 30 jt, penyusutan 20 jt, pajak 22% × 10 jt = 2,2 jt → arus kas 27,8 jt/tahun
  assert.deepEqual(r.e.rows.map(x => x.cf), [27800000, 27800000, 27800000, 27800000, 27800000]);
  const pv = [1, 2, 3, 4, 5].reduce((s, t) => s + 27800000 / 1.12 ** t, 0);
  assert.equal(r.e.npv, Math.round(pv - 100000000));
  assert.ok(r.e.ok && r.e.irr > 12);
  assert.equal(r.e.pi, Math.round(pv / 100000000 * 100) / 100);
  assert.ok(Math.abs(r.e.payback - 100 / 27.8) < 1e-9);
  // pertumbuhan 10% & nilai sisa di tahun terakhir
  assert.deepEqual(r.g, [[30000000, 15000000, Math.round(30000000 - (30000000 - 15000000) * 0.22)], [33000000, 15000000, Math.round(33000000 - 18000000 * 0.22)], [36300000, 15000000, Math.round(36300000 - 21300000 * 0.22 + 5000000)]]);
  assert.deepEqual(r.m, [-10, 8, 8]);
});

test('persetujuan bertingkat: dua penyetuju berbeda di atas batas, pengusul tidak boleh menyetujui; realisasi per proyek', () => {
  const run = ctx();
  const r = run(`(() => {
    DB.company.capex = { twoLevelAbove: 100000000 };
    const big = { id: 'x1', amount: 150000000, status: 'submitted', requesterId: 'u1', approvals: [] }, small = { id: 'x2', amount: 50000000, status: 'submitted', requesterId: 'u1', approvals: [] };
    const err = f => { try { f(); return null; } catch (e) { return e.message; } };
    const self = err(() => capexApprove(big, { byId: 'u1', by: 'A' }));
    const a1 = capexApprove(big, { byId: 'u2', by: 'B' }), dup = err(() => capexApprove(a1, { byId: 'u2', by: 'B' })), a2 = capexApprove(a1, { byId: 'u3', by: 'C', at: '2026-07-01T00:00:00Z' });
    const s1 = capexApprove(small, { byId: 'u1', by: 'A' }), draft = err(() => capexApprove({ ...small, status: 'draft' }, { byId: 'u2' }));
    DB.classes.push({ id: 'p1', name: 'CAPEX-001', kind: 'project' });
    jr('J1', '2026-07-05', [{ acct: fa, debit: 60000000 }, { acct: bank, credit: 60000000 }], { projectId: 'p1' });
    jr('J2', '2026-07-06', [{ acct: exp, debit: 2500000, projectId: 'p1' }, { acct: bank, credit: 2500000 }]);
    jr('J3', '2026-07-07', [{ acct: fa, debit: 9000000 }, { acct: bank, credit: 9000000 }]);
    return { need: [capexNeed(big), capexNeed(small)], self, a1: [a1.status, a1.approvals.length], dup, a2: [a2.status, a2.approvedAt], s1: s1.status, draft, spent: capexSpent({ projectId: 'p1' }), none: capexSpent({}) };
  })()`);
  assert.deepEqual(r.need, [2, 1]);
  assert.match(r.self, /sendiri/);
  assert.deepEqual(r.a1, ['submitted', 1]);
  assert.match(r.dup, /sudah menyetujui/);
  assert.deepEqual(r.a2, ['approved', '2026-07-01']);
  assert.equal(r.s1, 'approved');
  assert.match(r.draft, /tidak sedang/);
  assert.equal(r.spent, 62500000);
  assert.equal(r.none, 0);
});

test('titik impas: margin kontribusi, BEP, margin keamanan, leverage operasi, klasifikasi, simulasi, per produk', () => {
  const run = ctx();
  const r = run(`(() => {
    jr('J1', '2026-03-01', [{ acct: bank, debit: 100000000 }, { acct: inc, credit: 100000000 }]);
    jr('J2', '2026-03-02', [{ acct: cogs, debit: 60000000 }, { acct: bank, credit: 60000000 }]);
    jr('J3', '2026-03-03', [{ acct: exp, debit: 20000000 }, { acct: bank, credit: 20000000 }]);
    jr('J4', '2026-04-01', [{ acct: bank, debit: 5000000 }, { acct: inc, credit: 5000000 }], { locationId: 'L1' });
    const a = cvpCalc('2026-03-01', '2026-03-31'), loc = cvpCalc('2026-01-01', '2026-12-31', { loc: 'L1' }), s = cvpSim(a, { price: 10, volume: -10, fixed: 5 });
    DB.company.cvp = { variable: [cogs, exp] }; const b = cvpCalc('2026-03-01', '2026-03-31');
    DB.items.push({ id: 'i1', name: 'Kursi', cost: 6000 });
    DB.invoices.push({ id: 'v1', number: 'INV-1', customerId: 'c1', date: '2026-03-10', lines: [{ itemId: 'i1', qty: 10, rate: 10000 }] });
    return { a: [a.rev, a.vc, a.fc, a.cm, a.cmr, a.op, a.bep, a.mos, a.dol], loc: [loc.rev, loc.bep], s, b: [b.vc, b.fc, b.bep], I: cvpByItem('2026-03-01', '2026-03-31').map(x => [x.name, x.qty, x.rev, x.vc, x.cm, x.cmu, x.price]) };
  })()`);
  assert.deepEqual(r.a, [100000000, 60000000, 20000000, 40000000, 0.4, 20000000, 50000000, 0.5, 2]);
  assert.deepEqual(r.loc, [5000000, 0]);
  // harga +10%, volume −10%: penjualan 99 jt, biaya variabel 54 jt, tetap 21 jt
  assert.equal(r.s.rev, 99000000); assert.equal(r.s.vc, 54000000); assert.equal(r.s.fc, 21000000); assert.equal(r.s.op, 24000000); assert.equal(r.s.bep, Math.round(21000000 / (45 / 99)));
  assert.deepEqual(r.b, [80000000, 0, 0]);
  assert.deepEqual(r.I, [['Kursi', 10, 100000, 60000, 40000, 4000, 10000]]);
});
