'use strict';
/* Uji Batch AY: kas opname, perencanaan pajak, saluran pelaporan pelanggaran */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { makeContext } = require('../server/reportvm');
const { createApp } = require('../server/server');

function ctx() {
  const c = makeContext();
  vm.runInContext(`DB = normalizeDB(buildDemoData()); ensureSysAccounts(DB); for (const k of ALL_COLLECTIONS) if (k !== 'accounts' && k !== 'warehouses') DB[k] = [];
    var put = ops => { for (const o of ops) { const L = DB[o.coll]; const i = L.findIndex(x => x.id === o.data.id); if (i >= 0) L[i] = o.data; else L.push(o.data); } _ledger = null; };
    var cash = DB.accounts.find(a => a.type === 'bank').id, bank = DB.accounts.filter(a => a.type === 'bank')[1]?.id || cash, inc = DB.accounts.find(a => a.type === 'income').id, exp = DB.accounts.find(a => a.type === 'expense').id, eq = DB.accounts.find(a => a.type === 'equity').id;
    var jr = (id, date, lines) => { DB.journals.push({ id, number: id, date, lines }); _ledger = null; };
    var tb = () => round2(sum(ledger(), x => x.dr - x.cr)); 0`, c);
  return code => JSON.parse(JSON.stringify(vm.runInContext(code, c)) ?? 'null');
}

test('kas opname: hitung pecahan + bon, saldo buku per tanggal, jurnal selisih kurang/lebih', () => {
  const run = ctx();
  const r = run(`(() => {
    jr('J1', '2026-05-01', [{ acct: cash, debit: 5000000 }, { acct: eq, credit: 5000000 }]);
    jr('J2', '2026-05-20', [{ acct: exp, debit: 300000 }, { acct: cash, credit: 300000 }]);
    jr('J3', '2026-06-01', [{ acct: exp, debit: 999000 }, { acct: cash, credit: 999000 }]);
    const c = { id: 'k1', number: 'KO-0001', date: '2026-05-31', acct: cash, denoms: { n100000: 40, n50000: 10, n2000: 3, c500: 4 }, items: [{ desc: 'Bon BBM', amount: 150000 }], reason: 'Kurang' };
    c.book = ccBook(cash, c.date); const x = ccCalc(c);
    const ops = ccPostOps(c); put(ops); const j = DB.journals.find(z => z.id === ops[0].data.id);
    const c2 = { id: 'k2', number: 'KO-0002', date: '2026-06-02', acct: cash, denoms: { n100000: 38 }, items: [], book: ccBook(cash, '2026-06-02') }; const o2 = ccPostOps(c2); put(o2);
    const c3 = { id: 'k3', number: 'KO-0003', date: '2026-06-02', acct: cash, denoms: { n100000: 38 }, items: [], book: ccBook(cash, '2026-06-02') }; const o3 = ccPostOps(c3);
    return { items: DB.cashCounts[0].items, x, lines: j.lines.map(l => [l.acct === cash ? 'cash' : getAcct(l.acct).sys, l.debit || 0, l.credit || 0]), st: DB.cashCounts[0].status, o2: o2[0].data.lines.map(l => [l.acct === cash ? 'cash' : getAcct(l.acct).sys, l.debit || 0, l.credit || 0]), o3: [o3.length, o3[0].data.status, o3[0].data.diff], tb: tb() };
  })()`);
  assert.deepEqual([r.x.cash, r.x.bons, r.x.counted, r.x.book, r.x.diff], [4508000, 150000, 4658000, 4700000, -42000]);
  assert.deepEqual(r.lines, [['cash_count_diff', 42000, 0], ['cash', 0, 42000]]);
  assert.equal(r.st, 'posted');
  assert.deepEqual(r.items, [{ desc: 'Bon BBM', amount: 150000 }]);
  // saldo buku 2 Jun: 4.700.000 − 42.000 − 999.000 = 3.659.000; fisik 3.800.000 → kelebihan 141.000
  assert.deepEqual(r.o2, [['cash', 141000, 0], ['cash_count_diff', 0, 141000]]);
  assert.deepEqual(r.o3, [1, 'posted', 0]);
  assert.equal(r.tb, 0);
});

test('perencanaan pajak: disetahunkan, tarif 31E, kredit & PPh 25 dibayar, usulan angsuran, simulasi', () => {
  const run = ctx();
  const r = run(`(() => {
    DB.company.pph25 = 2000000;
    jr('J1', '2026-02-01', [{ acct: cash, debit: 1200000000 }, { acct: inc, credit: 1200000000 }]);
    jr('J2', '2026-03-01', [{ acct: exp, debit: 600000000 }, { acct: cash, credit: 600000000 }]);
    const P = taxPlan('2026-06-30', { extraIncome: 0, extraDeduct: 0, extraNd: 0, pph25Paid: null });
    const S = taxPlan('2026-06-30', { extraIncome: 0, extraDeduct: 100000000, extraNd: 0, pph25Paid: 30000000 });
    return { k: P.k, gross: P.proj.gross, fiscal: P.proj.fiscal, tax: P.proj.tax, paid: P.paid, due: P.due, left: P.monthsLeft, sug: P.suggest, s: [S.proj.tax, S.proj.tax - S.base, S.paid, S.due], big: [corpTaxOf(1000000000, 10000000000), corpTaxOf(1000000000, 60000000000), corpTaxOf(1000000000, 4000000000, 'pp55')] };
  })()`);
  const k = 365 / 181;
  assert.ok(Math.abs(r.k - k) < 1e-9);
  assert.equal(r.gross, Math.round(1200000000 * k));
  assert.equal(r.fiscal, Math.round(600000000 * k));
  // peredaran ≤ Rp4,8 M → seluruh PKP 11%
  assert.equal(r.tax, Math.floor(Math.floor(r.fiscal / 1000) * 1000 * 0.11));
  assert.equal(r.paid, 12000000);
  assert.equal(r.due, r.tax - 12000000);
  assert.equal(r.left, 6);
  assert.equal(r.sug, Math.ceil(r.due / 6 / 1000) * 1000);
  assert.equal(r.s[1], Math.floor(Math.floor((r.fiscal - 100000000) / 1000) * 1000 * 0.11) - r.tax);
  assert.deepEqual(r.s.slice(2), [30000000, r.s[0] - 30000000]);
  const fac = Math.floor(1000000000 * 4800000000 / 10000000000);
  assert.deepEqual(r.big, [Math.floor(fac * 0.11 + (1000000000 - fac) * 0.22), 220000000, 20000000]);
});

/* ---------- Saluran pelaporan (server) ---------- */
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

test('whistleblowing: laporan anonim, tiket + PIN, balasan dua arah, akses hanya penangan', async () => {
  const api = client();
  let r = await api('POST', '/auth/register', { companyName: 'PT Patuh', name: 'Admin', email: 'admin@patuh.test', password: 'rahasia123' }); assert.equal(r.status, 200);
  r = await api('POST', '/users', { name: 'Budi', email: 'budi@patuh.test', password: 'rahasia123', role: 'standard' }); assert.equal(r.status, 200); const budiId = r.body.user?.id || r.body.id;
  const budi = client(); await budi('POST', '/auth/login', { email: 'budi@patuh.test', password: 'rahasia123' });
  assert.equal((await budi('GET', '/whistle')).status, 403);
  r = await api('PUT', '/whistle-config', { enabled: true, intro: 'Kami melindungi pelapor.' }); assert.equal(r.status, 200);
  const path = r.body.path; assert.match(path, /^\/wb\/bkw_[\w-]{20,}$/); assert.equal(r.body.cfg.hash, undefined);
  let p = await fetch(base + path); let h = await p.text(); assert.equal(p.status, 200); assert.match(h, /Kami melindungi pelapor/); assert.match(h, /PT Patuh/);
  p = await post(path, { cat: 'fraud', text: 'pendek', pin: '123456' }); assert.equal(p.status, 400); await p.text();
  p = await post(path, { cat: 'fraud', text: 'Kepala gudang menjual stok tanpa faktur setiap Jumat malam.', who: 'Kepala gudang', pin: 'rahasia9', contact: '' }); h = await p.text(); assert.equal(p.status, 200);
  const ticket = h.match(/WB-[0-9A-F]{8}/)[0];
  r = await api('GET', '/whistle'); assert.equal(r.body.cases.length, 1); const k = r.body.cases[0];
  assert.equal(k.ticket, ticket); assert.equal(k.pinHash, undefined); assert.equal(k.salt, undefined); assert.equal(k.cat, 'fraud'); assert.equal(k.status, 'new');
  assert.ok(!JSON.stringify(k).includes('127.0.0.1'));
  p = await post(path + '/status', { ticket, pin: 'salah123' }); assert.equal(p.status, 403); await p.text();
  r = await api('PUT', '/whistle/' + k.id, { status: 'invest', severity: 'high', reply: 'Mohon sebutkan tanggal kejadian terakhir.', note: 'Cek CCTV gudang' }); assert.equal(r.status, 200);
  p = await post(path + '/status', { ticket: ticket.toLowerCase(), pin: 'rahasia9' }); h = await p.text(); assert.equal(p.status, 200); assert.match(h, /Investigasi/); assert.match(h, /tanggal kejadian terakhir/); assert.doesNotMatch(h, /CCTV/);
  p = await post(path + '/status', { ticket, pin: 'rahasia9', add: 'Terakhir 5 Desember.' }); h = await p.text(); assert.match(h, /terkirim/);
  r = await api('GET', '/whistle'); assert.equal(r.body.cases[0].unread, 1);
  r = await api('GET', '/whistle/' + k.id); assert.equal(r.body.case.messages.length, 2); assert.equal(r.body.case.access.length, 1); assert.equal(r.body.case.pinHash, undefined);
  r = await api('GET', '/whistle'); assert.equal(r.body.cases[0].unread, 0);
  // penangan non-admin
  r = await api('PUT', '/whistle-config', { handlers: [budiId] }); assert.equal(r.body.token, null);
  assert.equal((await budi('GET', '/whistle')).status, 200);
  assert.equal((await budi('PUT', '/whistle-config', { enabled: false })).status, 403);
  r = await api('PUT', '/whistle/' + k.id, { status: 'closed_sub', outcome: 'Terbukti; sanksi dijatuhkan.' });
  p = await post(path + '/status', { ticket, pin: 'rahasia9', add: 'lagi' }); h = await p.text(); assert.match(h, /Selesai — terbukti/); assert.match(h, /sanksi dijatuhkan/); assert.doesNotMatch(h, /Tambahkan informasi/);
  // rotasi & nonaktif
  r = await api('PUT', '/whistle-config', { rotate: true }); const path2 = r.body.path; assert.notEqual(path2, path);
  p = await fetch(base + path); assert.equal(p.status, 404); await p.text();
  await api('PUT', '/whistle-config', { enabled: false });
  p = await fetch(base + path2); assert.equal(p.status, 404); await p.text();
  assert.equal((await api('PUT', '/whistle/' + k.id, { status: 'xx' })).status, 400);
});
