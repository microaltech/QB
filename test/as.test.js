'use strict';
/* Uji Batch AS: anjak piutang, SCF pembeli, cash pooling, ruang data investor (server) */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { makeContext } = require('../server/reportvm');
const { createApp } = require('../server/server');

function ctx() {
  const c = makeContext();
  vm.runInContext(`DB = normalizeDB(buildDemoData()); ensureSysAccounts(DB); for (const k of ALL_COLLECTIONS) if (k !== 'accounts' && k !== 'warehouses') DB[k] = [];
    DB.customers.push({ id: 'c1', name: 'Toko A' }, { id: 'c2', name: 'Toko B' }); DB.vendors.push({ id: 'v1', name: 'PT Pemasok' });
    var put = ops => { for (const o of ops) { const L = DB[o.coll]; const i = L.findIndex(x => x.id === o.data.id); if (i >= 0) L[i] = o.data; else L.push(o.data); } _ledger = null; };
    var bal = sys => { const a = sysAcct(sys).id; return round2(sum(ledger().filter(x => x.acct === a), x => x.dr - x.cr)); };
    var abal = id => round2(sum(ledger().filter(x => x.acct === id), x => x.dr - x.cr));
    var bank = DB.accounts.find(a => a.type === 'bank').id; var inc = DB.accounts.find(a => a.type === 'income').id; var exp = DB.accounts.find(a => a.type === 'expense').id;
    var inv = (id, c, amt) => put([{ coll: 'invoices', data: { id, number: 'INV-' + id, date: '2026-01-05', dueDate: '2026-03-05', customerId: c, taxRate: 0, lines: [{ qty: 1, rate: amt }] } }]);
    _ledger = null; 0`, c);
  return code => JSON.parse(JSON.stringify(vm.runInContext(code, c)) ?? 'null');
}

test('anjak piutang tanpa regres: piutang dihentikan, retensi, pelunasan dengan diskonto tambahan', () => {
  const run = ctx();
  const r = run(`(() => {
    inv('i1', 'c1', 60000000); inv('i2', 'c2', 40000000);
    const f = { id: 'f1', number: 'AP-0001', factor: 'PT Multi', kind: 'nonrecourse', date: '2026-01-10', advancePct: 80, feePct: 2, adminFee: 500000, days: 60, depositAcct: bank, invoiceIds: ['i1', 'i2'] };
    const c = factorCalc(f), apr = factorApr(f); put(factorOps(f));
    const mid = { ar: round2(sum(DB.invoices, i => invoiceBalance(i))), bank: abal(bank), due: bal('factor_due'), exp: bal('factor_exp') };
    put(factorSettleOps(byId('factorings', 'f1'), { date: '2026-03-20', extra: 300000 }));
    return { c, apr, mid, end: { bank: abal(bank), due: bal('factor_due'), exp: bal('factor_exp'), st: byId('factorings', 'f1').status }, tb: round2(sum(ledger(), x => x.dr - x.cr)) };
  })()`);
  assert.deepEqual([r.c.face, r.c.adv, r.c.fee, r.c.cash, r.c.reserve], [100000000, 80000000, 2500000, 77500000, 20000000]);
  assert.equal(r.apr, Math.round(2500000 / 77500000 * 365 / 60 * 10000) / 100);
  assert.deepEqual(r.mid, { ar: 0, bank: 77500000, due: 20000000, exp: 2500000 });
  assert.deepEqual(r.end, { bank: 77500000 + 19700000, due: 0, exp: 2800000, st: 'settled' });
  assert.equal(r.tb, 0);
});

test('anjak piutang dengan regres: piutang tetap, utang berjaminan, ditutup saat debitur membayar', () => {
  const run = ctx();
  const r = run(`(() => {
    inv('i1', 'c1', 50000000);
    const f = { id: 'f2', number: 'AP-0002', factor: 'Bank X', kind: 'recourse', date: '2026-01-10', advancePct: 90, feePct: 1.5, adminFee: 0, depositAcct: bank, invoiceIds: ['i1'] };
    put(factorOps(f));
    const mid = { ar: invoiceBalance(byId('invoices', 'i1')), tagged: byId('invoices', 'i1').factoringId, liab: bal('factor_liab'), bank: abal(bank) };
    put(factorSettleOps(byId('factorings', 'f2'), { date: '2026-03-01' }));
    return { mid, end: { ar: invoiceBalance(byId('invoices', 'i1')), liab: bal('factor_liab'), bank: abal(bank), exp: bal('factor_exp') }, tb: round2(sum(ledger(), x => x.dr - x.cr)) };
  })()`);
  assert.deepEqual(r.mid, { ar: 50000000, tagged: 'f2', liab: -45000000, bank: 44250000 });
  assert.deepEqual(r.end, { ar: 0, liab: 0, bank: 44250000 + 5000000, exp: 750000 });
  assert.equal(r.tb, 0);
});

test('SCF pembeli: tagihan dilunasi bank, utang SCF, pelunasan pada jatuh tempo', () => {
  const run = ctx();
  const r = run(`(() => {
    put([{ coll: 'bills', data: { id: 'b1', number: 'B-1', date: '2026-02-01', dueDate: '2026-03-01', vendorId: 'v1', lines: [{ acct: exp, amount: 30000000 }] } }]);
    const s = { id: 's1', number: 'SCF-0001', bank: 'Bank Y', date: '2026-02-05', due: '2026-05-01', feePct: 0.5, billIds: ['b1'] };
    put(scfFundOps(s));
    const mid = { bill: billBalance(byId('bills', 'b1')), scf: bal('scf_liab'), bank: abal(bank) };
    put(scfSettleOps(byId('scfDeals', 's1'), { date: '2026-05-01', payAcct: bank }));
    return { mid, end: { scf: bal('scf_liab'), bank: abal(bank), exp: bal('factor_exp'), st: byId('scfDeals', 's1').status } };
  })()`);
  assert.deepEqual(r.mid, { bill: 0, scf: -30000000, bank: 0 });
  assert.deepEqual(r.end, { scf: 0, bank: -30150000, exp: 150000, st: 'settled' });
});

test('cash pooling: zero/target balancing, sapu afiliasi, bunga saldo harian rata-rata', () => {
  const run = ctx();
  const r = run(`(() => {
    DB.accounts.push({ id: 'b2', code: '1-1902', name: 'Bank Cabang Medan', type: 'bank' }, { id: 'b3', code: '1-1903', name: 'Bank Cabang Sby', type: 'bank' });
    put([{ coll: 'deposits', data: { id: 'd1', number: 'D1', date: '2026-03-01', depositAcct: 'b2', lines: [{ acct: inc, amount: 12000000 }] } }, { coll: 'journals', data: { id: 'jx', number: 'JX', date: '2026-03-01', lines: [{ acct: exp, debit: 3000000, credit: 0 }, { acct: 'b3', debit: 0, credit: 3000000 }] } }]);
    const p = { id: 'p1', name: 'Pool IDR', kind: 'target', masterAcct: bank, rateDeposit: 3.65, rateLoan: 7.3, members: [{ id: 'm1', kind: 'acct', acct: 'b2', target: 2000000 }, { id: 'm2', kind: 'acct', acct: 'b3', target: 1000000 }, { id: 'm3', kind: 'ic', label: 'PT Anak' }] };
    put([{ coll: 'cashPools', data: p }]);
    const plan = poolSweepPlan(p, '2026-03-02').map(x => [x.mb.id, x.bal, x.amt]);
    put(poolSweepOps(p, '2026-03-02', { m3: 50000000 }));
    put(poolSweepOps(p, '2026-03-17', { m3: -20000000 }));
    const I = poolInterest(p, '2026-03'), j = poolInterestJournal(p, '2026-03'); put([{ coll: 'journals', data: j }]);
    return { plan, b2: abal('b2'), b3: abal('b3'), ic: poolIcBal(p, 'm3'), I: I.map(x => [x.avg, x.rate, x.int]), pool: bal('pool_ic'), tb: round2(sum(ledger(), x => x.dr - x.cr)) };
  })()`);
  assert.deepEqual(r.plan, [['m1', 12000000, 10000000], ['m2', -3000000, -4000000], ['m3', 0, 0]]);
  assert.deepEqual([r.b2, r.b3], [2000000, 1000000]);
  // 1 Mar: 0; 2–16 Mar (15 hari) 50 jt; 17–31 Mar (15 hari) 30 jt → rata-rata (750 + 450) / 31 jt
  const avg = Math.round(1200000000 / 31 * 100) / 100;
  assert.equal(r.I[0][0], avg);
  assert.equal(r.I[0][2], Math.round(avg * 0.0365 * 31 / 365));
  assert.equal(r.ic, 30000000 + r.I[0][2]);
  assert.equal(r.pool, -r.ic);
  assert.equal(r.tb, 0);
});

/* ---------- Ruang data investor (server) ---------- */
let server, base;
before(async () => { ({ server } = createApp({ dbFile: ':memory:', timers: false })); await new Promise(r => server.listen(0, r)); base = `http://127.0.0.1:${server.address().port}`; });
after(() => server.close());
function client() {
  let cookie = '';
  return async (method, path, body) => {
    const r = await fetch(base + '/api' + path, { method, headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
    const sc = r.headers.get('set-cookie'); if (sc && sc.startsWith('bk')) cookie = sc.split(';')[0];
    return { status: r.status, body: await r.json() };
  };
}

test('ruang data: NDA, laporan dari buku besar, dokumen terpilih saja, log, pencabutan', async () => {
  const api = client();
  let r = await api('POST', '/auth/register', { companyName: 'PT Rintisan', name: 'Admin', email: 'admin@rintisan.test', password: 'rahasia123' });
  assert.equal(r.status, 200);
  const f1 = (await api('POST', '/files', { name: 'akta.pdf', mime: 'application/pdf', data: Buffer.from('%PDF-1.4 akta').toString('base64') })).body.file;
  const f2 = (await api('POST', '/files', { name: 'rahasia.txt', mime: 'text/plain', data: Buffer.from('jangan').toString('base64') })).body.file;
  r = await api('POST', '/datarooms', { name: 'Seri A', investor: 'Modal Ventura X', expires: '2099-01-01', from: '2026-01-01', to: '2026-06-30', reports: ['pl', 'bs', '../etc'], files: [{ id: f1.id, name: 'Akta pendirian', folder: 'Legal' }, { id: 'palsu', name: 'x' }], nda: true });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const path = r.body.path, id = r.body.room.id;
  assert.match(path, /^\/dr\/bkr_[\w-]{20,}$/);
  assert.deepEqual(r.body.room.reports, ['pl', 'bs']);
  assert.equal(r.body.room.files.length, 1);
  assert.equal(r.body.room.hash, undefined);
  // NDA dulu
  let p = await fetch(base + path); let h = await p.text();
  assert.equal(p.status, 200); assert.match(h, /kerahasiaan/i); assert.doesNotMatch(h, /Akta pendirian/);
  p = await fetch(base + path + '/r/pl'); assert.match(await p.text(), /kerahasiaan/i);
  p = await fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'name=Budi%20(Modal%20Ventura%20X)&agree=1', redirect: 'manual' });
  assert.equal(p.status, 303);
  p = await fetch(base + path); h = await p.text();
  assert.match(h, /Akta pendirian/); assert.match(h, /Laba Rugi/i); assert.match(h, /RAHASIA · Modal Ventura X/);
  p = await fetch(base + path + '/r/pl'); h = await p.text(); assert.equal(p.status, 200); assert.match(h, /class="card rp"/); assert.match(h, /30 Juni 2026/); assert.doesNotMatch(h, /href="#\//);
  p = await fetch(base + path + '/r/gl'); assert.equal(p.status, 404);
  p = await fetch(base + path + '/f/' + f1.id); assert.equal(p.status, 200); assert.equal(await p.text(), '%PDF-1.4 akta'); assert.match(p.headers.get('content-disposition'), /^inline/);
  p = await fetch(base + path + '/f/' + f2.id); assert.equal(p.status, 404);
  r = await api('GET', '/datarooms');
  const room = r.body.rooms.find(x => x.id === id);
  assert.equal(room.ndas[0].name, 'Budi (Modal Ventura X)');
  assert.deepEqual(room.views.map(v => v.item), ['nda:Budi (Modal Ventura X)', 'index', 'report:pl', 'file:Akta pendirian']);
  // unduh saja, lalu cabut
  r = await api('PUT', '/datarooms/' + id, { download: true }); assert.equal(r.body.room.download, true); assert.deepEqual(r.body.room.reports, ['pl', 'bs']);
  p = await fetch(base + path + '/f/' + f1.id); assert.match(p.headers.get('content-disposition'), /^attachment/); await p.text();
  r = await api('PUT', '/datarooms/' + id, { revoked: true });
  p = await fetch(base + path); assert.equal(p.status, 410);
  p = await fetch(base + path + '/f/' + f1.id); assert.equal(p.status, 410);
  p = await fetch(base + '/dr/bkr_tidakadatautanseperti123'); assert.equal(p.status, 404);
  // kedaluwarsa
  r = await api('POST', '/datarooms', { name: 'Lama', expires: '2020-01-01', reports: ['pl'], nda: false });
  p = await fetch(base + r.body.path); assert.equal(p.status, 410);
  r = await api('DELETE', '/datarooms/' + id); assert.equal(r.status, 200);
  assert.equal((await api('GET', '/datarooms')).body.rooms.length, 1);
});
