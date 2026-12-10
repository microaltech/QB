'use strict';
/* Uji Batch BF: buku paralel, dokumentasi transfer pricing (kuartil & uji kewajaran), konfirmasi saldo pihak ketiga (server) */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { makeContext } = require('../server/reportvm');
const { createApp } = require('../server/server');

function ctx() {
  const c = makeContext();
  vm.runInContext(`DB = normalizeDB(buildDemoData()); ensureSysAccounts(DB); for (const k of ALL_COLLECTIONS) if (k !== 'accounts' && k !== 'warehouses') DB[k] = [];
    var A = t => DB.accounts.find(a => a.type === t).id, cash = A('bank'), inc = A('income'), exp = A('expense'), ocl = A('ocl'), cogs = A('cogs');
    var jr = (id, date, lines) => { DB.journals.push({ id, number: id, date, lines }); _ledger = null; }; 0`, c);
  return code => JSON.parse(JSON.stringify(vm.runInContext(code, c)) ?? 'null');
}

test('buku paralel: penyesuaian per buku, pembalik otomatis, laba ditahan periode lalu', () => {
  const run = ctx();
  const r = run(`(() => {
    jr('J1', '2025-12-01', [{ acct: cash, debit: 1000000 }, { acct: inc, credit: 1000000 }]);
    jr('J2', '2026-03-01', [{ acct: exp, debit: 200000 }, { acct: cash, credit: 200000 }]);
    DB.bookAdjs.push({ id: 'b0', number: 'BP-0001', book: 'ifrs', date: '2025-12-31', lines: [{ acct: exp, debit: 10000 }, { acct: ocl, credit: 10000 }] },
      { id: 'b1', number: 'BP-0002', book: 'ifrs', date: '2026-06-30', lines: [{ acct: exp, debit: 50000 }, { acct: ocl, credit: 50000 }] },
      { id: 'b2', number: 'BP-0003', book: 'ifrs', date: '2026-12-31', reverse: true, reverseDate: '2027-01-01', lines: [{ acct: exp, debit: 30000 }, { acct: ocl, credit: 30000 }] });
    const T = bookTB('ifrs', '2026-01-01', '2026-12-31'), T27 = bookTB('ifrs', '2027-01-01', '2027-12-31'), F = bookTB('fiscal', '2026-01-01', '2026-12-31');
    const row = (T, id) => { const x = T.rows.find(r => r.a.id === id); return x ? [x.main, x.adj, x.total] : null; };
    return { re: T.re, ni: T.ni, ocl: row(T, ocl), exp: row(T, exp), bal: round2(sum(T.rows, r => r.total) + T.re.total), ni27: T27.ni, ocl27: row(T27, ocl), fni: F.ni, nrows: bookAdjRows('ifrs').length };
  })()`);
  assert.deepEqual(r.re, { main: -1000000, adj: 10000, total: -990000 });
  assert.deepEqual(r.ni, { main: -200000, adj: -80000, total: -280000 });
  assert.deepEqual(r.ocl, [0, -90000, -90000]); assert.deepEqual(r.exp, [200000, 80000, 280000]);
  assert.equal(r.bal, 0);
  assert.deepEqual(r.ni27, { main: 0, adj: 30000, total: 30000 }); assert.deepEqual(r.ocl27, [0, -60000, -60000]);
  assert.deepEqual(r.fni, { main: -200000, adj: 0, total: -200000 }); assert.equal(r.nrows, 8);
});

test('TP Doc: kuartil QUARTILE.INC, PLI dari laba rugi, uji rentang & koreksi ke median', () => {
  const run = ctx();
  const r = run(`(() => {
    jr('J1', '2026-02-01', [{ acct: cash, debit: 1000000 }, { acct: inc, credit: 1000000 }]);
    jr('J2', '2026-03-01', [{ acct: cogs, debit: 600000 }, { acct: exp, debit: 380000 }, { acct: cash, credit: 980000 }]);
    const F = tpdFin(2026), comps = [{ name: 'A', v: [3, 4, 5] }, { name: 'B', v: [6, '', ''] }, { name: 'C', v: [2, 2] }, { name: 'D', v: [8, 10] }, { name: 'E', v: [5] }];
    const T = tpdTest({ pli: 'om', comps }, F), N = tpdTest({ pli: 'ncp', comps }, F), G = tpdTest({ pli: 'gm', comps }, F);
    return { q: [quartile([2, 4, 6, 8, 10], 0.25), quartile([1, 2, 3, 4], 0.25), quartile([1, 2, 3, 4], 0.5), quartile([1, 2, 3, 4], 0.75), quartile([], 0.5)],
      F: [F.rev, F.cogs, F.opex, F.gp, F.op, +F.pli.om.toFixed(4), +F.pli.ncp.toFixed(4), +F.pli.gm.toFixed(2)], T: [T.n, +T.q1.toFixed(4), +T.med.toFixed(4), +T.q3.toFixed(4), T.inRange, T.adj], N: [N.inRange, N.adj], G: [G.inRange, G.adj] };
  })()`);
  assert.deepEqual(r.q, [4, 1.75, 2.5, 3.25, null]);
  assert.deepEqual(r.F, [1000000, 600000, 380000, 400000, 20000, 0.02, 0.0204, 0.4]);
  assert.deepEqual(r.T, [5, 0.04, 0.05, 0.06, false, 30000]);
  assert.deepEqual(r.N, [false, 29000]);
  assert.deepEqual(r.G, [false, 0]);
});

/* ---------- Konfirmasi saldo (server) ---------- */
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
const post = (path, form) => fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(form).toString() });

test('konfirmasi saldo: tautan publik, jawaban setuju/berbeda, cabut, hak akses', async () => {
  const api = client();
  let r = await api('POST', '/auth/register', { companyName: 'PT Teliti', name: 'Admin', email: 'admin@teliti.test', password: 'rahasia123' }); assert.equal(r.status, 200);
  r = await api('POST', '/users', { name: 'Vina', email: 'vina@teliti.test', password: 'rahasia123', role: 'viewer' }); assert.equal(r.status, 200);
  const vina = client(); await vina('POST', '/auth/login', { email: 'vina@teliti.test', password: 'rahasia123' });
  assert.equal((await vina('GET', '/confirmations')).status, 403);
  assert.equal((await api('POST', '/confirmations', { items: [{ party: 'X', asOf: '30-11-2026', balance: 1 }] })).status, 400);
  r = await api('POST', '/confirmations', { items: [
    { kind: 'customer', party: 'PT Andalan', asOf: '2026-11-30', balance: 12500000, detail: [{ ref: 'INV-0001', date: '2026-11-01', amount: 12500000 }] },
    { kind: 'vendor', party: 'CV Bahan', asOf: '2026-11-30', balance: 3000000, mode: 'negative' },
    { kind: 'bank', party: 'Bank Sentosa', asOf: '2026-11-30', balance: 50000000 }] });
  assert.equal(r.status, 200); const [c1, c2, c3] = r.body.created;
  assert.match(c1.path, /^\/konf\/bkc_[\w-]{20,}$/); assert.equal(c1.hash, undefined); assert.equal(c1.status, 'sent'); assert.equal(c1.number, 'KS-0001');
  let p = await fetch(base + c1.path), h = await p.text(); assert.equal(p.status, 200); assert.match(h, /PT Andalan/); assert.match(h, /PT Teliti/); assert.match(h, /INV-0001/); assert.match(h, /12\.500\.000/);
  p = await post(c1.path, { agree: '0', theirs: '12.000.000', signer: 'Siti', auth: '1' }); assert.equal(p.status, 400); assert.match(await p.text(), /Jelaskan perbedaannya/);
  p = await post(c1.path, { agree: '0', theirs: '12.000.000', explain: 'Transfer Rp500.000 tanggal 29/11', signer: 'Siti', title: 'Finance', auth: '1' }); assert.equal(p.status, 200); await p.text();
  p = await post(c1.path, { agree: '1', signer: 'Lain', auth: '1' }); h = await p.text(); assert.match(h, /sudah diterima/);
  p = await post(c2.path, { agree: '1', signer: 'Budi' }); assert.equal(p.status, 400); await p.text();
  p = await post(c2.path, { agree: '1', signer: 'Budi', auth: '1' }); assert.equal(p.status, 200); await p.text();
  r = await api('GET', '/confirmations'); const L = Object.fromEntries(r.body.list.map(c => [c.number, c]));
  assert.equal(L['KS-0001'].status, 'disputed'); assert.equal(L['KS-0001'].response.theirs, 12000000); assert.equal(L['KS-0001'].response.diff, -500000); assert.equal(L['KS-0001'].views.length, 1); assert.equal(L['KS-0001'].hash, undefined);
  assert.equal(L['KS-0002'].status, 'agreed'); assert.equal(L['KS-0002'].response.diff, 0);
  r = await api('PUT', '/confirmations/' + c1.id, { followup: 'Pembayaran dalam perjalanan, diterima 2 Des.', resolved: true }); assert.equal(r.body.item.resolved, true); assert.equal(r.body.item.followup.length, 1);
  r = await api('PUT', '/confirmations/' + c3.id, { revoked: true }); assert.equal(r.body.item.status, 'revoked');
  p = await fetch(base + c3.path); assert.equal(p.status, 404); await p.text();
  r = await api('PUT', '/confirmations/' + c3.id, { rotate: true }); assert.match(r.body.path, /^\/konf\/bkc_/); assert.notEqual(r.body.path, c3.path);
  p = await fetch(base + c3.path); assert.equal(p.status, 404); await p.text();
  p = await fetch(base + r.body.path); assert.equal(p.status, 200); await p.text();
  p = await fetch(base + '/konf/bkc_tidakada_tidakada_tidakada'); assert.equal(p.status, 404); await p.text();
  assert.equal((await vina('DELETE', '/confirmations/' + c3.id)).status, 403);
  assert.equal((await api('DELETE', '/confirmations/' + c3.id)).status, 200);
});
