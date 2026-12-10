'use strict';
/* Uji Batch AE: pajak tangguhan PSAK 46, PBJT, transaksi pihak afiliasi */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { makeContext } = require('../server/reportvm');

function ctx(demo = true) {
  const c = makeContext();
  vm.runInContext(`DB = normalizeDB(buildDemoData()); ensureSysAccounts(DB); if (!${demo}) { for (const k of ALL_COLLECTIONS) if (k !== 'accounts') DB[k] = []; } _ledger = null;
    var apply = ops => { for (const o of ops) { const L = DB[o.coll]; if (o.delete) { const i = L.findIndex(x => x.id === o.id); if (i >= 0) L.splice(i, 1); continue; } const i = L.findIndex(x => x.id === o.data.id); if (i >= 0) L[i] = o.data; else L.push(o.data); } _ledger = null; }; 0`, c);
  return code => JSON.parse(JSON.stringify(vm.runInContext(code, c)) ?? 'null');
}

test('penyusutan fiskal per kelompok harta: garis lurus & saldo menurun, tahun pertama prorata bulan', () => {
  const run = ctx(false);
  const r = run(`(() => {
    const a = { id: 'x', name: 'Laptop', cost: 48000000, acquisitionDate: '2024-07-15', lifeMonths: 36, method: 'sl', fiscalGroup: 'g1' };
    const sl24 = fiscalDep(a, 2024), sl25 = fiscalDep(a, 2025);
    const d = { ...a, fiscalMethod: 'ddb' }, ddb24 = fiscalDep(d, 2024), ddb25 = fiscalDep(d, 2025), ddb28 = fiscalDep(d, 2028);
    const land = fiscalDep({ id: 't', name: 'Tanah kantor', cost: 1e9, acquisitionDate: '2020-01-01', lifeMonths: 0 }, 2025);
    return { sl: [sl24.dep, sl24.book, sl25.dep, sl25.book], ddb: [ddb24.dep, ddb25.dep, ddb28.book], land: [land.g, land.book],
      guess: [fiscGroupOf({ name: 'Gedung', lifeMonths: 240 }), fiscGroupOf({ name: 'Mobil', lifeMonths: 96 }), fiscGroupOf({ name: 'Mesin', lifeMonths: 120 })] };
  })()`);
  // garis lurus 4 thn: 1 jt/bulan; 2024 = 6 bulan (Jul–Des)
  assert.deepEqual(r.sl, [6000000, 42000000, 12000000, 30000000]);
  // saldo menurun 50%: 2024 = 48 jt × 50% × 6/12 = 12 jt; 2025 = 36 jt × 50% = 18 jt; habis di tahun terakhir
  assert.deepEqual(r.ddb, [12000000, 18000000, 0]);
  assert.deepEqual(r.land, ['land', 1e9]);
  assert.deepEqual(r.guess, ['bperm', 'g2', 'g3']);
});

test('pajak tangguhan: beda temporer aset & provisi, jurnal penyesuaian, rekonsiliasi tarif efektif', () => {
  const run = ctx(false);
  const r = run(`(() => {
    const fa = DB.accounts.find(a => a.type === 'fa'), dep = DB.accounts.find(a => /Penyusutan/.test(a.name) && a.type === 'expense'), bank = DB.accounts.find(a => a.type === 'bank'), inc = DB.accounts.find(a => a.type === 'income');
    const acc = DB.accounts.find(a => /Akumulasi/.test(a.name));
    // aset 48 jt, komersial 8 thn (6 jt/thn), fiskal kelompok 1 (4 thn, 12 jt/thn) → nilai buku fiskal lebih rendah → liabilitas pajak tangguhan
    DB.assets.push({ id: 'as1', name: 'Komputer server', cost: 48000000, acquisitionDate: '2024-01-10', lifeMonths: 96, method: 'sl', assetAcct: fa.id, accumAcct: acc.id, expenseAcct: dep.id, fiscalGroup: 'g1' });
    // provisi garansi 10 jt → aset pajak tangguhan
    const wp = { id: 'wp', code: '2-2700', name: 'Provisi Garansi', type: 'ocl', sys: 'warranty_prov' }; DB.accounts.push(wp);
    const we = DB.accounts.find(a => a.type === 'expense' && !a.sys);
    DB.journals.push({ id: 'jp', number: 'JU-P', date: '2025-12-31', lines: [{ acct: we.id, debit: 10000000, credit: 0 }, { acct: wp.id, debit: 0, credit: 10000000 }] });
    DB.journals.push({ id: 'js', number: 'JU-S', date: '2025-06-30', lines: [{ acct: bank.id, debit: 500000000, credit: 0 }, { acct: inc.id, debit: 0, credit: 500000000 }] });
    _ledger = null;
    const D = deferredTax(2025);
    const before = [D.assets[0].C.book, D.assets[0].F.book, D.assets[0].diff, D.assets[0].dt, D.prov[0].diff, D.prov[0].dt, D.dta, D.dtl, D.adjDta, D.adjDtl, D.depDiff];
    // jurnal penyesuaian (seperti dtPost)
    const A = sysAcct('dta').id, L = sysAcct('dtl').id, E = sysAcct('tax_def').id;
    DB.journals.push({ id: 'jd', number: 'JU-D', date: '2025-12-31', defTaxYear: 2025, lines: [{ acct: A, debit: D.adjDta, credit: 0 }, { acct: L, debit: 0, credit: D.adjDtl }, { acct: E, debit: D.adjDtl - D.adjDta, credit: 0 }] });
    _ledger = null;
    const D2 = deferredTax(2025), R = taxRateRecon(2025);
    return { before, after: [D2.adjDta, D2.adjDtl], recon: [R.pbt, R.theo, R.defExp, R.cur, R.total, Math.round(R.theo + R.nd + R.fin + R.fac + R.other - R.total)], pl: fiscalCalc(2025).pl };
  })()`);
  // komersial: 48 − 2×6 = 36 jt; fiskal: 48 − 2×12 = 24 jt; beda −12 jt → LPT 2,64 jt
  assert.deepEqual(r.before, [36000000, 24000000, -12000000, -2640000, 10000000, 2200000, 2200000, 2640000, 2200000, 2640000, -6000000]);
  assert.deepEqual(r.after, [0, 0]);
  // beban pajak tangguhan tidak mengubah laba sebelum pajak untuk koreksi fiskal
  assert.equal(r.pl, r.recon[0]);
  assert.equal(r.recon[5], 0);
});

test('PBJT: penjualan berpajak daerah tidak masuk PPN, diposting ke Utang PBJT, rekap per daerah & masa', () => {
  const run = ctx(false);
  const r = run(`(() => {
    DB.company.pbjt = { enabled: true, rate: 10, kind: 'food', dueDay: 15, pos: true, regions: [{ id: 'bdg', name: 'Kota Bandung', npwpd: 'P123', locIds: ['locB'] }, { id: 'jkt', name: 'DKI Jakarta', npwpd: '', locIds: ['locJ'] }] };
    const bank = DB.accounts.find(a => a.type === 'bank');
    DB.customers.push({ id: 'c', name: 'Umum' });
    DB.salesReceipts.push({ id: 's1', number: 'SR-1', date: '2025-03-02', customerId: 'c', depositAcct: bank.id, taxRate: 10, taxKind: 'pbjt', locationId: 'locB', lines: [{ desc: 'Makan', qty: 1, rate: 200000, taxable: true }] });
    DB.salesReceipts.push({ id: 's2', number: 'SR-2', date: '2025-03-03', customerId: 'c', depositAcct: bank.id, taxRate: 10, taxKind: 'pbjt', locationId: 'locJ', lines: [{ desc: 'Makan', qty: 1, rate: 100000, taxable: true }] });
    DB.salesReceipts.push({ id: 's3', number: 'SR-3', date: '2025-03-04', customerId: 'c', depositAcct: bank.id, taxRate: 11, lines: [{ desc: 'Barang', qty: 1, rate: 1000000, taxable: true }] });
    _ledger = null;
    const P = sysAcct('pbjt').id, T = sysAcct('tax').id, bm = balancesMap('2025-01-01', '2025-12-31');
    const rows = pbjtYear(2025), ppn = ppnByMonth(2025)[2], pm = ppnMasaYear(2025)[2];
    DB.journals.push({ id: 'jp', number: 'JU-1', date: '2025-04-10', pbjtPeriod: '2025-03', pbjtRegion: 'bdg', lines: [{ acct: P, debit: 20000, credit: 0 }, { acct: bank.id, debit: 0, credit: 20000 }] }); _ledger = null;
    const rows2 = pbjtYear(2025);
    const dl = taxDeadlines('2025-04-01', '2025-04-30').filter(t => t.kind === 'pbjt').map(t => [t.action, t.date, t.amount]);
    return { bal: [bm[P], bm[T]], rows: rows.map(x => [x.region.id, x.dpp, x.tax]), ppn: [ppn.dppOut, ppn.out, pm.dppTaxed, pm.dppFree], paid: rows2.map(x => x.paid), pos: posTax(), fp: ppnTax(DB.salesReceipts[0]), dl };
  })()`);
  assert.deepEqual(r.bal, [30000, 110000]);
  assert.deepEqual(r.rows, [['bdg', 200000, 20000], ['jkt', 100000, 10000]]);
  assert.deepEqual(r.ppn, [1000000, 110000, 1000000, 300000]);
  assert.deepEqual(r.paid, [20000, 0]);
  assert.deepEqual(r.pos, { rate: 10, name: 'PBJT', kind: 'pbjt' });
  assert.equal(r.fp, 0);
  assert.ok(r.dl.some(([a, , amt]) => a === 'setor' && amt === 30000));
});

test('transaksi afiliasi: ikhtisar per kategori, ambang TP Doc, CUP internal', () => {
  const run = ctx(false);
  const r = run(`(() => {
    const bank = DB.accounts.find(a => a.type === 'bank'), exp = DB.accounts.find(a => a.type === 'expense');
    const roy = { id: 'roy', code: '6-9500', name: 'Beban Royalti Merek', type: 'expense' }; DB.accounts.push(roy);
    DB.items.push({ id: 'it', name: 'Kursi', type: 'inventory', price: 1000000, cost: 600000 });
    DB.customers.push({ id: 'rel', name: 'PT Saudara', related: { rel: 'sister', country: 'Singapura', lowTax: true, method: 'CUP' } }, { id: 'ind', name: 'Toko Lain' });
    DB.vendors.push({ id: 'par', name: 'Induk Ltd', related: { rel: 'parent', country: 'Belanda' } });
    DB.invoices.push({ id: 'i1', number: 'I1', date: '2025-02-01', customerId: 'rel', taxRate: 0, lines: [{ itemId: 'it', qty: 100, rate: 800000 }] });
    DB.invoices.push({ id: 'i2', number: 'I2', date: '2025-02-02', customerId: 'ind', taxRate: 0, lines: [{ itemId: 'it', qty: 50, rate: 1000000 }] });
    DB.bills.push({ id: 'b1', number: 'B1', date: '2025-03-01', vendorId: 'par', lines: [{ acct: roy.id, qty: 1, rate: 6000000000 }, { acct: exp.id, qty: 1, rate: 500000000 }] });
    _ledger = null;
    const T = tpTransactions(2025), Th = tpThresholds(2025), C = tpCup(2025);
    const rel = T.find(x => x.p.id === 'rel'), par = T.find(x => x.p.id === 'par');
    return { rel: [rel.sales.goods, rel.ar, rel.goods], par: [par.purch.intang, par.purch.svc, par.other, par.ap], tests: Th.tests.map(t => t.hit), req: Th.required, cup: C.map(x => [x.pr, x.pu, Math.round(x.diff), x.adj, Math.round(x.gmR), Math.round(x.gmU)]) };
  })()`);
  assert.deepEqual(r.rel, [80000000, 80000000, 80000000]);
  assert.deepEqual(r.par, [6000000000, 500000000, 6500000000, 6500000000]);
  assert.deepEqual(r.tests, [false, false, true, true]);
  assert.equal(r.req, true);
  assert.deepEqual(r.cup, [[800000, 1000000, -20, 20000000, 25, 40]]);
});
