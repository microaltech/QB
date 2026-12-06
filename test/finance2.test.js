'use strict';
/* Uji rasio keuangan, kasbon dipotong gaji, bank feed, grup & konsolidasi */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { makeContext, runReport } = require('../server/reportvm');
const { createApp } = require('../server/server');

const ctx = makeContext();
const run = code => JSON.parse(JSON.stringify(vm.runInContext(code, ctx)));
run(`DB = normalizeDB(buildDemoData()); ensureSysAccounts(DB); _ledger = null; 0`);

test('rasio keuangan dihitung dari buku besar', () => {
  const r = run(`(() => { const F = finFigures('2026-01-01', '2026-12-31'); return { F, rows: ratioRows(F).filter(x => x.length > 2).map(x => [x[0], x[1]]) }; })()`);
  assert.ok(r.F.sales > 0 && r.F.assets > 0);
  const cur = r.rows.find(x => x[0] === 'Rasio lancar')[1];
  assert.ok(Math.abs(cur - r.F.cur / r.F.curL) < 1e-9);
  assert.match(runReport(run('DB'), 'ratios', { period: 'custom', from: '2026-01-01', to: '2026-12-31' }).html, /Rasio lancar/);
});

test('kasbon: jurnal piutang karyawan, potongan gaji melunasi FIFO', () => {
  const r = run(`(() => {
    const e = DB.employees[0], loan = sysAcct('emp_loan').id;
    DB.employeeLoans.push({ id: 'k1', number: 'KSB-1', date: '2026-02-01', employeeId: e.id, amount: 3000000, installment: 1000000, payAcct: firstBank() });
    DB.employeeLoans.push({ id: 'k2', number: 'KSB-2', date: '2026-03-01', employeeId: e.id, amount: 500000, installment: 0, payAcct: firstBank(), repayments: [{ date: '2026-03-05', amount: 200000 }] });
    _ledger = null;
    const b1 = acctBalance(loan);
    const run1 = DB.payruns[0]; const line = run1.lines.find(l => l.employeeId === e.id);
    line.other = 1500000; line.loan = 1500000; line.net -= 1500000; _ledger = null;
    const st = loanStatus(); const b2 = acctBalance(loan);
    const tb = round2(ledger().reduce((s, p) => s + p.dr - p.cr, 0));
    delete line.loan; line.other = 0; line.net += 1500000; DB.employeeLoans.length = 0; _ledger = null;
    return { b1, b2, st, tb };
  })()`);
  assert.equal(r.b1, 3300000);
  assert.equal(r.b2, 1800000);
  assert.deepEqual(r.st.k1, { paid: 1500000, left: 1500000 });
  assert.deepEqual(r.st.k2, { paid: 200000, left: 300000 });
  assert.equal(r.tb, 0);
});

test('konsolidasi: gabung per kode akun, akun antar-perusahaan dieliminasi', () => {
  const r = run(`(() => {
    const mk = (name, sale, interco) => { const d = normalizeDB(buildDemoData()); ensureSysAccounts(d); const ic = { id: 'ic', code: '1-1150', name: 'Piutang Antar Perusahaan', type: 'oca', interco: true, active: true }; d.accounts.push(ic, { id: 'ici', code: '4-4500', name: 'Penjualan Antar Perusahaan', type: 'income', interco: true, active: true });
      d.journals.push({ id: 'jj', number: 'JU-IC', date: '2026-06-01', lines: [{ acct: 'ic', debit: interco, credit: 0 }, { acct: 'ici', debit: 0, credit: interco }] });
      const { company, ...collections } = d; return { name, settings: company, collections }; };
    const res = consolidate([mk('Induk', 0, 1000000), mk('Anak', 0, 2000000)], '2026-01-01', '2026-12-31');
    const ic = res.bs.asset.find(x => x.code === '1-1150'), ici = res.pl.income.find(x => x.code === '4-4500');
    return { ic, ici, check: res.check, n: res.companies.length, restored: DB.company.name };
  })()`);
  assert.equal(r.n, 2);
  assert.deepEqual(r.ic.v, [1000000, 2000000]); assert.equal(r.ic.elim, -3000000); assert.equal(r.ic.total, 0);
  assert.equal(r.ici.total, 0);
  assert.ok(Math.abs(r.check) < 1, 'neraca konsolidasi seimbang');
  assert.ok(r.restored, 'DB asli dipulihkan');
});

let app, base;
before(async () => { app = createApp({ dbFile: ':memory:', timers: false }); await new Promise(r => app.server.listen(0, r)); base = `http://127.0.0.1:${app.server.address().port}`; });
after(() => app.server.close());
function client() {
  let cookie = '';
  return async (method, path, body, headers = {}) => { const r = await fetch(base + '/api' + path, { method, headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; return { status: r.status, body: await r.json() }; };
}

test('bank feed: API key mengirim mutasi, duplikat diabaikan', async () => {
  const a = client();
  await a('POST', '/auth/register', { companyName: 'PT Feed', name: 'A', email: 'a@feed.test', password: 'rahasia123' });
  await a('PUT', '/records/accounts/bk', { data: { id: 'bk', code: '1-1010', name: 'BCA', type: 'bank' }, baseRev: 0 });
  const key = (await a('POST', '/integrations/keys', { name: 'Agregator', role: 'standard' })).body.key;
  assert.ok(key);
  const send = body => fetch(base + '/api/bank-feed/bk', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key }, body: JSON.stringify(body) }).then(async r => ({ status: r.status, body: await r.json() }));
  let r = await send({ transactions: [{ externalId: 'T1', date: '2026-01-15', amount: -250000, description: 'PLN' }, { externalId: 'T2', date: '2026-01-16', amount: 1000000, description: 'TRF MASUK' }, { externalId: 'T3', date: 'kemarin', amount: 5 }] });
  assert.equal(r.status, 200); assert.deepEqual(r.body, { added: 2, duplicate: 0, invalid: 1 });
  r = await send({ transactions: [{ externalId: 'T1', date: '2026-01-15', amount: -250000 }] });
  assert.deepEqual(r.body, { added: 0, duplicate: 1, invalid: 0 });
  const lines = (await a('GET', '/data')).body.collections.bankLines;
  assert.equal(lines.length, 2); assert.equal(lines[0].status, 'review');
  assert.equal((await send({ transactions: [{ externalId: 'x', date: '2026-01-01', amount: 1 }] }).then(() => fetch(base + '/api/bank-feed/nope', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key }, body: '{"transactions":[{"externalId":"z","date":"2026-01-01","amount":1}]}' }))).status, 404);
});

test('grup: undangan, bergabung, data hanya untuk admin induk', async () => {
  const p = client(), c = client(), cs = client();
  await p('POST', '/auth/register', { companyName: 'Induk', name: 'P', email: 'p@grp.test', password: 'rahasia123' });
  await c('POST', '/auth/register', { companyName: 'Anak', name: 'C', email: 'c@grp.test', password: 'rahasia123' });
  await c('PUT', '/records/customers/x1', { data: { id: 'x1', name: 'Pelanggan Anak' }, baseRev: 0 });
  await c('POST', '/users', { name: 'Staf Anak', email: 'cs@grp.test', password: 'rahasia123', role: 'standard' });
  await cs('POST', '/auth/login', { email: 'cs@grp.test', password: 'rahasia123' });
  assert.equal((await p('GET', '/group/data')).status, 400);
  const code = (await p('POST', '/group/invite')).body.code;
  assert.equal((await cs('POST', '/group/join', { code })).status, 403, 'hanya admin anak yang boleh bergabung');
  assert.equal((await c('POST', '/group/join', { code: 'SALAH' })).status, 400);
  assert.equal((await c('POST', '/group/join', { code })).status, 200);
  const g = (await p('GET', '/group')).body; assert.equal(g.members[0].name, 'Anak');
  const d = (await p('GET', '/group/data')).body.companies;
  assert.equal(d.length, 2); assert.equal(d[1].collections.customers[0].name, 'Pelanggan Anak');
  assert.equal((await c('GET', '/group/data')).status, 400, 'anak tidak bisa membaca data induk');
  assert.equal((await c('DELETE', '/group/members/' + g.members[0].id.replace(/./, 'z'))).status, 404);
  const me = (await c('GET', '/group')).body; assert.equal(me.parent.name, 'Induk');
  assert.equal((await c('DELETE', '/group/members/' + me.parent.id)).status, 200);
  assert.equal((await p('GET', '/group')).body.members.length, 0);
});
