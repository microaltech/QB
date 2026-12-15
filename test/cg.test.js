'use strict';
/* Uji Batch CG: PO bus & perikanan tangkap */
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
    apply(indAcctOps('bus')); apply(indAcctOps('perikanan')); DB.company.taxRate = 11; 0`, c);
  return code => JSON.parse(JSON.stringify(vm.runInContext(code, c)) ?? 'null');
}

test('PO bus: uang jalan, tiket loket/agen dibatasi kursi, penutupan dengan komisi/premi/selisih uang jalan, setoran agen, load factor; perikanan: perbekalan, lelang TPI + retribusi, bagi hasil bersih ABK per bobot, trip rugi', () => {
  const run = ctx();
  const r = run(`(() => { const C = DB.customers, V = DB.vendors;
  const rt = apply(buRouteOps({ code: 'JKT-SMG', from: 'Jakarta', to: 'Semarang', km: 450, fare: 250000, agentPct: 10 }))[0].data;
  const eRt = err(() => buRouteOps({ code: 'JKT-SMG', from: 'a', to: 'b', fare: 1 }));
  const t1 = apply(buTripOps({ routeId: rt.id, date: '2026-12-01', bus: 'B 1234 XY', driver: 'Joko', seats: 40, advance: 2e6 }, { bank: cash })).find(o => o.coll === 'busTrips').data;
  const eDupBus = err(() => buTripOps({ routeId: rt.id, date: '2026-12-01', bus: 'B 1234 XY', seats: 40 }, {}));
  apply(buTicketOps(byId('busTrips', t1.id), { qty: 20 })); apply(buTicketOps(byId('busTrips', t1.id), { qty: 10, agentId: C[0].id }));
  const eSeat = err(() => buTicketOps(byId('busTrips', t1.id), { qty: 11 }));
  const c1 = apply(buCloseOps(byId('busTrips', t1.id), { date: '2026-12-02', bank: cash, costs: { fuel: 1.2e6, toll: 3e5, retrib: 5e4, meal: 1.5e5 } }));
  const eClosed = err(() => buTicketOps(byId('busTrips', t1.id), { qty: 1 }));
  const t2 = apply(buTripOps({ routeId: rt.id, date: '2026-12-03', bus: 'B 1234 XY', seats: 40, advance: 1e6 }, { bank: cash })).find(o => o.coll === 'busTrips').data;
  apply(buTicketOps(byId('busTrips', t2.id), { qty: 10 }));
  const c2 = apply(buCloseOps(byId('busTrips', t2.id), { date: '2026-12-04', bank: cash, costs: { fuel: 5e5 } }));
  const owedA = buAgentOwed(C[0].id); apply(buAgentPayOps(C[0].id, { date: '2026-12-05', amount: owedA, bank: cash }));
  const eAg = err(() => buAgentPayOps(C[0].id, { date: '2026-12-05', amount: 1, bank: cash }));
  const K = buStats('2026-12-01', '2026-12-31');
  /* Perikanan */
  const f1 = apply(fhTripOps({ vessel: 'KM Bahari', captain: 'Darto', start: '2026-11-01', crew: 'Darto:2\\nSugeng:1.5\\nAndi:1\\nBudi' }))[0].data;
  const eOpen = err(() => fhTripOps({ vessel: 'KM Bahari', start: '2026-11-02', crew: 'X' }));
  apply(fhProvOps(f1, { date: '2026-11-01', kind: 'ice', amount: 1e6, vendorId: V[0].id }));
  apply(fhProvOps(byId('fhTrips', f1.id), { date: '2026-11-01', kind: 'fuel', amount: 3e6, bank: cash }));
  apply(fhAuctionOps(byId('fhTrips', f1.id), { date: '2026-11-08', bank: cash, tpi: 'Muara Angke', rows: [{ species: 'Tongkol', kg: 500, price: 20000 }, { species: 'Cakalang', kg: 200, price: 30000 }, { species: '', kg: 1, price: 1 }] }));
  apply(fhAuctionOps(byId('fhTrips', f1.id), { date: '2026-11-09', bank: cash, rows: [{ species: 'Layang', kg: 100, price: 15000 }] }));
  apply(fhCloseOps(byId('fhTrips', f1.id), { date: '2026-11-10' }));
  const cl = byId('fhTrips', f1.id).calc;
  apply(fhCrewPayOps(byId('fhTrips', f1.id), { date: '2026-11-11', bank: cash }));
  const ePaid = err(() => fhCrewPayOps(byId('fhTrips', f1.id), { date: '2026-11-11', bank: cash }));
  const f2 = apply(fhTripOps({ vessel: 'KM Rugi', start: '2026-11-15', crew: 'Ali:1', crewPct: 40 }))[0].data;
  const eNoAuc = err(() => fhCloseOps(f2, { date: '2026-11-20' }));
  apply(fhProvOps(f2, { date: '2026-11-15', kind: 'fuel', amount: 2e6, bank: cash }));
  apply(fhAuctionOps(byId('fhTrips', f2.id), { date: '2026-11-19', bank: cash, rows: [{ species: 'Teri', kg: 100, price: 10000 }] }));
  apply(fhCloseOps(byId('fhTrips', f2.id), { date: '2026-11-20' }));
  const c2f = byId('fhTrips', f2.id).calc, ePay2 = err(() => fhCrewPayOps(byId('fhTrips', f2.id), { date: '2026-11-21', bank: cash }));
  return { eRt, eDupBus, eSeat, j1: c1[0].data.lines.map(l => [l.debit, l.credit]), t1: byId('busTrips', t1.id).profit, eClosed, t2: [byId('busTrips', t2.id).profit, c2[0].data.lines.filter(l => l.acct === cash).map(l => l.debit)], owedA, eAg, K: [K.trips, K.lf, K.rev, K.profit, K.byRoute[0].perKm, K.byBus.length],
    eOpen, crew: f1.crew.map(c => c.pts), cl: [cl.gross, cl.retrib, cl.prov, cl.net, cl.crewShare, cl.owner, cl.kg, cl.crew.map(c => c.amount)], ePaid, eNoAuc, c2f: [c2f.net, c2f.crewShare, f2.crewPct], ePay2,
    bals: ['bu_adv', 'bu_agent_ar', 'bu_rev', 'bu_fuel', 'bu_trip', 'bu_comm', 'fh_prov', 'fh_crew_pay', 'fh_rev', 'fh_prov_cost', 'fh_retrib', 'fh_share'].map(bal), tb: tb() }; })()`);
  assert.match(r.eRt, /sudah dipakai/); assert.match(r.eDupBus, /sudah berangkat/); assert.match(r.eSeat, /tersisa hanya 10/); assert.match(r.eClosed, /ditutup/);
  assert.deepEqual(r.j1, [[2250000, 0], [250000, 0], [0, 7500000], [1500000, 0], [950000, 0], [0, 2000000], [5000000, 0], [0, 450000]]);
  assert.equal(r.t1, 4800000); assert.deepEqual(r.t2, [1750000, [2750000]]);
  assert.equal(r.owedA, 2250000); assert.match(r.eAg, /hanya/);
  assert.deepEqual(r.K, [2, 50, 10000000, 6550000, 11111, 1]);
  assert.match(r.eOpen, /trip berjalan/); assert.deepEqual(r.crew, [2, 1.5, 1, 1]);
  assert.deepEqual(r.cl, [17500000, 437500, 4000000, 13062500, 6531250, 6531250, 800, [2375000, 1781250, 1187500, 1187500]]);
  assert.match(r.ePaid, /sudah dibayar/); assert.match(r.eNoAuc, /Belum ada hasil lelang/);
  assert.deepEqual(r.c2f, [-1025000, 0, 40]); assert.match(r.ePay2, /sudah dibayar/);
  assert.deepEqual(r.bals, [0, 0, 10000000, 2000000, 1200000, 250000, 0, 0, 18500000, 6000000, 462500, 6531250]);
  assert.equal(r.tb, 0);
});
