'use strict';
/* Uji Batch CF: gym & bioskop/rekreasi */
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
    apply(indAcctOps('gym')); apply(indAcctOps('hiburan')); DB.company.taxRate = 11; 0`, c);
  return code => JSON.parse(JSON.stringify(vm.runInContext(code, c)) ?? 'null');
}

test('Gym: kontrak dibayar di muka + PBJT, cuti menggeser masa aktif, check-in, pengakuan bulanan, paket PT per sesi & hangus, komisi; bioskop: rekap harian termasuk PBJT, kapasitas, okupansi, bagi hasil film per minggu', () => {
  const run = ctx();
  const r = run(`(() => { const C = DB.customers, V = DB.vendors;
  const m0 = apply(gyJoinOps({ customerId: C[0].id, plan: 'Gold', months: 3, start: '2026-09-10', fee: 3e6, joinFee: 3e5 }, { date: '2026-09-10' }));
  const inv0 = m0[0].data, id0 = m0[1].data.id;
  const eDup = err(() => gyJoinOps({ customerId: C[0].id, plan: 'Gold', months: 1, start: '2026-10-01', fee: 1 }, { date: '2026-10-01' }));
  apply(gyFreezeOps(byId('gyMembers', id0), { from: '2026-10', n: 1 }));
  const M0 = gyMonths(byId('gyMembers', id0)), end0 = gyEnd(byId('gyMembers', id0));
  const eFz = err(() => gyFreezeOps(byId('gyMembers', id0), { from: '2026-11', n: 3 }));
  apply(gyRecognizeOps('2026-09', { date: '2026-09-30' }));
  const eFzRec = err(() => gyFreezeOps(byId('gyMembers', id0), { from: '2026-09', n: 1 }));
  const id1 = apply(gyJoinOps({ customerId: C[1].id, plan: 'Basic', months: 1, start: '2026-10-01', fee: 5e5 }, { date: '2026-10-01' }))[1].data.id;
  apply(gyRecognizeOps('2026-10', { date: '2026-10-31' }));
  const eRec = err(() => gyRecognizeOps('2026-10', { date: '2026-10-31' }));
  const ci = d => err(() => apply(gyCheckinOps(byId('gyMembers', id0), d)));
  const cks = [ci('2026-10-15'), ci('2026-11-03'), ci('2026-11-03'), ci('2027-01-05')];
  apply(gyRecognizeOps('2026-11', { date: '2026-11-30' })); apply(gyRecognizeOps('2026-12', { date: '2026-12-31' }));
  const pt = apply(gyPtSellOps(byId('gyMembers', id0), { date: '2026-11-01', sessions: 3, price: 9e5, trainerId: V[0].id, commPerSession: 5e4 }))[1].data.pts[0];
  apply(gyPtUseOps(byId('gyMembers', id0), pt.id, { date: '2026-11-05' })); apply(gyPtUseOps(byId('gyMembers', id0), pt.id, { date: '2026-11-12' }));
  const owed = gyCommOwed(V[0].id); apply(gyCommPayOps(V[0].id, { date: '2026-11-30', amount: 6e4, bank: cash }));
  const eComm = err(() => gyCommPayOps(V[0].id, { date: '2026-11-30', amount: 5e4, bank: cash }));
  apply(gyPtExpireOps('2027-02-01', { date: '2027-02-01' }));
  const eExp = err(() => gyPtUseOps(byId('gyMembers', id0), pt.id, { date: '2027-02-02' }));
  const st = gyStats('2026-11');
  /* Bioskop */
  const f1 = apply(hbTitleOps({ name: 'Layar Senja', kind: 'film', vendorId: V[1].id, shares: '50,45,40', release: '2026-12-01' }))[0].data;
  const eTitle = err(() => hbTitleOps({ name: 'X', kind: 'film', shares: '' }));
  const r1 = apply(hbTitleOps({ name: 'Bianglala', kind: 'ride' }))[0].data;
  const s1 = apply(hbShowOps({ titleId: f1.id, date: '2026-12-01', time: '19:00', studio: 'Studio 1', capacity: 100, price: 55000 }))[0].data;
  const s2 = apply(hbShowOps({ titleId: f1.id, date: '2026-12-09', time: '19:00', studio: 'Studio 1', capacity: 100, price: 55000 }))[0].data;
  const s3 = apply(hbShowOps({ titleId: r1.id, date: '2026-12-01', time: '10:00', studio: 'Area A', capacity: 50, price: 22000 }))[0].data;
  const eSlot = err(() => hbShowOps({ titleId: f1.id, date: '2026-12-01', time: '19:00', studio: 'Studio 1', capacity: 10, price: 1 }));
  const j1 = apply(hbSalesOps({ date: '2026-12-01', bank: cash, fnb: 1.1e6, rows: [{ showId: s1.id, sold: 80, comp: 5 }, { showId: s3.id, sold: 40 }] }))[0].data;
  const eCap = err(() => hbSalesOps({ date: '2026-12-09', bank: cash, rows: [{ showId: s2.id, sold: 101 }] }));
  const eAgain = err(() => hbSalesOps({ date: '2026-12-09', bank: cash, rows: [{ showId: s1.id, sold: 1 }] }));
  apply(hbSalesOps({ date: '2026-12-09', bank: cash, rows: [{ showId: s2.id, sold: 60 }] }));
  const bill = apply(hbFilmSettleOps(V[1].id, { from: '2026-12-01', to: '2026-12-31', date: '2026-12-31' }))[0].data;
  const eSet = err(() => hbFilmSettleOps(V[1].id, { from: '2026-12-01', to: '2026-12-31', date: '2026-12-31' }));
  const K = hbStats('2026-12-01', '2026-12-31');
  const pb = bal('pbjt'); apply(lfPbjtPayOps({ date: '2027-01-10', amount: pb, bank: cash }));
  return { inv0: [salesTotals(inv0).tax, salesTotals(inv0).total], eDup, M0, end0, eFz, eFzRec, eRec, cks, owed, eComm, eExp, st, eTitle, eSlot, j1: j1.lines.map(l => [l.debit, l.credit]), eCap, eAgain, bill: bill.lines.map(l => l.rate), eSet, K: [K.shows, K.sold, K.occ, K.gross, K.by.map(b => b.occ)], pb,
    bals: ['gy_unearned', 'gy_pt_unearned', 'gy_rev', 'gy_pt_rev', 'gy_join', 'gy_comm', 'gy_comm_pay', 'hb_ticket', 'hb_fnb', 'hb_film', 'pbjt'].map(bal), tb: tb() }; })()`);
  assert.deepEqual(r.inv0, [330000, 3630000]); assert.match(r.eDup, /kontrak aktif/);
  assert.deepEqual(r.M0, ['2026-09', '2026-11', '2026-12']); assert.equal(r.end0, '2026-12-31');
  assert.match(r.eFz, /maksimal 3 bulan/); assert.match(r.eFzRec, /sudah diakui/); assert.match(r.eRec, /Tidak ada iuran/);
  assert.match(r.cks[0], /cuti/); assert.equal(r.cks[1], ''); assert.match(r.cks[2], /Sudah check-in/); assert.match(r.cks[3], /tidak aktif/);
  assert.equal(r.owed, 100000); assert.match(r.eComm, /hanya/); assert.match(r.eExp, /kedaluwarsa/);
  assert.deepEqual([r.st.active, r.st.visits], [1, 1]);
  assert.match(r.eTitle, /distributor/); assert.match(r.eSlot, /sudah terjadwal/);
  assert.deepEqual(r.j1, [[6380000, 0], [0, 4800000], [0, 1000000], [0, 580000]]);
  assert.match(r.eCap, /kapasitas 100/); assert.match(r.eAgain, /sudah direkap/);
  assert.deepEqual(r.bill, [3350000]); assert.match(r.eSet, /Tidak ada pertunjukan/);
  assert.deepEqual(r.K, [3, 180, 74, 8580000, [72.5, 80]]);
  assert.equal(r.pb, 470000 + 580000 + 300000);
  assert.deepEqual(r.bals, [0, 0, 3500000, 900000, 300000, 100000, 40000, 7800000, 1000000, 3350000, 0]);
  assert.equal(r.tb, 0);
});
