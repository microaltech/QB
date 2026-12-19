'use strict';
/* Uji Batch AJ: pemegang saham, dividen & PPh, thin cap DER 4:1, portofolio investasi */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { makeContext } = require('../server/reportvm');

function ctx() {
  const c = makeContext();
  vm.runInContext(`DB = normalizeDB(buildDemoData()); ensureSysAccounts(DB); for (const k of ALL_COLLECTIONS) if (k !== 'accounts') DB[k] = []; _ledger = null; 0`, c);
  return code => JSON.parse(JSON.stringify(vm.runInContext(code, c)) ?? 'null');
}

test('Setoran modal dengan agio, kepemilikan, dividen dengan PPh final / PPh 26 / dikecualikan', () => {
  const run = ctx();
  const r = run(`(() => {
    DB.company.shares = { par: 1000 };
    DB.shareholders.push({ id: 'h1', name: 'Budi', kind: 'person' }, { id: 'h2', name: 'PT Induk', kind: 'corp' }, { id: 'h3', name: 'Foreign Co', kind: 'foreign', treaty: 10, skd: true }, { id: 'h4', name: 'Sari', kind: 'person', reinvest: true });
    const bank = firstBank();
    for (const [h, n, p] of [['h1', 4000, 1500], ['h2', 3000, 1000], ['h3', 2000, 1000], ['h4', 1000, 1000]]) for (const o of shareIssueOps(h, '2026-01-10', n, p, bank)) DB[o.coll].push(o.data);
    DB.shareMoves.push({ id: 't1', date: '2026-02-01', holderId: 'h1', shares: -1000, kind: 'transfer' }, { id: 't2', date: '2026-02-01', holderId: 'h4', shares: 1000, kind: 'transfer' });
    _ledger = null;
    const bm = balancesMap(null, '2026-12-31'), H = holdings('2026-03-01');
    const A = divAllocate(10000000, '2026-03-01');
    const d = { id: 'd1', number: 'DIV-1', declDate: '2026-03-10', recordDate: '2026-03-01', total: 10000000, alloc: A };
    DB.dividends.push(d); DB.journals.push(divDeclareJournal(d)); const pj = divPayJournal(d, '2026-03-20', bank); DB.journals.push(pj); _ledger = null;
    const bm2 = balancesMap(null, '2026-12-31');
    return { cap: bm[sysAcct('capital').id], prem: bm[sysAcct('share_prem').id], by: H.by, total: H.total,
      A: A.map(a => [a.holderId, a.gross, a.rate, a.tax, a.net]), payable: bm2[sysAcct('div_payable').id] || 0, p42: bm2[sysAcct('pph42').id], p26: bm2[sysAcct('pph26').id],
      bal: pj.lines.reduce((s, l) => s + l.debit - l.credit, 0), stmt: equityStatement(2026) };
  })()`);
  // modal pemilik demo: saldo awal ikut dihitung; selisih yang ditambahkan = 10.000 saham × 1.000
  assert.equal(r.prem, 2000000);
  assert.deepEqual(r.by, { h1: 3000, h2: 3000, h3: 2000, h4: 2000 });
  assert.equal(r.total, 10000);
  assert.deepEqual(r.A, [['h1', 3000000, 10, 300000, 2700000], ['h2', 3000000, 0, 0, 3000000], ['h3', 2000000, 10, 200000, 1800000], ['h4', 2000000, 0, 0, 2000000]]);
  assert.equal(r.payable, 0);
  assert.equal(r.p42, 300000);
  assert.equal(r.p26, 200000);
  assert.equal(r.bal, 0);
  assert.equal(r.stmt.divs, 10000000);
  assert.equal(r.stmt.issued, 12000000);
  assert.equal(Math.round(r.stmt.total1 - r.stmt.total0), Math.round(r.stmt.issued + r.stmt.profit - r.stmt.divs + (r.stmt.oci[1] - r.stmt.oci[0])));
});

test('Thin cap: DER > 4 membatasi biaya bunga, koreksi fiskal manual', () => {
  const run = ctx();
  const r = run(`(() => {
    const loan = sysAcct('loan') || DB.accounts.find(a => a.name === 'Pinjaman Bank'), intr = DB.accounts.find(a => a.name === 'Beban Bunga'), bank = firstBank(), cap = sysAcct('capital').id;
    const dflt = tcCfg();
    DB.journals.push({ id: 'j1', number: 'J1', date: '2025-12-31', lines: [{ acct: bank, debit: 9000000000, credit: 0 }, { acct: cap, debit: 0, credit: 1000000000 }, { acct: loan.id, debit: 0, credit: 8000000000 }] });
    DB.journals.push({ id: 'j2', number: 'J2', date: '2026-12-31', lines: [{ acct: intr.id, debit: 120000000, credit: 0 }, { acct: bank, debit: 0, credit: 120000000 }] });
    _ledger = null;
    const T0 = thinCap(2026);
    DB.company.thincap = { ...dflt, exempt: true };
    return { dflt: dflt.debt.includes(loan.id) && dflt.interest.includes(intr.id) && dflt.interest.length === 1, der: T0.der, interest: T0.interest, nd: T0.nd, allowed: T0.allowed, eq: T0.avgEq, debt: T0.avgDebt, ex: thinCap(2026).nd };
  })()`);
  assert.ok(r.dflt);
  assert.equal(r.debt, 8000000000);
  assert.equal(r.interest, 120000000);
  assert.ok(r.der > 7.5 && r.der < 8.2);
  assert.equal(r.ex, 0);
  assert.ok(Math.abs(r.allowed - Math.round(r.interest * 4 * r.eq / r.debt * 100) / 100) < 1);
  assert.equal(Math.round(r.nd + r.allowed), Math.round(r.interest));
});

test('Investasi: biaya rata-rata, nilai wajar FVPL & FVOCI, reklasifikasi OCI saat dijual', () => {
  const run = ctx();
  const r = run(`(() => {
    const bank = firstBank();
    const x = { id: 'x1', name: 'BBCA', kind: 'stock', cls: 'fvpl', trades: [], prices: [] }, y = { id: 'y1', name: 'RD Pasar Uang', kind: 'fund', cls: 'fvoci', trades: [], prices: [] };
    DB.investments.push(x, y);
    const buy = (inv, t) => { inv.trades.push(t); DB.journals.push(invTradeJournal(inv, t, bank)); _ledger = null; };
    buy(x, { id: 't1', type: 'buy', date: '2026-01-05', qty: 100, price: 9000, fee: 0 });
    buy(x, { id: 't2', type: 'buy', date: '2026-02-05', qty: 100, price: 11000, fee: 0 });
    buy(y, { id: 't3', type: 'buy', date: '2026-01-05', qty: 1000, price: 1000, fee: 0 });
    x.prices.push({ date: '2026-06-30', price: 12000 }); y.prices.push({ date: '2026-06-30', price: 1100 });
    for (const o of invRevalOps('2026-06-30')) DB.journals.push(o.data); _ledger = null;
    const P1 = invPosition(x, '2026-06-30'), Q1 = invPosition(y, '2026-06-30'), again = invRevalOps('2026-06-30').length;
    const bm1 = balancesMap(null, '2026-06-30');
    const sx = { id: 't4', type: 'sell', date: '2026-07-10', qty: 50, price: 13000, fee: 0 }; const jx = invTradeJournal(x, sx, bank); x.trades.push(sx); DB.journals.push(jx);
    const sy = { id: 't5', type: 'sell', date: '2026-07-10', qty: 1000, price: 1100, fee: 0 }; const jy = invTradeJournal(y, sy, bank); y.trades.push(sy); DB.journals.push(jy); _ledger = null;
    const bm2 = balancesMap(null, '2026-12-31'), P2 = invPosition(x, '2026-12-31');
    const bal = j => Math.round(j.lines.reduce((s, l) => s + l.debit - l.credit, 0));
    return { avg: P1.avg, fv1: P1.fvAdj, q1: Q1.fvAdj, again, oci1: bm1[sysAcct('oci_fv').id], gain1: bm1[sysAcct('inv_gain').id],
      qty2: P2.qty, cost2: P2.cost, fv2: P2.fvAdj, real2: P2.realized, oci2: bm2[sysAcct('oci_fv').id] || 0, gain2: bm2[sysAcct('inv_gain').id], inv2: bm2[sysAcct('invest').id], bx: bal(jx), by: bal(jy) };
  })()`);
  assert.equal(r.avg, 10000);
  assert.equal(r.fv1, 400000);      // 200 × 12.000 − 2.000.000
  assert.equal(r.q1, 100000);       // 1.000 × 1.100 − 1.000.000 → OCI
  assert.equal(r.again, 0);
  assert.equal(r.oci1, 100000);
  assert.equal(r.gain1, 400000);
  assert.equal(r.qty2, 150);
  assert.equal(r.cost2, 1500000);
  assert.equal(r.fv2, 300000);
  assert.equal(r.real2, 150000);    // 50 × (13.000 − 10.000)
  assert.equal(r.oci2, 0);          // OCI direklasifikasi ke laba rugi saat dijual
  // laba: 400.000 (nilai wajar) + 50.000 (jual x di atas nilai tercatat 12.000) + 100.000 (reklasifikasi OCI)
  assert.equal(r.gain2, 550000);
  assert.equal(r.inv2, 1500000);
  assert.equal(r.bx, 0);
  assert.equal(r.by, 0);
});
