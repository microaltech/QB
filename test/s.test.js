'use strict';
/* Uji shift kasir, poin/voucher/kartu hadiah, cicilan & denda, anggaran proyek & % selesai */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { makeContext, runReport } = require('../server/reportvm');

const ctx = makeContext();
const run = code => JSON.parse(JSON.stringify(vm.runInContext(code, ctx)) ?? 'null');
const fresh = () => run(`DB = normalizeDB(buildDemoData()); ensureSysAccounts(DB); _ledger = null; _stock = null; 0`);

test('shift kasir: kas diharapkan = modal + penjualan tunai + masuk − keluar; selisih & setoran dijurnal', () => {
  fresh();
  const r = run(`(() => {
    const cash = DB.accounts.find(a => a.type === 'bank'), bank = DB.accounts.filter(a => a.type === 'bank')[1] || cash, exp = DB.accounts.find(a => a.type === 'expense');
    const sh = { id: 'sh1', number: 'SH-1001', status: 'open', userId: 'local', cashier: 'Ani', openDate: todayISO(), cashAcct: cash.id, float: 500000, moves: [{ kind: 'out', amount: 20000, acct: exp.id, note: 'Parkir' }, { kind: 'in', amount: 100000, acct: bank.id }] };
    DB.shifts.push(sh);
    const c = DB.customers[0].id;
    DB.salesReceipts.push({ id: 'p1', number: 'SR-X1', date: todayISO(), customerId: c, method: 'Tunai', depositAcct: cash.id, shiftId: 'sh1', taxRate: 0, discountPct: 0, lines: [{ desc: 'A', qty: 1, rate: 150000 }] });
    DB.salesReceipts.push({ id: 'p2', number: 'SR-X2', date: todayISO(), customerId: c, method: 'QRIS', depositAcct: bank.id, shiftId: 'sh1', taxRate: 0, discountPct: 0, lines: [{ desc: 'B', qty: 1, rate: 80000 }] });
    const s1 = shiftSummary(sh);
    const short0 = acctBalance(sysAcct('cash_short').id), cash0 = (_ledger = null, acctBalance(cash.id));
    Object.assign(sh, { status: 'closed', closeDate: todayISO(), expected: s1.expected, counted: s1.expected - 5000, deposit: { amount: 600000, acct: bank.id } });
    _ledger = null;
    return { s1, short: round2(acctBalance(sysAcct('cash_short').id) - short0), dcash: round2(acctBalance(cash.id) - cash0), diff: shiftSummary(sh).diff, same: cash.id === bank.id };
  })()`);
  assert.equal(r.s1.count, 2); assert.equal(r.s1.total, 230000); assert.equal(r.s1.cashSales, 150000);
  assert.equal(r.s1.expected, 500000 + 150000 + 100000 - 20000);
  assert.equal(r.short, 5000, 'kekurangan kas dibebankan');
  if (!r.same) assert.equal(r.dcash, -5000 - 600000, 'kas laci berkurang selisih + setoran');
  assert.equal(r.diff, -5000);
});

test('loyalitas: poin dari belanja, voucher %, tukar poin & kartu hadiah mengurangi total di POS', () => {
  fresh();
  const r = run(`(() => {
    DB.company.loyalty = { enabled: true, earnPer: 10000, pointValue: 100 };
    const c = DB.customers.find(x => !x.posDefault).id;
    DB.salesReceipts = DB.salesReceipts.filter(d => d.customerId !== c); DB.invoices = DB.invoices.filter(d => d.customerId !== c);
    DB.salesReceipts.push({ id: 'h1', number: 'SR-H', date: todayISO(), customerId: c, taxRate: 0, discountPct: 0, lines: [{ desc: 'x', qty: 1, rate: 255000 }] });
    const p0 = customerPoints(c).balance;
    DB.vouchers.push({ id: 'v1', kind: 'voucher', code: 'HEMAT10', type: 'pct', value: 10, maxDisc: 15000, minSpend: 50000, active: true });
    DB.vouchers.push({ id: 'g1', kind: 'giftcard', code: 'GC-AAA', initial: 50000, active: true });
    const lines = [{ desc: 'Barang', qty: 2, rate: 100000, taxable: true }];
    const s = { customerId: c, adj: [{ kind: 'voucher', code: 'HEMAT10' }, { kind: 'points', points: 20 }, { kind: 'gift', code: 'GC-AAA' }] };
    const adj = POS_ADJ_LINES.flatMap(fn => fn(s, lines));
    const tooSmall = voucherValue(DB.vouchers[0], 10000).err;
    DB.salesReceipts.push({ id: 'h2', number: 'SR-H2', date: todayISO(), customerId: c, taxRate: 0, discountPct: 0, lines: [...lines, ...adj] });
    return { p0, adj: adj.map(l => [l.rate, !!l.vCode, l.pts || 0, !!l.gcCode]), tooSmall: !!tooSmall, gcLeft: giftBalance(DB.vouchers[1]), p1: customerPoints(c), uses: voucherUses('HEMAT10') };
  })()`);
  assert.equal(r.p0, 25);
  assert.deepEqual(r.adj, [[-15000, true, 0, false], [-2000, false, 20, false], [-50000, false, 0, true]]);
  assert.equal(r.tooSmall, true);
  assert.equal(r.gcLeft, 0);
  assert.equal(r.p1.used, 20); assert.equal(r.uses, 1);
  assert.equal(r.p1.balance, 25 - 20 + Math.floor((200000 - 15000 - 2000) / 10000));
});

test('cicilan: jadwal dibagi rata, pembayaran FIFO, jumlah lewat jatuh tempo per cicilan', () => {
  fresh();
  const r = run(`(() => {
    const plan = installmentPlan(1000000, 3, '2026-01-10', 1);
    const inv = { id: 'ci', number: 'INV-C', date: '2026-01-01', dueDate: '2026-03-10', customerId: DB.customers[0].id, taxRate: 0, discountPct: 0, lines: [{ desc: 'x', qty: 1, rate: 1000000 }], installments: plan };
    DB.invoices.push(inv);
    DB.payments.push({ id: 'pp', number: 'PAY-C', date: '2026-01-09', customerId: inv.customerId, depositAcct: DB.accounts.find(a => a.type === 'bank').id, amount: 400000, applied: [{ docId: 'ci', amount: 400000 }] });
    _ledger = null;
    return { plan: plan.map(x => [x.due, x.amount]), st: installmentStatus(inv, '2026-02-15').map(x => [x.paid, x.left, x.overdue]), od: overdueAmount(inv, '2026-02-15'), first: firstOverdueDate(inv, '2026-02-15') };
  })()`);
  assert.deepEqual(r.plan, [['2026-01-10', 333333.33], ['2026-02-10', 333333.33], ['2026-03-10', 333333.34]]);
  assert.deepEqual(r.st, [[333333.33, 0, false], [66666.67, 266666.66, true], [0, 333333.34, false]]);
  assert.equal(r.od, 266666.66); assert.equal(r.first, '2026-02-10');
});

test('denda keterlambatan: setelah masa tenggang, sekali per 30 hari, maksimum, tanpa PPN ke akun denda', () => {
  fresh();
  const r = run(`(() => {
    DB.invoices = []; DB.payments = [];
    DB.company.lateFee = { enabled: true, mode: 'pct', rate: 2, graceDays: 7, maxTimes: 2 };
    const c = DB.customers.find(x => !x.posDefault);
    DB.invoices.push({ id: 'li', number: 'INV-L', date: addDays(todayISO(), -120), dueDate: addDays(todayISO(), -100), customerId: c.id, taxRate: 11, discountPct: 0, lines: [{ desc: 'x', qty: 1, rate: 1000000, taxable: true }] });
    DB.invoices.push({ id: 'ok', number: 'INV-OK', date: addDays(todayISO(), -10), dueDate: addDays(todayISO(), -3), customerId: c.id, taxRate: 0, discountPct: 0, lines: [{ desc: 'x', qty: 1, rate: 500000 }] });
    const list = pendingLateFees();
    const ops = lateFeeOps(list, (() => { let n = 0; return () => 'INV-F' + (++n); })());
    for (const o of ops) DB.invoices.push(o.data);
    _ledger = null;
    const again = pendingLateFees().length;
    c.noLateFee = true; const exempt = (DB.invoices = DB.invoices.filter(d => !d.lateFeeOf), pendingLateFees().length);
    return { n: list.length, amt: list.map(x => x.amount), seq: list.map(x => x.seq), inv: ops[0].data.lines[0].incAcct === sysAcct('late_fee').id, tax: salesTotals(ops[0].data).tax, again, exempt };
  })()`);
  assert.equal(r.n, 2, 'dibatasi maksimum 2 kali'); assert.deepEqual(r.seq, [1, 2]);
  assert.deepEqual(r.amt, [22200, 22200], '2% dari saldo termasuk PPN');
  assert.equal(r.inv, true); assert.equal(r.tax, 0);
  assert.equal(r.again, 0, 'tidak dobel'); assert.equal(r.exempt, 0, 'pelanggan bebas denda');
});

test('denda: sejak tanggal aktif, tunggakan lama hanya dikenai satu denda pada tanggal aktif', () => {
  fresh();
  const r = run(`(() => {
    DB.invoices = []; DB.payments = [];
    DB.company.lateFee = { enabled: true, mode: 'flat', flat: 10000, graceDays: 0, maxTimes: 12, since: addDays(todayISO(), -5) };
    DB.invoices.push({ id: 'old', number: 'INV-O', date: addDays(todayISO(), -200), dueDate: addDays(todayISO(), -180), customerId: DB.customers.find(x => !x.posDefault).id, taxRate: 0, discountPct: 0, lines: [{ desc: 'x', qty: 1, rate: 100000 }] });
    const first = pendingLateFees(); for (const o of lateFeeOps(first)) DB.invoices.push(o.data);
    return [first.map(x => [x.seq, x.nth, x.date === DB.company.lateFee.since]), pendingLateFees().length];
  })()`);
  assert.deepEqual(r, [[[6, 1, true]], 0], 'tidak menagih ulang periode yang sama');
});

test('proyek: % selesai dari biaya, pendapatan diakui vs tagihan, jurnal penyesuaian hanya selisih', () => {
  fresh();
  const r = run(`(() => {
    const p = { id: 'pj', name: 'Gedung A', kind: 'project', active: true, contractValue: 1000000, estCost: 600000, pocEnabled: true, pocMethod: 'cost', revAcct: sysAcct('income').id };
    DB.classes.push(p);
    const exp = DB.accounts.find(a => a.type === 'expense'), bank = DB.accounts.find(a => a.type === 'bank');
    DB.expenses.push({ id: 'e1', number: 'EXP-P', date: todayISO(), payAcct: bank.id, payeeType: 'vendor', payeeId: DB.vendors[0].id, projectId: 'pj', taxRate: 0, lines: [{ acct: exp.id, desc: 'Material', qty: 1, rate: 150000 }] });
    DB.invoices.push({ id: 'pi', number: 'INV-P', date: todayISO(), customerId: DB.customers[0].id, taxRate: 0, discountPct: 0, projectId: 'pj', lines: [{ desc: 'Termin 1', qty: 1, rate: 100000, projectId: 'pj' }] });
    _ledger = null;
    const s0 = projectStatus(p);
    const ops = pocOps(todayISO()); for (const o of ops) DB.journals.push(o.data); _ledger = null;
    const s1 = projectStatus(p), again = pocOps(todayISO()).length;
    DB.invoices.push({ id: 'pi2', number: 'INV-P2', date: todayISO(), customerId: DB.customers[0].id, taxRate: 0, discountPct: 0, projectId: 'pj', lines: [{ desc: 'Termin 2', qty: 1, rate: 300000, projectId: 'pj' }] });
    _ledger = null;
    const ops2 = pocOps(todayISO()); for (const o of ops2) DB.journals.push(o.data); _ledger = null;
    const s2 = projectStatus(p);
    return { s0: [s0.cost, s0.billed, s0.pct, s0.earned, s0.asset], j: ops[0].data.lines.map(l => [l.debit, l.credit]), s1: [s1.prevA, s1.billed], again, s2: [s2.billed, s2.asset, s2.liab, s2.prevA, s2.prevL], pocA: round2(acctBalance(sysAcct('poc_asset').id)), pocL: round2(acctBalance(sysAcct('poc_liab').id)) };
  })()`);
  assert.deepEqual(r.s0, [150000, 100000, 0.25, 250000, 150000]);
  assert.deepEqual(r.j, [[150000, 0], [0, 150000]]);
  assert.deepEqual(r.s1, [150000, 100000], 'jurnal POC tidak dihitung sebagai tagihan');
  assert.equal(r.again, 0);
  assert.deepEqual(r.s2, [400000, 0, 150000, 0, 150000]);
  assert.equal(r.pocA, 0); assert.equal(Math.abs(r.pocL), 150000);
});

test('laporan shift, kartu hadiah, proyek & cicilan dapat dijalankan server', () => {
  const data = run(`(() => { DB = normalizeDB(buildDemoData()); ensureSysAccounts(DB);
    DB.classes.push({ id: 'pj', name: 'Proyek Z', kind: 'project', contractValue: 500, estCost: 100 });
    DB.invoices.push({ id: 'ci', number: 'INV-CI', date: todayISO(), customerId: DB.customers[0].id, taxRate: 0, discountPct: 0, lines: [{ desc: 'x', qty: 1, rate: 300 }], installments: installmentPlan(300, 3, todayISO()) });
    DB.vouchers.push({ id: 'g', kind: 'giftcard', code: 'GC-Z', initial: 1000, active: true });
    return DB; })()`);
  assert.match(runReport(data, 'proj_poc', {}).csv, /Proyek Z,500,100,0,0,/);
  assert.match(runReport(data, 'installments', {}).csv, /INV-CI/);
  assert.match(runReport(data, 'gift_liab', {}).csv, /GC-Z/);
  assert.ok(runReport(data, 'shift_report', { p: 'this_month' }).csv.length > 0);
  assert.ok(runReport(data, 'proj_budget', {}).csv.length >= 0);
});
