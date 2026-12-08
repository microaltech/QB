'use strict';
/* Uji Batch AR: WAPU & SP2D, PPh 15, super deduction & tax allowance, LKPM */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { makeContext } = require('../server/reportvm');

function ctx() {
  const c = makeContext();
  vm.runInContext(`DB = normalizeDB(buildDemoData()); ensureSysAccounts(DB); for (const k of ALL_COLLECTIONS) if (k !== 'accounts' && k !== 'warehouses') DB[k] = [];
    DB.customers.push({ id: 'g1', name: 'Dinas Pendidikan', wapu: 'gov' }, { id: 'c1', name: 'Toko A' });
    var put = ops => { for (const o of ops) { const L = DB[o.coll]; const i = L.findIndex(x => x.id === o.data.id); if (i >= 0) L[i] = o.data; else L.push(o.data); } _ledger = null; };
    var bal = sys => { const a = sysAcct(sys).id; return round2(sum(ledger().filter(x => x.acct === a), x => x.dr - x.cr)); };
    var abal = id => round2(sum(ledger().filter(x => x.acct === id), x => x.dr - x.cr));
    var jr = (date, lines, extra = {}) => put([{ coll: 'journals', data: { id: uid(), number: 'J' + Math.random(), date, lines, ...extra } }]);
    var bank = DB.accounts.find(a => a.type === 'bank').id; var inc = DB.accounts.find(a => a.type === 'income').id; _ledger = null; 0`, c);
  return code => JSON.parse(JSON.stringify(vm.runInContext(code, c)) ?? 'null');
}

test('WAPU: faktur ke pemungut, SP2D dengan PPN dipungut & PPh 22, SPT Masa PPN dan kode Coretax', () => {
  const run = ctx();
  const r = run(`(() => {
    DB.company.defaultTax = 11;
    const g = { id: 'k1', number: 'SPK-01', title: 'Laptop sekolah', customerId: 'g1', value: 200000000, date: '2026-03-01', end: '2026-06-30', pphKind: 'pph22', pphRate: 1.5, status: 'active' };
    put([{ coll: 'govContracts', data: g }]);
    put(govBillOps(g, { date: '2026-03-10', amount: 100000000 }));
    put([{ coll: 'invoices', data: { id: 'n1', number: 'X1', date: '2026-03-12', customerId: 'c1', taxRate: 11, lines: [{ qty: 1, rate: 10000000, taxable: true }] } }]);
    const i = DB.invoices.find(x => x.govId === 'k1'), sp = sp2dSplit(i, g);
    put(sp2dOps(i, g, { no: 'SP2D-9', date: '2026-04-05', depositAcct: bank, ppn: sp.ppn, pph: sp.pph }));
    const mar = ppnMasaYear(2026).find(m => m.m === 3) || ppnMasaYear(2026)[2];
    const ct = (coretaxXML('2026-03-01', '2026-03-31').xml.match(/<TrxCode>[0-9]+</g) || []).join(',');
    return { ct, sp, bal: invoiceBalance(i), st: govStatus(g), wapu: wapuPpn('2026-03-01', '2026-03-31'), bank: abal(bank), pph22: bal('pph22_prepaid'), tax: bal('tax'), ar: round2(sum(DB.invoices, x => invoiceBalance(x))), mar: { wapu: mar.wapu, net: mar.net } };
  })()`);
  assert.deepEqual([r.sp.bal, r.sp.ppn, r.sp.pph, r.sp.net], [111000000, 11000000, 1500000, 98500000]);
  assert.equal(r.bal, 0);
  assert.deepEqual([r.st.billed, r.st.rest, r.st.ppn, r.st.pph, r.st.net], [100000000, 100000000, 11000000, 1500000, 98500000]);
  assert.equal(r.wapu, 11000000);
  assert.equal(r.bank, 98500000);
  assert.equal(r.pph22, 1500000);
  assert.equal(r.tax, -1100000); // PPN keluaran 12,1 jt − dipungut 11 jt = hanya faktur biasa yang tersisa
  assert.equal(r.ar, 11100000);
  assert.equal(r.mar.wapu, 11000000);
  assert.equal(r.ct, '<TrxCode>02<,<TrxCode>04<');
});

test('PPh 15: bruto × tarif, dipotong pencarter, jurnal setor sendiri', () => {
  const run = ctx();
  const r = run(`(() => {
    DB.company.pph15 = { kind: 'ship_dn', accts: [] };
    jr('2026-05-10', [{ acct: bank, debit: 500000000, credit: 0 }, { acct: inc, debit: 0, credit: 500000000 }]);
    put([{ coll: 'invoices', data: { id: 'i1', number: 'F1', date: '2026-05-20', customerId: 'c1', taxRate: 0, lines: [{ qty: 1, rate: 100000000 }] } }]);
    put([{ coll: 'payments', data: { id: 'p1', number: 'P1', date: '2026-05-25', customerId: 'c1', depositAcct: bank, amount: 98800000, applied: [{ docId: 'i1', amount: 98800000, pph: 1200000, pphAcct: sysAcct('pph15_wh').id }] } }]);
    const row = pph15Year(2026).find(x => x.m === 5); put([{ coll: 'journals', data: pph15Journal(row) }]);
    const again = pph15Year(2026).find(x => x.m === 5);
    return { row: [row.gross, row.tax, row.wh, row.self], posted: !!again.j, gross2: again.gross, exp: bal('pph15_exp'), wh: bal('pph15_wh'), pay: bal('pph15'), due: row.due };
  })()`);
  assert.deepEqual(r.row, [600000000, 7200000, 1200000, 6000000]);
  assert.equal(r.posted, true);
  assert.equal(r.gross2, 600000000);
  assert.deepEqual([r.exp, r.wh, r.pay], [7200000, 0, -6000000]);
  assert.equal(r.due, '2026-06-15');
});

test('Insentif pajak: super deduction vokasi & litbang, tax allowance, masuk koreksi fiskal', () => {
  const run = ctx();
  const r = run(`(() => {
    DB.classes.push({ id: 'pr1', kind: 'project', name: 'Magang' }, { id: 'pr2', kind: 'project', name: 'Riset' });
    const ex = DB.accounts.find(a => a.type === 'expense').id;
    jr('2025-06-01', [{ acct: ex, debit: 40000000, credit: 0, projectId: 'pr1' }, { acct: bank, debit: 0, credit: 40000000 }]);
    jr('2025-07-01', [{ acct: ex, debit: 100000000, credit: 0, projectId: 'pr2' }, { acct: bank, debit: 0, credit: 100000000 }]);
    jr('2024-07-01', [{ acct: ex, debit: 999, credit: 0, projectId: 'pr2' }, { acct: bank, debit: 0, credit: 999 }]);
    DB.taxIncentives.push({ id: 't1', kind: 'vokasi', name: 'Magang SMK', projectId: 'pr1' }, { id: 't2', kind: 'rnd', name: 'Riset baterai', projectId: 'pr2', hki: true, kolaborasi: true },
      { id: 't3', kind: 'allowance', name: 'Pabrik', invest: 2000000000, startYear: 2022 }, { id: 't4', kind: 'allowance', name: 'Lama', invest: 1000000000, startYear: 2018 }, { id: 't5', kind: 'vokasi', name: 'Manual', manual: { 2025: 10000000 } });
    const c = DB.taxIncentives.map(x => incentiveCalc(x, 2025));
    DB.company.fiscalManual = { 2025: { items: [{ desc: 'Sumbangan', amount: 5000000 }, { desc: '[Insentif] lama', amount: -1 }] } };
    globalThis.saveCompany = async x => { DB.company = x; }; globalThis.toast = () => {}; globalThis.refresh = () => {};
    incentiveToFiscal(2025); return { c: c.map(x => [x.base, x.pct, x.extra]), items: DB.company.fiscalManual[2025].items };
  })()`);
  assert.deepEqual(r.c, [[40000000, 100, 40000000], [100000000, 175, 175000000], [2000000000, 5, 100000000], [1000000000, 5, 0], [10000000, 100, 10000000]]);
  assert.equal(r.items.length, 5);
  assert.deepEqual(r.items[0], { desc: 'Sumbangan', amount: 5000000 });
  assert.equal(r.items.filter(i => i.desc.startsWith('[Insentif] ')).reduce((a, i) => a + i.amount, 0), -325000000);
});

test('LKPM: realisasi investasi per kategori, pembiayaan, tenaga kerja, ekspor', () => {
  const run = ctx();
  const r = run(`(() => {
    const mk = (id, code, name) => { DB.accounts.push({ id, code, name, type: 'fa' }); return id; };
    const land = mk('fl', '1-9001', 'Tanah'), bld = mk('fb', '1-9002', 'Bangunan Pabrik'), mch = mk('fm', '1-9003', 'Mesin Produksi');
    const cap = sysAcct('capital').id, loan = DB.accounts.find(a => a.type === 'ltl')?.id || (DB.accounts.push({ id: 'll', code: '2-9001', name: 'Pinjaman Bank', type: 'ltl' }), 'll');
    jr('2026-01-15', [{ acct: land, debit: 500000000, credit: 0 }, { acct: bank, debit: 0, credit: 500000000 }]);
    jr('2026-04-10', [{ acct: bld, debit: 300000000, credit: 0 }, { acct: mch, debit: 200000000, credit: 0 }, { acct: bank, debit: 0, credit: 500000000 }]);
    jr('2026-04-11', [{ acct: bank, debit: 1000000000, credit: 0 }, { acct: cap, debit: 0, credit: 600000000 }, { acct: loan, debit: 0, credit: 400000000 }]);
    DB.employees.push({ id: 'e1', name: 'A', active: true }, { id: 'e2', name: 'B', active: true }, { id: 'e3', name: 'John', active: true });
    DB.company.lkpm = { nib: '123', status: 'PMA', kbli: '10750', plan: { land: 500000000, building: 500000000, machine: 500000000, other: 0, wc: 500000000 }, tka: ['e3'], wc: { '2026-04': 50000000 } };
    put([{ coll: 'invoices', data: { id: 'x1', number: 'E1', date: '2026-05-01', customerId: 'c1', currency: 'USD', fxRate: 16000, taxRate: 0, lines: [{ qty: 1, rate: 1000 }] } },
      { coll: 'invoices', data: { id: 'x2', number: 'L1', date: '2026-05-02', customerId: 'c1', taxRate: 0, lines: [{ qty: 1, rate: 4000000 }] } }]);
    const L = lkpmCalc('2026-04-01', '2026-06-30');
    return { per: L.per, cum: L.cum, wc: L.wc, totPer: L.totPer, totCum: L.totCum, plan: L.plan, pct: Math.round(L.pct), eq: L.eqIn, loan: L.loanIn, tki: L.tki, tka: L.tka, exp: L.exp, sales: L.sales, due: L.due };
  })()`);
  assert.deepEqual(r.per, { land: 0, building: 300000000, machine: 200000000, other: 0 });
  assert.deepEqual(r.cum, { land: 500000000, building: 300000000, machine: 200000000, other: 0 });
  assert.equal(r.wc, 50000000);
  assert.equal(r.totPer, 550000000);
  assert.equal(r.totCum, 1000000000);
  assert.equal(r.plan, 2000000000);
  assert.equal(r.pct, 50);
  assert.deepEqual([r.eq, r.loan], [600000000, 400000000]);
  assert.deepEqual([r.tki, r.tka], [2, 1]);
  assert.equal(r.exp, 16000000);
  assert.equal(r.sales, 20000000);
  assert.equal(r.due, '2026-07-10');
});
