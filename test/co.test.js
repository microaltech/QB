'use strict';
/* Uji Batch CO: pengelola pasar & bank sampah */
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
    apply(indAcctOps('pasar')); apply(indAcctOps('bsampah')); DB.company.taxRate = 11; 0`, c);
  return code => JSON.parse(JSON.stringify(vm.runInContext(code, c)) ?? 'null');
}


test('Pasar: sewa & hak pakai, tagihan dengan iuran dan sub-meter, segel & buka segel, pengosongan, retribusi PKL; bank sampah: setoran, tabungan, jual ke pengepul, susut', () => {
  const run = ctx();
  const r = run(`(() => { const C = DB.customers; let n = 0;
  const pay = inv => apply([{ coll: 'payments', data: { id: 'P' + (++n), number: 'PAY-' + n, date: '2026-12-15', customerId: inv.customerId, amount: invoiceBalance(inv), method: 'Tunai', depositAcct: cash, currency: HOME_CUR, fxRate: 1, applied: [{ docId: inv.id, amount: invoiceBalance(inv) }] } }]);
  const U = {}; for (const [no, k, kwh, m3] of [['K1', 'kios', 100, 10], ['K2', 'kios', 0, 0], ['L1', 'los', 0, 0], ['L2', 'los', 0, 0]]) U[no] = apply(psrUnitOps({ number: no, kind: k, block: 'A', kwh, m3 }))[0].data.id;
  const eDupU = err(() => psrUnitOps({ number: 'k1', kind: 'kios' }));
  apply(psrAssignOps(byId('psrUnits', U.K1), { customerId: C[0].id, scheme: 'sewa', rent: 1500000 }, { date: '2026-09-01' }));
  const hak = apply(psrAssignOps(byId('psrUnits', U.K2), { customerId: C[1].id, scheme: 'hak', value: 60000000, years: 5 }, { date: '2026-09-01' }))[0].data;
  apply(psrAssignOps(byId('psrUnits', U.L1), { customerId: C[2].id, scheme: 'sewa', rent: 400000 }, { date: '2026-09-01' }));
  const eBusy = err(() => psrAssignOps(byId('psrUnits', U.K1), { customerId: C[2].id, scheme: 'sewa', rent: 1 }, { date: '2026-09-01' }));
  const bill = (m, i) => apply(psrBillOps(m, { [U.K1]: { kwh: 100 + 100 * i, m3: 10 + 5 * i }, [U.K2]: { kwh: 50 * i, m3: 2 * i } }, {}));
  const runs = ['2026-09', '2026-10', '2026-11'].map((m, i) => bill(m, i + 1).find(o => o.coll === 'psrRuns').data.total);
  const eDupM = err(() => bill('2026-09', 1)), eMeter = err(() => psrBillOps('2026-12', { [U.K1]: { kwh: 50, m3: 30 }, [U.K2]: { kwh: 200, m3: 8 } }, {}));
  const k1Sep = DB.invoices.find(i => i.psrUnitId === U.K1 && i.psrMonth === '2026-09'), lines = k1Sep.lines.map(l => [l.qty, l.rate]);
  DB.invoices.filter(i => i.psrUnitId === U.K1).forEach(pay);
  const eSealK1 = err(() => psrSealOps(byId('psrUnits', U.K1), { date: '2026-12-15' }));
  apply(psrSealOps(byId('psrUnits', U.L1), { date: '2026-12-15' }));
  const dec = bill('2026-12', 4).find(o => o.coll === 'psrRuns').data;
  const eUnseal = err(() => psrUnsealOps(byId('psrUnits', U.L1), { date: '2026-12-16' }));
  DB.invoices.filter(i => i.psrUnitId && invoiceBalance(i) > 0 && !(i.psrUnitId === U.K1 && i.psrMonth === '2026-12')).forEach(pay);
  apply(psrUnsealOps(byId('psrUnits', U.L1), { date: '2026-12-16' }));
  const eOutK1 = err(() => psrVacateOps(byId('psrUnits', U.K1), { date: '2026-12-31' }));
  const out = apply(psrVacateOps(byId('psrUnits', U.K2), { date: '2026-12-31' }))[0].data.lines[0].debit;
  apply(psrRetribOps({ date: '2026-12-14', zone: 'A', count: 40, rate: 5000, amount: 190000, bank: cash }));
  const eRet = err(() => psrRetribOps({ date: '2026-12-14', zone: 'a', count: 1, rate: 1, bank: cash })), eOver = err(() => psrRetribOps({ date: '2026-12-15', zone: 'B', count: 10, rate: 5000, amount: 60000, bank: cash }));
  const K = psrStats('2026-12-31'), pasar = ['psr_rent', 'psr_fee', 'psr_util', 'psr_right', 'psr_unearned', 'psr_retrib'].map(bal);
  /* Bank sampah */
  const pet = apply(bskTypeOps({ code: 'pet', name: 'Botol PET', buy: 3000, sell: 4000 }))[0].data.id, kds = apply(bskTypeOps({ code: 'KDS', name: 'Kardus', buy: 1500, sell: 2000 }))[0].data.id;
  const eLow = err(() => bskTypeOps({ code: 'X', name: 'X', buy: 2000, sell: 1000 })), eDupT = err(() => bskTypeOps({ code: 'PET', name: 'X', buy: 1, sell: 2 }));
  const s1 = apply(bskSaverOps({ name: 'Bu Ani' }))[0].data, s2 = apply(bskSaverOps({ name: 'Pak Budi' }))[0].data;
  apply(bskDepositOps(s1, [{ typeId: pet, kg: 10 }, { typeId: kds, kg: 20 }], { date: '2026-12-01' }));
  apply(bskDepositOps(s2, [{ typeId: pet, kg: 5.5 }, { typeId: kds, kg: '' }], { date: '2026-12-02' }));
  apply([{ coll: 'bskTypes', data: { ...byId('bskTypes', pet), buy: 3200 } }]);
  apply(bskDepositOps(byId('bskSavers', s2.id), [{ typeId: pet, kg: 4.5 }], { date: '2026-12-03' }));
  const eEmpty = err(() => bskDepositOps(s1, [{ typeId: pet, kg: 0 }], { date: '2026-12-03' }));
  apply(bskWithdrawOps(s1, { date: '2026-12-05', amount: 25000, bank: cash }));
  const eWd = err(() => bskWithdrawOps(s2, { date: '2026-12-05', amount: 40000, bank: cash }));
  const eSell = err(() => bskSellOps(C[0].id, [{ typeId: pet, kg: 30, price: 4000 }], { date: '2026-12-10' }));
  const inv = apply(bskSellOps(C[0].id, [{ typeId: pet, kg: 12, price: 4000 }, { typeId: kds, kg: 20, price: 2100 }], { date: '2026-12-10' })).find(o => o.coll === 'invoices').data;
  apply(bskCountOps({ [pet]: 7.5, [kds]: '' }, { date: '2026-12-12' }));
  const eCnt = err(() => bskCountOps({ [pet]: 7.5 }, { date: '2026-12-12' }));
  const B = bskStats('2026-12'), T = DB.bskTypes.map(t => [t.code, t.kg, t.value]);
  return { eDupU, eBusy, hak: salesTotals(hak).total, runs, eDupM, eMeter, lines, eSealK1, dec: [dec.units, dec.total, dec.amort], eUnseal, eOutK1, out, eRet, eOver,
    K: [K.units, K.occ, K.occPct, K.sealed, K.ar, K.unearned, K.retrib, K.short], pasar, st: Object.values(U).map(id => byId('psrUnits', id).status),
    eLow, eDupT, saldo: [bskBal(s1.id), bskBal(s2.id)], eEmpty, eWd, eSell, inv: salesTotals(inv).total, eCnt, T, B: [B.savers, B.active, B.savings, B.stockKg, B.stockVal, B.inKg, B.inVal, B.out, B.soldKg, B.rev, B.margin, B.marginPct],
    wb: ['wb_stock', 'wb_save', 'wb_margin', 'wb_shrink'].map(bal), tb: tb() }; })()`);
  assert.match(r.eDupU, /sudah ada/); assert.match(r.eBusy, /sedang sewa/); assert.equal(r.hak, 60000000);
  assert.deepEqual(r.runs, [2451000, 2451000, 2451000]); assert.match(r.eDupM, /sudah diterbitkan/); assert.match(r.eMeter, /lebih kecil/);
  assert.deepEqual(r.lines, [[1, 1500000], [1, 50000], [1, 30000], [100, 1700], [5, 8000]]);
  assert.match(r.eSealK1, /minimal 3 tagihan \(saat ini 0\)/); assert.deepEqual(r.dec, [2, 1971000, 1000000]);
  assert.match(r.eUnseal, /Rp.1\.440\.000/); assert.match(r.eOutK1, /Rp.1\.790\.000/); assert.equal(r.out, 56000000);
  assert.match(r.eRet, /sudah dicatat/); assert.match(r.eOver, /Rp.50\.000/);
  assert.deepEqual(r.K, [4, 2, 50, 0, 1790000, 0, 190000, 10000]); assert.deepEqual(r.pasar, [7200000, 880000, 1244000, 60000000, 0, 190000]);
  assert.deepEqual(r.st, ['rented', 'vacant', 'rented', 'vacant']);
  assert.match(r.eLow, /lebih rendah/); assert.match(r.eDupT, /sudah ada/); assert.deepEqual(r.saldo, [35000, 30900]);
  assert.match(r.eEmpty, /minimal satu/); assert.match(r.eWd, /Rp.30\.900/); assert.match(r.eSell, /hanya 20 kg/); assert.equal(r.inv, 90000);
  assert.match(r.eCnt, /Tidak ada selisih/); assert.deepEqual(r.T, [['PET', 7.5, 22837.5], ['KDS', 0, 0]]);
  assert.deepEqual(r.B, [2, 2, 65900, 7.5, 22837.5, 40, 90900, 25000, 32, 90000, 23460, 26.07]);
  assert.deepEqual(r.wb, [22837.5, 65900, 23460, 1522.5]); assert.equal(r.tb, 0);
});
