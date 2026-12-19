'use strict';
/* Uji Batch Z: koperasi simpan pinjam, tagihan properti, donatur */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { makeContext } = require('../server/reportvm');

function ctx() {
  const c = makeContext();
  vm.runInContext(`DB = normalizeDB(buildDemoData()); ensureSysAccounts(DB); _ledger = null;
    var apply = ops => { for (const o of ops) { const L = DB[o.coll], i = L.findIndex(x => x.id === o.data.id); if (i >= 0) L[i] = o.data; else L.push(o.data); } _ledger = null; };
    for (const k of ['coop', 'property', 'donors']) apply(indAcctOps(k)); DB.company.industries = { coop: true, property: true, donors: true }; 0`, c);
  return code => JSON.parse(JSON.stringify(vm.runInContext(code, c)) ?? 'null');
}

test('koperasi: simpanan, pinjaman flat & menurun, angsuran, SHU', () => {
  const run = ctx();
  const r = run(`(() => {
    const acctsOk = ['coop_loan', 'coop_vol', 'coop_basic', 'coop_mand', 'coop_int', 'shu_payable', 'coop_reserve'].every(k => sysAcct(k));
    const bank = firstBank(), y = 2025;
    const A = { id: 'm1', no: 'AGT-0001', name: 'Ani', joinDate: '2025-01-01', status: 'active' }, B = { id: 'm2', no: 'AGT-0002', name: 'Budi', joinDate: '2025-01-01', status: 'active' };
    DB.coopMembers.push(A, B);
    const alloc = numberAllocator();
    apply([coopSavOp(A, 'basic', 100000, '2025-01-01', bank, { alloc }), coopSavOp(B, 'basic', 100000, '2025-01-01', bank, { alloc }),
      coopSavOp(A, 'mand', 300000, '2025-06-30', bank, { alloc, month: '2025-06' }), coopSavOp(B, 'mand', 100000, '2025-06-30', bank, { alloc, month: '2025-06' }),
      coopSavOp(A, 'vol', 1000000, '2025-02-01', bank, { alloc }), coopSavOp(A, 'vol', 250000, '2025-03-01', bank, { alloc, withdraw: true })]);
    const bal = coopBalances('2025-12-31');
    const L = { id: 'L1', number: 'PJA-1001', memberId: 'm2', date: '2025-01-10', amount: 1200000, tenor: 12, rate: 1.5, method: 'flat' };
    const D = { ...L, id: 'L2', method: 'declining', amount: 1000000, tenor: 4, rate: 2 };
    const sf = coopSchedule(L), sd = coopSchedule(D);
    DB.coopLoans.push(L);
    const st0 = coopLoanStatus(L, '2025-04-15');
    apply([coopPayOp(L, sf[0], '2025-02-10', bank), coopPayOp(L, sf[1], '2025-03-10', bank, 5000)]);
    const st = coopLoanStatus(L, '2025-04-15');
    // SHU: semua laba tahun 2025 demo + jasa pinjaman
    const S = coopShu(y), { op } = coopShuOps(y, '2026-03-31');
    const dr = op.data.lines.reduce((a, l) => a + l.debit, 0), cr = op.data.lines.reduce((a, l) => a + l.credit, 0);
    const memSum = S.rows.reduce((a, x) => a + x.total, 0);
    return { acctsOk, a: bal.m1, b: bal.m2, sf: [sf[0], sf[11], sf.reduce((a, x) => a + x.prin, 0), sf.reduce((a, x) => a + x.int, 0)], sd: sd.map(x => x.int),
      late0: st0.late.length, paid: st.paid.length, bal: st.bal, late: st.late.length, shu: S.shu, parts: S.parts, balanced: Math.abs(dr - cr) < 0.01, dr, rows: S.rows.map(x => [x.m.no, x.cap, x.tx, x.jm, x.ju]), memSum, cap: S.parts.capital + S.parts.service };
  })()`);
  assert.ok(r.acctsOk);
  assert.deepEqual([r.a.basic, r.a.mand, r.a.vol], [100000, 300000, 750000]);
  assert.deepEqual([r.b.basic, r.b.mand, r.b.vol], [100000, 100000, 0]);
  assert.deepEqual([r.sf[0].prin, r.sf[0].int, r.sf[0].pay, r.sf[0].due], [100000, 18000, 118000, '2025-02-10']);
  assert.equal(r.sf[2], 1200000); assert.equal(r.sf[3], 216000); assert.equal(r.sf[1].bal, 0);
  assert.deepEqual(r.sd, [20000, 15000, 10000, 5000], 'jasa menurun dari sisa pokok');
  assert.equal(r.late0, 3); assert.equal(r.paid, 2); assert.equal(r.bal, 1000000); assert.equal(r.late, 1);
  assert.ok(r.shu > 0); assert.ok(r.balanced, 'jurnal SHU seimbang'); assert.equal(r.dr, r.shu);
  assert.equal(r.parts.reserve, Math.round(r.shu * 0.4));
  // jasa modal: Ani 400rb vs Budi 200rb → 2:1; jasa usaha hanya Budi (jasa pinjaman + denda tidak termasuk)
  const [ani, budi] = r.rows;
  assert.deepEqual([ani[1], budi[1]], [400000, 200000]); assert.deepEqual([ani[2], budi[2]], [0, 36000]);
  assert.ok(Math.abs(ani[3] - 2 * budi[3]) <= 1); assert.equal(ani[4], 0); assert.equal(budi[4], r.parts.service);
  assert.ok(Math.abs(r.memSum - r.cap) <= 2);
});

test('properti: tagihan bulanan prorata + meteran, tidak ganda, keluar dengan deposit', () => {
  const run = ctx();
  const r = run(`(() => {
    const c = DB.customers[0].id;
    DB.propUnits.push({ id: 'u1', name: 'Kamar 101', rent: 1500000, deposit: 1500000 }, { id: 'u2', name: 'Kamar 102', rent: 1200000 });
    const T = { id: 't1', number: 'TEN-1001', unitId: 'u1', customerId: c, start: '2026-03-11', rent: 1500000, svc: 100000, dueDay: 5, status: 'active', deposit: 1500000, depositHeld: true, depositAcct: firstBank(),
      meters: { elec: { rate: 1500, start: 1000 }, water: { rate: 8000, start: 50 } } };
    DB.tenancies.push(T);
    apply([{ coll: 'journals', data: { id: 'jd', number: 'JD-1', date: '2026-03-11', tenancyId: 't1', lines: [{ acct: firstBank(), debit: 1500000, credit: 0 }, { acct: sysAcct('rent_deposit').id, debit: 0, credit: 1500000 }] } }]);
    DB.meterReads.push({ id: 'r1', tenancyId: 't1', month: '2026-03', elec: 1080, water: 53 });
    const mar = propBillLines(T, '2026-03');
    const apr0 = propBillLines(T, '2026-04');
    DB.meterReads.push({ id: 'r2', tenancyId: 't1', month: '2026-04', elec: 1200, water: '' });
    const apr = propBillLines(T, '2026-04');
    const ops1 = propBillOps('2026-03'); apply(ops1); const ops2 = propBillOps('2026-03');
    apply(propBillOps('2026-04'));
    const inv = DB.invoices.filter(i => i.propTenancyId === 't1'), arrears = tenArrears(T);
    const occ = [tenOf('u1', '2026-02'), tenOf('u1', '2026-03'), tenOf('u2', '2026-03')].map(x => !!x);
    const out = tenMoveOutOps(T, { date: '2026-04-30', deduction: 200000 });
    apply(out.ops);
    const after = DB.invoices.filter(i => i.propTenancyId === 't1').map(i => invoiceBalance(i)), b = balancesMap(null, '2026-12-31');
    return { mar: mar.lines.map(l => [l.desc, l.qty, l.rate]), aprWarn0: apr0.warn, apr: apr.lines.map(l => [l.qty, l.rate]), aprWarn: apr.warn, n1: ops1.length, n2: ops2.length, inv: inv.map(i => [i.propMonth, i.date, i.dueDate, salesTotals(i).total]), arrears, occ,
      out: [out.applied, out.ded, out.refund, out.arrearsLeft], after, dep: b[sysAcct('rent_deposit').id], st: DB.tenancies[0].status };
  })()`);
  // Maret: 21/31 hari
  assert.equal(r.mar[0][2], Math.round(1500000 * 21 / 31)); assert.match(r.mar[0][0], /prorata 21\/31/);
  assert.equal(r.mar[1][2], Math.round(100000 * Math.round(1500000 * 21 / 31) / 1500000));
  assert.deepEqual(r.mar.slice(2).map(x => [x[1], x[2]]), [[80, 1500], [3, 8000]]);
  assert.deepEqual(r.aprWarn0, ['bacaan listrik belum diisi', 'bacaan air belum diisi']);
  assert.deepEqual(r.apr, [[1, 1500000], [1, 100000], [120, 1500]]); assert.deepEqual(r.aprWarn, ['bacaan air belum diisi']);
  assert.equal(r.n1, 1); assert.equal(r.n2, 0, 'tidak menagih dua kali');
  assert.deepEqual(r.inv.map(x => x.slice(0, 3)), [['2026-03', '2026-03-11', '2026-03-11'], ['2026-04', '2026-04-01', '2026-04-05']]);
  const total = r.inv[0][3] + r.inv[1][3];
  assert.equal(r.arrears, total); assert.deepEqual(r.occ, [false, true, false]);
  assert.deepEqual(r.out, [1500000, 0, 0, total - 1500000], 'deposit habis untuk tunggakan; potongan tidak melebihi sisa');
  assert.equal(r.dep, 0); assert.equal(r.st, 'ended');
});

test('donatur: terbilang, donasi ke akun terikat, retensi', () => {
  const run = ctx();
  const r = run(`(() => {
    const t = [0, 11, 15, 100, 115, 1000, 1500, 21000, 125000, 1000000, 2350000, 1000000001].map(terbilang);
    DB.customers.push({ id: 'd1', name: 'Pak Ahmad', donor: true }, { id: 'd2', name: 'PT Dermawan', donor: true, donorType: 'org' });
    DB.campaigns.push({ id: 'k1', name: 'Beasiswa', restricted: true, target: 10000000 }, { id: 'k2', name: 'Operasional', restricted: false });
    const al = numberAllocator(), bank = firstBank();
    const gifts = [['d1', 'k1', '2025-05-01', 1000000], ['d2', 'k1', '2025-06-01', 5000000], ['d1', 'k1', '2026-01-10', 2000000], ['', 'k2', '2026-02-01', 50000]].map(([c, k, d, a]) => donationDoc({ customerId: c, campaignId: k, date: d, amount: a, depositAcct: bank }, al));
    for (const g of gifts) DB.salesReceipts.push(g); _ledger = null;
    const st = donorStats(2026), b = balancesMap('2026-01-01', '2026-12-31'), b25 = balancesMap('2025-01-01', '2025-12-31');
    return { t, num: gifts.map(g => g.number.slice(0, 3)), restr: b[sysAcct('don_restr').id], free: b[sysAcct('don_free').id], restr25: b25[sysAcct('don_restr').id],
      k1: campaignStats(DB.campaigns[0]), d1: [st.d1.cy, st.d1.py, st.d1.n], d2: [st.d2.cy, st.d2.py], anon: st._anon.cy, html: donReceiptHTML(gifts[1]).includes('lima juta rupiah') };
  })()`);
  assert.deepEqual(r.t, ['nol', 'sebelas', 'lima belas', 'seratus', 'seratus lima belas', 'seribu', 'seribu lima ratus', 'dua puluh satu ribu', 'seratus dua puluh lima ribu', 'satu juta', 'dua juta tiga ratus lima puluh ribu', 'satu miliar satu']);
  assert.deepEqual(r.num, ['SR-', 'SR-', 'SR-', 'SR-']);
  assert.equal(r.restr, 2000000); assert.equal(r.free, 50000); assert.equal(r.restr25, 6000000);
  assert.deepEqual(r.k1, { raised: 8000000, n: 3, donors: 2 });
  assert.deepEqual(r.d1, [2000000, 1000000, 2]); assert.deepEqual(r.d2, [0, 5000000]); assert.equal(r.anon, 50000);
  assert.ok(r.html);
});
