'use strict';
/* Uji Batch BP: rumah sakit rawat inap */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { makeContext } = require('../server/reportvm');

function ctx() {
  const c = makeContext();
  vm.runInContext(`DB = normalizeDB(buildDemoData()); ensureSysAccounts(DB); for (const k of ALL_COLLECTIONS) if (!['accounts', 'warehouses', 'customers'].includes(k)) DB[k] = [];
    var A = t => DB.accounts.find(a => a.type === t).id, cash = A('bank');
    var apply = ops => { for (const o of ops) { const L = DB[o.coll]; if (o.delete) { const j = L.findIndex(x => x.id === o.id); if (j >= 0) L.splice(j, 1); continue; } const i = L.findIndex(x => x.id === o.data.id); if (i >= 0) L[i] = o.data; else L.push(o.data); } _ledger = null; return ops; };
    var tb = () => round2(sum(ledger(), r => num(r.dr) - num(r.cr)));
    var bal = k => acctBalance(sysAcct(k).id);
    apply(indAcctOps('hospital'));
    DB.company.hospital = { beds: [{ id: 'b1', ward: 'Melati', name: 'M-1', cls: 'k1' }, { id: 'b2', ward: 'Melati', name: 'M-2', cls: 'vip' }, { id: 'b3', ward: 'Mawar', name: 'W-1', cls: 'k3' }, { id: 'b4', ward: 'Mawar', name: 'W-2', cls: 'k3' }] }; 0`, c);
  return code => JSON.parse(JSON.stringify(vm.runInContext(code, c)) ?? 'null');
}

test('Rawat inap: kamar per segmen, deposit, tagihan umum, jasa medis & PPh 21, akru, indikator', () => {
  const run = ctx();
  const r = run(`(() => {
    const cu = DB.customers[0].id;
    const a = { id: 'r1', number: 'RI-1', patient: 'Ani', admitDate: '2026-03-01', bedId: 'b1', cls: 'k1', segments: [{ from: '2026-03-01', cls: 'k1', bedId: 'b1' }, { from: '2026-03-03', cls: 'vip', bedId: 'b2' }], payer: 'self', customerId: cu, charges: [
      { id: 'c1', date: '2026-03-01', kind: 'visit', desc: 'Visite', qty: 3, rate: 200000, doctor: 'dr. Budi', feePct: 80 },
      { id: 'c2', date: '2026-03-02', kind: 'procedure', desc: 'Operasi', qty: 1, rate: 10000000, doctor: 'dr. Budi', feePct: 30 },
      { id: 'c3', date: '2026-03-02', kind: 'drug', desc: 'Antibiotik', qty: 10, rate: 50000 },
      { id: 'c4', date: '2026-03-04', kind: 'lab', desc: 'Darah lengkap', qty: 1, rate: 150000 } ], deposits: [], status: 'admitted' };
    DB.admissions.push(a);
    // akru akhir Maret 2? gunakan 2026-03-02: kamar 2 hari (01–02), tagihan s.d. 02/03
    const acc = hospAccrualOps('2026-03-02'), accAmt = acc[0].data.lines[0].debit;
    apply(acc); const wip = bal('hosp_wip');
    apply(hospDepositOps(DB.admissions[0], { date: '2026-03-01', amount: 20000000 }, cash));
    const B = hospBill({ ...DB.admissions[0], dischargeDate: '2026-03-06' }, '2026-03-06');
    apply(hospBillOps({ ...DB.admissions[0], dischargeDate: '2026-03-06' }, { date: '2026-03-06', refundAcct: cash }));
    const x = DB.admissions[0], inv = DB.invoices[0];
    const fee = bal('hosp_fee_pay');
    apply(hospFeePayOps('dr. Budi', '2026-03-31', cash));
    const st = hospStats('2026-03-01', '2026-03-10');
    return { room: B.room.map(r => [r.cls, r.days, r.amount]), total: B.total, fee: B.fee, accAmt, wip, invTot: invoiceBalance(inv) + 0, inv: [inv.lines.length, round2(sum(inv.lines, l => l.qty * l.rate))], refund: x.depRefund, used: x.depUsed, dep: bal('hosp_dep'),
      feeBal: fee, pph: hospPph21(fee), feeAfter: bal('hosp_fee_pay'), pph21: bal('pph21'), paid: x.fees.length, rev: [bal('hosp_room'), bal('hosp_svc'), bal('hosp_drug')], st, tb: tb() };
  })()`);
  // k1 01–03 (2 hari × 750 rb) + vip 03–06 (3 hari × 1,5 jt)
  assert.deepEqual(r.room, [['k1', 2, 1500000], ['vip', 3, 4500000]]);
  assert.equal(r.total, 6000000 + 600000 + 10000000 + 500000 + 150000);
  assert.equal(r.fee, 480000 + 3000000);
  // akru per 02/03: kamar k1 2 hari (01 & 02) + visite + operasi + obat
  assert.equal(r.accAmt, 1500000 + 600000 + 10000000 + 500000);
  assert.equal(r.wip, 0);
  assert.deepEqual(r.inv, [6, 17250000]);
  assert.equal(r.used, 17250000);
  assert.equal(r.refund, 2750000);
  assert.equal(r.invTot, 0);
  assert.equal(r.dep, 0);
  assert.equal(r.feeBal, 3480000);
  // 50% × 3,48 jt = 1,74 jt × 5% = 87.000
  assert.equal(r.pph, 87000);
  assert.equal(r.feeAfter, 0);
  assert.equal(r.pph21, 87000);
  assert.deepEqual(r.rev, [6000000, 10750000, 500000]);
  // 4 tempat tidur × 10 hari; terisi 01–05 = 5 hari-tempat tidur; LOS 5
  assert.deepEqual([r.st.bedDays, r.st.discharges, r.st.bor, r.st.alos], [5, 1, 12.5, 5]);
  assert.equal(r.tb, 0);
});

test('Rawat inap BPJS: paket INA-CBG ke BPJS, selisih naik kelas ke pasien, deposit, jasa dokter', () => {
  const run = ctx();
  const r = run(`(() => {
    const bpjs = DB.customers[0].id, pat = DB.customers[1].id;
    const a = { id: 'r2', number: 'RI-2', patient: 'Budi', admitDate: '2026-04-01', bedId: 'b1', cls: 'k1', segments: [{ from: '2026-04-01', cls: 'k1', bedId: 'b1' }], payer: 'bpjs', entitled: 'k2', customerId: bpjs, patientCustomerId: pat,
      charges: [{ id: 'c1', date: '2026-04-01', kind: 'procedure', desc: 'Tindakan', qty: 1, rate: 2000000, doctor: 'dr. C', feePct: 25 }], deposits: [], status: 'admitted' };
    DB.admissions.push(a);
    apply(hospDepositOps(a, { date: '2026-04-01', amount: 1000000 }, cash));
    let err = ''; try { hospBillOps({ ...DB.admissions[0], dischargeDate: '2026-04-04' }, { date: '2026-04-04', cbg: 0, refundAcct: cash }); } catch (e) { err = e.message; }
    apply(hospBillOps({ ...DB.admissions[0], dischargeDate: '2026-04-04' }, { date: '2026-04-04', cbg: 5000000, cbgUpper: 5600000, refundAcct: cash }));
    const I = DB.invoices.map(i => [i.customerId === bpjs ? 'bpjs' : 'pat', round2(sum(i.lines, l => l.qty * l.rate)), invoiceBalance(i)]);
    return { err, I, dep: bal('hosp_dep'), fee: bal('hosp_fee_pay'), svc: bal('hosp_svc'), room: bal('hosp_room'), tb: tb() };
  })()`);
  assert.match(r.err, /INA-CBG/);
  // BPJS 5 jt; pasien selisih 600 rb dibayar dari deposit 1 jt (sisa 400 rb dikembalikan)
  assert.deepEqual(r.I, [['bpjs', 5000000, 5000000], ['pat', 600000, 0]]);
  assert.equal(r.dep, 0);
  assert.equal(r.fee, 500000);
  assert.deepEqual([r.svc, r.room], [5000000, 600000]);
  assert.equal(r.tb, 0);
});
