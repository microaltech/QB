'use strict';
/* Uji Batch AZ: roster shift vs absensi, PKWT & kompensasi, DPLK di penggajian, cadangan bonus */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { makeContext } = require('../server/reportvm');

function ctx() {
  const c = makeContext();
  vm.runInContext(`DB = normalizeDB(buildDemoData()); ensureSysAccounts(DB); for (const k of ALL_COLLECTIONS) if (k !== 'accounts' && k !== 'warehouses') DB[k] = [];
    DB.employees.push({ id: 'e1', name: 'Andi', base: 6000000, allowance: 1000000, ptkp: 'TK/0', active: true, bpjsKes: true, bpjsTk: true, jp: true }, { id: 'e2', name: 'Budi', base: 5000000, allowance: 0, ptkp: 'K/1', active: true });
    var put = ops => { for (const o of ops) { const L = DB[o.coll]; const i = L.findIndex(x => x.id === o.data.id); if (i >= 0) L[i] = o.data; else L.push(o.data); } _ledger = null; };
    var bank = DB.accounts.find(a => a.type === 'bank').id; var tb = () => round2(sum(ledger(), x => x.dr - x.cr));
    var att = (e, date, inT, outT, status = 'present') => DB.attendance.push({ id: attId(e, date), employeeId: e, date, status, in: inT, out: outT }); 0`, c);
  return code => JSON.parse(JSON.stringify(vm.runInContext(code, c)) ?? 'null');
}

test('roster: pola bergulir, terlambat di luar toleransi, lembur per 30 menit, shift malam lewat tengah malam, alpa & masuk saat libur', () => {
  const run = ctx();
  const r = run(`(() => {
    const d1 = rosterFill('2026-02', ['P', 'P', 'M', 'OFF'], 0), d2 = rosterFill('2026-02', ['P', 'P', 'M', 'OFF'], 2);
    DB.rosters.push({ id: rosId('e1', '2026-02'), employeeId: 'e1', month: '2026-02', days: d1 });
    att('e1', '2026-02-01', '07:08', '15:00'); att('e1', '2026-02-02', '07:25', '16:10'); att('e1', '2026-02-03', '22:50', '07:45'); att('e1', '2026-02-04', '08:00', '12:00');
    const x = ['01', '02', '03', '04', '05'].map(d => { const y = rosterDay('e1', '2026-02-' + d); return [y.shift === 'OFF' ? 'OFF' : y.shift?.code, y.status, y.late || 0, y.early || 0, y.otHours || 0]; });
    const S = rosterSummary('2026-02')[0];
    return { n: Object.keys(d1).length, head: ['01', '02', '03', '04', '05'].map(k => d1[k]), h2: ['01', '02', '03'].map(k => d2[k]), x, S: [S.sched, S.present, S.absent, S.lateN, S.lateMin, S.otHours, S.offwork] };
  })()`);
  assert.equal(r.n, 28);
  assert.deepEqual(r.head, ['P', 'P', 'M', 'OFF', 'P']);
  assert.deepEqual(r.h2, ['M', 'OFF', 'P']);
  assert.deepEqual(r.x, [['P', 'present', 0, 0, 0], ['P', 'present', 25, 0, 1], ['M', 'present', 0, 0, 0.5], ['OFF', 'offwork', 0, 0, 0], ['P', 'absent', 0, 0, 0]]);
  // 28 hari: 21 terjadwal (7 OFF); hadir 3, alpa 18
  assert.deepEqual(r.S, [21, 3, 18, 1, 25, 1.5, 1]);
});

test('PKWT: masa kerja, kompensasi PP 35/2021, perpanjangan, pengakhiran dini, pengangkatan, ikut gaji', () => {
  const run = ctx();
  const r = run(`(() => {
    const c = { id: 'k1', number: 'PKWT-001', employeeId: 'e1', start: '2025-03-01', end: '2026-02-28', wage: 7000000, status: 'active' };
    DB.pkwtContracts.push(c);
    const m = [monthsWorked('2025-03-01', '2026-02-28'), monthsWorked('2026-01-15', '2026-07-14'), monthsWorked('2026-01-01', '2026-01-20')];
    const full = pkwtComp(c), early = pkwtComp(c, '2025-08-31', 'company'), quit = pkwtComp(c, '2025-08-31', 'employee'), short = pkwtComp({ ...c, end: '2025-03-20' }, '2025-03-20');
    const ops = pkwtEndOps(c, { mode: 'extend', date: c.end, extEnd: '2027-02-28', wage: 7500000, period: '2026-02' }); put(ops);
    const ext = DB.pkwtContracts.find(x => x.prevId === 'k1'), ch = pkwtChain(ext);
    const due = pkwtDue('e1', '2026-02'), paid0 = pkwtPaid(DB.pkwtContracts[0]);
    DB.payruns.push({ id: 'p1', period: '2026-02', date: '2026-02-25', lines: [{ employeeId: 'e1', name: 'Andi', gross: 1 }] });
    const due2 = pkwtDue('e1', '2026-02'), conv = pkwtEndOps(ext, { mode: 'convert', date: '2026-06-30' });
    return { m, full, early, quit, short, st: DB.pkwtContracts[0].status, comp: DB.pkwtContracts[0].comp, ext: [ext.start, ext.end, ext.wage, ext.status], ch: [ch.chain.length, ch.months], due, paid0, due2, conv: [conv[0].data.status, conv[0].data.comp, conv[1].data.contract, conv[1].data.permanentDate] };
  })()`);
  assert.equal(r.m[0], 12); assert.equal(r.m[1], 6); assert.ok(Math.abs(r.m[2] - 20 / 31) < 1e-9);
  assert.deepEqual(r.full, { months: 12, comp: 7000000, penalty: 0, owed: 0, early: false });
  assert.deepEqual(r.early, { months: 6, comp: 3500000, penalty: 42000000, owed: 0, early: true });
  assert.deepEqual(r.quit, { months: 6, comp: 0, penalty: 0, owed: 42000000, early: true });
  assert.equal(r.short.comp, 0);
  assert.equal(r.st, 'extended'); assert.equal(r.comp, 7000000);
  assert.deepEqual(r.ext, ['2026-03-01', '2027-02-28', 7500000, 'active']);
  assert.deepEqual(r.ch, [2, 24]);
  assert.equal(r.due, 7000000); assert.equal(r.paid0, false); assert.equal(r.due2, 0);
  assert.deepEqual(r.conv, ['converted', 0, 'PKWTT', '2026-07-01']);
});

test('DPLK di penggajian: potong gaji bersih, bukan objek PPh 21, mengurangi neto setahun, jurnal seimbang', () => {
  const run = ctx();
  const r = run(`(() => {
    DB.company.payroll = { dplkC: 5, dplkE: 2 };
    const e1 = { ...byId('employees', 'e1'), dplk: true }, e0 = byId('employees', 'e1');
    const a = computePayLine(e1, { base: 6000000, allowance: 1000000 }, '2026-03'), b = computePayLine(e0, { base: 6000000, allowance: 1000000 }, '2026-03');
    const d1 = computePayLine(e1, { base: 6000000, allowance: 1000000 }, '2026-12', { bruto: 0, pph21: 0, iuran: 0 }), d0 = computePayLine(e0, { base: 6000000, allowance: 1000000 }, '2026-12', { bruto: 0, pph21: 0, iuran: 0 });
    DB.payruns.push({ id: 'p1', number: 'GJ-1', period: '2026-03', date: '2026-03-25', payAcct: bank, lines: [a, computePayLine(byId('employees', 'e2'), { base: 5000000 }, '2026-03')] }); _ledger = null;
    const t = payrunTotals(DB.payruns[0]), S = dplkSummary('2026');
    return { a: [a.dplkC, a.dplkE, a.bruto, a.pph21, a.net], b: [b.dplkC, b.bruto, b.pph21, b.net], iu: [d1.annual.iuran, d0.annual.iuran], tot: [t.dplkC, t.dplkE], S: [S.c, S.e, S.payable, S.rows.length], exp: round2(sum(ledger().filter(x => x.acct === sysAcct('dplk_exp').id), x => x.dr)), tb: tb() };
  })()`);
  assert.deepEqual(r.a.slice(0, 2), [350000, 140000]);
  assert.equal(r.a[2], r.b[1]); assert.equal(r.a[3], r.b[2]);
  assert.equal(r.a[4], r.b[3] - 140000);
  assert.equal(r.b[0], null);
  assert.equal(r.iu[0] - r.iu[1], 140000);
  assert.deepEqual(r.tot, [350000, 140000]);
  assert.deepEqual(r.S, [350000, 140000, 490000, 1]);
  assert.equal(r.exp, 350000);
  assert.equal(r.tb, 0);
});

test('cadangan bonus: dicadangkan per bulan, perubahan anggaran tersebar ke sisa bulan, pemakaian saat bonus dibayar', () => {
  const run = ctx();
  const r = run(`(() => {
    put(bonusAccrualOps('2026', '2026-03-15', { pool: 120000000 }));
    const a1 = DB.journals.map(j => [j.bonusAccrual, j.lines[0].debit, j.date]);
    put(bonusAccrualOps('2026', '2026-04-30', { pool: 156000000 }));
    const again = bonusAccrualOps('2026', '2026-04-30', { pool: 156000000 }).length;
    DB.kpiReviews.push({ id: 'r1', employeeId: 'e1', period: '2026', bonus: 50000000, bonusPeriod: '2026-04' });
    const none = bonusUseOps('2026').length;
    DB.payruns.push({ id: 'p4', period: '2026-04', date: '2026-04-25', payAcct: bank, lines: [{ employeeId: 'e1', name: 'Andi', gross: 0 }] });
    const use = bonusUseOps('2026'); put(use); const use2 = bonusUseOps('2026').length;
    return { a1, apr: DB.journals.find(j => j.bonusAccrual === '2026-04').lines[0].debit, acc: bonusAccrued('2026'), again, none, use: use[0].data.lines.map(l => [getAcct(l.acct).sys || 'salary', l.debit || 0, l.credit || 0]), used: bonusUsed('2026'), use2, tb: tb() };
  })()`);
  assert.deepEqual(r.a1, [['2026-01', 10000000, '2026-01-31'], ['2026-02', 10000000, '2026-02-28'], ['2026-03', 10000000, '2026-03-31']]);
  assert.equal(r.apr, (156000000 - 30000000) / 9);
  assert.equal(r.acc, 30000000 + 14000000);
  assert.equal(r.again, 0); assert.equal(r.none, 0);
  assert.deepEqual(r.use, [['bonus_pay', 44000000, 0], ['salary', 0, 44000000]]);
  assert.equal(r.used, 44000000); assert.equal(r.use2, 0);
  assert.equal(r.tb, 0);
});
