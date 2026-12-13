'use strict';
/* Uji Batch BK: hibah pemerintah (PSAK 61), dimiliki untuk dijual (PSAK 58), properti investasi (PSAK 13) */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { makeContext } = require('../server/reportvm');

function ctx() {
  const c = makeContext();
  vm.runInContext(`DB = normalizeDB(buildDemoData()); ensureSysAccounts(DB); for (const k of ALL_COLLECTIONS) if (k !== 'accounts' && k !== 'warehouses' && k !== 'classes') DB[k] = [];
    var A = t => DB.accounts.find(a => a.type === t).id, cash = A('bank');
    var fa = DB.accounts.filter(a => a.type === 'fa'), assetAcct = fa.find(x => !/akumulasi/i.test(x.name)).id, accumAcct = fa.find(x => /akumulasi/i.test(x.name)).id, expAcct = DB.accounts.find(x => x.type === 'expense').id;
    var mkAsset = (id, cost, life, date) => { const a = { id, name: 'Aset ' + id, acquisitionDate: date, cost, salvage: 0, lifeMonths: life, method: 'sl', assetAcct, accumAcct, expenseAcct: expAcct, openingAccum: 0, active: true }; DB.assets.push(a);
      DB.journals.push({ id: 'buy' + id, number: 'B' + id, date, lines: [{ acct: assetAcct, debit: cost, credit: 0 }, { acct: cash, debit: 0, credit: cost }] }); _ledger = null; return a; };
    var apply = ops => { for (const o of ops) { const L = DB[o.coll]; const i = L.findIndex(x => x.id === o.data.id); if (i >= 0) L[i] = o.data; else L.push(o.data); } _ledger = null; return ops; };
    var tb = () => round2(sum(ledger(), r => num(r.dr) - num(r.cr))); 0`, c);
  return code => JSON.parse(JSON.stringify(vm.runInContext(code, c)) ?? 'null');
}

test('hibah: terkait aset mengikuti penyusutan, terkait penghasilan merata, pengembalian', () => {
  const run = ctx();
  const r = run(`(() => {
    const a = mkAsset('m1', 12000000, 12, '2026-01-01');
    apply(grantOpenOps({ id: 'g1', name: 'Mesin', date: '2026-01-05', amount: 6000000, recvAcct: cash, kind: 'asset', assetId: 'm1' }));
    apply(grantRunOps(DB.grants[0], '2026-03')); const g1 = DB.grants[0];
    apply(grantOpenOps({ id: 'g2', name: 'Pelatihan', date: '2026-01-10', amount: 1200000, recvAcct: cash, kind: 'income', startMonth: '2026-02', months: 4 }));
    apply(grantRunOps(DB.grants[1], '2026-12')); const g2 = DB.grants[1];
    apply(grantRepayOps(DB.grants[0], { date: '2026-04-10', amount: 6000000, acct: cash, reason: 'syarat gagal' }));
    return { rec1: g1.recognized, thr1: g1.through, rec2: g2.recognized, st2: g2.status, thr2: g2.through, nj2: DB.journals.filter(j => j.grantId === 'g2' && j.grantMonth).length,
      def: acctBalance(sysAcct('grant_def').id), inc: acctBalance(sysAcct('grant_inc').id), st1: DB.grants[0].status, tb: tb() };
  })()`);
  assert.equal(r.rec1, 1500000); assert.equal(r.thr1, '2026-03');
  assert.equal(r.rec2, 1200000); assert.equal(r.st2, 'done'); assert.equal(r.thr2, '2026-05'); assert.equal(r.nj2, 4);
  // pengembalian penuh: 4,5 jt dari tangguhan, 1,5 jt membalik pendapatan yang sudah diakui
  assert.equal(r.def, 0); assert.equal(r.inc, 1200000); assert.equal(r.st1, 'repaid'); assert.equal(r.tb, 0);
});

test('PSAK 58: klasifikasi, penyusutan berhenti, ukur ulang, jual & batal', () => {
  const run = ctx();
  const r = run(`(() => {
    const a = mkAsset('b1', 24000000, 24, '2026-01-01');
    apply(hfsClassifyOps(a, { date: '2026-06-15', fvlcs: 10000000 }));
    const x = byId('assets', 'b1'), dep6 = assetStatus(x).postedTotal, sched = assetSchedule(x).map(s => s.month).pop();
    apply(depreciationOps('2026-10')); const dep10 = assetStatus(byId('assets', 'b1')).postedTotal;
    apply(hfsRemeasureOps(byId('assets', 'b1'), { date: '2026-08-31', fvlcs: 13500000 })); const y = byId('assets', 'b1');
    const hfsBal = acctBalance(sysAcct('hfs').id);
    apply(hfsSellOps(y, { date: '2026-09-30', proceeds: 13000000, acct: cash })); const z = byId('assets', 'b1');
    /* aset kedua: dibatalkan */
    const b = mkAsset('b2', 12000000, 12, '2026-01-01');
    apply(hfsClassifyOps(b, { date: '2026-03-10', fvlcs: 8000000 }));
    apply(hfsCancelOps(byId('assets', 'b2'), '2026-05-20')); apply(depreciationOps('2026-12'));
    const b2 = byId('assets', 'b2'), c2 = assetCarrying(b2, '2026-12-31');
    return { dep6, sched, dep10, carrying: x.hfs.carrying, loss: x.hfs.loss, lossAfter: y.hfs.loss, hfsBal, gain: z.hfs.gain, disposed: !!z.disposed, hfsEnd: acctBalance(sysAcct('hfs').id),
      b2loss: byId('assets', 'b2').impairments.length, b2car: c2.carrying, b2acc: c2.accum, tb: tb() };
  })()`);
  assert.equal(r.dep6, 6000000); assert.equal(r.sched, '2026-06'); assert.equal(r.dep10, 6000000);
  assert.equal(r.carrying, 18000000); assert.equal(r.loss, 8000000);
  // naik ke 13,5 jt: pemulihan 3,5 jt (dalam batas rugi 8 jt)
  assert.equal(r.lossAfter, 4500000); assert.equal(r.hfsBal, 13500000);
  assert.equal(r.gain, -500000); assert.equal(r.disposed, true); assert.equal(r.hfsEnd, 0);
  // aset 2: nilai tercatat 9 jt → rugi 1 jt; batal → disusutkan habis s.d. Desember
  assert.equal(r.b2loss, 1); assert.equal(r.b2car, 0); assert.equal(r.tb, 0);
});

test('properti investasi: model biaya & nilai wajar, transfer dari aset tetap, penjualan', () => {
  const run = ctx();
  const r = run(`(() => {
    apply(ipAcquireOps({ id: 'p1', name: 'Ruko', date: '2026-01-10', cost: 3000000000, land: 1800000000, lifeMonths: 240, model: 'cost' }, cash));
    apply(ipDepRunOps(DB.invProps[0], '2026-06')); const p1 = DB.invProps[0];
    apply(ipValueOps(p1, { date: '2026-06-30', fv: 3500000000, appraiser: 'KJPP' })); const p1b = DB.invProps[0];
    apply(ipSellOps(p1b, { date: '2026-07-05', proceeds: 3100000000, acct: cash })); const p1c = DB.invProps[0];
    DB.company.ipModel = 'fv';
    apply(ipAcquireOps({ id: 'p2', name: 'Gudang', date: '2026-01-10', cost: 1000000000, land: 0, lifeMonths: 240, model: 'fv' }, cash));
    const dep2 = ipDepRunOps(DB.invProps[1], '2026-06').length;
    apply(ipValueOps(DB.invProps[1], { date: '2026-06-30', fv: 1150000000 })); apply(ipValueOps(DB.invProps[1], { date: '2026-12-31', fv: 1100000000 }));
    const a = mkAsset('k1', 600000000, 120, '2026-01-01');
    apply(ipFromAssetOps(a, { date: '2026-06-20', fv: 700000000 }));
    const p3 = DB.invProps[2];
    return { acc1: p1.accum, thr1: p1.through, car1: ipCarrying(p1b), gain1: p1c.sold.gain, dep2, car2: ipCarrying(DB.invProps[1]), fvpl: acctBalance(sysAcct('ip_fv').id),
      p3: [p3.cost, p3.model], surplus: acctBalance(sysAcct('reval_surplus').id), aDisp: !!byId('assets', 'k1').disposed, ip: acctBalance(sysAcct('ip_asset').id), accum: acctBalance(sysAcct('ip_accum').id), tb: tb() };
  })()`);
  assert.equal(r.acc1, 30000000); assert.equal(r.thr1, '2026-06'); assert.equal(r.car1, 2970000000);
  assert.equal(r.gain1, 130000000);
  assert.equal(r.dep2, 0); assert.equal(r.car2, 1100000000);
  assert.equal(r.fvpl, 100000000);
  // aset 600 jt, 6 bln disusutkan (30 jt) → tercatat 570 jt; nilai wajar 700 jt → surplus 130 jt
  assert.deepEqual(r.p3, [700000000, 'fv']); assert.equal(r.surplus, 130000000); assert.equal(r.aDisp, true);
  assert.equal(r.ip, 1800000000); assert.equal(r.accum, 0); assert.equal(r.tb, 0);
});
