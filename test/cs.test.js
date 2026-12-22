'use strict';
/* Uji Batch CS: pengelola apartemen & SPKLU */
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
    apply(indAcctOps('apt')); apply(indAcctOps('evc')); DB.company.taxRate = 11; 0`, c);
  return code => JSON.parse(JSON.stringify(vm.runInContext(code, c)) ?? 'null');
}


test('Apartemen: IPL & sinking fund per m², sub-meter, denda % tunggakan, blokir & buka blokir, pemakaian sinking fund; SPKLU: rekap harian + PPN, kapasitas, PLN & susut, bagi hasil, utilisasi', () => {
  const run = ctx();
  const r = run(`(() => { const C = DB.customers, V = DB.vendors; let n = 0;
  const pay = inv => apply([{ coll: 'payments', data: { id: 'P' + (++n), number: 'PAY-' + n, date: '2026-12-16', customerId: inv.customerId, amount: invoiceBalance(inv), method: 'Tunai', depositAcct: cash, currency: HOME_CUR, fxRate: 1, applied: [{ docId: inv.id, amount: invoiceBalance(inv) }] } }]);
  const a1 = apply(aptUnitOps({ number: 'A-101', tower: 'A', sqm: 50, customerId: C[0].id }))[0].data.id, a2 = apply(aptUnitOps({ number: 'A-102', tower: 'A', sqm: 80, customerId: C[1].id }))[0].data.id;
  const eDupU = err(() => aptUnitOps({ number: 'a-101', sqm: 1, customerId: C[0].id }));
  const bill = (m, i) => apply(aptBillOps(m, { [a1]: { kwh: 100 * i, m3: 5 * i }, [a2]: { kwh: 200 * i, m3: 10 * i } }, {})).filter(o => o.coll === 'invoices').map(o => salesTotals(o.data).total);
  const payU = u => DB.invoices.filter(i => i.aptUnitId === u && invoiceBalance(i) > 0).forEach(pay);
  const b9 = bill('2026-09', 1), b10 = bill('2026-10', 2); payU(a1);
  const b11 = bill('2026-11', 3); payU(a1);
  const eDupM = err(() => bill('2026-11', 3)), eMeter = err(() => aptBillOps('2026-12', { [a1]: { kwh: 10, m3: 20 }, [a2]: { kwh: 800, m3: 40 } }, {}));
  const b12 = bill('2026-12', 4);
  const eBlockA1 = err(() => aptBlockOps(byId('aptUnits', a1), { date: '2026-12-16' }));
  apply(aptBlockOps(byId('aptUnits', a2), { date: '2026-12-16' }));
  const eOpen = err(() => aptUnblockOps(byId('aptUnits', a2), { date: '2026-12-16' })); payU(a2); apply(aptUnblockOps(byId('aptUnits', a2), { date: '2026-12-17' }));
  const eSf = err(() => aptSfUseOps({ date: '2026-12-17', vendorId: V[0].id, amount: 2e6, desc: 'Cat ulang', ref: 'RUA-01' })), eRef = err(() => aptSfUseOps({ date: '2026-12-17', vendorId: V[0].id, amount: 1e6, desc: 'Cat ulang', ref: '' }));
  apply(aptSfUseOps({ date: '2026-12-17', vendorId: V[0].id, amount: 1e6, desc: 'Cat ulang fasad', ref: 'RUA-01/2026' }));
  const A = aptStats('2026-12-17');
  /* SPKLU */
  const s1 = apply(evcSiteOps({ name: 'Rest Area KM 57', chargers: 2, kw: 50, sharePct: 10, landlordId: V[0].id }))[0].data.id, s2 = apply(evcSiteOps({ name: 'Kantor', chargers: 1, kw: 22 }))[0].data.id, S = id => byId('evcSites', id);
  const d1 = apply(evcDayOps(S(s1), { date: '2026-12-01', sessions: 20, kwh: 400, idleMin: 30, bank: cash })).pop().data;
  apply(evcDayOps(S(s1), { date: '2026-12-02', sessions: 25, kwh: 500, idleMin: '', bank: cash }));
  const eDay = err(() => evcDayOps(S(s1), { date: '2026-12-02', sessions: 1, kwh: 1, bank: cash })), eCap = err(() => evcDayOps(S(s2), { date: '2026-12-01', sessions: 10, kwh: 600, bank: cash }));
  apply(evcDayOps(S(s2), { date: '2026-12-01', sessions: 10, kwh: 200, bank: cash }));
  apply(evcPowerOps(S(s1), { month: '2026-12', vendorId: V[1].id, kwh: 1000, amount: 1500000 })); const ePln = err(() => evcPowerOps(S(s1), { month: '2026-12', vendorId: V[1].id, kwh: 1, amount: 1 }));
  const sh = apply(evcShareOps(S(s1), '2026-12'))[0].data.lines[0].rate, eSh = err(() => evcShareOps(S(s1), '2026-12')), eSh2 = err(() => evcShareOps(S(s2), '2026-12'));
  const E = evcStats('2026-12')[0];
  return { eDupU, b9, b10, b11, b12, eDupM, eMeter, eBlockA1, eOpen, eSf, eRef, A: [A.units, A.sqm, A.ar, A.sf, A.blocked, A.due, A.collPct],
    d1: [d1.rev, d1.idle, d1.tax, d1.gross], eDay, eCap, ePln, sh, eSh, eSh2, E: [E.days, E.sessions, E.kwh, E.net, E.tax, E.util, E.avgKwh, E.power.loss, E.share],
    acc: ['apt_ipl', 'apt_sf', 'apt_util', 'apt_late', 'evc_rev', 'evc_idle', 'evc_power', 'evc_share'].map(bal), tb: tb() }; })()`);
  assert.match(r.eDupU, /sudah ada/);
  assert.deepEqual([r.b9, r.b10, r.b11, r.b12], [[1130000, 1900000], [1152600, 1938000], [1130000, 1976760], [1130000, 2016295]]);
  assert.match(r.eDupM, /sudah diterbitkan/); assert.match(r.eMeter, /lebih kecil/); assert.match(r.eBlockA1, /minimal 3 tagihan \(saat ini 0\)/); assert.match(r.eOpen, /Rp.7\.831\.055/);
  assert.match(r.eSf, /Rp.1\.560\.000/); assert.match(r.eRef, /keputusan rapat/); assert.deepEqual(r.A, [2, 130, 1130000, 560000, 0, 0, 64.08]);
  assert.deepEqual(r.d1, [986400, 30000, 111804, 1128204]); assert.match(r.eDay, /sudah ada/); assert.match(r.eCap, /528 kWh/); assert.match(r.ePln, /sudah dicatat/);
  assert.equal(r.sh, 224940); assert.match(r.eSh, /sudah dicatat/); assert.match(r.eSh2, /tanpa bagi hasil/);
  assert.deepEqual(r.E, [2, 45, 900, 2249400, 247434, 18.75, 20, 10, 224940]);
  assert.deepEqual(r.acc, [7800000, 560000, 2760000, 253655, 2712600, 30000, 1500000, 224940]); assert.equal(r.tb, 0);
});
