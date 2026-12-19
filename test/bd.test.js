'use strict';
/* Uji Batch BD: APU-PPT (KYC, skrining, LTKT, pemecahan), gratifikasi & benturan kepentingan, register risiko */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { makeContext } = require('../server/reportvm');

function ctx() {
  const c = makeContext();
  vm.runInContext(`DB = normalizeDB(buildDemoData()); ensureSysAccounts(DB); for (const k of ALL_COLLECTIONS) if (k !== 'accounts' && k !== 'warehouses') DB[k] = [];
    DB.customers.push({ id: 'c1', name: 'Budi Santoso', active: true }, { id: 'c2', name: 'PT Maju Bersama', active: true }, { id: 'c3', name: 'Haji Ahmad Fauzi', active: true });
    DB.vendors.push({ id: 'v1', name: 'CV Sinar Terang', active: true });
    DB.employees.push({ id: 'e1', name: 'Andi', active: true }, { id: 'e2', name: 'Sari', active: true });
    DB.accounts.push({ id: 'kas1', code: '1-1001', name: 'Kas Besar', type: 'bank', active: true }, { id: 'bca', code: '1-1002', name: 'Bank BCA', type: 'bank', active: true });
    DB.company.apu = { watchlist: [{ name: 'Ahmad Fauzi', dob: '1975-05-05', source: 'DTTOT' }] };
    var pay = (id, cust, date, amount, acct, method = '') => DB.payments.push({ id, number: id, date, customerId: cust, amount, depositAcct: acct, method, currency: HOME_CUR, fxRate: 1, applied: [] }); 0`, c);
  return code => JSON.parse(JSON.stringify(vm.runInContext(code, c)) ?? 'null');
}

test('KYC: skor risiko, pemilik manfaat, kecocokan daftar terduga, jadwal tinjauan', () => {
  const run = ctx();
  const r = run(`(() => {
    const k1 = { kind: 'ind', idNo: '3171', pep: true, occupation: 'Pedagang emas' };
    const k2 = { kind: 'corp', idNo: 'NIB1', bo: [{ name: 'X', pct: 10 }] };
    const k2b = { ...k2, bo: [{ name: 'X', pct: 30 }] };
    return { a: kycRisk(k1, DB.customers[0]), b: [kycRisk(k2, DB.customers[1]).score, kycRisk(k2b, DB.customers[1]).level], c: kycRisk(null, DB.customers[2]),
      m: [nameMatch('H. Ahmad Fauzi', 'Ahmad Fauzi'), nameMatch('Ahmad', 'Ahmad Fauzi'), nameMatch('PT Maju Bersama Tbk', 'Maju Bersama'), nameMatch('Osama Bin Laden', 'Usama bin Ladin'), nameMatch('Rina Wati', 'Rini Wati')],
      next: [kycNextReview({ reviewedAt: '2026-01-15' }, 'high'), kycNextReview({ reviewedAt: '2026-01-15' }, 'low')] };
  })()`);
  assert.equal(r.a.score, 5); assert.equal(r.a.level, 'high');
  assert.deepEqual(r.b, [2, 'low']);
  assert.equal(r.c.level, 'high'); assert.equal(r.c.hit[0].w.source, 'DTTOT');
  assert.deepEqual(r.m, [1, 0.5, 1, 1, 0.5]);
  assert.deepEqual(r.next, ['2027-01-15', '2029-01-15']);
});

test('LTKT: agregasi tunai per hari, hanya akun kas/metode tunai, pemecahan transaksi', () => {
  const run = ctx();
  const r = run(`(() => {
    pay('p1', 'c1', '2026-05-04', 300000000, 'kas1'); pay('p2', 'c1', '2026-05-04', 250000000, 'bca', 'Tunai'); pay('p3', 'c1', '2026-05-04', 900000000, 'bca');
    pay('p4', 'c2', '2026-05-10', 200000000, 'kas1'); pay('p5', 'c2', '2026-05-12', 200000000, 'kas1'); pay('p6', 'c2', '2026-05-14', 150000000, 'kas1');
    DB.salesReceipts.push({ id: 's1', number: 's1', date: '2026-05-20', customerId: 'c3', depositAcct: 'kas1', taxRate: 0, currency: HOME_CUR, fxRate: 1, lines: [{ qty: 1, rate: 600000000 }] });
    const L = ltktScan('2026-05-01', '2026-05-31');
    DB.ltktReports.push({ id: L.ltkt.find(x => x.customerId === 'c1').id, reportedAt: '2026-05-06' });
    const L2 = ltktScan('2026-05-01', '2026-05-31');
    return { l: L.ltkt.map(x => [x.customerId, x.date, x.amount, x.docs.length]), s: L.struct.map(s => [s.customerId, s.from, s.to, s.n, s.amount]), rep: L2.ltkt.filter(x => x.rep).length };
  })()`);
  assert.deepEqual(r.l, [['c3', '2026-05-20', 600000000, 1], ['c1', '2026-05-04', 550000000, 2]]);
  // tiga setoran tunai di bawah ambang dalam 7 hari: 200 + 200 + 150 jt
  assert.deepEqual(r.s, [['c2', '2026-05-10', '2026-05-14', 3, 550000000]]);
  assert.equal(r.rep, 1);
});

test('gratifikasi: terlambat lapor; benturan kepentingan dicocokkan dengan pemasok bertransaksi', () => {
  const run = ctx();
  const r = run(`(() => {
    const late = giftLate({ dir: 'in', date: '2026-01-01', reportedAt: '2026-02-15' }), ok = giftLate({ dir: 'in', date: '2026-01-01', reportedAt: '2026-01-20' }), out = giftLate({ dir: 'out', date: '2026-01-01', reportedAt: '2026-03-01' });
    DB.coiDecls.push({ id: 'd1', employeeId: 'e1', year: '2026', none: false, items: [{ party: 'Sinar Terang', relation: 'Pemilik (kakak)' }] }, { id: 'd2', employeeId: 'e2', year: '2026', none: true, items: [] });
    DB.bills.push({ id: 'b1', number: 'b1', date: '2026-03-01', vendorId: 'v1', currency: HOME_CUR, fxRate: 1, lines: [{ qty: 1, rate: 15000000 }] });
    const M = coiMatches('2026').map(x => [x.d.employeeId, x.hit[0][1].id, x.spend]);
    return { late, ok, out, M };
  })()`);
  assert.deepEqual([r.late, r.ok, r.out], [true, false, false]);
  assert.deepEqual(r.M, [['e1', 'v1', 15000000]]);
});

test('risiko: tingkat, peta panas, tinjauan berikut menurut tingkat residual', () => {
  const run = ctx();
  const r = run(`(() => {
    const R = [{ L: 5, I: 5, rL: 4, rI: 5, created: '2026-01-01T00:00:00Z', reviews: [] }, { L: 3, I: 4, rL: 2, rI: 2, created: '2026-01-01T00:00:00Z', reviews: [{ date: '2026-06-01' }] }, { L: 4, I: 3, created: '2026-02-01T00:00:00Z', reviews: [] }];
    const H = riskHeat(R), Hi = riskHeat(R, false);
    return { lv: [riskLevel(25)[0], riskLevel(12)[0], riskLevel(6)[0], riskLevel(4)[0]], res: R.map(riskRes), h: [H[3][4], H[1][1], H[3][2]], hi: [Hi[4][4], Hi[2][3]], next: R.map(riskNextReview) };
  })()`);
  assert.deepEqual(r.lv, ['Ekstrem', 'Tinggi', 'Menengah', 'Rendah']);
  assert.deepEqual(r.res, [20, 4, 12]);
  assert.deepEqual(r.h, [1, 1, 1]);
  assert.deepEqual(r.hi, [1, 1]);
  assert.deepEqual(r.next, ['2026-02-01', '2027-06-01', '2026-05-01']);
});
