'use strict';
/* Uji Batch BC: perjalanan dinas, pelatihan & ikatan dinas, opsi saham PSAK 53 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { makeContext } = require('../server/reportvm');

function ctx() {
  const c = makeContext();
  vm.runInContext(`DB = normalizeDB(buildDemoData()); ensureSysAccounts(DB); for (const k of ALL_COLLECTIONS) if (k !== 'accounts' && k !== 'warehouses') DB[k] = [];
    DB.employees.push({ id: 'e1', name: 'Andi', position: 'Staf', active: true, joinDate: '2024-01-01' }, { id: 'e2', name: 'Budi', active: false, joinDate: '2024-01-01', endDate: '2026-04-30' });
    var put = ops => { for (const o of ops) { const L = DB[o.coll]; const i = L.findIndex(x => x.id === o.data.id); if (i >= 0) L[i] = o.data; else L.push(o.data); } _ledger = null; };
    var bank = DB.accounts.find(a => a.type === 'bank').id; var tb = () => round2(sum(ledger(), x => x.dr - x.cr)); var bal = k => acctBalance(sysAcct(k).id); 0`, c);
  return code => JSON.parse(JSON.stringify(vm.runInContext(code, c)) ?? 'null');
}

test('SPPD: anggaran per golongan & kelas kota, uang muka, pertanggungjawaban kurang & lebih', () => {
  const run = ctx();
  const r = run(`(() => {
    const t = { id: 't1', number: 'SPPD-1', employeeId: 'e1', grade: 'III', dest: 'Surabaya', cls: 'A', from: '2026-03-02', to: '2026-03-04', transport: 1500000, status: 'approved' };
    DB.bizTrips.push(t); const b = tripBudget(t);
    put(tripAdvanceOps(t, 3000000, bank, '2026-03-01'));
    const s1 = tripSettleOps(DB.bizTrips[0], [{ kind: 'perdiem', amount: 1050000 }, { kind: 'lodging', amount: 1300000 }, { kind: 'transport', amount: 1450000 }], bank, '2026-03-06'); put(s1.ops);
    const t2 = { id: 't2', number: 'SPPD-2', employeeId: 'e1', grade: 'III', dest: 'Garut', cls: 'C', from: '2026-03-10', to: '2026-03-10', transport: 0, status: 'approved' };
    DB.bizTrips.push(t2); put(tripAdvanceOps(t2, 500000, bank, '2026-03-09'));
    const s2 = tripSettleOps(DB.bizTrips[1], [{ kind: 'perdiem', amount: 250000 }, { kind: 'local', amount: 100000 }], bank, '2026-03-11'); put(s2.ops);
    return { b: [b.days, b.nights, b.perdiem, b.lodging, b.total], d1: s1.diff, d2: s2.diff, adv: bal('travel_adv'), exp: bal('travel_exp'), st: DB.bizTrips.map(t => t.status), tb: tb() };
  })()`);
  assert.deepEqual(r.b, [3, 2, 1050000, 1200000, 3750000]);
  assert.equal(r.d1, 800000);
  assert.equal(r.d2, -150000);
  assert.equal(r.adv, 0);
  assert.equal(r.exp, 4150000);
  assert.deepEqual(r.st, ['settled', 'settled']);
  assert.equal(r.tb, 0);
});

test('pelatihan: biaya per peserta, ikatan dinas proporsional, tagihan karyawan keluar, sertifikat', () => {
  const run = ctx();
  const r = run(`(() => {
    const t = { id: 'k1', number: 'TRN-1', title: 'Sertifikasi K3', from: '2026-01-05', to: '2026-01-10', cost: 12000000, acct: bank, bondMonths: 12, participants: [{ employeeId: 'e1', cert: 'Ahli K3', certExpiry: '2026-02-01' }, { employeeId: 'e2' }], claws: [] };
    put(trainingOps(t));
    const due = clawDue().map(x => [x.e.id, x.exit, x.amount]);
    const k = DB.trainings[0]; put(clawOps(k, 'e2', '2026-04-30', due[0][2]));
    const after = clawDue().length;
    const C = certList('2026-01-20').map(c => [c.p.cert, c.left]);
    return { per: trCost(k), end: trBondEnd(k), due, after, recv: bal('emp_recv'), exp: bal('training_exp'), none: trClaw(k, 'e1', '2027-02-01'), C, tb: tb() };
  })()`);
  assert.equal(r.per, 6000000);
  assert.equal(r.end, '2027-01-10');
  // keluar 30/4/2026: 3 bln 21 hari berjalan (21/30) → sisa 8,3 bln → 6 jt × 8,3/12
  assert.deepEqual(r.due, [['e2', '2026-04-30', 4150000]]);
  assert.equal(r.after, 0);
  assert.equal(r.recv, 4150000);
  assert.equal(r.exp, 12000000 - 4150000);
  assert.equal(r.none, 0);
  assert.deepEqual(r.C, [['Ahli K3', 12]]);
  assert.equal(r.tb, 0);
});

test('ESOP: Black-Scholes, beban selama vesting, hangus membalik, eksekusi ke modal & agio', () => {
  const run = ctx();
  const r = run(`(() => {
    const bs = Math.round(blackScholes(100, 100, 1, 0.05, 0.2) * 100) / 100;
    const g = { id: 'g1', number: 'ESOP-1', holder: 'e1', grantDate: '2026-01-01', qty: 1000, strike: 1000, fv: 300, vestMonths: 24, forfeitPct: 10, events: [], posted: 0 };
    DB.shareOptions.push(g);
    const c12 = esopCum(g, '2026-12-31'); put(esopAccrueOps('2026-12-31'));
    const g1 = { ...DB.shareOptions[0], events: [{ date: '2027-03-01', kind: 'forfeit', qty: 200 }] }; put(esopAccrueOps('2027-03-01', [g1]));
    const mid = DB.shareOptions[0].posted;
    put(esopAccrueOps('2028-01-01')); const full = DB.shareOptions[0].posted;
    put(esopExerciseOps(DB.shareOptions[0], 500, '2028-02-01', bank, 100));
    return { bs, c12, mid, full, out: esopOut(DB.shareOptions[0]), res: bal('esop_reserve'), exp: bal('esop_exp'), cap: bal('capital'), prem: bal('share_prem'), tb: tb() };
  })()`);
  assert.equal(r.bs, 10.45);
  assert.equal(r.c12, 135000);          // 1000 × 300 × 90% × 12/24
  assert.equal(r.mid, 126290);          // 800 × 300 × 90% × (14 + 1/31)/24
  assert.equal(r.full, 240000);         // 800 × 300 saat vest (estimasi hangus tidak lagi dipakai)
  assert.equal(r.out, 300);
  assert.equal(r.res, 90000);           // 240.000 − 500 × 300
  assert.equal(r.exp, 240000);
  assert.equal(r.prem, 600000);         // 500 × (1000 + 300 − 100)
  assert.equal(r.tb, 0);
});
