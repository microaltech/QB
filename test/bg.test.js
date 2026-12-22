'use strict';
/* Uji Batch BG: akad syariah — murabahah (PSAK 102), ijarah/IMBT (PSAK 107), mudharabah/musyarakah (PSAK 105/106) */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { makeContext } = require('../server/reportvm');

function ctx() {
  const c = makeContext();
  vm.runInContext(`DB = normalizeDB(buildDemoData()); ensureSysAccounts(DB); for (const k of ALL_COLLECTIONS) if (k !== 'accounts' && k !== 'warehouses') DB[k] = [];
    var A = t => DB.accounts.find(a => a.type === t).id, cash = A('bank'), inc = A('income'), exp = A('expense'), inv = A('inventory');
    var apply = ops => { for (const o of ops) { const L = DB[o.coll], i = L.findIndex(x => x.id === o.data.id); if (i >= 0) L[i] = o.data; else L.push(o.data); } _ledger = null; return ops; };
    var bal = k => round2(acctBalance(sysAcct(k).id));
    var tb = () => round2(sum(ledger(), r => num(r.dr) - num(r.cr)));
    var jr = (id, date, lines, extra = {}) => { DB.journals.push({ id, number: id, date, lines, ...extra }); _ledger = null; }; 0`, c);
  return code => JSON.parse(JSON.stringify(vm.runInContext(code, c)) ?? 'null');
}

test('murabahah: jadwal angsuran, margin proporsional, ta\'zir ke dana kebajikan, kolektibilitas', () => {
  const run = ctx();
  const r = run(`(() => {
    const c0 = { id: 'm1', kind: 'murabahah', number: 'MRB-0001', date: '2026-01-05', customerId: 'cu1', cost: 10000000, margin: 2000000, dp: 1000000, tenor: 3, firstDue: '2026-02-05', srcAcct: inv, payments: [] };
    apply(mbOpenOps(c0, cash));
    const S = mbSched(byId('shariaContracts', 'm1'));
    const k0 = mbState(byId('shariaContracts', 'm1'), '2026-06-10');
    apply(mbPayOps(byId('shariaContracts', 'm1'), { date: '2026-02-05', amount: 3666666.67, tazir: 50000, acct: cash }));
    const after1 = { recv: bal('mrb_recv'), defer: bal('mrb_defer'), inc: bal('mrb_income'), qard: bal('qard_fund'), st: mbState(byId('shariaContracts', 'm1'), '2026-03-20') };
    apply(mbPayOps(byId('shariaContracts', 'm1'), { date: '2026-03-05', amount: 3666666.67, acct: cash }));
    apply(mbPayOps(byId('shariaContracts', 'm1'), { date: '2026-04-05', amount: 9999999, acct: cash }));
    const c = byId('shariaContracts', 'm1');
    return { S, k0: [k0.arrears, k0.days, k0.kol[0]], after1: { ...after1, st: [after1.st.out, after1.st.arrears, after1.st.days, after1.st.kol[0], after1.st.net] }, fin: [bal('mrb_recv'), bal('mrb_defer'), bal('mrb_income'), c.status, c.payments[2].amount], tb: tb() };
  })()`);
  assert.deepEqual(r.S.map(s => [s.due, s.amount]), [['2026-02-05', 3666666.67], ['2026-03-05', 3666666.67], ['2026-04-05', 3666666.66]]);
  assert.deepEqual(r.k0, [11000000, 125, 'Diragukan']);
  // margin diakui = 3.666.666,67 × 2jt / 11jt = 666.666,67; saldo akun kredit-normal dilaporkan positif
  assert.deepEqual(r.after1.st, [7333333.33, 3666666.67, 15, 'Dalam perhatian khusus', 6000000]);
  assert.equal(r.after1.recv, 7333333.33); assert.equal(r.after1.defer, -1333333.33); assert.equal(r.after1.inc, 666666.67); assert.equal(r.after1.qard, 50000);
  // angsuran terakhir dibatasi sisa piutang & menghabiskan margin tangguhan
  assert.deepEqual(r.fin, [0, 0, 2000000, 'paid', 3666666.66]);
  assert.equal(r.tb, 0);
});

test('murabahah: pelunasan dipercepat dengan potongan mengurangi margin yang belum diakui', () => {
  const run = ctx();
  const r = run(`(() => {
    apply(mbOpenOps({ id: 'm1', kind: 'murabahah', number: 'MRB-0001', date: '2026-01-05', customerId: 'cu1', cost: 12000000, margin: 2400000, dp: 0, tenor: 12, firstDue: '2026-02-05', srcAcct: inv, payments: [] }, cash));
    apply(mbPayOps(byId('shariaContracts', 'm1'), { date: '2026-02-05', amount: 1200000, acct: cash }));
    const cashBefore = round2(acctBalance(cash));
    apply(mbSettleOps(byId('shariaContracts', 'm1'), { date: '2026-03-01', discount: 9999999, acct: cash }));
    const c = byId('shariaContracts', 'm1');
    return { recv: bal('mrb_recv'), defer: bal('mrb_defer'), inc: bal('mrb_income'), cashIn: round2(acctBalance(cash) - cashBefore), status: c.status, disc: c.payments[1].discount, tb: tb() };
  })()`);
  // sisa 13.200.000, margin tangguhan 2.200.000 → potongan maksimum 2.200.000, kas 11.000.000, pendapatan hanya 200.000 (angsuran pertama)
  assert.deepEqual(r, { recv: 0, defer: 0, inc: 200000, cashIn: 11000000, status: 'paid', disc: 2200000, tb: 0 });
});

test('ijarah: ujrah ditagih per jatuh tempo pada tanggalnya, pembayaran, tunggakan', () => {
  const run = ctx();
  const r = run(`(() => {
    DB.shariaContracts.push({ id: 'i1', kind: 'imbt', number: 'IMBT-0001', date: '2026-01-01', customerId: 'cu1', ujrah: 5000000, tenor: 24, firstDue: '2026-01-31', billed: 0, payments: [], status: 'active' });
    const ops = apply(ijBillOps(byId('shariaContracts', 'i1'), '2026-04-15'));
    const js = ops.filter(o => o.coll === 'journals').map(o => [o.data.date, o.data.number]);
    const again = ijBillOps(byId('shariaContracts', 'i1'), '2026-04-15').length;
    apply(ijPayOps(byId('shariaContracts', 'i1'), { date: '2026-03-10', amount: 10000000, tazir: 25000, acct: cash }));
    const S = ijState(byId('shariaContracts', 'i1'), '2026-04-15');
    return { js, again, billed: S.billed, out: S.out, arrears: S.arrears, days: S.days, kol: S.kol[0], recv: bal('ijr_recv'), inc: bal('ijr_income'), qard: bal('qard_fund'), status: byId('shariaContracts', 'i1').status, tb: tb() };
  })()`);
  assert.deepEqual(r.js.map(x => x[0]), ['2026-01-31', '2026-02-28', '2026-03-31']);
  assert.equal(new Set(r.js.map(x => x[1])).size, 3);
  assert.equal(r.again, 0);
  assert.deepEqual([r.billed, r.out, r.arrears, r.days, r.kol], [3, 5000000, 5000000, 15, 'Dalam perhatian khusus']);
  assert.deepEqual([r.recv, r.inc, r.qard, r.status, r.tb], [5000000, 15000000, 25000, 'active', 0]);
});

test('mudharabah: bagi laba sesuai nisbah, rugi ditanggung pemilik dana, tumpang tindih ditolak, pengembalian modal', () => {
  const run = ctx();
  const r = run(`(() => {
    apply(syOpenOps({ id: 's1', kind: 'mudharabah', number: 'MDH-0001', date: '2026-01-01', partner: 'Bapak Ahmad', capital: 100000000, nisbah: 40, basis: 'profit', classId: '', ourCapital: 0, dists: [], returns: [] }, cash));
    jr('J1', '2026-01-10', [{ acct: cash, debit: 30000000 }, { acct: inc, credit: 30000000 }]);
    jr('J2', '2026-01-20', [{ acct: exp, debit: 10000000 }, { acct: cash, credit: 10000000 }]);
    const x1 = syDistCalc(byId('shariaContracts', 's1'), '2026-01-01', '2026-01-31');
    apply(syDistOps(byId('shariaContracts', 's1'), '2026-01-01', '2026-01-31', '2026-01-31'));
    let overlap = ''; try { syDistOps(byId('shariaContracts', 's1'), '2026-01-15', '2026-02-28', '2026-02-28'); } catch (e) { overlap = e.message; }
    jr('J3', '2026-02-10', [{ acct: exp, debit: 25000000 }, { acct: cash, credit: 25000000 }]);
    apply(syDistOps(byId('shariaContracts', 's1'), '2026-02-01', '2026-02-28', '2026-02-28'));
    const c1 = byId('shariaContracts', 's1');
    apply(syPayOps(c1, c1.dists[0].id, '2026-03-05', cash));
    apply(syReturnOps(byId('shariaContracts', 's1'), '2026-03-31', 999999999, cash));
    const c = byId('shariaContracts', 's1');
    return { x1: [x1.rev, x1.profit, x1.share], loss: c.dists[1].loss, overlap: !!overlap, capLeftAfterLoss: 75000000, ret: c.returns[0].amount, status: c.status, fund: bal('syirkah_fund'), pay: bal('bh_payable'), bh: bal('bh_exp'), paid: c.dists[0].paid, tb: tb() };
  })()`);
  assert.deepEqual(r.x1, [30000000, 20000000, 8000000]);
  assert.equal(r.loss, 25000000);
  assert.ok(r.overlap);
  assert.deepEqual([r.ret, r.status, r.fund, r.pay, r.bh, r.paid, r.tb], [75000000, 'closed', 0, 0, 8000000 - 25000000, true, 0]);
});

test('musyarakah: bagi pendapatan per kelas usaha, rugi dibagi menurut porsi modal', () => {
  const run = ctx();
  const r = run(`(() => {
    const cl = 'kls1';
    apply(syOpenOps({ id: 's2', kind: 'musyarakah', number: 'MSY-0001', date: '2026-01-01', partner: 'PT Mitra', capital: 60000000, nisbah: 30, basis: 'revenue', classId: cl, ourCapital: 40000000, dists: [], returns: [] }, cash));
    jr('J1', '2026-01-10', [{ acct: cash, debit: 50000000 }, { acct: inc, credit: 50000000 }], { locationId: cl });
    jr('J2', '2026-01-11', [{ acct: cash, debit: 70000000 }, { acct: inc, credit: 70000000 }]);
    const a = syDistCalc(byId('shariaContracts', 's2'), '2026-01-01', '2026-01-31');
    const c = { ...byId('shariaContracts', 's2'), basis: 'profit' };
    jr('J3', '2026-02-10', [{ acct: exp, debit: 20000000 }, { acct: cash, credit: 20000000 }], { locationId: cl });
    const b = syDistCalc(c, '2026-02-01', '2026-02-28');
    return { a: [a.rev, a.base, a.share], b: [b.base, b.loss] };
  })()`);
  assert.deepEqual(r.a, [50000000, 50000000, 15000000]);
  assert.deepEqual(r.b, [-20000000, 12000000]);
});
