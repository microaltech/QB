'use strict';
/* Uji Batch CM: money changer & remitansi */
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
    apply(indAcctOps('kupva')); apply(indAcctOps('remit')); DB.company.taxRate = 11; 0`, c);
  return code => JSON.parse(JSON.stringify(vm.runInContext(code, c)) ?? 'null');
}


test('Money changer: papan kurs, beli/jual dengan biaya rata-rata & laba kurs, identitas di atas ambang, opname; remitansi: float mitra, kiriman keluar dengan margin kurs, pembayaran, pembatalan, kiriman masuk', () => {
  const run = ctx();
  const r = run(`(() => { const V = DB.vendors, d = '2026-12-10';
  apply(kvCurOps({ code: 'usd', name: 'Dolar AS', buy: 15800, sell: 16000, date: d })); apply(kvCurOps({ code: 'SGD', buy: 11700, sell: 11900, date: d }));
  const eSpread = err(() => kvCurOps({ code: 'EUR', buy: 17000, sell: 17000 })), eCode = err(() => kvCurOps({ code: 'US', buy: 1, sell: 2 }));
  apply(kvTradeOps({ side: 'buy', code: 'USD', qty: 1000 }, { date: d, bank: cash }));
  apply(kvTradeOps({ side: 'buy', code: 'USD', qty: 500, rate: 15900 }, { date: d, bank: cash }));
  const avg = kvCur('USD').avg;
  const s1 = apply(kvTradeOps({ side: 'sell', code: 'USD', qty: 1200, name: 'Ani' }, { date: d, bank: cash }))[2].data;
  const eStock = err(() => kvTradeOps({ side: 'sell', code: 'USD', qty: 1000 }, { date: d, bank: cash }));
  const eKyc = err(() => kvTradeOps({ side: 'buy', code: 'USD', qty: 10000 }, { date: d, bank: cash }));
  apply(kvTradeOps({ side: 'buy', code: 'SGD', qty: 100, name: 'Budi', idNo: '3171' }, { date: d, bank: cash }));
  apply(kvCountOps({ USD: 290, SGD: 100 }, { date: d }));
  const eCount = err(() => kvCountOps({ USD: 290 }, { date: d }));
  const K = kvStats(d);
  /* Remitansi */
  apply(rmtTopupOps(V[0].id, { date: d, amount: 5000000, bank: cash }));
  const a = apply(rmtSendOps({ sender: 'Cici', recipient: 'Dedi', partnerId: V[0].id, amount: 2000000 }, { date: d, bank: cash }))[1].data;
  const b = apply(rmtSendOps({ sender: 'Eko', recipient: 'Tan', partnerId: V[0].id, amount: 1190000, fee: 50000, cur: 'SGD', custRate: 11900, partnerRate: 11700 }, { date: d, bank: cash }))[1].data;
  const eRate = err(() => rmtSendOps({ sender: 'x', recipient: 'y', partnerId: V[0].id, amount: 1, cur: 'SGD', custRate: 10, partnerRate: 11 }, { date: d, bank: cash }));
  apply(rmtPayoutOps(a, { date: d })); apply(rmtPayoutOps(b, { date: d }));
  const ePaid = err(() => rmtPayoutOps(byId('rmtTransfers', a.id), { date: d }));
  const c = apply(rmtSendOps({ sender: 'Fani', recipient: 'Gus', partnerId: V[0].id, amount: 3000000 }, { date: d, bank: cash }))[1].data;
  const eFloat = err(() => rmtPayoutOps(c, { date: d }));
  apply(rmtCancelOps(c, { date: d, bank: cash, reason: 'Salah rekening' }));
  apply(rmtIncomingOps({ partnerId: V[0].id, recipient: 'Hana', amount: 1000000 }, { date: d, bank: cash }));
  const R = rmtStats('2026-12');
  return { eSpread, eCode, avg, s1: [s1.idr, s1.cost, s1.gain], eStock, eKyc, eCount, K: [K.trades, K.gainMonth, K.cost, K.C.map(x => [x.code, x.qty])], kv: ['kv_stock', 'kv_gain', 'kv_diff'].map(bal),
    b: [b.recv, b.cost, b.margin], eRate, ePaid, eFloat, R: [R.out, R.in, R.fees, R.fx, R.pending.length, R.payable, R.floats.map(x => x[1])], rm: ['rm_float', 'rm_payable', 'rm_fee', 'rm_fx'].map(bal), tb: tb() }; })()`);
  assert.match(r.eSpread, /lebih rendah/); assert.match(r.eCode, /3 huruf/); assert.equal(r.avg, 15833.3333); assert.deepEqual(r.s1, [19200000, 19000000, 200000]);
  assert.match(r.eStock, /USD hanya 300/); assert.match(r.eKyc, /wajib mencatat/); assert.match(r.eCount, /tidak ada selisih/);
  assert.deepEqual(r.K, [4, 200000, 5761667, [['USD', 290], ['SGD', 100]]]); assert.deepEqual(r.kv, [5761667, 200000, 158333]);
  assert.deepEqual(r.b, [100, 1170000, 20000]); assert.match(r.eRate, /margin negatif/); assert.match(r.ePaid, /tidak dalam status/); assert.match(r.eFloat, /1\.830\.000/);
  assert.deepEqual(r.R, [3, 1, 115000, 20000, 0, 0, [2845000]]); assert.deepEqual(r.rm, [2845000, 0, 115000, 20000]); assert.equal(r.tb, 0);
});
