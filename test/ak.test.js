'use strict';
/* Uji Batch AK: PPh 26 & P3B, natura PMK 66/2023, PPN KMS, PBB/PKB */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { makeContext } = require('../server/reportvm');

function ctx() {
  const c = makeContext();
  vm.runInContext(`DB = normalizeDB(buildDemoData()); ensureSysAccounts(DB); for (const k of ALL_COLLECTIONS) if (k !== 'accounts') DB[k] = []; _ledger = null; 0`, c);
  return code => JSON.parse(JSON.stringify(vm.runInContext(code, c)) ?? 'null');
}

test('PPh 26: tarif P3B hanya dengan SKD berlaku, rekap & buku besar', () => {
  const run = ctx();
  const r = run(`(() => {
    const v = { id: 'v1', name: 'SG Consulting Pte', p3b: { country: 'Singapura', tin: 'T123', kind: 'roy', rates: { roy: 10, svc: 0 }, skdNo: 'SKD-1', skdFrom: '2026-01-01', skdTo: '2026-06-30' } };
    DB.vendors.push(v, { id: 'v2', name: 'No Treaty Ltd' });
    const a = p3bRate(v, '2026-03-01'), b = p3bRate(v, '2026-08-01'), c = p3bRate(v, '2026-03-01', 'int'), d = p3bRate(DB.vendors[1], '2026-03-01');
    const exp = DB.accounts.find(x => x.type === 'expense').id;
    DB.bills.push({ id: 'b1', number: 'B1', vendorId: 'v1', date: '2026-03-10', dueDate: '2026-04-10', pphType: 'pph26', pphRate: 10, taxRate: 0, lines: [{ acct: exp, desc: 'Royalti', qty: 1, rate: 50000000 }] });
    DB.bills.push({ id: 'b2', number: 'B2', vendorId: 'v1', date: '2026-08-10', dueDate: '2026-09-10', pphType: 'pph26', pphRate: 10, taxRate: 0, lines: [{ acct: exp, desc: 'Royalti', qty: 1, rate: 10000000 }] });
    _ledger = null;
    const R = pph26Rows('2026-01-01', '2026-12-31'), bm = balancesMap(null, '2026-12-31');
    return { a: [a.rate, a.ok], b: [b.rate, b.ok], c: [c.rate, c.ok], d: d.rate, R: R.map(x => [x.number, x.gross, x.tax, !!x.warn]), acct: bm[sysAcct('pph26').id], label: PPH_TYPES.pph26.rate };
  })()`);
  assert.deepEqual(r.a, [10, true]);
  assert.deepEqual(r.b, [20, false]);
  assert.deepEqual(r.c, [20, false]);
  assert.equal(r.d, 20);
  assert.deepEqual(r.R, [['B1', 50000000, 5000000, false], ['B2', 10000000, 1000000, true]]);
  assert.equal(r.acct, 6000000);
  assert.equal(r.label, 20);
});

test('Natura: batas pengecualian kumulatif & masuk bruto PPh 21; bukan pegawai ke koreksi fiskal', () => {
  const run = ctx();
  const r = run(`(() => {
    const e = { id: 'e1', name: 'Rina', ptkp: 'TK/0', base: 10000000, active: true };
    DB.employees.push(e);
    DB.natura.push(
      { id: 'n1', employeeId: 'e1', date: '2026-03-20', kind: 'holiday', value: 2000000 },
      { id: 'n2', employeeId: 'e1', date: '2026-12-15', kind: 'holiday', value: 2500000 },   // sisa batas 1 jt → 1,5 jt kena
      { id: 'n3', employeeId: 'e1', date: '2026-03-01', kind: 'housing', value: 3000000 },   // batas 2 jt / bulan → 1 jt kena
      { id: 'n4', employeeId: 'e1', date: '2026-03-05', kind: 'meal', value: 900000 },
      { id: 'n5', employeeId: 'e1', date: '2026-03-25', kind: 'vehicle', value: 4000000 },
      { id: 'n6', employeeId: '', recipient: 'Klien', date: '2026-04-01', kind: 'other', value: 750000 },
      { id: 'n7', employeeId: '', recipient: 'Klien 2', date: '2026-04-01', kind: 'other', value: 250000, nominatif: true });
    const S = naturaSplit(2026);
    const L0 = computePayLine(e, { base: 10000000, natura: 0 }, '2026-03'), L1 = computePayLine(e, { base: 10000000 }, '2026-03');
    return { split: S.map(x => [x.n.id, x.exempt, x.taxable]), mar: naturaTaxable('e1', '2026-03'), dec: naturaTaxable('e1', '2026-12'), b0: L0.bruto, b1: L1.bruto, net: [L0.gross, L1.gross], pph: [L0.pph21, L1.pph21] };
  })()`);
  assert.deepEqual(r.split, [['n3', 2000000, 1000000], ['n4', 900000, 0], ['n1', 2000000, 0], ['n5', 0, 4000000], ['n2', 1000000, 1500000]]);
  assert.equal(r.mar, 5000000);
  assert.equal(r.dec, 1500000);
  assert.equal(r.b1 - r.b0, 5000000);
  assert.equal(r.net[0], r.net[1]);
  assert.ok(r.pph[1] > r.pph[0]);
});

test('PPN KMS 2,2% per bulan dari biaya akun proyek + manual; PBB/PKB jatuh tempo & kalender', () => {
  const run = ctx();
  const r = run(`(() => {
    const cip = sysAcct('cip').id, bank = firstBank();
    DB.journals.push({ id: 'j1', number: 'J1', date: '2026-02-10', lines: [{ acct: cip, debit: 100000000, credit: 0 }, { acct: bank, debit: 0, credit: 100000000 }] },
      { id: 'j2', number: 'J2', date: '2026-03-10', lines: [{ acct: cip, debit: 50000000, credit: 0 }, { acct: bank, debit: 0, credit: 50000000 }] });
    const p = { id: 'k1', name: 'Rumah', area: 250, acct: cip, start: '2026-01-01', spends: [{ date: '2026-03-15', amount: 10000000 }], posted: {} };
    DB.kmsProjects.push(p); _ledger = null;
    const M1 = kmsMonths(p);
    const j = kmsJournal(p, '2026-02', M1[0].ppn); DB.journals.push(j); p.posted['2026-02'] = j.id; _ledger = null;
    const M2 = kmsMonths(p), bm = balancesMap(null, '2026-12-31');
    DB.localTaxes.push({ id: 'l1', kind: 'pbb', name: 'Gudang', dueMD: '08-31', amount: 5000000, payments: [{ year: 2026, date: '2026-08-01', amount: 5200000 }] },
      { id: 'l2', kind: 'pkb', name: 'Avanza', dueMD: '02-29', amount: 3000000 }, { id: 'l3', kind: 'stnk', name: 'Avanza', dueMD: '05-10', baseYear: '2024', amount: 500000 });
    const L = ltList('2026-01-01', '2029-12-31').map(x => [x.x.id, x.due, !!x.paid]);
    const cal = taxDeadlines('2026-01-01', '2026-12-31').filter(t => t.kind === 'local' || t.kind === 'ppn_kms').map(t => [t.key, t.amount]);
    return { M1: M1.map(x => [x.period, x.base, x.ppn]), M2: M2.map(x => [x.period, x.base, !!x.posted]), kms: bm[sysAcct('ppn_kms').id], cip: bm[cip], L, cal };
  })()`);
  assert.deepEqual(r.M1, [['2026-02', 100000000, 2200000], ['2026-03', 60000000, 1320000]]);
  assert.deepEqual(r.M2, [['2026-02', 100000000, true], ['2026-03', 60000000, false]]);
  assert.equal(r.kms, 2200000);
  assert.equal(r.cip, 152200000);
  assert.deepEqual(r.L.filter(x => x[0] === 'l3'), [['l3', '2029-05-10', false]]);
  assert.deepEqual(r.L.filter(x => x[0] === 'l2').map(x => x[1]), ['2026-02-28', '2027-02-28', '2028-02-29', '2029-02-28']);
  assert.ok(r.cal.some(([k, a]) => k === 'local:l1:2026' && a === 5200000));
  assert.ok(r.cal.some(([k, a]) => k === 'ppn_kms:setor:2026-02' && a === 2200000));
});
