'use strict';
/* Uji Batch AF: PIB impor, PEB ekspor & DHE, bank garansi & L/C, kurs KMK */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { makeContext } = require('../server/reportvm');

function ctx() {
  const c = makeContext();
  vm.runInContext(`DB = normalizeDB(buildDemoData()); ensureSysAccounts(DB); for (const k of ALL_COLLECTIONS) if (k !== 'accounts') DB[k] = []; _ledger = null; 0`, c);
  return code => JSON.parse(JSON.stringify(vm.runInContext(code, c)) ?? 'null');
}

test('PIB: CIF × kurs, bea masuk, PPN & PPh 22 impor, posting, PPN masukan & kredit PPh 22', () => {
  const run = ctx();
  const r = run(`(() => {
    const bank = DB.accounts.find(a => a.type === 'bank');
    const d = { id: 'p1', kind: 'pib', number: '000123', date: '2025-03-05', vendorId: '', currency: 'USD', fxRate: 16000, pph22Kind: 'api', ppnRate: 11, pnbp: 0,
      lines: [{ desc: 'Mesin', fob: 9000, freight: 800, ins: 200, bm: 5, cukai: 0 }] };
    const c = pibCalc(d);
    DB.customsDocs.push({ ...d, paidDate: '2025-03-06', payAcct: bank.id }); _ledger = null;
    const bm = balancesMap('2025-01-01', '2025-12-31');
    return { c: [c.cifIdr, c.bm, c.nilai, c.ppn, c.pph22, c.total, c.capitalize], acc: ['import_clr', 'vat_in', 'pph22_prepaid'].map(k => bm[sysAcct(k).id]), bank: bm[bank.id],
      ppnIn: ppnByMonth(2025)[2].inp, dppIn: ppnByMonth(2025)[2].dppIn, p22: fiscalCalc(2025).pph22 };
  })()`);
  // CIF 10.000 USD × 16.000 = 160 jt; BM 5% = 8 jt; nilai impor 168 jt; PPN 11% = 18,48 jt; PPh 22 2,5% = 4,2 jt
  assert.deepEqual(r.c, [160000000, 8000000, 168000000, 18480000, 4200000, 30680000, 8000000]);
  assert.deepEqual(r.acc, [8000000, 18480000, 4200000]);
  assert.equal(r.bank, -30680000);
  assert.equal(r.ppnIn, 18480000);
  assert.equal(r.dppIn, 168000000);
  assert.equal(r.p22, 4200000);
});

test('PIB: alokasi bea masuk ke HPP lewat biaya pendaratan menghapus akun penampung', () => {
  const run = ctx();
  const r = run(`(() => {
    const bank = DB.accounts.find(a => a.type === 'bank');
    DB.items.push({ id: 'm', name: 'Mesin', type: 'inventory', cost: 0, qtyStart: 0 });
    DB.goodsReceipts.push({ id: 'g1', number: 'GRN-1', date: '2025-03-06', vendorId: '', lines: [{ itemId: 'm', qty: 2, cost: 80000000 }] });
    DB.customsDocs.push({ id: 'p1', kind: 'pib', number: '9', date: '2025-03-05', currency: 'USD', fxRate: 16000, pph22Kind: 'free', ppnFree: true, grnIds: ['g1'], paidDate: '2025-03-06', payAcct: bank.id, lines: [{ desc: 'Mesin', fob: 10000, bm: 5 }] });
    const d = DB.customsDocs[0], c = pibCalc(d), al = landedAlloc(d.grnIds, c.capitalize, 'value');
    DB.landedCosts.push({ id: 'lc', number: 'LC-1', date: d.paidDate, amount: c.capitalize, acct: sysAcct('import_clr').id, method: 'value', grnIds: d.grnIds, pibId: d.id, alloc: al.map(a => ({ itemId: a.itemId, share: a.share })) });
    _ledger = null;
    const bm = balancesMap(null, '2025-12-31');
    return { st: pibStatus(d).key, clr: bm[sysAcct('import_clr').id] || 0, inv: bm[sysAcct('inventory').id], ppn: c.ppn, p22: c.pph22 };
  })()`);
  assert.equal(r.st, 'paid');
  assert.equal(r.clr, 0);
  assert.equal(r.inv, 168000000);
  assert.deepEqual([r.ppn, r.p22], [0, 0]);
});

test('PEB: DHE diterima, penempatan DHE SDA, status', () => {
  const run = ctx();
  const r = run(`(() => {
    const bank = DB.accounts.find(a => a.type === 'bank');
    DB.customers.push({ id: 'b', name: 'Buyer SG', currency: 'USD' });
    DB.invoices.push({ id: 'e1', number: 'INV-E1', date: '2025-01-10', dueDate: '2025-02-10', customerId: 'b', currency: 'USD', fxRate: 16000, taxRate: 0, lines: [{ desc: 'Batu bara', qty: 1, rate: 50000 }] });
    const p = { id: 'x1', kind: 'peb', number: 'PEB-1', date: '2025-01-11', customerId: 'b', currency: 'USD', fxRate: 16100, invoiceIds: ['e1'], sda: true, dhePct: 100, dheMonths: 12, dhe: [] };
    DB.customsDocs.push(p);
    const s0 = pebStatus(p).key;
    DB.payments.push({ id: 'pay', number: 'PAY-1', date: '2025-02-01', customerId: 'b', currency: 'USD', fxRate: 16200, depositAcct: bank.id, amount: 50000, applied: [{ docId: 'e1', amount: 50000 }] });
    const c1 = pebCalc(p), s1 = pebStatus(p, c1).key;
    p.dhe.push({ date: '2025-02-02', amount: 50000, bank: 'Bank X', until: '2026-02-02' });
    const c2 = pebCalc(p);
    return { s0, s1, s2: pebStatus(p, c2).key, c1: [c1.fob, c1.fobIdr, c1.recv, c1.recvIdr, c1.need, c1.short], c2: c2.short };
  })()`);
  assert.equal(r.s0, 'overdue');
  assert.equal(r.s1, 'partial');
  assert.equal(r.s2, 'paid');
  assert.deepEqual(r.c1, [50000, 805000000, 50000, 810000000, 50000, 50000]);
  assert.equal(r.c2, 0);
});

test('bank garansi & L/C: margin, provisi, pengembalian/klaim, pemakaian L/C, kurs KMK', () => {
  const run = ctx();
  const r = run(`(() => {
    const bank = DB.accounts.find(a => a.type === 'bank'), M = () => sysAcct('bank_margin').id;
    DB.company.kmk = [{ code: 'USD', from: '2025-03-05', to: '2025-03-11', rate: 16350 }, { code: 'USD', from: '2025-03-12', to: '2025-03-18', rate: 16400 }];
    DB.tradeFins.push({ id: 't1', kind: 'perf', number: 'BG-1', bank: 'BRI', amount: 100000000, currency: 'IDR', fxRate: 1, issueDate: '2025-01-01', date: '2025-01-01', expiry: '2025-12-31', margin: 10000000, fee: 500000, acct: bank.id });
    DB.tradeFins.push({ id: 't2', kind: 'lc', number: 'LC-9', bank: 'BNI', vendorId: 'v', amount: 20000, currency: 'USD', fxRate: 16000, issueDate: '2025-02-01', date: '2025-02-01', expiry: '2025-08-01', margin: 0, fee: 0, acct: bank.id });
    DB.vendors.push({ id: 'v', name: 'Supplier CN' });
    DB.bills.push({ id: 'b1', number: 'B1', date: '2025-03-01', vendorId: 'v', currency: 'USD', fxRate: 16000, lcId: 't2', lines: [{ desc: 'x', qty: 1, rate: 12000 }] });
    _ledger = null;
    const b1 = balancesMap(null, '2025-06-30');
    DB.tradeFins[0].releasedDate = '2025-07-01'; _ledger = null;
    const b2 = balancesMap(null, '2025-12-31');
    DB.tradeFins[0].claimed = true; _ledger = null;
    const b3 = balancesMap(null, '2025-12-31');
    return { m1: b1[M()], bank1: b1[bank.id], m2: b2[M()] || 0, bank2: b2[bank.id], bank3: b3[bank.id], used: tfUsed(DB.tradeFins[1]), st: tfStatus(DB.tradeFins[1], '2025-07-15').key, kmk: [kmkRate('USD', '2025-03-06'), kmkRate('USD', '2025-03-12'), kmkRate('USD', '2025-04-01') === num((DB.company.currencies || []).find(c => c.code === 'USD')?.rate)] };
  })()`);
  assert.deepEqual([r.m1, r.bank1, r.m2, r.bank2, r.bank3], [10000000, -10500000, 0, -500000, -10500000]);
  assert.equal(r.used, 12000);
  assert.equal(r.st, 'partial');
  assert.deepEqual(r.kmk, [16350, 16400, true]);
});
