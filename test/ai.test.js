'use strict';
/* Uji Batch AI: ECL PSAK 71, penurunan nilai PSAK 48, kontrak multi-elemen PSAK 72, CALK */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { makeContext } = require('../server/reportvm');

function ctx() {
  const c = makeContext();
  vm.runInContext(`DB = normalizeDB(buildDemoData()); ensureSysAccounts(DB); for (const k of ALL_COLLECTIONS) if (k !== 'accounts') DB[k] = []; _ledger = null; 0`, c);
  return code => JSON.parse(JSON.stringify(vm.runInContext(code, c)) ?? 'null');
}

test('ECL: matriks provisi per umur + penilaian individual, jurnal penyesuaian & penghapusan piutang', () => {
  const run = ctx();
  const r = run(`(() => {
    DB.company.ecl = { rates: [1, 2, 10, 20, 50], fli: 10, specific: { c3: { pct: 100, reason: 'pailit' } } };
    DB.customers.push({ id: 'c1', name: 'A' }, { id: 'c2', name: 'B' }, { id: 'c3', name: 'C' });
    const inv = (id, cid, due, amt) => DB.invoices.push({ id, number: id, customerId: cid, date: '2026-01-01', dueDate: due, taxRate: 0, lines: [{ desc: 'x', qty: 1, rate: amt }] });
    inv('i1', 'c1', '2026-12-31', 10000000);   // belum jatuh tempo
    inv('i2', 'c1', '2026-11-20', 5000000);    // 11 hari
    inv('i3', 'c2', '2026-08-01', 2000000);    // > 90 hari
    inv('i4', 'c3', '2026-10-01', 3000000);    // individual
    _ledger = null;
    const E = eclCalc('2026-12-01');
    const j = eclJournal('2026-12-01', E.adj); DB.journals.push(j); _ledger = null;
    const E2 = eclCalc('2026-12-01');
    const wo = eclWriteOffDoc(DB.invoices[3], '2026-12-05', 'pailit'); DB.creditMemos.push(wo); _ledger = null;
    const bm = balancesMap(null, '2026-12-31');
    return { m: E.matrix.map(x => [x.bal, x.rate, x.ecl]), sp: E.specific.map(s => s.ecl), req: E.required, adj: E.adj, adj2: E2.adj, bal4: invoiceBalance(DB.invoices[3]),
      allow: bm[sysAcct('ecl_allow').id], exp: bm[sysAcct('ecl_exp').id], fisc: fiscRule({}, sysAcct('ecl_exp')) };
  })()`);
  // tarif × 1,1: 1,1% 2,2% 11% 22% 55%
  assert.deepEqual(r.m, [[10000000, 1.1, 110000], [5000000, 2.2, 110000], [0, 11, 0], [0, 22, 0], [2000000, 55, 1100000]]);
  assert.deepEqual(r.sp, [3000000]);
  assert.equal(r.req, 4320000);
  assert.equal(r.adj, 4320000);
  assert.equal(r.adj2, 0);
  assert.equal(r.bal4, 0);
  assert.equal(r.allow, -1320000); // akun kontra: saldo kredit tersisa setelah penghapusan 3 jt
  assert.equal(r.exp, 4320000);
  assert.equal(r.fisc, 'nd');
});

test('penurunan nilai: rugi, penyusutan dihitung ulang, pemulihan dibatasi, pelepasan menghapus akumulasi', () => {
  const run = ctx();
  const r = run(`(() => {
    const fa = DB.accounts.find(a => a.type === 'fa' && !/akumulasi/i.test(a.name)), acc = DB.accounts.find(a => a.type === 'fa' && /akumulasi/i.test(a.name)), ex = DB.accounts.find(a => a.type === 'expense');
    const a = { id: 'm', name: 'Mesin', acquisitionDate: '2026-01-01', cost: 120000000, salvage: 0, lifeMonths: 120, method: 'sl', assetAcct: fa.id, accumAcct: acc.id, expenseAcct: ex.id };
    DB.assets.push(a);
    const s0 = assetSchedule(a);
    // akhir Juni: akumulasi 6 × 1 jt = 6 jt, nilai buku 114 jt (anggap sudah dibukukan lewat jurnal penyusutan)
    for (const x of s0.filter(x => x.month <= '2026-06')) DB.journals.push({ id: 'd' + x.month, date: x.month + '-28', depMonth: x.month, lines: [{ acct: ex.id, debit: x.amount, credit: 0 }, { acct: acc.id, debit: 0, credit: x.amount, assetId: 'm' }] });
    _ledger = null;
    const T = impairTest(a, 95000000, '2026-06-30');
    const j = impairJournal(a, '2026-06-30', T.loss); DB.journals.push(j);
    a.impairments = [{ date: '2026-06-30', amount: T.loss, journalId: j.id }];
    const s1 = assetSchedule(a);
    const jul = s1.find(x => x.month === '2026-07').amount, jun = s1.find(x => x.month === '2026-06').amount;
    const R = impairTest(a, 200000000, '2026-06-30');
    const viu = viuCalc([50000000, 50000000], 10, 0);
    _ledger = null;
    const D = disposalJournal(a, '2026-07-01', 90000000, DB.accounts.find(x => x.type === 'bank').id);
    const dl = D.lines.map(l => [l.desc.split(' ')[0], l.debit, l.credit]);
    return { T: [T.carrying, T.loss], jun, jul, rev: R.reversal, viu, dl, sumDr: D.lines.reduce((s, l) => s + l.debit, 0), sumCr: D.lines.reduce((s, l) => s + l.credit, 0), car: assetCarrying(a, '2026-06-30').carrying };
  })()`);
  assert.deepEqual(r.T, [114000000, 19000000]);
  assert.equal(r.jun, 1000000);
  assert.equal(r.jul, 833333); // 95 jt / 114 bulan sisa
  assert.equal(r.rev, 19000000); // dibatasi akumulasi rugi
  assert.equal(r.viu, 86776860);
  assert.equal(r.car, 95000000);
  assert.equal(r.sumDr, r.sumCr);
  assert.ok(r.dl.some(([d, dr]) => d === 'Hapus' && dr === 19000000));
});

test('PSAK 72: alokasi harga, jadwal pengakuan, aset/liabilitas kontrak, jurnal bulanan', () => {
  const run = ctx();
  const r = run(`(() => {
    DB.customers.push({ id: 'c', name: 'PT Klien' });
    const c = { id: 'k', number: 'KTR-1', customerId: 'c', date: '2026-01-15', price: 90000000, taxRate: 11, status: 'active', obligations: [
      { id: 'o1', desc: 'Perangkat', ssp: 60000000, kind: 'point', deliveredDate: '2026-01-20' },
      { id: 'o2', desc: 'Instalasi', ssp: 10000000, kind: 'point', deliveredDate: '2026-02-10' },
      { id: 'o3', desc: 'Dukungan', ssp: 30000000, kind: 'over', start: '2026-02-01', months: 12 } ] };
    DB.revContracts.push(c);
    const A = rcAllocate(c).map(o => o.alloc);
    DB.invoices.push({ id: 'i', number: 'INV-K', customerId: 'c', date: '2026-01-15', dueDate: '2026-02-14', taxRate: 11, revContractId: 'k', lines: [{ desc: 'DP', qty: 1, rate: 45000000, taxable: true, incAcct: sysAcct('contract_liab').id }] });
    _ledger = null;
    const s1 = rcStatus(c, '2026-01-31'), s3 = rcStatus(c, '2026-03-31');
    const ops = rcRecognitionOps('2026-03'); for (const o of ops) DB.journals.push(o.data); _ledger = null;
    const bm = balancesMap(null, '2026-03-31'), inc = sysAcct('income').id;
    return { A, s1: [s1.recognized, s1.billed, s1.asset, s1.liab], s3: [s3.recognized, s3.asset, s3.remaining], n: ops.length, months: ops.map(o => o.data.revMonth), cl: bm[sysAcct('contract_liab').id], inc: bm[inc], again: rcRecognitionOps('2026-03').length };
  })()`);
  // SSP total 100 jt, harga 90 jt → diskon 10% proporsional
  assert.deepEqual(r.A, [54000000, 9000000, 27000000]);
  assert.deepEqual(r.s1, [54000000, 45000000, 9000000, 0]);
  // Maret: 54 + 9 + 2×2,25 = 67,5 jt
  assert.deepEqual(r.s3, [67500000, 22500000, 22500000]);
  assert.equal(r.n, 3);
  assert.deepEqual(r.months, ['2026-01', '2026-02', '2026-03']);
  assert.equal(r.cl, -22500000); // saldo debit = aset kontrak
  assert.equal(r.inc, 67500000);
  assert.equal(r.again, 0);
});

test('CALK: bagian utama, mutasi aset tetap, teks naratif dengan standar terpilih', () => {
  const run = ctx();
  const r = run(`(() => {
    DB.company.name = 'PT Uji'; DB.company.framework = 'emkm';
    const fa = DB.accounts.find(a => a.type === 'fa' && !/akumulasi/i.test(a.name)), acc = DB.accounts.find(a => a.type === 'fa' && /akumulasi/i.test(a.name)), ex = DB.accounts.find(a => a.type === 'expense');
    DB.assets.push({ id: 'x', name: 'Mobil', acquisitionDate: '2025-03-01', cost: 240000000, lifeMonths: 96, method: 'sl', salvage: 0, assetAcct: fa.id, accumAcct: acc.id, expenseAcct: ex.id });
    DB.assets.push({ id: 'y', name: 'Laptop', acquisitionDate: '2026-05-01', cost: 24000000, lifeMonths: 48, method: 'sl', salvage: 0, assetAcct: fa.id, accumAcct: acc.id, expenseAcct: ex.id });
    const D = calkData(2026), g = Object.values(D.groups)[0];
    const h = calkHTML(2026);
    return { g: [g.open, g.add, g.disp, g.accOpen, g.accClose], hs: (h.match(/<h2>/g) || []).length, emkm: h.includes('SAK EMKM'), aset: h.includes('Aset tetap') };
  })()`);
  // Mobil: 2,5 jt/bulan → akum 31/12/2025 = 10 bln = 25 jt; 31/12/2026 = 22 bln = 55 jt. Laptop: 0,5 jt × 8 = 4 jt
  assert.deepEqual(r.g, [240000000, 24000000, 0, 25000000, 59000000]);
  assert.ok(r.hs >= 8);
  assert.equal(r.emkm, true);
  assert.equal(r.aset, true);
});
