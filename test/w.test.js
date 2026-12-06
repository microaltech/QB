'use strict';
/* Uji Batch W: SPT Masa PPN, draf SPT 1771, e-Meterai, SAK EMKM / ISAK 35, zakat */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { makeContext } = require('../server/reportvm');

const ctx = makeContext();
const run = code => JSON.parse(JSON.stringify(vm.runInContext(code, ctx)) ?? 'null');
const fresh = () => run(`DB = normalizeDB(buildDemoData()); ensureSysAccounts(DB); _ledger = null; 0`);

test('SPT Masa PPN: kompensasi lebih bayar berantai & sama dengan rekap PPN', () => {
  fresh();
  const r = run(`(() => {
    const y = +todayISO().slice(0, 4), base = ppnByMonth(y);
    DB.company.ppnComp = { [y]: 5000000 };
    const rows = ppnMasaYear(y);
    let carry = 5000000, ok = true;
    rows.forEach((x, i) => { const net = Math.round((base[i].out - base[i].inp - carry) * 100) / 100; if (Math.abs(net - x.net) > 0.01 || x.compIn !== carry) ok = false; carry = net < 0 ? -net : 0; });
    const m = rows.find(x => x.out > 0) || rows[0], L = ppnMasaLamp(m.s, m.e);
    return { ok, n: rows.length, due: rows[0].due, a2ppn: Math.round(sum(L.a2, x => x.ppn)), out: Math.round(m.out), b2ppn: Math.round(sum(L.b2, x => x.ppn)), inp: Math.round(m.inp), dppT: m.dppTaxed >= 0 };
  })()`);
  assert.ok(r.ok, 'rantai kompensasi'); assert.equal(r.n, 12);
  assert.match(r.due, /^\d{4}-02-(28|29)$/, 'batas Januari = akhir Februari');
  assert.ok(Math.abs(r.a2ppn - r.out) <= 2, `A2 ${r.a2ppn} = keluaran ${r.out}`);
  assert.ok(Math.abs(r.b2ppn - r.inp) <= 2, `B2 ${r.b2ppn} = masukan ${r.inp}`);
});

test('draf SPT 1771: Lampiran I konsisten dengan koreksi fiskal', () => {
  fresh();
  const r = run(`(() => {
    const y = +todayISO().slice(0, 4), X = spt1771(y), F = X.F, L = X.l1;
    return { com: L.commercial, pl: F.pl, fiscal: L.fiscal, calc: Math.round((L.commercial - L.final + L.pos - L.neg) * 100) / 100, pkp: F.pkp, l1a: X.l1a.length, assets: DB.assets.length, dep: X.l1a.every(x => x.dep >= 0 && x.book >= 0) };
  })()`);
  assert.ok(Math.abs(r.com - r.pl) < 0.01, `laba komersial ${r.com} vs ${r.pl}`);
  assert.ok(Math.abs(r.calc - r.fiscal) < 0.01);
  assert.equal(r.pkp % 1000, 0);
  assert.equal(r.l1a, r.assets); assert.ok(r.dep);
});

test('e-Meterai: ambang Rp5 juta, perjanjian selalu, faktur opsional', () => {
  fresh();
  const r = run(`(() => {
    const big = { id: 'x1', date: todayISO(), customerId: DB.customers[0].id, taxRate: 0, lines: [{ desc: 'A', qty: 1, rate: 5000001 }] }, small = { ...big, id: 'x2', lines: [{ desc: 'B', qty: 1, rate: 5000000 }] };
    const a = [meteraiNeeded('salesReceipt', big), meteraiNeeded('salesReceipt', small), meteraiNeeded('invoice', big), meteraiNeeded('contract', { value: 1 })];
    DB.company.meterai = { invoices: true }; const b = meteraiNeeded('invoice', big);
    DB.salesReceipts.push(big); const d = meteraiDocs(todayISO(), todayISO()).filter(x => x.d.id === 'x1').map(x => x.st);
    big.meterai = { serial: 'ABC1234567890' }; const e = meteraiDocs(todayISO(), todayISO()).filter(x => x.d.id === 'x1').map(x => x.st);
    return { a, b, d, e, pb: meteraiPrintBlock('salesReceipt', big).includes('ABC1234567890'), pb0: meteraiPrintBlock('salesReceipt', small) };
  })()`);
  assert.deepEqual(r.a, [true, false, false, true]); assert.equal(r.b, true);
  assert.deepEqual(r.d, ['needed']); assert.deepEqual(r.e, ['affixed']); assert.ok(r.pb); assert.equal(r.pb0, '');
});

test('SAK EMKM & ISAK 35 seimbang; zakat mengikuti nisab', () => {
  fresh();
  const r = run(`(() => {
    const T = todayISO(), P = emkmPosition(T), bs = Math.round(P.ta - P.tl - P.te);
    const inc = DB.accounts.find(a => a.type === 'income'), exp = DB.accounts.find(a => a.type === 'expense');
    DB.company.isak35 = { restrictedIncome: [inc.id], restrictedExpense: [exp.id], restrictedEquity: [] };
    const N = npNetAssets(T), np = Math.round(P.ta - P.tl - N.endU - N.endR);
    const fy = fiscalYearStart(T), S = npSplit(fy, T), pl = plSummary(fy, T).net;
    const reps = ['emkm_fp', 'emkm_pl', 'emkm_calk', 'np_fp', 'np_ci', 'np_na'].map(k => { const o = {}; REPORT_EXT[k](o, { asOf: T, range: { from: fy, to: T } }); return k + ':' + (o.html.length > 100 && !!o.csv); });
    DB.company.zakat = { goldPrice: 1, rate: 2.5 }; const z1 = zakatCalc(T);
    DB.company.zakat = { goldPrice: 1e15 }; const z2 = zakatCalc(T);
    return { bs, np, split: Math.round(S.U + S.R - pl), reps, z1: [z1.zakat, Math.round(z1.base * 0.025)], z2: z2.zakat };
  })()`);
  assert.equal(r.bs, 0, 'posisi keuangan EMKM seimbang'); assert.equal(r.np, 0, 'ISAK 35 seimbang'); assert.equal(r.split, 0, 'surplus total = laba');
  assert.ok(r.reps.every(x => x.endsWith('true')), r.reps.join(' '));
  assert.ok(Math.abs(r.z1[0] - r.z1[1]) <= 1); assert.equal(r.z2, 0);
});
