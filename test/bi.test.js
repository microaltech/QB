'use strict';
/* Uji Batch BI: peramalan permintaan, EOQ/stok pengaman/titik pesan ulang, cuci gudang & cadangan NRV (PSAK 14) */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { makeContext } = require('../server/reportvm');

function ctx() {
  const c = makeContext();
  vm.runInContext(`DB = normalizeDB(buildDemoData()); ensureSysAccounts(DB); for (const k of ALL_COLLECTIONS) if (k !== 'accounts' && k !== 'warehouses') DB[k] = [];
    var A = t => DB.accounts.find(a => a.type === t).id, cash = A('bank'), inv = A('inventory');
    var apply = ops => { for (const o of ops) { const L = DB[o.coll], i = L.findIndex(x => x.id === o.data.id); if (i >= 0) L[i] = o.data; else L.push(o.data); } _ledger = null; return ops; };
    var tb = () => round2(sum(ledger(), r => num(r.dr) - num(r.cr)));
    var jr = (id, date, lines) => { DB.journals.push({ id, number: id, date, lines }); _ledger = null; }; 0`, c);
  return code => JSON.parse(JSON.stringify(vm.runInContext(code, c)) ?? 'null');
}

test('peramalan: konstan, tren, musiman → metode terpilih & galat', () => {
  const run = ctx();
  const r = run(`(() => {
    const flat = ipForecast(Array(18).fill(100), 3);
    const trend = ipForecast(Array.from({ length: 24 }, (_, i) => 50 + 10 * i), 3);
    const pat = [80, 70, 90, 100, 120, 150, 200, 180, 130, 110, 100, 160];
    const seas = ipForecast([...pat, ...pat.map(v => v + 12), ...pat.map(v => v + 24)], 12);
    const short = ipForecast([5, 7, 6], 2);
    return { flat: [flat.next, flat.err.mape, flat.err.wape], trend: [trend.method, trend.next.map(Math.round), round2(trend.err.wape)], seas: [seas.method, seas.next.map(Math.round), seas.err.wape < 0.05], short: [short.method, short.next] };
  })()`);
  assert.deepEqual(r.flat, [[100, 100, 100], 0, 0]);
  assert.equal(r.trend[0], 'holt'); assert.deepEqual(r.trend[1], [290, 300, 310]); assert.equal(r.trend[2], 0);
  assert.ok(['hw', 'snaive'].includes(r.seas[0]), r.seas[0]);
  // pola musiman berlanjut: puncak bulan ke-7, terendah bulan ke-2
  assert.equal(r.seas[1].indexOf(Math.max(...r.seas[1])), 6); assert.equal(r.seas[1].indexOf(Math.min(...r.seas[1])), 1); assert.ok(r.seas[2]);
  assert.deepEqual(r.short, ['avg', [6, 6]]);
});

test('deret bulanan dari pergerakan stok & EOQ/ROP/stok pengaman', () => {
  const run = ctx();
  const r = run(`(() => {
    const it = { id: 'p1', name: 'Kain', type: 'inventory', cost: 10000, price: 15000, leadTime: 15, moq: 50, active: true }; DB.items.push(it);
    const M = [{ itemId: 'p1', date: '2026-01-10', qty: -100, kind: 'sale' }, { itemId: 'p1', date: '2026-01-20', qty: -20, kind: 'use' }, { itemId: 'p1', date: '2026-03-05', qty: -90, kind: 'sale' }, { itemId: 'p1', date: '2026-04-05', qty: 500, kind: 'buy' }, { itemId: 'p1', date: '2026-05-02', qty: -999, kind: 'sale' }];
    const S = ipSeries('2026-05-15', 36, M).get('p1');
    const F = { next: Array(12).fill(300), rmse: 60 };
    const row = ipEoqRow(it, F, { S: 200000, hPct: 25, sl: 95, oh: 100, po: 50 });
    return { S, row: [row.D, row.d, row.ss, row.rop, row.eoq, row.pos, row.need, row.orders] };
  })()`);
  assert.deepEqual(r.S, { first: '2026-01', end: '2026-04', y: [120, 0, 90, 0] });
  // D=3600; d=10/hari; σ_LT=60×√0,5=42,43 → SS=ceil(1,65×42,43)=71; ROP=150+71=221; EOQ=√(2×3600×200000/2500)=759
  // posisi 150 ≤ 221 → maks(759, 221−150+150=221) = 759 → kelipatan MOQ 50 = 800
  assert.deepEqual(r.row, [3600, 10, 71, 221, 759, 150, 800, 4.74]);
});

test('NRV: diskon per umur stok, cadangan, pemulihan, promo cuci gudang', () => {
  const run = ctx();
  const r = run(`(() => {
    DB.items.push({ id: 'a', name: 'Lama', type: 'inventory', cost: 10000, price: 12000, qtyStart: 0, active: true }, { id: 'b', name: 'Mati', type: 'inventory', cost: 8000, price: 20000, active: true }, { id: 'c', name: 'Rugi', type: 'inventory', cost: 5000, price: 4000, active: true });
    const T = '2026-12-31';
    const M = [{ itemId: 'a', date: '2025-10-01', qty: 10, kind: 'buy' }, { itemId: 'a', date: '2026-11-01', qty: 5, kind: 'buy' }, { itemId: 'a', date: '2026-06-01', qty: -1, kind: 'sale' },
      { itemId: 'b', date: '2026-01-15', qty: 4, kind: 'buy' }, { itemId: 'c', date: '2026-12-20', qty: 3, kind: 'buy' }];
    const oh = { a: 14, b: 4, c: 3 }; qtyOnHand = it => oh[it.id] ?? 0;
    const rows = ipNrvRows(T, { disc: [0, 0, 15, 30, 50], sellPct: 5 }, M);
    const by = Object.fromEntries(rows.map(x => [x.it.id, { parts: x.parts.map(p => [p.q, p.d, p.nrv, p.wd]), wd: x.wd, tier: x.tier, status: x.status }]));
    apply(ipNrvOps(T, rows));
    const bal1 = round2(acctBalance(sysAcct('inv_nrv').id)), loss1 = round2(acctBalance(sysAcct('nrv_loss').id));
    oh.a = 5; const rows2 = ipNrvRows('2027-01-31', { disc: [0, 0, 15, 30, 50], sellPct: 5 }, M);
    const ops2 = apply(ipNrvOps('2027-01-31', rows2));
    const promos = ipPromoOps(rows, T).map(o => [o.data.pct, o.data.itemIds, o.data.to]);
    return { by, bal1, loss1, adj2: ops2.find(o => o.coll === 'nrvRuns').data.adj, bal2: round2(acctBalance(sysAcct('inv_nrv').id)), promos, tb: tb() };
  })()`);
  // a: 5 unit ≤30 hari (NRV 11.400, tidak turun), 9 unit > 365 hari @−50% → NRV 5.700, turun 4.300×9
  assert.deepEqual(r.by.a.parts, [[5, 0, 11400, 0], [9, 50, 5700, 38700]]);
  assert.equal(r.by.a.tier, 50);
  // b: mati → seluruhnya −50%: NRV 9.500 > biaya 8.000 → tidak turun
  assert.deepEqual([r.by.b.status, r.by.b.wd, r.by.b.tier], ['dead', 0, 50]);
  // c: harga jual di bawah biaya → NRV 3.800, turun 1.200 × 3
  assert.equal(r.by.c.wd, 3600);
  assert.equal(r.bal1, -42300); assert.equal(r.loss1, 42300);
  // a tinggal 5 unit dari penerimaan 1/11 (FIFO) berumur 91 hari → −15%: NRV 9.690, turun 310 × 5 = 1.550; cadangan 1.550 + 3.600
  assert.equal(r.adj2, -37150); assert.equal(r.bal2, -5150);
  assert.deepEqual(r.promos, [['50', ['a', 'b'], '2027-01-29']].map(([p, ids, to]) => [+p, ids, to]));
  assert.equal(r.tb, 0);
});
