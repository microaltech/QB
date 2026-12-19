'use strict';
/* Uji Batch CD: ISP & perguruan tinggi */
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
    apply(indAcctOps('isp')); apply(indAcctOps('kampus')); DB.company.taxRate = 11; 0`, c);
  return code => JSON.parse(JSON.stringify(vm.runInContext(code, c)) ?? 'null');
}

test('ISP: instalasi, tagihan prorata, isolir & churn, BHP/USO; kampus: UKT dengan beasiswa/sponsor/cicilan/cuti, pengakuan bulanan, hibah penelitian dengan overhead', () => {
  const run = ctx();
  const r = run(`(() => { const C = DB.customers;
  const payInv = (inv, date) => apply([{ coll: 'payments', data: { id: uid(), number: 'P' + uid(), date, customerId: inv.customerId, amount: invoiceBalance(inv), depositAcct: cash, currency: HOME_CUR, fxRate: 1, applied: [{ docId: inv.id, amount: invoiceBalance(inv) }] } }]);
  const s1 = apply(ispSubOps({ customerId: C[0].id, plan: 'Home 50 Mbps', fee: 300000, install: 500000, address: 'Jl. Melati 1' }, { date: '2026-11-16' })).find(o => o.coll === 'ispSubs').data;
  const s2 = apply(ispSubOps({ customerId: C[1].id, plan: 'Home 20 Mbps', fee: 200000, address: 'Jl. Mawar 2' }, { date: '2026-11-01' }))[0].data;
  const eDup = err(() => ispSubOps({ customerId: C[0].id, plan: 'X', fee: 1, address: 'Jl. Melati 1' }, { date: '2026-11-16' }));
  const nov = apply(ispBillOps('2026-11', { date: '2026-11-30' })).filter(o => o.coll === 'invoices').map(o => o.data);
  const eBill = err(() => ispBillOps('2026-11', { date: '2026-11-30' }));
  const dec = apply(ispBillOps('2026-12', { date: '2026-12-01' })).filter(o => o.coll === 'invoices').map(o => o.data);
  payInv(nov.find(i => i.ispSubId === s2.id), '2026-12-05'); payInv(dec.find(i => i.ispSubId === s2.id), '2026-12-10');
  const toIso = ispToIsolate('2026-12-31').map(s => s.number);
  apply(ispStatusOps(byId('ispSubs', s1.id), 'isolated', { date: '2026-12-31' }));
  const eReact = err(() => ispStatusOps(byId('ispSubs', s1.id), 'active', { date: '2026-12-31' }));
  const jan = apply(ispBillOps('2027-01', { date: '2027-01-01' })).filter(o => o.coll === 'invoices').length;
  apply(ispStatusOps(byId('ispSubs', s2.id), 'ended', { date: '2027-01-15' }));
  apply([{ coll: 'journals', data: { id: 'IC1', number: 'JIC', date: '2026-11-20', memo: 'Interkoneksi', lines: [{ acct: sysAcct('isp_ic').id, debit: 100000, credit: 0 }, { acct: cash, debit: 0, credit: 100000 }] } }]);
  const bhp = ispBhpCalc('2026-11'); apply(ispBhpOps('2026-11', { date: '2026-11-30' }));
  const eBhp = err(() => ispBhpOps('2026-11', { date: '2026-11-30' }));
  apply(ispBhpPayOps({ date: '2026-12-10', amount: 13125, bank: cash }));
  const K = ispKpi('2027-01');
  /* Kampus */
  const add = d => apply(ukStudentOps(d)).find(o => o.coll === 'ukStudents').data;
  const nc = DB.customers.length;
  const a1 = add({ nim: '2026001', name: 'Ayu', prodi: 'Akuntansi', ukt: 6e6 }), a2 = add({ nim: '2026002', name: 'Bima', prodi: 'Hukum', ukt: 8e6, schPct: 50, sponsorId: C[5].id, installments: 2 });
  const a3 = add({ nim: '2026003', name: 'Cici', prodi: 'Akuntansi', ukt: 5e6, schPct: 100 }), a4 = add({ nim: '2026004', name: 'Dedi', prodi: 'Hukum', ukt: 5e6 });
  apply([{ coll: 'ukStudents', data: { ...byId('ukStudents', a4.id), status: 'leave' } }]);
  const newCust = DB.customers.length - nc, eNim = err(() => ukStudentOps({ nim: '2026001', name: 'X', prodi: 'Y', ukt: 1 }));
  const so = apply(ukSemesterOps({ code: '2026/2027-Ganjil', start: '2026-09-01', end: '2027-02-28' }, { date: '2026-09-01' })), invs = so.filter(o => o.coll === 'invoices').map(o => o.data), sem = so.find(o => o.coll === 'ukSemesters').data;
  const eSem = err(() => ukSemesterOps({ code: '2026/2027-Ganjil', start: '2026-09-01', end: '2027-02-28' }, { date: '2026-09-01' }));
  apply(ukRecognizeOps('2026-09', { date: '2026-09-30' })); apply(ukRecognizeOps('2026-10', { date: '2026-10-31' }));
  const eRec = err(() => ukRecognizeOps('2026-10', { date: '2026-10-31' }));
  const g = apply(ukGrantOps({ title: 'Model prediksi panen', funderId: C[6 % C.length].id, amount: 100e6, overheadPct: 10, start: '2026-09-01' }))[0].data;
  apply(ukGrantMoveOps(byId('ukGrants', g.id), { date: '2026-09-10', kind: 'in', amount: 60e6, bank: cash }));
  const eIn = err(() => ukGrantMoveOps(byId('ukGrants', g.id), { date: '2026-09-11', kind: 'in', amount: 50e6, bank: cash }));
  apply(ukGrantMoveOps(byId('ukGrants', g.id), { date: '2026-10-01', kind: 'spend', amount: 40e6, bank: cash, desc: 'Survei lapangan' }));
  const eSp = err(() => ukGrantMoveOps(byId('ukGrants', g.id), { date: '2026-10-02', kind: 'spend', amount: 15e6, bank: cash }));
  apply(ukGrantMoveOps(byId('ukGrants', g.id), { date: '2026-10-03', kind: 'spend', amount: 14e6, bank: cash }));
  return { eDup, nov: nov.map(i => [i.lines[0].rate, salesTotals(i).total]), eBill, dec: dec.length, toIso, eReact, jan, bhp, eBhp, K, newCust, eNim, invs: invs.map(i => [partyName('customers', i.customerId).split(' ')[0], i.lines[0].rate, i.dueDate]), billed: sem.billed, eSem, eRec,
    eIn, eSp, gbal: ukGrantBal(byId('ukGrants', g.id)), end: ['isp_rev', 'isp_install', 'isp_bhp', 'isp_bhp_pay', 'uk_unearned', 'uk_rev', 'uk_grant', 'uk_grant_inc', 'uk_overhead', 'uk_research'].map(k => bal(k)), tb: tb() }; })()`);
  assert.match(r.eDup, /sudah berlangganan/);
  assert.deepEqual(r.nov, [[150000, 166500], [200000, 222000]], 'prorata 15/30 hari'); assert.match(r.eBill, /sudah ditagih/); assert.equal(r.dec, 2);
  assert.deepEqual(r.toIso, ['ISP-00001']); assert.match(r.eReact, /tunggakan/); assert.equal(r.jan, 1, 'pelanggan diisolir tidak ditagih');
  assert.deepEqual(r.bhp, { gross: 850000, ic: 100000, base: 750000, bhp: 3750, uso: 9375 }); assert.match(r.eBhp, /sudah dicatat/);
  assert.deepEqual([r.K.active, r.K.isolated, r.K.churn, r.K.ended], [0, 1, 50, 1]);
  assert.equal(r.newCust, 4); assert.match(r.eNim, /sudah terdaftar/);
  assert.deepEqual(r.invs.map(x => x.slice(1)), [[6e6, '2026-09-01'], [2e6, '2026-09-01'], [2e6, '2026-10-01'], [4e6, '2026-09-01'], [500000, '2026-09-01']]);
  assert.equal(r.billed, 14.5e6); assert.match(r.eSem, /sudah ditagih/); assert.match(r.eRec, /Tidak ada/);
  assert.match(r.eIn, /melebihi nilai hibah/); assert.match(r.eSp, /Sisa dana hibah hanya/); assert.equal(r.gbal, 600000);
  assert.deepEqual(r.end, [150000 + 200000 + 500000 + 200000, 500000, 13125, 0, 14.5e6 - 2 * 2416667, 2 * 2416667, 600000, 54e6, 5.4e6, 54e6]);
  assert.equal(r.tb, 0);
});
