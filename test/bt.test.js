'use strict';
/* Uji Batch BT: manajer investasi, perusahaan efek */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { makeContext } = require('../server/reportvm');

function ctx() {
  const c = makeContext();
  vm.runInContext(`DB = normalizeDB(buildDemoData()); ensureSysAccounts(DB); for (const k of ALL_COLLECTIONS) if (!['accounts', 'warehouses', 'customers'].includes(k)) DB[k] = [];
    var cash = DB.accounts.find(a => a.type === 'bank').id;
    var apply = ops => { for (const o of ops) { const L = DB[o.coll]; if (o.delete) { const j = L.findIndex(x => x.id === o.id); if (j >= 0) L.splice(j, 1); continue; } const i = L.findIndex(x => x.id === o.data.id); if (i >= 0) L[i] = o.data; else L.push(o.data); } _ledger = null; return ops; };
    var tb = () => round2(sum(ledger(), r => num(r.dr) - num(r.cr)));
    var bal = k => acctBalance(sysAcct(k).id);
    var err = f => { try { f(); return ''; } catch (e) { return e.message; } };
    apply(indAcctOps('mi')); apply(indAcctOps('broker')); 0`, c);
  return code => JSON.parse(JSON.stringify(vm.runInContext(code, c)) ?? 'null');
}

test('Manajer investasi: peluncuran, NAB harian dengan akru imbalan, pembelian/penjualan kembali unit, penagihan imbalan, kinerja', () => {
  const run = ctx();
  const r = run(`(() => {
    apply(mifLaunchOps({ id: 'F1', code: 'RDS', name: 'RD Saham Nusantara', type: 'saham', mgmtPct: 2, custPct: 0.2, agentPct: 40 }, { date: '2026-01-02', amount: 10000000000 }));
    const f = () => byId('miFunds', 'F1');
    const n1 = apply(mifNavOps(f(), { date: '2026-01-05', gross: 10100000000, flows: [{ kind: 'sub', investor: 'Budi', amount: 1009819200 }, { kind: 'red', investor: 'Ani', amount: 504909600 }] })).at(-1).data;
    const eDup = err(() => mifNavOps(f(), { date: '2026-01-05', gross: 1 }));
    const eRed = err(() => mifNavOps(f(), { date: '2026-01-06', gross: 10610000000, flows: [{ kind: 'red', amount: 99999999999 }] }));
    const n2 = apply(mifNavOps(f(), { date: '2026-01-06', gross: 10610000000 })).at(-1).data;
    const unpaid = mifUnpaid(f(), 'mgmt');
    const p = apply(mifPayOps(f(), '2026-01-07', cash))[0].data;
    return { n1: [n1.mgmt, n1.cust, n1.nabPre, n1.nabUp, n1.flows.map(x => x.units), n1.units, n1.nab], eDup, eRed, n2: [n2.mgmt, n2.cust, n2.nabPre, n2.nabUp], unpaid,
      pay: p.lines.map(l => [l.debit, l.credit]), after: [bal('mif_fee'), bal('mif_rec'), mifUnpaid(f(), 'mgmt'), mifUnpaid(f(), 'cust'), bal('mif_agent')], perf: mifPerf(f(), '2026-01-03', '2026-01-06'), tb: tb() };
  })()`);
  assert.deepEqual(r.n1, [1643836, 164384, 10098191780, 1009.8192, [1000000, 500000], 10500000, 10603101380]);
  assert.match(r.eDup, /sudah ada/); assert.match(r.eRed, /melebihi unit/);
  assert.deepEqual(r.n2, [580992, 58099, 10607552689, 1010.2431]);
  assert.equal(r.unpaid, 2224828);
  assert.deepEqual(r.pay, [[2469559, 0], [0, 2224828], [0, 244731], [889931, 0], [0, 17799], [0, 872132]]);
  assert.deepEqual(r.after, [2224828, 0, 0, 0, 889931]);
  assert.deepEqual(r.perf, { from: '2026-01-02', to: '2026-01-06', up0: 1000, up1: 1010.2431, ret: 1.02 });
  assert.equal(r.tb, 0);
});

test('Perusahaan efek: beli/jual nasabah, komisi/PPN/pungutan/PPh final, T+2 hari kerja, penyelesaian, setoran, portofolio', () => {
  const run = ctx();
  const r = run(`(() => {
    const c1 = DB.customers[0].id;
    const b = apply(bkrTradeOps({ date: '2026-03-02', clientId: c1, side: 'buy', code: 'bbca', lots: 10, price: 9000 })).at(-1).data;
    const eWeekend = err(() => bkrTradeOps({ date: '2026-03-07', clientId: c1, side: 'buy', code: 'BBCA', lots: 1, price: 9000 }));
    const eSell = err(() => bkrTradeOps({ date: '2026-03-06', clientId: c1, side: 'sell', code: 'BBCA', lots: 11, price: 9500 }));
    const s = apply(bkrTradeOps({ date: '2026-03-06', clientId: c1, side: 'sell', code: 'BBCA', lots: 4, price: 9500 })).at(-1).data;
    const mid = [bal('bkr_crec'), bal('bkr_cpay'), bal('bkr_kpei')];
    const st1 = bkrSettleOps('2026-03-04', cash); apply(st1); const n1 = st1.length - 1;
    const st2 = bkrSettleOps('2026-03-10', cash); apply(st2); const n2 = st2.length - 1, none = bkrSettleOps('2026-03-11', cash).length;
    const pre = [bal('bkr_comm'), bal('bkr_levy'), bal('bkr_pph')]; apply(bkrRemitOps('2026-03-15', cash));
    return { eWeekend, b: [b.code, b.qty, b.value, b.comm, b.ppn, b.levy, b.net, b.settle], eSell, s: [s.value, s.comm, s.ppn, s.levy, s.pph, s.net, s.settle], mid, n1, n2, none, after: [bal('bkr_crec'), bal('bkr_cpay'), bal('bkr_kpei')], pre, remit: [bal('bkr_levy'), bal('bkr_pph')], pos: bkrPositions(c1), tb: tb() };
  })()`);
  assert.deepEqual(r.b, ['BBCA', 1000, 9000000, 13500, 1485, 3870, 9018855, '2026-03-04']);
  assert.match(r.eWeekend, /akhir pekan/);
  assert.match(r.eSell, /Saldo BBCA nasabah 10 lot/);
  assert.deepEqual(r.s, [3800000, 9500, 1045, 1634, 3800, 3784021, '2026-03-10']);
  assert.deepEqual(r.mid, [9018855, 3784021, -5200000]);
  assert.equal(r.n1, 1); assert.equal(r.n2, 1); assert.equal(r.none, 0);
  assert.deepEqual(r.after, [0, 0, 0]);
  assert.deepEqual(r.pre, [23000, 5504, 3800]); assert.deepEqual(r.remit, [0, 0]);
  assert.equal(r.pos.length, 1); assert.deepEqual([r.pos[0].code, r.pos[0].qty, r.pos[0].cost, r.pos[0].avg], ['BBCA', 600, 5411313, 9018.86]);
  assert.equal(r.tb, 0);
});
