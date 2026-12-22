'use strict';
/* Uji Batch AT: konveksi, laundry/salon/spa, SPBU, percetakan */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { makeContext } = require('../server/reportvm');

function ctx(mods) {
  const c = makeContext();
  vm.runInContext(`DB = normalizeDB(buildDemoData()); ensureSysAccounts(DB); for (const k of ALL_COLLECTIONS) if (k !== 'accounts' && k !== 'warehouses') DB[k] = [];
    DB.company.industries = {}; for (const m of ${JSON.stringify(mods)}) { DB.company.industries[m] = true; for (const o of indAcctOps(m)) DB.accounts.push(o.data); }
    DB.customers.push({ id: 'c1', name: 'SMA Negeri 1' }, { id: 'c2', name: 'Ibu Rina' }); DB.employees.push({ id: 'e1', name: 'Dewi', active: true }, { id: 'e2', name: 'Andi', active: true });
    var put = ops => { for (const o of ops) { const L = DB[o.coll]; const i = L.findIndex(x => x.id === o.data.id); if (i >= 0) L[i] = o.data; else L.push(o.data); } _ledger = null; };
    var bal = sys => { const a = sysAcct(sys).id; return round2(sum(ledger().filter(x => x.acct === a), x => x.dr - x.cr)); };
    var abal = id => round2(sum(ledger().filter(x => x.acct === id), x => x.dr - x.cr));
    var tb = () => round2(sum(ledger(), x => x.dr - x.cr));
    var bank = DB.accounts.find(a => a.type === 'bank').id; var exp = DB.accounts.find(a => a.type === 'expense').id; DB.company.defaultTax = 11; _ledger = null; 0`, c);
  return code => JSON.parse(JSON.stringify(vm.runInContext(code, c)) ?? 'null');
}

test('konveksi: matriks ukuran, estimasi HPP per potong, faktur DP dengan tambahan ukuran besar, HPP aktual', () => {
  const run = ctx(['garment']);
  const r = run(`(() => {
    DB.classes.push({ id: 'pj', kind: 'project', name: 'KV-1' });
    const o = { id: 'g1', number: 'KV-0001', customerId: 'c1', style: 'Kaos olahraga', date: '2026-07-01', due: '2026-07-21', mode: 'fob', price: 60000, upsize: { XXL: 5000, '3XL': 10000 }, projectId: 'pj',
      matrix: [{ color: 'Biru', q: { S: 20, M: 40, L: 30, XXL: 10 } }, { color: 'Putih', q: { M: 50, '3XL': 5 } }], cons: { fabric: 1.2, fabricPrice: 40000, allowancePct: 5, trims: 3000, cmt: 12000, overheadPct: 10 }, stages: { cut: 155, sew: 150, finish: 150, qc: 148, pack: 148 }, reject: 7 };
    put([{ coll: 'garmentOrders', data: o }]);
    const e = gmEstimate(o); put(gmBillOps(o, { date: '2026-07-01', pct: 50 }));
    const inv = DB.invoices[0];
    put([{ coll: 'journals', data: { id: 'j1', number: 'J1', date: '2026-07-05', lines: [{ acct: exp, debit: 9500000, credit: 0, projectId: 'pj' }, { acct: bank, debit: 0, credit: 9500000 }] } }]);
    const cmt = { ...o, id: 'g2', mode: 'cmt' }; const ec = gmEstimate(cmt); const ci = gmBillOps(cmt, { date: '2026-07-02' })[0].data;
    return { q: gmQty(o), sz: gmSizeTot(o), v: gmValue(o), e, inv: { sub: salesTotals(inv).subtotal, n: inv.lines.length, tax: inv.taxRate }, a: gmActual(o), ec: [ec.fabric, ec.per], cmtInc: ci.lines.every(l => l.incAcct === sysAcct('cmt_rev').id) };
  })()`);
  assert.equal(r.q, 155);
  assert.deepEqual([r.sz.S, r.sz.M, r.sz.L, r.sz.XXL, r.sz['3XL']], [20, 90, 30, 10, 5]);
  assert.equal(r.v, 155 * 60000 + 10 * 5000 + 5 * 10000);
  assert.deepEqual([r.e.fabric, r.e.trims, r.e.cmt, r.e.oh, r.e.per], [48000, 3000, 12000, 6300, 69300]);
  assert.equal(r.e.fabricM, Math.round(1.2 * 155 * 1.05 * 100) / 100);
  assert.deepEqual(r.inv, { sub: r.v / 2, n: 4, tax: 11 });
  assert.deepEqual([r.a.cost, r.a.good, r.a.per, r.a.rejectPct], [9500000, 148, Math.round(9500000 / 148 * 100) / 100, Math.round(7 / 155 * 10000) / 100]);
  assert.deepEqual(r.ec, [0, 16500]);
  assert.equal(r.cmtInc, true);
});

test('salon & laundry: bayar langsung, paket member diakui per sesi, komisi terapis', () => {
  const run = ctx(['salon']);
  const r = run(`(() => {
    DB.company.svcCatalog = [{ id: 's1', name: 'Creambath', kind: 'salon', price: 150000, unit: 'sesi', minutes: 60, comm: 20 }, { id: 's2', name: 'Cuci kiloan', kind: 'laundry', price: 8000, unit: 'kg', comm: 0 }, { id: 's3', name: 'Pijat', kind: 'spa', price: 200000, unit: 'sesi', comm: 25 }];
    const b1 = { id: 'b1', number: 'BK-1', kind: 'salon', date: '2026-08-03', customerId: 'c2', items: [{ svcId: 's1', qty: 1, price: 150000, staffId: 'e1', comm: 20 }, { svcId: 's3', qty: 1, price: 200000, staffId: 'e2', comm: 25 }], status: 'booked' };
    const b2 = { id: 'b2', number: 'LD-1', kind: 'laundry', date: '2026-08-03', name: 'Tamu', items: [{ svcId: 's2', qty: 4.5, price: 8000, staffId: '', comm: 0 }], status: 'ready' };
    put([{ coll: 'bookings', data: b1 }, { coll: 'bookings', data: b2 }]);
    put(bookingDoneOps(b1, { date: '2026-08-03', depositAcct: bank })); put(bookingDoneOps(b2, { date: '2026-08-04', depositAcct: bank }));
    const p = { id: 'p1', customerId: 'c2', svcId: 's3', name: 'Pijat 10×', sessions: 10, price: 1700000, date: '2026-08-01', expiry: '2027-02-01' };
    put(pkgSellOps(p, bank));
    const b3 = { id: 'b3', number: 'BK-2', kind: 'salon', date: '2026-08-10', customerId: 'c2', pkgId: 'p1', items: [{ svcId: 's3', qty: 1, price: 200000, staffId: 'e2', comm: 25 }], status: 'booked' };
    put([{ coll: 'bookings', data: b3 }]); put(bookingDoneOps(b3, { date: '2026-08-10' }));
    const C = commissionCalc('2026-08-01', '2026-08-31'), j = commissionJournal('2026-08'); put([{ coll: 'journals', data: j }]);
    return { bank: abal(bank), svc: bal('svc_rev'), pkg: bal('pkg_liab'), used: pkgUsed(byId('memberPkgs', 'p1')), left: pkgLeft(byId('memberPkgs', 'p1')), C: C.map(c => [c.staffId, c.n, c.base, c.comm]), cexp: bal('comm_exp'), cpay: bal('comm_pay'), tb: tb() };
  })()`);
  assert.equal(r.bank, 350000 + 36000 + 1700000);
  assert.equal(r.svc, -(350000 + 36000 + 170000));
  assert.equal(r.pkg, -(1700000 - 170000));
  assert.deepEqual([r.used, r.left], [1, 9]);
  assert.deepEqual(r.C, [['e2', 2, 370000, 50000 + 42500], ['e1', 1, 150000, 30000]]);
  assert.deepEqual([r.cexp, r.cpay], [122500, -122500]);
  assert.equal(r.tb, 0);
});

test('SPBU: totalisator → liter & penjualan, selisih setoran, stok buku vs dipping, HPP rata-rata, jurnal shift', () => {
  const run = ctx(['fuel']);
  const r = run(`(() => {
    DB.company.fuel = { products: [{ id: 'px', name: 'Pertalite', price: 10000, cost: 9500 }], tanks: [{ id: 't1', name: 'T1 Pertalite', productId: 'px', capacity: 30000, opening: 10000 }], nozzles: [{ id: 'n1', tankId: 't1', label: '1A', opening: 500000 }, { id: 'n2', tankId: 't1', label: '1B', opening: 200000 }], tolerance: 0.5 };
    put(fuelDeliveryOps({ id: 'd1', date: '2026-09-01', shift: 1, tankId: 't1', ref: 'LO-1', liters: 8000, costPerL: 9700, payAcct: bank }));
    const s1 = { id: 'f1', date: '2026-09-01', shift: 1, operatorId: 'e1', readings: { n1: 501500, n2: 201000 }, dips: { t1: 15480 }, prices: { px: 10000 }, deposit: 20000000, noncash: 4950000, depositAcct: bank };
    put([{ coll: 'fuelShifts', data: s1 }]);
    const C = fuelShiftCalc(s1); const j = fuelShiftJournal(s1); put([{ coll: 'journals', data: j }, { coll: 'fuelShifts', data: { ...s1, journalId: j.id } }]);
    const s2 = { id: 'f2', date: '2026-09-01', shift: 2, operatorId: 'e2', readings: { n1: 502000 }, dips: {}, prices: { px: 10000 }, deposit: 5000000, noncash: 0, depositAcct: bank };
    put([{ coll: 'fuelShifts', data: s2 }]); const C2 = fuelShiftCalc(s2);
    return { rows: C.rows.map(x => [x.open, x.close, x.liters, x.value]), sales: C.sales, diff: C.diff, t: [C.tanks[0].sold, C.tanks[0].book, C.tanks[0].loss, C.tanks[0].tol, C.tanks[0].over, C.tanks[0].cost, C.tanks[0].cogs, C.tanks[0].lossCost],
      inv: bal('fuel_inv'), rev: bal('fuel_rev'), cogs: bal('fuel_cogs'), loss: bal('fuel_loss'), edc: bal('fuel_edc'), short: bal('op_short'), tb: tb(),
      s2: [C2.rows[0].open, C2.rows[0].liters, C2.rows[1].liters, C2.tanks[0].book, C2.diff] };
  })()`);
  assert.deepEqual(r.rows, [[500000, 501500, 1500, 15000000], [200000, 201000, 1000, 10000000]]);
  assert.equal(r.sales, 25000000);
  assert.equal(r.diff, -50000);
  const avg = Math.round((10000 * 9500 + 8000 * 9700) / 18000 * 100) / 100;
  assert.deepEqual(r.t, [2500, 15500, 20, 12.5, true, avg, Math.round(2500 * avg), Math.round(20 * avg)]);
  assert.deepEqual([r.rev, r.edc, r.short], [-25000000, 4950000, 50000]);
  assert.equal(r.inv, 8000 * 9700 - Math.round(2500 * avg) - Math.round(20 * avg));
  assert.deepEqual([r.cogs, r.loss], [Math.round(2500 * avg), Math.round(20 * avg)]);
  assert.equal(r.tb, 0);
  assert.deepEqual(r.s2, [501500, 500, 0, 15480 - 500, 0]);
});

test('percetakan: up, inschiet, plano, plat, ongkos cetak, finishing, banner per m², DP & pelunasan', () => {
  const run = ctx(['print']);
  const r = run(`(() => {
    const sp = { product: 'brosur', qty: 5000, w: 21, h: 29.7, pages: 1, bleed: 0.3, sheetW: 32.5, sheetH: 48, perPlano: 4, planoPrice: 3500, colorsF: 4, colorsB: 4, wastePct: 3, setupSheets: 50, platePrice: 75000, per1000: 60000, minRun: 1, margin: 30,
      finishing: [{ name: 'Potong', per: 'job', price: 50000 }, { name: 'Lipat', per: 'pcs', price: 20 }] };
    const c = printCalc(sp), ban = printCalc({ product: 'banner', qty: 3, w: 300, h: 100, m2Price: 25000, margin: 40, finishing: [{ name: 'Mata ayam', per: 'pcs', price: 5000 }] });
    const j = { id: 'pj1', number: 'PR-0001', customerId: 'c1', title: 'Brosur PPDB', spec: sp, calc: c, price: c.price, dpPct: 50, projectId: 'prj' };
    put([{ coll: 'printJobs', data: j }]); put(printBillOps(j, { date: '2026-10-01', amount: Math.round(c.price / 2) })); put(printBillOps(j, { date: '2026-10-08', amount: c.price - Math.round(c.price / 2) }));
    return { ups: printUps(21.6, 30.3, 32.5, 48), c, ban, billed: pjBilled(j), rev: bal('print_rev') };
  })()`);
  assert.equal(r.ups, 2);
  assert.deepEqual([r.c.ups, r.c.net, r.c.waste, r.c.sheets, r.c.planos, r.c.paper], [2, 2500, 75 + 100, 2675, 669, 669 * 3500]);
  assert.deepEqual([r.c.plates, r.c.plate, r.c.printing, r.c.finishing], [8, 600000, 3 * 60000 * 8, 50000 + 5000 * 20]);
  assert.equal(r.c.cost, 669 * 3500 + 600000 + 1440000 + 150000);
  assert.equal(r.c.price, Math.round(r.c.cost * 1.3));
  assert.deepEqual([r.ban.area, r.ban.material, r.ban.finishing, r.ban.cost, r.ban.price], [9, 225000, 15000, 240000, 336000]);
  assert.equal(r.billed, r.c.price);
  assert.equal(r.rev, -r.c.price);
});
