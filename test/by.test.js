'use strict';
/* Uji Batch BY: notaris/PPAT & kantor hukum */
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
    apply(indAcctOps('notaris')); apply(indAcctOps('lawfirm')); 0`, c);
  return code => JSON.parse(JSON.stringify(vm.runInContext(code, c)) ?? 'null');
}

test('Notaris/PPAT: pajak pengalihan, batas honorarium, titipan per akta & rekonsiliasi; kantor hukum: jam, biaya perkara, uang muka sebagai pembayaran, success fee, PPh 23', () => {
  const run = ctx();
  const r = run(`(() => { const C = DB.customers; DB.company.taxRate = 11;
  const est = [ntTaxEstimate(1500000000, 'Jual beli'), ntTaxEstimate(500000000, 'Hibah'), ntTaxEstimate(60000000, 'Jual beli'), ntTaxEstimate(1e9, 'Pendirian PT/CV')];
  const caps = [ntFeeCap('ppat', 1500000000), ntFeeCap('notaris', 80000000), ntFeeCap('notaris', 500000000), ntFeeCap('notaris', 2e9), ntFeeCap('notaris', 0)];
  const d1 = apply(ntDeedOps({ date: '2026-12-02', kind: 'ppat', no: '12', type: 'Jual beli', customerId: C[0].id, object: 'SHM 123', value: 1500000000 }))[0].data;
  const d2 = apply(ntDeedOps({ date: '2026-12-03', kind: 'notaris', no: '5', type: 'Pendirian PT/CV', customerId: C[1].id }))[0].data;
  const eNo = err(() => ntDeedOps({ date: '2026-12-09', kind: 'ppat', no: '12', type: 'Jual beli', customerId: C[0].id }));
  apply(ntTrustOps(byId('ntDeeds', d1.id), { date: '2026-12-02', kind: 'in', amount: 111500000 }));
  apply(ntTrustOps(byId('ntDeeds', d2.id), { date: '2026-12-03', kind: 'in', amount: 2000000 }));
  const eOver = err(() => ntTrustOps(byId('ntDeeds', d2.id), { date: '2026-12-04', kind: 'pay', pay: 'pnbp', amount: 2500000 }));
  apply(ntTrustOps(byId('ntDeeds', d1.id), { date: '2026-12-04', kind: 'pay', pay: 'pph', amount: 37500000, ref: 'NTPN1' }));
  apply(ntTrustOps(byId('ntDeeds', d1.id), { date: '2026-12-04', kind: 'pay', pay: 'bphtb', amount: 71000000 }));
  apply(ntTrustOps(byId('ntDeeds', d2.id), { date: '2026-12-05', kind: 'pay', pay: 'pnbp', amount: 1580000 }));
  apply(ntTrustOps(byId('ntDeeds', d1.id), { date: '2026-12-06', kind: 'refund', amount: 3000000 }));
  const tr = [ntTrustBal(byId('ntDeeds', d1.id)), ntTrustBal(byId('ntDeeds', d2.id))], rec = ntRecon('2026-12-31');
  const eCap = err(() => ntInvoiceOps(byId('ntDeeds', d1.id), { date: '2026-12-06', fee: 16000000 }));
  const ni = apply(ntInvoiceOps(byId('ntDeeds', d1.id), { date: '2026-12-06', fee: 15000000 }))[0].data;
  const eTwice = err(() => ntInvoiceOps(byId('ntDeeds', d1.id), { date: '2026-12-06', fee: 1 }));
  /* Kantor hukum */
  const m = { id: 'M1', number: 'PRK-1', opened: '2026-11-01', status: 'open', customerId: C[2].id, title: 'Gugatan wanprestasi', type: 'lit', billing: 'hourly', rate: 1500000, successPct: 5, time: [], disb: [] };
  const mr = { id: 'M2', number: 'PRK-2', opened: '2026-11-01', status: 'open', customerId: C[3].id, title: 'Retainer korporat', type: 'retainer', billing: 'retainer', retainer: 20000000, time: [], disb: [] };
  apply([{ coll: 'lfMatters', data: m }, { coll: 'lfMatters', data: mr }]);
  apply(lfAdvanceOps(byId('lfMatters', 'M1'), { date: '2026-11-02', amount: 25000000, bank: cash }));
  apply(lfTimeOps(byId('lfMatters', 'M1'), { date: '2026-11-05', lawyer: 'Rudi', hours: 6, desc: 'Gugatan' }));
  apply(lfTimeOps(byId('lfMatters', 'M1'), { date: '2026-11-12', lawyer: 'Sari', hours: 4.5, desc: 'Sidang' }));
  const eHr = err(() => lfTimeOps(byId('lfMatters', 'M1'), { date: '2026-11-12', lawyer: 'Sari', hours: 30 }));
  apply(lfDisbOps(byId('lfMatters', 'M1'), { date: '2026-11-06', desc: 'Panjar biaya perkara', amount: 3500000, bank: cash }));
  const i1 = apply(lfInvoiceOps(byId('lfMatters', 'M1'), { date: '2026-11-30' }))[0].data, t1 = salesTotals(i1);
  apply(lfTimeOps(byId('lfMatters', 'M1'), { date: '2026-12-08', lawyer: 'Rudi', hours: 2 }));
  const i2 = apply(lfInvoiceOps(byId('lfMatters', 'M1'), { date: '2026-12-20', success: Math.round(800000000 * 0.05) }))[0].data, t2 = salesTotals(i2);
  const eNone = err(() => lfInvoiceOps(byId('lfMatters', 'M1'), { date: '2026-12-21' }));
  const i3 = apply(lfInvoiceOps(byId('lfMatters', 'M2'), { date: '2026-12-01', months: 2 }))[0].data, t3 = salesTotals(i3);
  return { est, caps, eNo, eOver, tr, rec, eCap, ni: [salesTotals(ni).total, ni.lines[0].rate], eTwice, eHr,
    i1pay: DB.payments.map(p => [p.amount, p.applied[0].docId === i1.id ? 'i1' : p.applied[0].docId === i2.id ? 'i2' : '?']), bal1: [invoiceBalance(i1), invoiceBalance(i2)], i1: [i1.lines.map(l => [l.desc.slice(0, 22), l.rate, l.taxable]), t1.dpp, t1.tax, t1.total, i1.lfPph23], i2: [i2.lines.map(l => [l.rate, l.taxable]), t2.total, i2.lfPph23], i3: [t3.total, i3.lfPph23],
    calc: lfCalc(byId('lfMatters', 'M1')), stM: byId('lfMatters', 'M1').status,
    bals: ['nt_escrow', 'nt_trust', 'nt_fee', 'lf_disb', 'lf_adv', 'lf_fee', 'lf_success'].map(k => [k, bal(k)]), tb: tb() }; })()`);
  assert.deepEqual(r.est, [{ pph: 37500000, bphtb: 71000000 }, { pph: 0, bphtb: 21000000 }, { pph: 1500000, bphtb: 0 }, { pph: 0, bphtb: 0 }]);
  assert.deepEqual(r.caps, [15000000, 2000000, 7500000, 20000000, null]);
  assert.match(r.eNo, /sudah dipakai/); assert.match(r.eOver, /dana klien lain/); assert.match(r.eCap, /melebihi batas/); assert.match(r.eTwice, /sudah ditagih/); assert.match(r.eHr, /maksimal 24/);
  assert.deepEqual(r.tr, [0, 420000]); assert.deepEqual(r.rec, { bank: 420000, liab: 420000, deeds: 420000, diff: 0 });
  assert.deepEqual(r.ni, [16650000, 15000000]);
  assert.deepEqual(r.i1.slice(1), [19250000, 1732500, 20982500, 315000]); assert.deepEqual(r.i1[0].map(l => [l[1], l[2]]), [[15750000, true], [3500000, false]]);
  assert.deepEqual(r.i1pay, [[20982500, 'i1'], [4017500, 'i2']]); assert.deepEqual(r.bal1, [0, 43712500]);
  assert.deepEqual(r.i2, [[[3000000, true], [40000000, true]], 47730000, 860000]); assert.deepEqual(r.i3, [44400000, 800000]);
  assert.deepEqual([r.calc.fees, r.calc.succ, r.calc.hrs, r.calc.cost, r.calc.margin, r.calc.effRate, r.calc.adv, r.calc.pph23], [18750000, 40000000, 12.5, 4375000, 54375000, 4700000, 0, 1175000]);
  assert.equal(r.stM, 'won');
  assert.deepEqual(Object.fromEntries(r.bals), { nt_escrow: 420000, nt_trust: 420000, nt_fee: 15000000, lf_disb: 0, lf_adv: 0, lf_fee: 58750000, lf_success: 40000000 });
  assert.equal(r.tb, 0);
});
