'use strict';
/* Uji Batch BR: aset kripto, asuransi umum */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { makeContext } = require('../server/reportvm');

function ctx() {
  const c = makeContext();
  vm.runInContext(`DB = normalizeDB(buildDemoData()); ensureSysAccounts(DB); for (const k of ALL_COLLECTIONS) if (!['accounts', 'warehouses', 'customers'].includes(k)) DB[k] = [];
    var cash = DB.accounts.find(a => a.type === 'bank').id;
    var apply = ops => { for (const o of ops) { const L = DB[o.coll]; if (o.delete) { const j = L.findIndex(x => x.id === o.id); if (j >= 0) L.splice(j, 1); continue; } const i = L.findIndex(x => x.id === o.data.id); if (i >= 0) L[i] = o.data; else L.push(o.data); } _ledger = null; return ops; };
    var tb = () => round2(sum(ledger(), r => num(r.dr) - num(r.cr)));
    var bal = k => acctBalance(sysAcct(k).id);
    var err = f => { try { f(); return ''; } catch (e) { return e.message; } };
    apply(indAcctOps('crypto')); apply(indAcctOps('insurer')); 0`, c);
  return code => JSON.parse(JSON.stringify(vm.runInContext(code, c)) ?? 'null');
}

test('Aset kripto: biaya rata-rata, nilai wajar, PPh 22 final dipungut/setor sendiri, kronologis, rekap SPT, model biaya, impor', () => {
  const run = ctx();
  const r = run(`(() => {
    apply(krTradeOps({ date: '2026-01-10', coin: 'btc', side: 'buy', qty: 1, price: 1000000000, fee: 1000000, venue: 'dn', bank: cash }));
    apply(krTradeOps({ date: '2026-02-10', coin: 'BTC', side: 'buy', qty: 1, price: 1200000000, bank: cash }));
    apply(krRevalOps('2026-03-31', { BTC: 1300000000 }));
    const fv = bal('kr_fv');
    const s1 = apply(krTradeOps({ date: '2026-04-15', coin: 'BTC', side: 'sell', qty: 0.5, price: 1400000000, fee: 700000, venue: 'dn', bank: cash }))[1].data;
    const eEth = err(() => krTradeOps({ date: '2026-04-20', coin: 'ETH', side: 'sell', qty: 1, price: 1 }));
    const s2 = apply(krTradeOps({ date: '2026-05-01', coin: 'BTC', side: 'sell', qty: 0.5, price: 1000000000, venue: 'ln', bank: cash }))[1].data;
    const eBack = err(() => krTradeOps({ date: '2026-04-01', coin: 'BTC', side: 'buy', qty: 1, price: 1 }));
    const payable = bal('kr_taxpay'); apply(krPayTaxOps('2026-06-15', cash));
    const P = krPositions('2026-12-31').BTC, R = krRecap('2026');
    return { fv, s1: [s1.gross, s1.pph, s1.carryOut, s1.costOut, s1.gain, s1.fiscalGain], s2: [s2.pph, s2.gain], eEth, eBack, payable, after: bal('kr_taxpay'), P: [P.qty, P.cost, P.carry], asset: bal('kr_asset'),
      R: [R.gross, R.pph, R.gainBook, R.fv, R.corr.map(c => c[1]), R.hold.map(h => [h.coin, h.qty, h.cost, h.fv])], tb: tb() };
  })()`);
  assert.equal(r.fv, 399000000);
  assert.deepEqual(r.s1, [700000000, 1470000, 650000000, 550250000, 49300000, 149050000]);
  assert.deepEqual(r.s2, [5000000, -150000000]);
  assert.match(r.eEth, /tidak cukup/); assert.match(r.eBack, /kronologis/);
  assert.equal(r.payable, 5000000); assert.equal(r.after, 0);
  assert.deepEqual(r.P, [1, 1100500000, 1300000000]); assert.equal(r.asset, 1300000000);
  assert.deepEqual(r.R, [1200000000, 6470000, -100700000, 399000000, [100700000, -399000000, 6470000, 0], [['BTC', 1, 1100500000, 1000000000]]]);
  assert.equal(r.tb, 0);

  const c = run(`(() => { DB.company.crypto = { model: 'cost' };
    apply(krTradeOps({ date: '2026-07-01', coin: 'ETH', side: 'buy', qty: 2, price: 25000000, bank: cash }));
    apply(krRevalOps('2026-07-31', { ETH: 20000000 })); const imp1 = bal('kr_imp'), carry1 = krPositions('2026-07-31').ETH.carry;
    apply(krRevalOps('2026-08-31', { ETH: 40000000 })); const P = krPositions('2026-08-31');
    const rows = krParse('02/09/2026;SOL;beli;10;2.000.000;0;dn\\n03/09/2026;sol;jual;4;2.500.000;10.000;ln\\nxx;SOL;beli;1;1;0');
    apply(krImportOps(rows, cash)); const S = krPositions('2026-12-31').SOL, last = DB.cryptoTxns.at(-1);
    return { imp1, carry1, imp2: bal('kr_imp'), eth: P.ETH.carry, btc: P.BTC.carry, n: rows.length, sol: [S.qty, S.cost], last: [last.gain, last.pph, last.venue], tb: tb() }; })()`);
  assert.equal(c.imp1, 10000000); assert.equal(c.carry1, 40000000);
  assert.equal(c.imp2, 0); assert.equal(c.eth, 50000000);
  assert.equal(c.btc, 1300000000);
  assert.equal(c.n, 2); assert.deepEqual(c.sol, [6, 12000000]); assert.deepEqual(c.last, [1990000, 100000, 'ln']);
  assert.equal(c.tb, 0);
});

test('Asuransi umum: penerbitan polis, premi diperoleh pro rata, komisi & PPh 21, reasuransi, klaim, IBNR, rasio, mutasi', () => {
  const run = ctx();
  const r = run(`(() => {
    const cu = DB.customers[0].id;
    let p = { id: 'P1', number: 'POL-1', customerId: cu, line: 'fire', start: '2026-01-01', end: '2026-12-31', premium: 3650000, commPct: 10, riPct: 50, riCommPct: 20, agent: 'Budi' };
    apply(giIssueOps(p, '2026-01-01'));
    const iss = [bal('gi_rec'), bal('gi_upr'), bal('gi_dac'), bal('gi_comm_pay'), bal('gi_ri'), bal('gi_ri_pay')];
    apply(giEarnOps('2026-03-31')); const earn = [bal('gi_rev'), bal('gi_acq'), bal('gi_ri_exp'), bal('gi_upr')]; const again = giEarnOps('2026-03-31').length;
    apply(giCollectOps(byId('insPolicies', 'P1'), '2026-01-15', 3650000, cash)); const eOver = err(() => giCollectOps(byId('insPolicies', 'P1'), '2026-01-16', 1, cash));
    apply(giCommPayOps(byId('insPolicies', 'P1'), '2026-01-20', cash)); const pph21 = bal('pph21');
    let c = { id: 'C1', number: 'KLM-1', policyId: 'P1', lossDate: '2026-02-15', reportDate: '2026-02-16', reserve: 0, paid: 0, status: 'open', moves: [] };
    const eOut = err(() => giClaimOps({ ...c, lossDate: '2027-02-01' }, { date: '2026-02-16', kind: 'report', amount: 1 }));
    apply(giClaimOps(c, { date: '2026-02-16', kind: 'report', amount: 10000000 }));
    apply(giClaimOps(byId('insClaims', 'C1'), { date: '2026-03-01', kind: 'adjust', amount: 8000000 }));
    const ePay = err(() => giClaimOps(byId('insClaims', 'C1'), { date: '2026-03-10', kind: 'pay', amount: 9000000, bank: cash }));
    apply(giClaimOps(byId('insClaims', 'C1'), { date: '2026-03-10', kind: 'pay', amount: 6000000, bank: cash }));
    apply(giClaimOps(byId('insClaims', 'C1'), { date: '2026-03-20', kind: 'close' }));
    const cl = byId('insClaims', 'C1');
    apply(giIbnrOps('2026-03-31')); const ibnr = [giIbnrNow(), giIbnrOps('2026-03-31').length];
    const riPay = bal('gi_ri_pay'); apply(giRiSettleOps('2026-03-31', cash));
    const R = giRatios('2026-01-01', '2026-03-31'), F = giRollforward('2026-01-01', '2026-03-31');
    const claims = [bal('gi_claim'), bal('gi_ri'), bal('gi_lic'), bal('gi_ri_exp')];
    apply(giEarnOps('2026-12-31')); const fin = [bal('gi_rev'), bal('gi_upr'), bal('gi_dac'), byId('insPolicies', 'P1').status];
    return { iss, earn, again, eOver, pph21, eOut, ePay, cl: [cl.reserve, cl.paid, cl.status], ibnr, riPay, after: bal('gi_ri_pay'), claims,
      R: [R.earned, R.claims, R.loss, R.exp, R.combined, R.gwp, R.lines.map(l => [l.line, l.gwp, l.earned, l.claims])], F, fin, tb: tb() };
  })()`);
  assert.deepEqual(r.iss, [3650000, 3650000, 365000, 365000, 1460000, 1460000]);
  assert.deepEqual(r.earn, [900000, 90000, 360000, 2750000]); assert.equal(r.again, 0);
  assert.match(r.eOver, /melebihi/); assert.equal(r.pph21, 9125);
  assert.match(r.eOut, /di luar masa/); assert.match(r.ePay, /melebihi cadangan/);
  assert.deepEqual(r.cl, [0, 6000000, 'closed']);
  assert.deepEqual(r.ibnr, [45000, 0]);
  assert.equal(r.riPay, -1540000); assert.equal(r.after, 0);
  assert.deepEqual(r.claims, [6045000, 1100000, 45000, -2640000]);
  assert.deepEqual(r.R, [900000, 6045000, 671.7, 10, 681.7, 3650000, [['fire', 3650000, 900000, 6000000]]]);
  assert.deepEqual(r.F, { upr: { open: 0, add: 3650000, less: 900000, close: 2750000 }, lic: { open: 0, add: 10045000, less: 10000000, close: 45000 } });
  assert.deepEqual(r.fin, [3650000, 0, 0, 'expired']);
  assert.equal(r.tb, 0);
});
