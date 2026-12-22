'use strict';
/* Uji Batch AB: pesangon PP 35/2021, rekonsiliasi PPh 21 tahunan, perawatan & verifikasi aset */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { makeContext } = require('../server/reportvm');

function ctx() {
  const c = makeContext();
  vm.runInContext(`DB = normalizeDB(buildDemoData()); ensureSysAccounts(DB); _ledger = null;
    var apply = ops => { for (const o of ops) { const L = DB[o.coll], i = L.findIndex(x => x.id === o.data.id); if (i >= 0) L[i] = o.data; else L.push(o.data); } _ledger = null; }; 0`, c);
  return code => JSON.parse(JSON.stringify(vm.runInContext(code, c)) ?? 'null');
}

test('pesangon: masa kerja, UP/UPMK/UPH, PPh 21 final bertingkat, jurnal memakai liabilitas lebih dulu', () => {
  const run = ctx();
  const r = run(`(() => {
    const e = { id: 'e1', name: 'Rina', joinDate: '2016-03-15', base: 8000000, allowance: 2000000, ptkp: 'K/1', active: true };
    DB.employees.push(e);
    const sl = [serviceLength('2016-03-15', '2026-06-30'), serviceLength('2026-01-10', '2026-06-09'), serviceLength('2002-01-01', '2026-01-01')];
    const ups = [0, 1, 2, 7, 8, 12].map(upMonths), upmk = [2, 3, 5, 6, 9, 21, 23, 24, 30].map(upmkMonths);
    const tx = [50000000, 80000000, 130000000, 600000000].map(sevTax);
    const c = sevCalc(e, { date: '2026-06-30', reason: 'efisiensi', wage: 10000000, leaveDays: 6, travel: 500000 });
    const cR = sevCalc(e, { date: '2026-06-30', reason: 'resign', wage: 10000000, leaveDays: 6, separation: 5000000 });
    const cP = sevCalc(e, { date: '2026-06-30', reason: 'pensiun', wage: 10000000 });
    // liabilitas imbalan kerja sudah 50 jt
    const al = numberAllocator();
    apply([{ coll: 'journals', data: { id: 'jl', number: al('journal'), date: '2025-12-31', lines: [{ acct: sysAcct('sev_exp').id, debit: 50000000, credit: 0 }, { acct: sysAcct('emp_benefit').id, debit: 0, credit: 50000000 }] } }]);
    const ops = sevOps(e, c, { date: '2026-06-30', reason: 'efisiensi', payAcct: firstBank() }, al); apply(ops);
    const j = ops[0].data, b = balancesMap('2026-01-01', '2026-12-31'), bAll = balancesMap(null, '2026-12-31');
    const est = sevEstimate('2026-06-30', 'pensiun');
    return { sl, ups, upmk, tx, c: [c.upM, c.upmkM, c.up, c.upmk, c.uph, c.taxable, c.tax, c.total, c.net], cR: [cR.up, cR.upmk, cR.sep, cR.tax, cR.total], cP: [cP.up, cP.upmk],
      bal: Math.abs(j.lines.reduce((a, l) => a + l.debit - l.credit, 0)) < 0.01, liab: bAll[sysAcct('emp_benefit').id], exp: b[sysAcct('sev_exp').id], pph: j.lines.filter(l => l.acct === sysAcct('pph21').id).reduce((a, l) => a + l.credit, 0),
      emp: [DB.employees.find(x => x.id === 'e1').active, DB.employees.find(x => x.id === 'e1').endDate], sev: DB.severances.length, estN: est.rows.some(x => x.e.id === 'e1') };
  })()`);
  assert.deepEqual(r.sl, [{ years: 10, months: 3, total: 123 }, { years: 0, months: 4, total: 4 }, { years: 24, months: 0, total: 288 }]);
  assert.deepEqual(r.ups, [1, 2, 3, 8, 9, 9]);
  assert.deepEqual(r.upmk, [0, 2, 2, 3, 4, 8, 8, 10, 10]);
  assert.deepEqual(r.tx, [0, 1500000, 7000000, 2500000 + 60000000 + 25000000]);
  const uph = Math.round(6 * 10000000 / 21) + 500000;
  assert.deepEqual(r.c, [9, 4, 90000000, 40000000, uph, 130000000, 7000000, 130000000 + uph, 130000000 + uph - 7000000]);
  assert.deepEqual(r.cR, [0, 0, 5000000, 0, 5000000 + Math.round(6 * 10000000 / 21)]);
  assert.deepEqual(r.cP, [9 * 10000000 * 1.75, 40000000]);
  assert.ok(r.bal); assert.equal(r.liab, 0, 'liabilitas dipakai dulu');
  assert.equal(r.exp, 130000000 + uph - 50000000); assert.equal(r.pph, 7000000);
  assert.deepEqual(r.emp, [false, '2026-06-30']); assert.equal(r.sev, 1); assert.equal(r.estN, false, 'karyawan nonaktif tidak diestimasi');
});

test('rekonsiliasi PPh 21: Desember Pasal 17 cocok, karyawan berhenti tanpa masa terakhir → koreksi, ekualisasi', () => {
  const run = ctx();
  const r = run(`(() => {
    DB.payruns = []; DB.employees = [];
    const A = { id: 'a', name: 'Andi', ptkp: 'TK/0', joinDate: '2020-01-01', base: 15000000, allowance: 0, active: true };
    const B = { id: 'b', name: 'Bela', ptkp: 'K/0', joinDate: '2020-01-01', base: 20000000, allowance: 0, active: false, endDate: '2025-06-30' };
    DB.employees.push(A, B);
    const run1 = (per, emps) => { const lines = emps.map(e => computePayLine(e, { base: e.base, allowance: 0, bonus: per.endsWith('-03') ? e.base : 0 }, per, payYTD(e.id, per)));
      DB.payruns.push({ id: 'pr' + per, period: per, date: per + '-25', payAcct: firstBank(), lines }); _ledger = null; };
    for (let m = 1; m <= 12; m++) { const per = '2025-' + String(m).padStart(2, '0'); run1(per, m <= 6 ? [A, B] : [A]); }
    const R = pph21Recon('2025', '2026-02-01'), ra = R.find(x => x.e.id === 'a'), rb = R.find(x => x.e.id === 'b');
    const op = pph21CorrOp(rb, { date: '2025-12-31', mode: 'company', acct: DB.accounts.find(a => a.type === 'expense').id }); apply([op]);
    const R2 = pph21Recon('2025', '2026-02-01').find(x => x.e.id === 'b');
    const EQ = pph21Equalize('2025');
    // tahun berjalan: proyeksi
    DB.payruns.push({ id: 'p26', period: '2026-01', date: '2026-01-25', payAcct: firstBank(), lines: [computePayLine(A, { base: A.base }, '2026-01', payYTD('a', '2026-01'))] });
    const R3 = pph21Recon('2026', '2026-02-01')[0];
    return { a: [ra.status, ra.diff, ra.open, ra.months], b: [rb.status, rb.left, rb.diff < 0, rb.open === rb.diff], b2: [R2.open, R2.booked === rb.diff], eq: EQ.map(x => x.diff), eqPay: EQ[0].payroll > 0,
      r3: [R3.status, R3.proj.dec > 0, R3.proj.bruto > R3.d.bruto * 11] };
  })()`);
  assert.equal(r.a[0], 'final'); assert.ok(Math.abs(r.a[1]) <= 1000, 'selisih hanya pembulatan biaya jabatan: ' + r.a[1]); assert.equal(r.a[3], 12);
  assert.deepEqual(r.b.slice(0, 3), ['missing', true, true], 'berhenti Juni: TER memakai PTKP penuh → lebih potong'); assert.ok(r.b[3]);
  assert.deepEqual(r.b2, [0, true], 'koreksi tercatat → tidak terbuka lagi');
  assert.ok(r.eq.every(d => Math.abs(d) < 0.01), 'kredit Utang PPh 21 = PPh 21 penggajian (koreksi dicatat di Desember): ' + r.eq);
  assert.ok(r.eqPay);
  assert.deepEqual(r.r3, ['running', true, true]);
});

test('perawatan aset: jatuh tempo waktu/meteran, catat perawatan + jurnal, verifikasi fisik', () => {
  const run = ctx();
  const r = run(`(() => {
    DB.classes.push({ id: 'L1', kind: 'location', name: 'Gudang' }, { id: 'L2', kind: 'location', name: 'Kantor' });
    const fa = DB.accounts.find(a => a.type === 'fa');
    const mk = (id, code, loc, maint) => { const a = { id, code, name: 'Aset ' + code, acquisitionDate: '2025-01-01', cost: 10000000, lifeMonths: 48, method: 'sl', assetAcct: fa.id, locationId: loc, maint }; DB.assets.push(a); return a; };
    const truk = mk('t', 'KND-01', 'L1', [{ id: 'p1', task: 'Ganti oli', months: 3, every: 5000, unit: 'km', lastDate: '2026-01-10', lastMeter: 20000 }]);
    const ac = mk('c', 'AC-01', 'L2', [{ id: 'p2', task: 'Servis AC', months: 6 }]);
    mk('x', 'PC-01', 'L1', []);
    truk.meter = 24800;
    const d0 = maintDue('2026-03-01').map(x => [x.a.code, x.status, x.byDate, x.meterLeft]);
    const ops = maintLogOps(truk, { planId: 'p1', date: '2026-03-05', task: 'Ganti oli', cost: 750000, payAcct: firstBank(), meter: 25100, cond: 'good' }); apply(ops);
    const d1 = maintDue('2026-03-06').find(x => x.a.id === 't');
    const b = balancesMap('2026-03-01', '2026-03-31');
    // verifikasi di Gudang: truk dipindai, AC (Kantor) ditemukan di Gudang, PC hilang
    let s = { id: 's1', number: 'VA-1001', date: '2026-03-10', locationId: 'L1', status: 'open', found: {} };
    s = auditMark(s, assetByQr(assetQrText(truk))); s = auditMark(s, assetByQr('AC-01')); s = auditMark(s, assetByQr('BKA:AC-01'));
    const S = auditSummary(s); apply(auditFinishOps(s));
    const A = id => DB.assets.find(a => a.id === id);
    return { d0, d1: [d1.status, d1.byDate, d1.meterLeft, d1.p.lastMeter], cost: b[sysAcct('maint_exp').id], log: DB.assetMaint.length, unknown: assetByQr('ZZZ'),
      S: [S.scope, S.found, S.missing.map(x => x.a.code), S.moved.map(x => x.a.code)], after: [A('t').lastSeen, A('c').locationId, A('x').missing], done: DB.assetAudits[0].result };
  })()`);
  // truk: tgl jatuh tempo 10 Apr; meteran sisa 200 (≤10% dari 5000) → segera; AC: jatuh tempo 1 Jul 2025 → terlambat
  assert.deepEqual(r.d0, [['AC-01', 'over', '2025-07-01', null], ['KND-01', 'soon', '2026-04-10', 200]]);
  assert.deepEqual(r.d1, ['ok', '2026-06-05', 5000, 25100]);
  assert.equal(r.cost, 750000); assert.equal(r.log, 1); assert.equal(r.unknown, null);
  assert.deepEqual(r.S, [2, 2, ['PC-01'], ['AC-01']]);
  assert.deepEqual(r.after, ['2026-03-10', 'L1', '2026-03-10']);
  assert.deepEqual(r.done, { scope: 2, found: 2, missing: 1, moved: 1, bad: 0 });
});
