'use strict';
/* Uji Batch CU: bimbel & daycare */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { makeContext } = require('../server/reportvm');

function ctx() {
  const c = makeContext();
  vm.runInContext(`DB = normalizeDB(buildDemoData()); ensureSysAccounts(DB); for (const k of ALL_COLLECTIONS) if (!['accounts', 'warehouses', 'customers', 'vendors'].includes(k)) DB[k] = [];
    var cash = DB.accounts.find(a => a.type === 'bank').id;
    var apply = ops => { for (const o of ops) { const L = DB[o.coll]; if (o.delete) { const j = L.findIndex(x => x.id === o.id); if (j >= 0) L.splice(j, 1); continue; } const i = L.findIndex(x => x.id === o.data.id); if (i >= 0) L[i] = o.data; else L.push(o.data); } _ledger = null; _stock = null; return ops; };
    var tb = () => round2(sum(ledger(), r => num(r.dr) - num(r.cr)));
    var bal = k => acctBalance(sysAcct(k).id);
    var err = f => { try { f(); return ''; } catch (e) { return e.message; } };
    apply(indAcctOps('bim')); apply(indAcctOps('dcr')); DB.company.taxRate = 11; 0`, c);
  return code => JSON.parse(JSON.stringify(vm.runInContext(code, c)) ?? 'null');
}

test('Bimbel: paket prabayar diakui per sesi, tidak hadir memakai sesi, kedaluwarsa, honor & PPh 21; Daycare: uang pangkal bertahap, iuran, denda terlambat & tambahan bulan lalu, keluar', () => {
  const run = ctx();
  const r = run(`(() => { const C = DB.customers, V = DB.vendors; let n = 0; const al = () => { const k = {}; return t => (t + '-' + (k[t] = (k[t] || 0) + 1)) + '-' + (++n); };
    const o = {};
    apply(bimEnrollOps({ date: '2026-10-01', customerId: C[0].id, student: 'Andi', pkg: 'reg8' }, al()));
    apply(bimEnrollOps({ date: '2026-10-01', customerId: C[1].id, student: 'Bela', pkg: 'int24' }, al()));
    o.unearned0 = bal('bim_unearned'); o.e1 = err(() => bimEnrollOps({ date: '2026-10-01', customerId: C[0].id, student: 'X', pkg: 'zz' }, al()));
    const E = nm => DB.bimEnrolls.find(e => e.student === nm);
    o.exp = [E('Andi').expires, E('Bela').expires];
    for (let i = 0; i < 7; i++) apply(bimClassOps({ date: addDays('2026-10-05', i), vendorId: V[0].id, subject: 'Matematika', hours: 1.5, attend: [E('Andi').id], noshow: i < 2 ? [E('Bela').id] : [] }, al()));
    o.mid = { andi: [E('Andi').used, E('Andi').recognized], bela: [E('Bela').used, E('Bela').recognized], rev: bal('bim_rev'), tutor: bal('bim_tutor') };
    apply(bimClassOps({ date: '2026-10-20', vendorId: V[1].id, subject: 'Fisika', hours: 2, attend: [E('Andi').id, E('Bela').id] }, al()));
    o.andiDone = [E('Andi').status, E('Andi').recognized];
    o.e2 = err(() => bimClassOps({ date: '2026-10-21', vendorId: V[1].id, subject: 'Fisika', hours: 2, attend: [E('Andi').id] }, al()));
    o.e3 = err(() => bimClassOps({ date: '2027-02-01', vendorId: V[1].id, subject: 'Fisika', hours: 2, attend: [E('Bela').id] }, al()));
    o.e4 = err(() => bimClassOps({ date: '2026-10-21', vendorId: V[1].id, subject: 'Fisika', hours: 2, attend: [], noshow: [E('Bela').id] }, al()));
    o.e5 = err(() => bimExpireOps('2026-12-01', al()));
    apply(bimExpireOps('2027-02-01', al()));
    o.expd = { st: E('Bela').status, forf: E('Bela').forfeited, fbal: bal('bim_forfeit'), unearned: bal('bim_unearned') };
    o.owed = [bimPartyBal('bim_tutor_pay', V[0].id), bimPartyBal('bim_tutor_pay', V[1].id)];
    const c0 = acctBalance(cash); apply(bimPayOps(V[0].id, { date: '2026-10-31', bank: cash }, al()));
    o.pay = { net: round2(c0 - acctBalance(cash)), pph: acctBalance(sysAcct('pph21').id), left: bimPartyBal('bim_tutor_pay', V[0].id) };
    o.e6 = err(() => bimPayOps(V[0].id, { date: '2026-10-31', bank: cash }, al()));
    o.bs = bimStats('2026-10');
    /* Daycare */
    apply(dcrChildOps({ date: '2026-10-03', customerId: C[2].id, name: 'Caca', plan: 'full' }, al()));
    apply(dcrChildOps({ date: '2026-11-10', customerId: C[3].id, name: 'Dodi', plan: 'half', joinFee: 2400000 }, al()));
    const K = nm => DB.dcrKids.find(k => k.name === nm);
    apply(dcrLogOps({ date: '2026-10-20', kidId: K('Caca').id, kind: 'late', minutes: 40 }));
    apply(dcrLogOps({ date: '2026-10-21', kidId: K('Caca').id, kind: 'late', minutes: 10 }));
    apply(dcrLogOps({ date: '2026-10-22', kidId: K('Caca').id, kind: 'makan', qty: 15 }));
    o.e7 = err(() => dcrLogOps({ date: '2026-10-22', kidId: K('Caca').id, kind: 'mainan', qty: 1 }));
    o.e8 = err(() => dcrLogOps({ date: '2026-10-22', kidId: K('Caca').id, kind: 'late', minutes: 0 }));
    apply(dcrBillOps('2026-10', al()));
    const i10 = DB.invoices.filter(i => i.dcrMonth === '2026-10');
    apply(dcrBillOps('2026-11', al()));
    const i11 = DB.invoices.filter(i => i.dcrMonth === '2026-11');
    o.bill = { oct: i10.map(i => salesTotals(i).total), nov: i11.map(i => [salesTotals(i).total, i.lines.length]), joinRec: bal('dcr_join'), unearned: bal('dcr_unearned'), extra: bal('dcr_extra'), fee: bal('dcr_fee') };
    o.e9 = err(() => dcrBillOps('2026-11', al()));
    apply(dcrLogOps({ date: '2026-11-25', kidId: K('Dodi').id, kind: 'popok', qty: 4 })); apply(dcrLogOps({ date: '2026-11-26', kidId: K('Dodi').id, kind: 'late', minutes: 20 }));
    apply(dcrLeaveOps(K('Dodi'), { date: '2026-11-30' }, al()));
    o.final = DB.invoices.filter(i => i.memo === 'Tagihan akhir daycare Dodi').map(i => salesTotals(i).total);
    o.leave = { st: K('Dodi').status, joinRec: bal('dcr_join'), unearned: bal('dcr_unearned') };
    o.e10 = err(() => dcrLeaveOps(K('Dodi'), { date: '2026-11-30' }, al()));
    o.ds = dcrStats('2026-10');
    o.tb = tb(); return o; })()`);
  assert.equal(r.unearned0, 2960000); assert.equal(r.e1, 'Pilih paket kursus'); assert.deepEqual(r.exp, ['2026-11-30', '2027-01-29']);
  assert.deepEqual(r.mid, { andi: [7, 700000], bela: [2, 180000], rev: 880000, tutor: 787500 });
  assert.deepEqual(r.andiDone, ['done', 800000]); assert.match(r.e2, /tidak aktif/); assert.match(r.e3, /kedaluwarsa 29\/01\/2027/); assert.equal(r.e4, 'Pilih minimal satu siswa hadir'); assert.equal(r.e5, 'Tidak ada paket kedaluwarsa');
  assert.deepEqual(r.expd, { st: 'expired', forf: 1890000, fbal: 1890000, unearned: 0 });
  assert.deepEqual(r.owed, [787500, 150000]); assert.deepEqual(r.pay, { net: 767813, pph: 19687, left: 0 }); assert.equal(r.e6, 'Tidak ada honor terutang');
  assert.deepEqual(r.bs, { active: 0, unearned: 0, classes: 8, rec: 1070000, honor: 937500, attendPct: 81.82, owed: 150000 });
  assert.equal(r.e7, 'Pilih jenis biaya'); assert.equal(r.e8, 'Isi menit keterlambatan');
  assert.deepEqual(r.bill, { oct: [3500000], nov: [[4125000, 3], [2000000, 1]], joinRec: 1200000, unearned: 7200000, extra: 625000, fee: 9000000 });
  assert.match(r.e9, /sudah diterbitkan/); assert.deepEqual(r.final, [70000]); assert.deepEqual(r.leave, { st: 'left', joinRec: 3400000, unearned: 5000000 }); assert.equal(r.e10, 'Anak sudah keluar');
  assert.deepEqual(r.ds, { active: 1, byPlan: { full: 1, half: 0 }, unearned: 5000000, lateCount: 1, pending: 0 });
  assert.equal(r.tb, 0);
});
