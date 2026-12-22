'use strict';
/* Uji Batch BV: PPh 22 pedagang online, agensi iklan */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { makeContext } = require('../server/reportvm');

function ctx() {
  const c = makeContext();
  vm.runInContext(`DB = normalizeDB(buildDemoData()); ensureSysAccounts(DB); for (const k of ALL_COLLECTIONS) if (!['accounts', 'warehouses', 'customers', 'vendors'].includes(k)) DB[k] = [];
    var cash = DB.accounts.find(a => a.type === 'bank').id;
    var apply = ops => { for (const o of ops) { const L = DB[o.coll]; if (o.delete) { const j = L.findIndex(x => x.id === o.id); if (j >= 0) L.splice(j, 1); continue; } const i = L.findIndex(x => x.id === o.data.id); if (i >= 0) L[i] = o.data; else L.push(o.data); } _ledger = null; return ops; };
    var tb = () => round2(sum(ledger(), r => num(r.dr) - num(r.cr)));
    var bal = k => acctBalance(sysAcct(k).id);
    var err = f => { try { f(); return ''; } catch (e) { return e.message; } };
    apply(indAcctOps('ol22')); apply(indAcctOps('agency')); 0`, c);
  return code => JSON.parse(JSON.stringify(vm.runInContext(code, c)) ?? 'null');
}

test('PPh 22 PMSE: rekonsiliasi per marketplace, surat pernyataan, kredit ke PPh final UMKM; agensi: agen vs prinsipal, fee, PPh 23, profitabilitas', () => {
  const run = ctx();
  const r = run(`(() => { const C = DB.customers, V = DB.vendors;
  DB.company.taxRate = 11;
  const eNoAcct = err(() => olRecordOps('shopee', '2026-03', { date: '2026-04-10', amount: 1000 }));
  apply([{ coll: 'accounts', data: { id: 'MPS', code: '1-1160', name: 'Saldo Shopee', type: 'bank', mpChannel: 'shopee', active: true } }, { coll: 'accounts', data: { id: 'MPT', code: '1-1161', name: 'Saldo Tokopedia', type: 'bank', mpChannel: 'tokopedia', active: true } }]);
  const rc = (id, ch, date, amt) => ({ coll: 'salesReceipts', data: { id, number: id, date, customerId: C[0].id, depositAcct: ch === 'shopee' ? 'MPS' : 'MPT', mpChannel: ch, mpOrder: id, taxRate: 11, lines: [{ itemId: '', desc: 'x', qty: 1, rate: amt, taxable: true, noStock: true }] } });
  apply([rc('R1', 'shopee', '2026-03-05', 40000000), rc('R2', 'shopee', '2026-03-20', 20000000), rc('R3', 'tokopedia', '2026-03-11', 30000000), rc('R4', 'shopee', '2026-04-02', 10000000)]);
  apply(olRecordOps('shopee', '2026-03', { date: '2026-04-10', amount: 300000, ref: 'BP-1' }));
  apply(olRecordOps('tokopedia', '2026-03', { date: '2026-04-10', amount: 140000, ref: 'BP-2' }));
  const eDupRef = err(() => olRecordOps('shopee', '2026-03', { date: '2026-04-10', amount: 1, ref: 'BP-1' }));
  const rows = olYear('2026').map(r => [r.ch, r.period, r.omzet, r.expected, r.wh, r.diff]);
  const eNoUmkm = err(() => olCreditOps('2026-03', '2026-04-12'));
  DB.company.umkm = { enabled: true, kind: 'pt', since: '2025' };
  const umTax = umkmTax('2026-03');
  const cr = apply(olCreditOps('2026-03', '2026-04-12')).at(-1).data;
  const eCr2 = err(() => olCreditOps('2026-03', '2026-04-12'));
  DB.company.ol22 = { exempt: { 2026: '2026-01-01' } }; const exRow = olRow('shopee', '2026-04'); DB.company.ol22 = {};
  /* Agensi */
  const cA = { id: 'CA', number: 'CMP-0001', customerId: C[0].id, name: 'Peluncuran Produk', start: '2026-05-01', role: 'agent', feePct: 15, budget: 200000000 };
  const cP = { id: 'CP', number: 'CMP-0002', customerId: C[1].id, name: 'Kampanye Lebaran', start: '2026-05-01', role: 'principal', feePct: 10, budget: 0 };
  apply([{ coll: 'agCampaigns', data: cA }, { coll: 'agCampaigns', data: cP }]);
  apply(agMediaOps(cA, { vendorId: V[0].id, date: '2026-05-05', amount: 100000000, desc: 'Spot TV', taxRate: 11 }));
  apply(agMediaOps(cA, { vendorId: V[1].id, date: '2026-05-06', amount: 20000000, desc: 'Digital' }));
  apply(agMediaOps(cP, { vendorId: V[0].id, date: '2026-05-07', amount: 50000000, desc: 'Billboard', taxRate: 11 }));
  const eMedia = err(() => agMediaOps(cA, { vendorId: '', date: '2026-05-05', amount: 1 }));
  const bA = agBills(cA).map(b => b.id), bP = agBills(cP).map(b => b.id);
  const iA = apply(agInvoiceOps(cA, { date: '2026-05-31', billIds: [bA[0]], fixedFee: 5000000, taxRate: 11 }))[0].data;
  const iP = apply(agInvoiceOps(cP, { date: '2026-05-31', billIds: bP, taxRate: 11 }))[0].data;
  const eAgain = err(() => agInvoiceOps(cP, { date: '2026-06-01', billIds: bP }));
  const t = d => { const x = salesTotals(d); return [x.dpp, x.tax, x.total]; };
  return { eNoAcct, eDupRef, rows, eNoUmkm, umTax, cr: [cr.ol22Amt, cr.lines.map(l => [l.debit, l.credit])], eCr2, umPaid: umkmPaid('2026-03'), exRow: [exRow.expected, exRow.exempt], ol22: bal('ol22_pre'),
    eMedia, iA: [iA.lines.map(l => [l.rate, l.taxable]), t(iA), iA.agPph23], iP: [iP.lines.map(l => [l.rate, l.taxable]), t(iP), iP.agPph23], eAgain,
    calcA: agCalc(byId('agCampaigns','CA')), calcP: agCalc(byId('agCampaigns','CP')), bals: ['ag_wip','ag_fee','ag_media_rev','ag_media_cost'].map(k => [k, bal(k)]), tb: tb() }; })()`);
  assert.match(r.eNoAcct, /belum ada/); assert.match(r.eDupRef, /sudah dicatat/); assert.match(r.eNoUmkm, /SPT Tahunan/); assert.match(r.eCr2, /belum dikreditkan/); assert.match(r.eMedia, /Isi media/); assert.match(r.eAgain, /Tidak ada/);
  assert.deepEqual(r.rows, [['shopee', '2026-03', 60000000, 300000, 300000, 0], ['tokopedia', '2026-03', 30000000, 150000, 140000, -10000], ['shopee', '2026-04', 10000000, 50000, 0, -50000]]);
  assert.equal(r.umTax, 450000); assert.deepEqual(r.cr, [440000, [[440000, 0], [0, 440000]]]); assert.equal(r.umPaid, 440000); assert.deepEqual(r.exRow, [0, true]); assert.equal(r.ol22, 0);
  assert.deepEqual(r.iA, [[[100000000, false], [20000000, true]], [120000000, 2200000, 122200000], 400000]);
  assert.deepEqual(r.iP, [[[50000000, true], [5000000, true]], [55000000, 6050000, 61050000], 100000]);
  assert.deepEqual([r.calcA.unbilled, r.calcA.rev, r.calcA.margin, r.calcA.billings, r.calcA.takeRate, r.calcA.budgetUse], [20000000, 20000000, 20000000, 120000000, 16.7, 60]);
  assert.deepEqual([r.calcP.rev, r.calcP.cost, r.calcP.margin, r.calcP.marginPct], [55000000, 50000000, 5000000, 9.1]);
  assert.deepEqual(Object.fromEntries(r.bals), { ag_wip: 20000000, ag_fee: 25000000, ag_media_rev: 50000000, ag_media_cost: 50000000 });
  assert.equal(r.tb, 0);
});
