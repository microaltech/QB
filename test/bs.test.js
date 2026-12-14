'use strict';
/* Uji Batch BS: perkebunan sawit & PKS */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { makeContext } = require('../server/reportvm');

function ctx() {
  const c = makeContext();
  vm.runInContext(`DB = normalizeDB(buildDemoData()); ensureSysAccounts(DB); for (const k of ALL_COLLECTIONS) if (!['accounts', 'warehouses', 'customers', 'items'].includes(k)) DB[k] = [];
    var cash = DB.accounts.find(a => a.type === 'bank').id;
    var apply = ops => { for (const o of ops) { const L = DB[o.coll]; if (o.delete) { const j = L.findIndex(x => x.id === o.id); if (j >= 0) L.splice(j, 1); continue; } const i = L.findIndex(x => x.id === o.data.id); if (i >= 0) L[i] = o.data; else L.push(o.data); } _ledger = null; return ops; };
    var tb = () => round2(sum(ledger(), r => num(r.dr) - num(r.cr)));
    var bal = k => acctBalance(sysAcct(k).id);
    var err = f => { try { f(); return ''; } catch (e) { return e.message; } };
    var jr = (date, dr, amt) => apply([{ coll: 'journals', data: { id: uid(), number: 'JM-' + uid(), date, memo: 'manual', lines: [{ acct: sysAcct(dr).id, debit: amt, credit: 0 }, { acct: cash, debit: 0, credit: amt }] } }]);
    apply(indAcctOps('sawit')); 0`, c);
  return code => JSON.parse(JSON.stringify(vm.runInContext(code, c)) ?? 'null');
}

test('Sawit: TBM → TM, tutup bulan kebun, pembelian TBS plasma/petani, olah PKS, penjualan CPO, pembayaran', () => {
  const run = ctx();
  const r = run(`(() => {
    DB.pltBlocks.push({ id: 'A1', code: 'A-01', kind: 'inti', ha: 100, plantYear: 2022, status: 'tbm', moves: [] }, { id: 'P1', code: 'P-01', kind: 'plasma', ha: 50, farmer: 'KUD Maju', status: 'tbm', moves: [] });
    apply(ptCapOps(byId('pltBlocks', 'A1'), { date: '2026-01-05', amount: 2400000000, acct: cash }));
    apply(ptCapOps(byId('pltBlocks', 'P1'), { date: '2026-01-06', amount: 600000000, acct: cash }));
    const eOwnTbm = err(() => ptTbsOps({ date: '2026-01-20', source: 'own', blockId: 'A1', grossKg: 1000 }));
    apply(ptMatureOps(byId('pltBlocks', 'A1'), '2026-01-31'));
    const eCapTm = err(() => ptCapOps(byId('pltBlocks', 'A1'), { date: '2026-02-01', amount: 1, acct: cash }));
    jr('2026-02-10', 'plt_estate', 100000000);
    apply(ptTbsOps({ date: '2026-02-15', source: 'own', blockId: 'A1', grossKg: 200000 }));
    apply(ptCloseOps('2026-02')); const eClose = err(() => ptCloseOps('2026-02')); const eFuture = err(() => ptCloseOps('2099-01'));
    const afterClose = [bal('plt_tbs'), bal('plt_tm_dep'), bal('plt_estate')];
    const p = apply(ptTbsOps({ date: '2026-02-20', source: 'plasma', blockId: 'P1', grossKg: 100000, sortPct: 2, price: 2500 })).at(-1).data;
    const f = apply(ptTbsOps({ date: '2026-02-21', source: 'farmer', supplier: 'Pak Udin', grossKg: 50000, price: 2400 })).at(-1).data;
    const st1 = ptStock('2026-02-28'), tbsVal = bal('plt_tbs');
    jr('2026-02-25', 'plt_mill', 30000000);
    const eOver = err(() => ptMillOps({ date: '2026-02-28', tbsKg: 400000, cpoKg: 80000, pkoKg: 1 }));
    const m = apply(ptMillOps({ date: '2026-02-28', tbsKg: 348000, cpoKg: 76560, pkoKg: 17400, ffa: 3.2 })).at(-1).data;
    const S = ptStats('2026-02-01', '2026-02-28');
    const eSale = err(() => ptSaleOps({ date: '2026-03-05', product: 'pko', kg: 20000, price: 7000, customerId: DB.customers[0].id }));
    const sale = apply(ptSaleOps({ date: '2026-03-05', product: 'cpo', kg: 50000, price: 13000, customerId: DB.customers[0].id }));
    const inv = sale[0].data, sd = sale.at(-1).data;
    const payOps = ptPayOps('2026-03-06', cash); apply(payOps);
    return { eOwnTbm, eCapTm, eClose, eFuture, afterClose, plasma: [p.netKg, p.value, p.pph, p.credit, p.pay], farmer: [f.value, f.pph, f.pay], plasmaBal: ptPlasmaBal(byId('pltBlocks', 'P1')),
      st1, tbsVal, eOver, mill: [m.tbsCost, m.millCost, m.cpoCost + m.pkoCost, m.oer, m.ker], after: [bal('plt_tbs'), bal('plt_mill'), ptStock('2026-02-28').tbs],
      S: [S.oer, S.ker, S.costPerTon, S.own, S.bought, S.buyAvg, S.ha], eSale, inv: [inv.lines[0].qty, inv.taxRate], sale: [sd.cost, Math.round(m.cpoCost / 76560 * 50000), bal('plt_sales'), bal('plt_cogs')],
      paid: payOps[0].data.lines[0].debit, pay: bal('plt_pay'), pph22: bal('plt_pph22'), stock: ptStock('2026-12-31'), tm: [bal('plt_tm'), bal('plt_tbm')], tb: tb() };
  })()`);
  assert.match(r.eOwnTbm, /TM/); assert.match(r.eCapTm, /sudah TM/); assert.match(r.eClose, /sudah ditutup/); assert.match(r.eFuture, /belum berjalan/);
  assert.deepEqual(r.afterClose, [110000000, -10000000, 0]);
  assert.deepEqual(r.plasma, [98000, 245000000, 612500, 73500000, 170887500]);
  assert.deepEqual(r.farmer, [120000000, 300000, 119700000]);
  assert.equal(r.plasmaBal, 526500000);
  assert.deepEqual(r.st1, { tbs: 348000, cpo: 0, pko: 0 }); assert.equal(r.tbsVal, 475000000);
  assert.match(r.eOver, /Stok TBS/);
  assert.deepEqual(r.mill, [475000000, 30000000, 505000000, 22, 5]);
  assert.deepEqual(r.after, [0, 0, 0]);
  assert.deepEqual(r.S, [22, 5, 6596134, 200000, 148000, 2466, 100]);
  assert.match(r.eSale, /Stok PK/);
  assert.deepEqual(r.inv, [50000, 11]);
  assert.equal(r.sale[0], r.sale[1]); assert.equal(r.sale[2], 650000000); assert.equal(r.sale[3], r.sale[0]);
  assert.equal(r.paid, 290587500); assert.equal(r.pay, 0); assert.equal(r.pph22, 912500);
  assert.deepEqual(r.stock, { tbs: 0, cpo: 26560, pko: 17400 });
  assert.deepEqual(r.tm, [2400000000, 0]);
  assert.equal(r.tb, 0);
});
