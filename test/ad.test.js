'use strict';
/* Uji Batch AD: persiapan pemeriksaan pajak, POJK 51, skor kredit, gabung data ganda */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { makeContext } = require('../server/reportvm');

function ctx(demo = true) {
  const c = makeContext();
  vm.runInContext(`DB = normalizeDB(buildDemoData()); ensureSysAccounts(DB); if (!${demo}) { for (const k of ALL_COLLECTIONS) if (k !== 'accounts') DB[k] = []; DB.company.esg = null; } _ledger = null;
    var apply = ops => { for (const o of ops) { const L = DB[o.coll]; if (o.delete) { const i = L.findIndex(x => x.id === o.id); if (i >= 0) L.splice(i, 1); continue; } const i = L.findIndex(x => x.id === o.data.id); if (i >= 0) L[i] = o.data; else L.push(o.data); } _ledger = null; }; 0`, c);
  return code => JSON.parse(JSON.stringify(vm.runInContext(code, c)) ?? 'null');
}

test('pemeriksaan pajak: ekualisasi PPN, PPh 23 belum dipotong, uji arus uang, ekuitas fiskal, sinyal risiko', () => {
  const run = ctx(false);
  const r = run(`(() => {
    const bank = DB.accounts.find(a => a.type === 'bank'), inc = DB.accounts.find(a => a.type === 'income'), exp = DB.accounts.find(a => a.type === 'expense');
    const eq = DB.accounts.find(a => a.type === 'equity' && a.sys !== 'opening') || (DB.accounts.push({ id: 'modal', code: '3-1000', name: 'Modal Disetor', type: 'equity' }), DB.accounts.at(-1));
    const ent = { id: 'ent', code: '6-7777', name: 'Biaya Jamuan Tamu', type: 'expense' }; DB.accounts.push(ent);
    DB.customers.push({ id: 'c1', name: 'PT Satu' }); DB.vendors.push({ id: 'v1', name: 'CV Jasa' });
    // Jan: faktur PPN 100 jt; Feb: penjualan tanpa PPN 20 jt (masuk DPP dibebaskan) + pendapatan jurnal 5 jt (tidak ada di SPT PPN)
    DB.invoices.push({ id: 'i1', number: 'INV-1', date: '2025-01-10', dueDate: '2025-02-09', customerId: 'c1', taxRate: 11, lines: [{ desc: 'Barang', qty: 1, rate: 100000000, incAcct: inc.id }] });
    DB.invoices.push({ id: 'i2', number: 'INV-2', date: '2025-02-10', dueDate: '2025-03-12', customerId: 'c1', taxRate: 0, lines: [{ desc: 'Jasa', qty: 1, rate: 20000000, incAcct: inc.id }] });
    DB.journals.push({ id: 'j1', number: 'JU-1', date: '2025-02-20', lines: [{ acct: bank.id, debit: 5000000, credit: 0 }, { acct: inc.id, debit: 0, credit: 5000000 }] });
    DB.payments.push({ id: 'p1', number: 'PAY-1', date: '2025-02-01', customerId: 'c1', depositAcct: bank.id, amount: 111000000, applied: [{ docId: 'i1', amount: 111000000 }] });
    // setoran modal 300 jt (non-penjualan) & prive 10 jt
    DB.journals.push({ id: 'j2', number: 'JU-2', date: '2025-03-01', lines: [{ acct: bank.id, debit: 300000000, credit: 0 }, { acct: eq.id, debit: 0, credit: 300000000 }] });
    DB.journals.push({ id: 'j3', number: 'JU-3', date: '2025-06-01', lines: [{ acct: eq.id, debit: 10000000, credit: 0 }, { acct: bank.id, debit: 0, credit: 10000000 }] });
    // tagihan jasa ber-PPh 23 dan satu tagihan jasa ke akun yang sama tanpa PPh 23
    DB.bills.push({ id: 'b1', number: 'B-1', date: '2025-04-01', vendorId: 'v1', pphType: 'pph23', pphRate: 2, lines: [{ acct: exp.id, desc: 'Jasa', qty: 1, rate: 10000000 }] });
    DB.bills.push({ id: 'b2', number: 'B-2', date: '2025-05-01', vendorId: 'v1', lines: [{ acct: exp.id, desc: 'Jasa', qty: 1, rate: 8000000 }] });
    DB.expenses.push({ id: 'x1', number: 'EXP-1', date: '2025-05-05', payAcct: bank.id, payeeType: 'vendor', payeeId: 'v1', lines: [{ acct: ent.id, desc: 'Jamuan', qty: 1, rate: 3000000 }] });
    _ledger = null;
    const E = eqPpn(2025), W = eqWithholding(2025), MF = moneyFlowTest(2025), FE = fiscalEquity(2025), FL = taxRiskFlags(2025);
    return { e: [E[0].rev, E[0].dpp, E[0].diff, E[1].rev, E[1].dpp, E[1].diff], w23: W.rows.find(x => x.type === 'pph23'), miss: W.missing.map(x => [x.d.id, x.potential]),
      mf: [MF.salesIn, MF.nonSales, MF.expected, MF.gap], mfx: [MF.revenue, MF.ppnOut, MF.arChange], fe: FE, flags: FL.map(f => f.title) };
  })()`);
  assert.deepEqual(r.e, [100000000, 100000000, 0, 25000000, 20000000, 5000000]);
  assert.deepEqual([r.w23.docs, r.w23.dpp, r.w23.withheld, r.w23.book, r.w23.diff], [1, 10000000, 200000, 200000, 0]);
  assert.deepEqual(r.miss, [['b2', 160000]]);
  // kas dari pelanggan 111 jt; diharapkan 125 + 11 PPN − kenaikan piutang 20 = 116 jt
  assert.deepEqual(r.mf, [111000000, 305000000, 116000000, -5000000]);
  assert.equal(r.fe.capitalIn, 300000000); assert.equal(r.fe.withdrawals, 10000000);
  // laba komersial = 125 − 10 − 8 − 3 = 104 jt → kekayaan bersih naik 104 + 300 − 10
  assert.equal(r.fe.proven, 104000000); assert.equal(r.fe.commercial, 104000000);
  assert.ok(r.flags.some(t => /Omzet buku/.test(t)), r.flags.join('|'));
  assert.ok(r.flags.some(t => /PPh potput belum dipotong/.test(t)));
  assert.ok(r.flags.some(t => /entertainment/.test(t)));
  assert.ok(r.flags.some(t => /non-penjualan/.test(t)));
});

test('POJK 51: emisi dari belanja BBM & listrik, asumsi bisa diubah, indikator sosial', () => {
  const run = ctx(false);
  const r = run(`(() => {
    const bank = DB.accounts.find(a => a.type === 'bank');
    DB.accounts.push({ id: 'bbm', code: '6-1', name: 'Beban BBM Kendaraan', type: 'expense' }, { id: 'sol', code: '6-2', name: 'Solar Genset', type: 'expense' }, { id: 'pln', code: '6-3', name: 'Beban Listrik', type: 'expense' }, { id: 'atk', code: '6-4', name: 'ATK', type: 'expense' });
    const ex = (id, acct, amt, date = '2025-03-10') => DB.expenses.push({ id, number: id, date, payAcct: bank.id, lines: [{ acct, qty: 1, rate: amt }] });
    ex('e1', 'bbm', 10000000); ex('e2', 'sol', 6800000); ex('e3', 'pln', 14447000, '2025-07-01'); ex('e4', 'atk', 999999);
    DB.employees.push({ id: 'a', name: 'A', gender: 'F', joinDate: '2020-01-01', base: 5000000, active: true }, { id: 'b', name: 'B', gender: 'M', joinDate: '2025-04-01', base: 4500000, active: true }, { id: 'c', name: 'C', joinDate: '2019-01-01', endDate: '2025-08-31', base: 4000000, active: false });
    DB.company.esg = { minWage: 4800000 };
    _ledger = null;
    const map = esgAcctMap(), N = esgEnergy(2025), S = esgSocial(2025);
    DB.company.esg = { ...DB.company.esg, ef: { electricity: 0.8 } };
    const N2 = esgEnergy(2025);
    return { map, s1: N.s1, s2: N.s2, rows: N.rows.map(x => [x.key, Math.round(x.qty)]), mar: N.months[2], s2b: N2.s2, S: [S.headcount, S.female, S.male, S.hires, S.leavers, Math.round(S.turnover), S.minRatio] };
  })()`);
  assert.deepEqual([r.map.bbm, r.map.sol, r.map.pln, r.map.atk], ['gasoline', 'diesel', 'electricity', undefined]);
  assert.deepEqual(r.rows, [['diesel', 1000], ['gasoline', 1000], ['lpg', 0], ['electricity', 10000]]);
  assert.ok(Math.abs(r.s1 - (2.68 + 2.31)) < 1e-9); assert.ok(Math.abs(r.s2 - 8.7) < 1e-9); assert.ok(Math.abs(r.mar - 4.99) < 1e-9);
  assert.ok(Math.abs(r.s2b - 8) < 1e-9, 'faktor grid dapat diubah');
  assert.deepEqual(r.S, [2, 1, 1, 1, 1, 40, 4500000 / 4800000]);
});

test('skor kredit: pembayar tepat waktu A, penunggak D/E, batas saran', () => {
  const run = ctx(false);
  const r = run(`(() => {
    const bank = DB.accounts.find(a => a.type === 'bank');
    DB.customers.push({ id: 'good', name: 'Baik', terms: 30 }, { id: 'bad', name: 'Buruk', terms: 30, creditLimit: 100000000 });
    let n = 0;
    for (let m = 1; m <= 12; m++) {
      const d = '2025-' + String(m).padStart(2, '0') + '-05', due = addDays(d, 30);
      DB.invoices.push({ id: 'g' + m, number: 'G' + m, date: d, dueDate: due, customerId: 'good', lines: [{ qty: 1, rate: 10000000 }] });
      DB.payments.push({ id: 'pg' + m, date: addDays(d, 25), customerId: 'good', depositAcct: bank.id, amount: 10000000, applied: [{ docId: 'g' + m, amount: 10000000 }] });
      DB.invoices.push({ id: 'b' + m, number: 'B' + m, date: d, dueDate: due, customerId: 'bad', lines: [{ qty: 1, rate: 10000000 }] });
      if (m <= 8) DB.payments.push({ id: 'pb' + m, date: addDays(due, 45), customerId: 'bad', depositAcct: bank.id, amount: 10000000, applied: [{ docId: 'b' + m, amount: 10000000 }] });
    }
    _ledger = null;
    const R = creditScores('2026-01-10'), g = R.find(x => x.c.id === 'good'), b = R.find(x => x.c.id === 'bad');
    const pd = invoicePaidDates();
    return { g: [g.score, g.grade, g.avgLate, g.onTimePct, g.suggested, g.limit], b: [b.grade, b.avgLate, b.maxDpd > 90, b.overdue, b.suggested < 100000000], pd: pd.g1, order: R[0].c.id };
  })()`);
  // 12 bulan terakhir dari 10 Jan 2026 = 11 faktur → rata-rata 9,17 jt × (30/30 + 0,5) × 1,5 ≈ 21 jt
  assert.deepEqual(r.g, [100, 'A', 0, 100, 21000000, null]);
  assert.equal(r.b[0] === 'D' || r.b[0] === 'E', true, 'nilai ' + r.b[0]); assert.equal(r.b[1], 45); assert.ok(r.b[2]); assert.equal(r.b[3], 40000000); assert.ok(r.b[4]);
  assert.equal(r.pd, '2025-01-30'); assert.equal(r.order, 'bad', 'urut dari risiko tertinggi');
});

test('gabung data ganda: deteksi (NPWP, nama mirip, SKU) & pindahkan semua rujukan', () => {
  const run = ctx(false);
  const r = run(`(() => {
    const bank = DB.accounts.find(a => a.type === 'bank');
    DB.customers.push({ id: 'k1', name: 'PT Maju Jaya', npwp: '01.234.567.8-901.000', email: '' }, { id: 'k2', name: 'Maju Jaya, PT', phone: '0812-3456-7890' }, { id: 'k3', name: 'CV Maju Jayaa' }, { id: 'k4', name: 'Toko Lain', npwp: '012345678901000' }, { id: 'k5', name: 'Berbeda Sekali' });
    DB.vendors.push({ id: 'v1', name: 'Sumber Rejeki' }, { id: 'v2', name: 'Sumber Rezeki' });
    DB.items.push({ id: 'it1', name: 'Kursi Kayu', sku: 'KRS-01', type: 'inventory', qtyStart: 5 }, { id: 'it2', name: 'Kursi kayu jati', sku: 'krs-01 ', type: 'inventory', qtyStart: 3 });
    DB.classes.push({ id: 'k2', kind: 'project', name: 'Proyek dengan id kebetulan sama' });
    DB.invoices.push({ id: 'i1', number: 'I1', date: '2025-01-01', customerId: 'k2', projectId: 'k2', lines: [{ itemId: 'it2', qty: 1, rate: 100 }] });
    DB.payments.push({ id: 'p1', date: '2025-01-02', customerId: 'k3', depositAcct: bank.id, amount: 100, applied: [{ docId: 'i1', amount: 100 }] });
    DB.expenses.push({ id: 'e1', date: '2025-01-03', payAcct: bank.id, payeeType: 'customer', payeeId: 'k2', lines: [{ qty: 1, rate: 5 }] });
    DB.expenses.push({ id: 'e2', date: '2025-01-03', payAcct: bank.id, payeeType: 'vendor', payeeId: 'v2', lines: [{ qty: 1, rate: 5 }] });
    _ledger = null;
    const G = findDuplicates('customer').map(g => g.recs.map(x => x.id).sort()), Gv = findDuplicates('vendor').map(g => g.recs.map(x => x.id).sort()), Gi = findDuplicates('item').map(g => [g.recs.map(x => x.id).sort(), g.why]);
    const ar0 = invoiceBalance(DB.invoices[0]);
    apply(mergeOps('customer', 'k1', ['k2', 'k3', 'k4']));
    apply(mergeOps('item', 'it1', ['it2']));
    const inv = DB.invoices[0], k1 = DB.customers.find(x => x.id === 'k1');
    return { G, Gv, Gi, inv: [inv.customerId, inv.projectId, inv.lines[0].itemId], pay: DB.payments[0].customerId, e1: DB.expenses[0].payeeId, e2: DB.expenses[1].payeeId,
      left: DB.customers.map(x => x.id), k1: [k1.phone, k1.mergedFrom.length], qty: DB.items.find(x => x.id === 'it1').qtyStart, items: DB.items.length, bal: [ar0, invoiceBalance(inv)] };
  })()`);
  assert.deepEqual(r.G, [['k1', 'k2', 'k3', 'k4']]);
  assert.deepEqual(r.Gv, [['v1', 'v2']]);
  assert.deepEqual(r.Gi[0][0], ['it1', 'it2']); assert.ok(r.Gi[0][1].includes('sku'));
  assert.deepEqual(r.inv, ['k1', 'k2', 'it1'], 'projectId dengan id kebetulan sama tidak ikut diubah');
  assert.equal(r.pay, 'k1'); assert.equal(r.e1, 'k1'); assert.equal(r.e2, 'v2', 'pemasok tidak tersentuh');
  assert.deepEqual(r.left, ['k1', 'k5']); assert.deepEqual(r.k1, ['0812-3456-7890', 3]);
  assert.equal(r.qty, 8); assert.equal(r.items, 1); assert.deepEqual(r.bal, [0, 0]);
});
