'use strict';
/* Uji Batch AW: toko emas, penyedia tenaga kerja, event organizer & katering */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { makeContext } = require('../server/reportvm');

function ctx(mods) {
  const c = makeContext();
  vm.runInContext(`DB = normalizeDB(buildDemoData()); ensureSysAccounts(DB); for (const k of ALL_COLLECTIONS) if (k !== 'accounts' && k !== 'warehouses') DB[k] = [];
    DB.company.industries = {}; for (const m of ${JSON.stringify(mods)}) { DB.company.industries[m] = true; for (const o of indAcctOps(m)) DB.accounts.push(o.data); }
    DB.customers.push({ id: 'c1', name: 'PT Klien' }); DB.vendors.push({ id: 'v1', name: 'Pabrik Emas' }); DB.employees.push({ id: 'e1', name: 'Satpam A', active: true }, { id: 'e2', name: 'Satpam B', active: true }, { id: 'e3', name: 'Office boy', active: true });
    var put = ops => { for (const o of ops) { const L = DB[o.coll]; const i = L.findIndex(x => x.id === o.data.id); if (i >= 0) L[i] = o.data; else L.push(o.data); } _ledger = null; };
    var bal = sys => { const a = sysAcct(sys).id; return round2(sum(ledger().filter(x => x.acct === a), x => x.dr - x.cr)); };
    var tb = () => round2(sum(ledger(), x => x.dr - x.cr));
    var bank = DB.accounts.find(a => a.type === 'bank').id; DB.company.defaultTax = 11; _ledger = null; 0`, c);
  return code => JSON.parse(JSON.stringify(vm.runInContext(code, c)) ?? 'null');
}

test('toko emas: harga per kadar dari harga harian, penjualan dengan PPN 1,1% & HPP per keping, buyback, laba per gram', () => {
  const run = ctx(['gold']);
  const r = run(`(() => {
    DB.company.gold = { prices: [{ date: '2026-06-01', price: 1500000 }, { date: '2026-06-10', price: 1600000 }] };
    const P = [{ code: 'C-01', name: 'Cincin', karat: '24K', weight: 5, cost: 7400000, ongkos: 100000 }, { code: 'K-01', name: 'Kalung', karat: '18K', weight: 10, cost: 11000000, ongkos: 300000 }, { code: 'G-01', name: 'Gelang', karat: '22K', weight: 8, cost: 10500000, ongkos: 200000 }];
    put(goldPurchaseOps('v1', '2026-06-01', P, 'NT-1'));
    const base = [goldBase('2026-06-05'), goldBase('2026-06-12')], g18 = goldGramPrice('18K', '2026-06-12'), bb18 = goldBuyGram('18K', '2026-06-12');
    const s0 = goldStock('2026-06-12');
    const sell = DB.goldPieces.filter(p => p.code !== 'G-01'), price = sell.map(p => goldSellPrice(p, '2026-06-12'));
    const ops = goldSaleOps(sell, { date: '2026-06-12', depositAcct: bank }); put(ops);
    const rc = ops[0].data, t = salesTotals(rc);
    put(goldBuybackOps({ date: '2026-06-13', payAcct: bank, name: 'Ibu Ani', karat: '18K', weight: 4, price: 4 * bb18, code: 'BB-0001' }));
    return { base, g18, bb18, s0: s0.map(k => [k.karat, k.n, k.gram, k.cost]), price, rate: rc.taxRate, t: [t.subtotal, t.tax], m: goldMargin('2026-06-01', '2026-06-30'), inv: bal('gold_inv'), cogs: bal('gold_cogs'), rev: bal('gold_rev'), stock: DB.goldPieces.filter(p => p.status === 'stock').map(p => p.code), tb: tb() };
  })()`);
  assert.deepEqual(r.base, [1500000, 1600000]);
  assert.equal(r.g18, Math.round(1600000 * 75 / 99.9));
  assert.equal(r.bb18, Math.round(r.g18 * 0.9));
  assert.deepEqual(r.s0, [['24K', 1, 5, 7400000], ['22K', 1, 8, 10500000], ['18K', 1, 10, 11000000]]);
  assert.deepEqual(r.price, [Math.round(5 * Math.round(1600000 * 99.9 / 99.9) + 100000), Math.round(10 * r.g18 + 300000)]);
  assert.equal(r.rate, 1.1);
  assert.deepEqual(r.t, [r.price[0] + r.price[1], Math.round((r.price[0] + r.price[1]) * 0.011)]);
  assert.deepEqual([r.m.n, r.m.gram, r.m.cost, r.m.gp, r.m.perGram], [2, 15, 18400000, r.price[0] + r.price[1] - 18400000, Math.round((r.price[0] + r.price[1] - 18400000) / 15)]);
  assert.equal(r.inv, 10500000 + 4 * r.bb18);
  assert.equal(r.cogs, 18400000);
  assert.deepEqual(r.stock, ['G-01', 'BB-0001']);
  assert.equal(r.tb, 0);
});

test('outsourcing: tagihan bulanan dari penggajian + fee, PPN & PPh 23 hanya atas fee, laba kontrak', () => {
  const run = ctx(['outsource']);
  const r = run(`(() => {
    DB.payruns.push({ id: 'pr', period: '2026-07', date: '2026-07-25', lines: [{ employeeId: 'e1', name: 'Satpam A', gross: 5000000, employer: 600000 }, { employeeId: 'e2', name: 'Satpam B', gross: 5200000, employer: 620000 }, { employeeId: 'e3', name: 'OB', gross: 4000000, employer: 480000 }] });
    _ledger = null; const tb0 = tb(); // baris penggajian uji tidak lengkap; cukup periksa selisihnya
    const c = { id: 'k1', number: 'PKS-001', name: 'Satpam', customerId: 'c1', from: '2026-01-01', feeKind: 'pct', fee: 10, extraPerHead: 250000, placements: [{ employeeId: 'e1', from: '2026-01-01' }, { employeeId: 'e2', from: '2026-07-01' }, { employeeId: 'e3', from: '2026-08-01' }], status: 'active' };
    put([{ coll: 'osContracts', data: c }]);
    const b = osBill(c, '2026-07'), ops = osBillOps(c, '2026-07', '2026-07-31'); put(ops);
    const inv = ops[0].data, t = salesTotals(inv);
    const h = osBill({ ...c, feeKind: 'head', fee: 300000 }, '2026-07');
    return { act: osActive(c, '2026-07').map(p => p.employeeId), b: [b.heads, b.gross, b.employer, b.extra, b.base, b.fee, b.ppn, b.pph23, b.total], lines: inv.lines.map(l => [l.rate, l.taxable]), t: [t.subtotal, t.tax, t.total], hfee: h.fee, p: osProfit(c, '2026-01-01', '2026-12-31'), fee: bal('os_fee'), rev: bal('os_rev'), tb: round2(tb() - tb0) };
  })()`);
  assert.deepEqual(r.act, ['e1', 'e2']);
  assert.deepEqual(r.b, [2, 10200000, 1220000, 500000, 11920000, 1192000, 131120, 23840, 11920000 + 1192000 + 131120]);
  assert.deepEqual(r.lines, [[10200000, false], [1220000, false], [250000, false], [1192000, true]]);
  assert.deepEqual(r.t, [13112000, 131120, 13243120]);
  assert.equal(r.hfee, 600000);
  assert.deepEqual([r.p.rev, r.p.cost, r.p.fee, r.p.gp], [13112000, 11420000, 1192000, 1692000]);
  assert.deepEqual([r.fee, r.rev], [-1192000, -11920000]);
  assert.equal(r.tb, 0);
});

test('event & katering: nilai per pax aktual, DP & pelunasan, PBJT katering, biaya aktual vs anggaran', () => {
  const run = ctx(['event']);
  const r = run(`(() => {
    const cat = { id: 'ev1', number: 'EV-0001', name: 'Resepsi', kind: 'catering', customerId: 'c1', date: '2026-09-12', pax: 500, perPax: 85000, costPerPax: 45000, dpPct: 30, budget: [{ cat: 'Dekorasi', desc: 'Pelaminan', qty: 1, cost: 8000000, sell: 12000000 }], status: 'quote' };
    put([{ coll: 'eventJobs', data: cat }]);
    const v0 = evValue(cat), b0 = evBudgetCost(cat);
    const pj = newProject('EV-0001'); DB.classes.push(pj); const conf = { ...cat, status: 'confirmed', projectId: pj.id }; put([{ coll: 'eventJobs', data: conf }]);
    const t = evTax(conf);
    const dp = evBillOps(conf, { date: '2026-08-01', amount: Math.round(v0 * 0.3), desc: 'DP' }); put(dp);
    const exp = DB.accounts.find(a => a.type === 'expense').id;
    put([{ coll: 'journals', data: { id: 'jx', number: 'J1', date: '2026-09-12', lines: [{ acct: exp, debit: 31000000, credit: 0, projectId: pj.id }, { acct: bank, debit: 0, credit: 31000000 }] } }]);
    const fin = { ...conf, actualPax: 540 }; put([{ coll: 'eventJobs', data: fin }]);
    const v1 = evValue(fin), left = v1 - evBilled(fin); put(evBillOps(fin, { date: '2026-09-13', amount: left, desc: 'Pelunasan' }));
    const a = evActual(fin), dpi = dp[0].data;
    const eo = { id: 'ev2', kind: 'event', budget: [{ qty: 2, cost: 1000000, sell: 3000000 }] };
    return { v0, b0, t, dpi: [dpi.taxKind, dpi.taxRate, salesTotals(dpi).tax], v1, billed: evBilled(fin), a: [a.cost, a.budget, a.margin, a.variance], pbjt: bal('pbjt'), eoTax: evTax(eo), eo: [evValue(eo), evBudgetCost(eo)], tb: tb() };
  })()`);
  assert.equal(r.v0, 500 * 85000 + 12000000);
  assert.equal(r.b0, 500 * 45000 + 8000000);
  assert.deepEqual(r.t, { rate: 10, taxKind: 'pbjt' });
  assert.deepEqual(r.dpi, ['pbjt', 10, Math.round(Math.round(r.v0 * 0.3) * 0.1)]);
  assert.equal(r.v1, 540 * 85000 + 12000000);
  assert.equal(r.billed, r.v1);
  assert.deepEqual(r.a, [31000000, 540 * 45000 + 8000000, r.v1 - 31000000, 31000000 - (540 * 45000 + 8000000)]);
  assert.equal(r.pbjt, -Math.round(r.v1 * 0.1));
  assert.deepEqual(r.eoTax, { rate: 11, taxKind: '' });
  assert.deepEqual(r.eo, [3000000, 2000000]);
  assert.equal(r.tb, 0);
});
