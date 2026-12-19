'use strict';
/* Uji Batch CK: penyedia air bersih & pengelola parkir */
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
    apply(indAcctOps('spam')); apply(indAcctOps('parkir')); DB.company.taxRate = 11; 0`, c);
  return code => JSON.parse(JSON.stringify(vm.runInContext(code, c)) ?? 'null');
}


test('Air bersih: sambungan, tarif blok progresif + abonemen, denda, NRW, pemutusan & sambung kembali; parkir: rekap harian PBJT, langganan, bagi hasil lahan, perputaran, setor PBJT', () => {
  const run = ctx();
  const r = run(`(() => { const C = DB.customers, V = DB.vendors;
  const tier = wtrTier(25, wtrCfg().tariff.rt.blocks).map(b => [b.from, b.to, b.qty, b.rate]);
  const c1 = apply(wtrConnectOps({ customerId: C[0].id, cls: 'rt', meterNo: 'M1', initial: 100 }, { date: '2026-08-05' })).pop().data;
  const c2 = apply(wtrConnectOps({ customerId: C[1].id, cls: 'niaga', meterNo: 'M2', fee: 0 }, { date: '2026-08-10' })).pop().data;
  const c3 = apply(wtrConnectOps({ customerId: C[2].id, cls: 'sosial', meterNo: 'M3', fee: 500000 }, { date: '2026-09-15' })).pop().data;
  const eMeter = err(() => wtrConnectOps({ customerId: C[0].id, cls: 'rt', meterNo: 'M1' }, { date: '2026-09-15' }));
  const eMiss = err(() => wtrBillOps('2026-08', { [c1.id]: 125 }, { production: 50 }));
  const aug = apply(wtrBillOps('2026-08', { [c1.id]: 125, [c2.id]: 8 }, { production: 50 })).filter(o => o.coll === 'invoices').map(o => salesTotals(o.data).total);
  const run8 = DB.wtRuns[0], eAgain = err(() => wtrBillOps('2026-08', {}, {}));
  const eLow = err(() => wtrBillOps('2026-09', { [byId('wtConns', c1.id).id]: 100, [c2.id]: 8, [c3.id]: 5 }, {}));
  const due = DB.invoices.find(i => i.wtMonth === '2026-08').dueDate;
  const pay = (inv, n) => apply([{ coll: 'payments', data: { id: 'P' + n, number: 'PAY-' + n, date: '2026-12-01', customerId: inv.customerId, amount: invoiceBalance(inv), method: 'Tunai', depositAcct: cash, currency: HOME_CUR, fxRate: 1, applied: [{ docId: inv.id, amount: invoiceBalance(inv) }] } }]);
  pay(DB.invoices.find(i => i.wtConnId === c2.id && i.wtMonth === '2026-08'), 1);
  const sep = apply(wtrBillOps('2026-09', { [c1.id]: 140, [c2.id]: 8, [c3.id]: 5 }, {})).filter(o => o.coll === 'invoices').map(o => salesTotals(o.data).total);
  const eCut = err(() => wtrCutOps(byId('wtConns', c1.id), { date: '2026-10-01' }));
  apply(wtrCutOps(byId('wtConns', c1.id), { date: '2026-10-25' }));
  const oct = apply(wtrBillOps('2026-10', { [c2.id]: 18, [c3.id]: 9 }, { production: 20 })).filter(o => o.coll === 'invoices').length;
  const eRe = err(() => wtrReconnectOps(byId('wtConns', c1.id), { date: '2026-12-01' }));
  DB.invoices.filter(i => i.wtConnId === c1.id && invoiceBalance(i) > 0).forEach((i, n) => pay(i, 10 + n));
  apply(wtrReconnectOps(byId('wtConns', c1.id), { date: '2026-12-02' }));
  const W = wtrStats('2026-12-02');
  /* Parkir */
  apply(prkLocOps({ name: 'Mall A', capacity: 100, rateCar: 5000, rateMotor: 2000, sharePct: 30, landlordId: V[0].id }));
  apply(prkLocOps({ name: 'Kantor B', capacity: 50, rateCar: 5000, rateMotor: 2000 }));
  const eLoc = err(() => prkLocOps({ name: 'X', capacity: 10, sharePct: 20 }));
  const [L1, L2] = DB.pkLocs;
  const d1 = apply(prkDayOps(L1, { date: '2026-12-01', cars: 200, motors: 300, bank: cash }))[1].data;
  apply(prkDayOps(L1, { date: '2026-12-02', cars: 150, motors: 100, gross: 1100000, bank: cash }));
  apply(prkDayOps(L2, { date: '2026-12-01', cars: 50, motors: 0, bank: cash }));
  const eDup = err(() => prkDayOps(L1, { date: '2026-12-01', cars: 1, motors: 0, bank: cash }));
  const mem = salesTotals(apply(prkMemberOps(L1, { date: '2026-12-03', customerId: C[0].id, qty: 2, rate: 300000 }))[0].data);
  const sh = apply(prkShareOps(L1, '2026-12', { date: '2026-12-31' }))[0].data;
  const eSh = err(() => prkShareOps(byId('pkLocs', L1.id), '2026-12', { date: '2026-12-31' })), eSh2 = err(() => prkShareOps(L2, '2026-12', { date: '2026-12-31' }));
  const pbjt = bal('pbjt'); apply(prkPbjtPayOps({ date: '2026-12-31', bank: cash }));
  const P = prkStats('2026-12')[0];
  return { tier, eMeter, eMiss, aug, run8: [run8.billed, run8.nrw, run8.nrwPct], eAgain, eLow, due, sep, eCut, cut: byId('wtConns', c1.id).status, oct, eRe, W: [W.active, W.cut, W.ar], wt: ['wt_rev', 'wt_abon', 'wt_conn', 'wt_late'].map(bal), eLoc, d1: [d1.gross, d1.dpp, d1.tax], eDup, mem: [mem.total, mem.tax], sh: sum(sh.lines, l => l.rate), eSh, eSh2, pbjt, pbjtAfter: bal('pbjt'), P: [P.days, P.cars, P.motors, P.turnover, P.rev], pk: ['pk_rev', 'pk_member', 'pk_share'].map(bal), tb: tb() }; })()`);
  assert.deepEqual(r.tier, [[1, 10, 10, 2500], [11, 20, 10, 4000], [21, 25, 5, 6000]]);
  assert.match(r.eMeter, /sudah terpasang/); assert.match(r.eMiss, /Isi angka meter SL-00002/); assert.match(r.eAgain, /sudah diterbitkan/); assert.match(r.eLow, /lebih kecil/); assert.match(r.eCut, /minimal 2 rekening \(saat ini 1\)/); assert.match(r.eRe, /1\.670\.000/);
  assert.deepEqual(r.aug, [105000, 65000]); assert.deepEqual(r.run8, [33, 17, 34]); assert.equal(r.due, '2026-09-20'); assert.deepEqual(r.sep, [65000, 25000, 12500]); assert.equal(r.oct, 2, 'sambungan diputus tidak ditagih');
  assert.equal(r.cut, 'active'); assert.deepEqual(r.W, [3, 0, 743500]); assert.deepEqual(r.wt, [243500, 105000, 2100000, 30000]);
  assert.match(r.eLoc, /pemilik lahan/); assert.deepEqual(r.d1, [1600000, 1454545, 145455]); assert.match(r.eDup, /sudah ada/); assert.deepEqual(r.mem, [660000, 60000]);
  assert.equal(r.sh, 916364); assert.match(r.eSh, /sudah dicatat/); assert.match(r.eSh2, /tanpa bagi hasil/); assert.equal(r.pbjt, 328182); assert.equal(r.pbjtAfter, 0);
  assert.deepEqual(r.P, [2, 350, 400, 3.75, 3054545]); assert.deepEqual(r.pk, [2681818, 600000, 916364]); assert.equal(r.tb, 0);
});
