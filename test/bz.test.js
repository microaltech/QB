'use strict';
/* Uji Batch BZ: migas KKKS & IPP listrik */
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
    apply(indAcctOps('migas')); apply(indAcctOps('ipp')); 0`, c);
  return code => JSON.parse(JSON.stringify(vm.runInContext(code, c)) ?? 'null');
}

test('Migas PSC cost recovery: FTP, cost recovery & unrecovered, DMO, pajak, overlift/underlift; gross split; IPP: tagihan PPA, take-or-pay, penyusutan & akresi', () => {
  const run = ctx();
  const r = run(`(() => { const C = DB.customers;
  const eBad = err(() => ogBlockOps({ name: 'X', regime: 'cr', ctrAfterTax: 15, taxPct: 100 }));
  const b = apply(ogBlockOps({ name: 'Blok Mahakam Timur', regime: 'cr', ftpPct: 20, ctrAfterTax: 15, taxPct: 40.5, dmoPct: 25, dmoFeePct: 25, openUnrec: 1e9 }))[0].data;
  const s = 15 / (1 - 0.405);
  const p1 = apply(ogPeriodOps(byId('ogBlocks', b.id), { month: '2026-10', date: '2026-10-31', lifting: 10000, price: 80, kurs: 16000, cost: 5e9, lifted: 6000, customerId: C[0].id }));
  const P1 = ogLast(byId('ogBlocks', b.id)), over1 = bal('og_over'), rev1 = bal('og_rev'), tax1 = bal('og_tax');
  const eSeq = err(() => ogPeriodOps(byId('ogBlocks', b.id), { month: '2026-10', date: '2026-11-30', lifting: 1, price: 1, kurs: 1 }));
  const eLift = err(() => ogPeriodOps(byId('ogBlocks', b.id), { month: '2026-11', date: '2026-11-30', lifting: 100, price: 80, kurs: 16000, lifted: 200, customerId: C[0].id }));
  apply(ogPeriodOps(byId('ogBlocks', b.id), { month: '2026-11', date: '2026-11-30', lifting: 2000, price: 80, kurs: 16000, cost: 8e9, lifted: 0 }));
  const P2 = ogLast(byId('ogBlocks', b.id)), over2 = bal('og_over'), under2 = bal('og_under');
  const eTax = err(() => ogTaxPayOps({ date: '2026-12-10', amount: 1e12, bank: cash }));
  apply(ogTaxPayOps({ date: '2026-12-10', amount: 100000000, bank: cash }));
  const g = apply(ogBlockOps({ name: 'Blok GS', regime: 'gs', splitPct: 52, taxPct: 40, dmoPct: 25, dmoFeePct: 100 }))[0].data;
  const G1 = ogCalc(byId('ogBlocks', g.id), { lifting: 1000, price: 70, kurs: 16000, cost: 5e8 }), G2 = ogCalc(byId('ogBlocks', g.id), { lifting: 100, price: 70, kurs: 16000, cost: 5e9 });
  /* IPP */
  const ePlant = err(() => ippPlantOps({ name: 'X', customerId: C[1].id, codDate: '2027-01-01', capMW: 0, years: 20 }, {}));
  const lt = DB.accounts.find(a => a.type === 'ltl' && !a.sys);
  const pl = apply(ippPlantOps({ name: 'PLTP Gunung Salak 3', tech: 'PLTP', customerId: C[1].id, codDate: '2027-01-01', capMW: 50, years: 20, afPct: 80, topPct: 70, A: 150000, B: 20000, E: 900, C: 0, cost: 1.2e12, decomEst: 50e9, decomRate: 8 }, { creditAcct: lt.id })).find(o => o.coll === 'ippPlants').data;
  const pv = Math.round(50e9 / Math.pow(1.08, 20));
  const i1 = apply(ippBillOps(byId('ippPlants', pl.id), { month: '2027-01', date: '2027-01-31', avail: 90, kwh: 20e6, taxRate: 11 }))[0].data;
  const i2 = apply(ippBillOps(byId('ippPlants', pl.id), { month: '2027-02', date: '2027-02-28', avail: 60, kwh: 18e6, taxRate: 11 }))[0].data;
  const eDup = err(() => ippBillOps(byId('ippPlants', pl.id), { month: '2027-02', date: '2027-02-28', avail: 60, kwh: 1 }));
  const eMax = err(() => ippBillOps(byId('ippPlants', pl.id), { month: '2027-03', date: '2027-03-31', avail: 60, kwh: 30e6 }));
  const ePre = err(() => ippBillOps(byId('ippPlants', pl.id), { month: '2026-12', date: '2026-12-31', avail: 60, kwh: 1 }));
  apply(ippMonthOps(byId('ippPlants', pl.id), { month: '2027-01' })); apply(ippMonthOps(byId('ippPlants', pl.id), { month: '2027-02' }));
  const eM = err(() => ippMonthOps(byId('ippPlants', pl.id), { month: '2027-02' })), S = ippSummary(byId('ippPlants', pl.id)), M = byId('ippPlants', pl.id).months;
  return { eBad, s, P1, over1, rev1, tax1, eSeq, eLift, P2, over2, under2, eTax, taxLeft: bal('og_tax'), G1, G2, ePlant, pv, plv: pl.decomPV, plant: bal('ipp_plant'),
    i1: { t: salesTotals(i1), lines: i1.lines.map(l => [l.incAcct === sysAcct('ipp_deemed').id ? 'deemed' : l.incAcct === sysAcct('ipp_cap').id ? 'cap' : 'en', round2(l.qty * l.rate)]) }, i2: { t: salesTotals(i2), n: i2.lines.length }, eDup, eMax, ePre, M, eM, S, cap: bal('ipp_cap'), deemed: bal('ipp_deemed'), decom: bal('ipp_decom'), accdep: bal('ipp_accdep'), tb: tb() }; })()`);
  assert.match(r.eBad, /tidak wajar/);
  /* Periode 1: G 12,8 M; FTP 2,56 M; cost recovery = unrecovered 1 M + biaya 5 M (di bawah batas 10,24 M) */
  const s = r.s / 100, G = 12.8e9, ftp = 2.56e9, cr = 6e9, ets = G - ftp - cr, share = s * (ftp + ets), dmoNet = G * s * 0.25 * 0.75, ent = cr + share - dmoNet;
  assert.equal(r.P1.G, G); assert.equal(r.P1.ftp, ftp); assert.equal(r.P1.cr, cr); assert.equal(r.P1.ets, ets); assert.equal(r.P1.unrec, 0);
  assert.ok(Math.abs(r.P1.share - share) < 0.02); assert.ok(Math.abs(r.P1.dmoNet - dmoNet) < 0.02); assert.ok(Math.abs(r.P1.ent - ent) < 0.05);
  assert.ok(Math.abs(r.P1.gov + r.P1.share + r.P1.cr - G) < 0.05, 'bagian negara + kontraktor + CR = G');
  assert.equal(r.P1.tax, Math.round((share - dmoNet) * 0.405)); assert.equal(r.tax1, r.P1.tax);
  /* lifting 6.000 bbl ditagih 7,68 M > entitlement → overlift; pendapatan = entitlement */
  assert.equal(r.P1.billed, 7.68e9); assert.ok(Math.abs(r.over1 - (7.68e9 - r.P1.ent)) < 0.02); assert.ok(Math.abs(r.rev1 - r.P1.ent) < 0.02);
  assert.match(r.eSeq, /sudah lewat/); assert.match(r.eLift, /tidak boleh melebihi/);
  /* Periode 2: CR dibatasi G − FTP, sisa biaya menjadi unrecovered */
  assert.equal(r.P2.cr, 2.56e9 - 512e6); assert.equal(r.P2.ets, 0); assert.equal(r.P2.unrec, 8e9 - 2.048e9);
  assert.equal(r.over2, 0); assert.ok(Math.abs(r.under2 - (r.P2.ent - r.over1)) < 0.05, 'overlift dipakai dulu, sisanya underlift'); assert.ok(Math.abs(-r.P2.pos - r.under2) < 0.02);
  assert.match(r.eTax, /hanya/); assert.equal(r.taxLeft, r.P1.tax + r.P2.tax - 100000000);
  /* Gross split: bagian 52% dikurangi DMO neto (fee 100% → 0); biaya dikurangkan untuk pajak, rugi dibawa */
  assert.equal(r.G1.share, 1.12e9 * 0.52); assert.equal(r.G1.dmoNet, 0); assert.equal(r.G1.ent, 582400000); assert.equal(r.G1.taxable, 82400000); assert.equal(r.G1.tax, 32960000); assert.equal(r.G1.cr, 0);
  assert.equal(r.G2.taxable, 0); assert.equal(r.G2.tax, 0); assert.equal(r.G2.unrec, 5e9 - 58240000);
  /* IPP */
  assert.match(r.ePlant, /kapasitas/); assert.equal(r.plv, r.pv); assert.equal(r.plant, 1.2e12 + r.pv);
  assert.deepEqual(r.i1.lines, [['cap', 7.5e9], ['cap', 1e9], ['en', 18e9], ['deemed', 3436000 * 900]]);
  assert.equal(r.i1.t.dpp, 7.5e9 + 1e9 + 18e9 + 3092400000); assert.equal(r.i1.t.tax, Math.round((r.i1.t.dpp) * 0.11));
  assert.equal(r.i2.t.dpp, 5.625e9 + 750e6 + 18e6 * 900); assert.equal(r.i2.n, 3, 'ketersediaan 60% < AF 80% → kapasitas 75%; energi di atas minimum → tanpa deemed');
  assert.match(r.eDup, /sudah dibuat/); assert.match(r.eMax, /melebihi kemampuan/); assert.match(r.ePre, /sebelum COD/); assert.match(r.eM, /sudah dicatat/);
  const dep = Math.round((1.2e12 + r.pv) / 240), a1 = Math.round(r.pv * (Math.pow(1.08, 1 / 12) - 1)), a2 = Math.round((r.pv + a1) * (Math.pow(1.08, 1 / 12) - 1));
  assert.deepEqual(r.M.map(m => [m.dep, m.accr]), [[dep, a1], [dep, a2]]);
  assert.equal(r.decom, r.pv + a1 + a2); assert.equal(r.accdep, -2 * dep); assert.equal(r.S.nbv, 1.2e12 + r.pv - 2 * dep); assert.equal(r.S.left, 238); assert.equal(r.S.av, 75);
  assert.equal(r.deemed, 3092400000); assert.equal(r.tb, 0);
});
