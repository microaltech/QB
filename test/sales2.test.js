'use strict';
/* Uji daftar harga & promo, uang muka pesanan, komisi sales (logika klien di vm) dan portal pelanggan (server) */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { makeContext } = require('../server/reportvm');
const { createApp } = require('../server/server');

const ctx = makeContext();
const run = code => JSON.parse(JSON.stringify(vm.runInContext(code, ctx)));
run(`DB = normalizeDB(buildDemoData()); ensureSysAccounts(DB); _ledger = null;`);

test('daftar harga bertingkat dan promo', () => {
  const r = run(`(() => {
    const it = DB.items.find(i => i.type === 'inventory'), c = DB.customers[0];
    DB.priceLists.push({ id: 'pl1', name: 'Grosir', pct: 5, entries: [{ itemId: it.id, minQty: 1, price: 800000 }, { itemId: it.id, minQty: 10, price: 750000 }] });
    c.priceListId = 'pl1';
    const other = DB.items.find(i => i.type === 'inventory' && i.id !== it.id);
    const out = { base: it.price, one: priceFor(it, c.id, 1).price, ten: priceFor(it, c.id, 12).price, other: priceFor(other, c.id, 1).price, otherBase: other.price, walkin: priceFor(it, '', 12).price };
    DB.promos.push({ id: 'pr1', name: 'Lebaran', from: '2000-01-01', to: '2999-12-31', itemIds: [it.id], minQty: 1, pct: 10, active: true });
    out.promo = priceFor(it, '', 1); out.promoGrosir = priceFor(it, c.id, 12).price;
    DB.promos[0].to = '2001-01-01'; out.expired = priceFor(it, '', 1).price;
    DB.promos.length = 0;
    return out;
  })()`);
  assert.equal(r.one, 800000); assert.equal(r.ten, 750000);
  assert.equal(r.other, Math.round(r.otherBase * 0.95));
  assert.equal(r.walkin, r.base);
  assert.equal(r.promo.price, Math.round(r.base * 0.9)); assert.match(r.promo.note, /Lebaran/);
  assert.equal(r.promoGrosir, 675000);
  assert.equal(r.expired, r.base);
});

test('uang muka pesanan: jurnal ke Uang Muka Pelanggan dan dipotong di faktur pelunasan', () => {
  const r = run(`(() => {
    const so = DB.salesOrders[0], dpA = sysAcct('cust_deposit').id;
    const before = ledger().filter(p => p.acct === dpA).length;
    const dp = { id: 'dpinv', number: 'INV-DP1', date: so.date, customerId: so.customerId, taxRate: 11, discountPct: 0, dpSoId: so.id, lines: [{ desc: 'DP', qty: 1, rate: 1000000, taxable: true, incAcct: dpA, dp: true }] };
    DB.invoices.push(dp); _ledger = null;
    const rem1 = dpRemaining(so.id).map(x => x.left);
    const ded = dpDeductLines(so.id);
    const fin = { id: 'fininv', number: 'INV-FIN', date: so.date, customerId: so.customerId, taxRate: 11, discountPct: 0, soId: so.id, lines: [{ desc: 'Barang', qty: 1, rate: 5000000, taxable: true }, ...ded] };
    DB.invoices.push(fin); _ledger = null;
    const bal = ledger().filter(p => p.acct === dpA).reduce((a, p) => a + p.cr - p.dr, 0);
    const finT = salesTotals(fin);
    const rem2 = dpRemaining(so.id).length;
    DB.invoices = DB.invoices.filter(i => !['dpinv', 'fininv'].includes(i.id)); _ledger = null;
    return { before, rem1, ded: ded.map(l => [l.rate, l.dpDeduct, l.taxable]), bal, finT, rem2 };
  })()`);
  assert.equal(r.before, 0);
  assert.deepEqual(r.rem1, [1000000]);
  assert.deepEqual(r.ded, [[-1000000, 'dpinv', true]]);
  assert.equal(r.bal, 0, 'saldo uang muka kembali nol setelah dipotong');
  assert.equal(r.finT.subtotal, 4000000); assert.equal(r.finT.tax, 440000);
  assert.equal(r.rem2, 0);
});

test('komisi sales dari pembayaran yang diterima (tanpa PPN)', () => {
  const r = run(`(() => {
    const e = DB.employees[1]; e.commissionPct = 5;
    const c = DB.customers[2];
    const inv = { id: 'ci', number: 'INV-C', date: '2026-03-02', customerId: c.id, repId: e.id, taxRate: 11, discountPct: 0, lines: [{ desc: 'x', qty: 1, rate: 10000000, taxable: true }] };
    const pay = { id: 'cp', number: 'PAY-C', date: '2026-03-20', customerId: c.id, amount: 5550000, applied: [{ docId: 'ci', amount: 5550000 }] };
    DB.invoices.push(inv); DB.payments.push(pay);
    const rows = commissionRows('2026-03-01', '2026-03-31').filter(x => x.id === e.id);
    DB.invoices.pop(); DB.payments.pop(); delete e.commissionPct;
    return rows;
  })()`);
  assert.equal(r.length, 1);
  assert.equal(r[0].sales, 10000000);
  assert.equal(r[0].base, 5000000);
  assert.equal(r[0].commission, 250000);
});

let app, base;
before(async () => { app = createApp({ dbFile: ':memory:', timers: false }); await new Promise(r => app.server.listen(0, r)); base = `http://127.0.0.1:${app.server.address().port}`; });
after(() => app.server.close());

test('portal pelanggan: lihat faktur, setujui penawaran, cabut tautan', async () => {
  let cookie = '';
  const api = async (method, path, body) => { const r = await fetch(base + '/api' + path, { method, headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, body: body ? JSON.stringify(body) : undefined }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; return { status: r.status, body: await r.json() }; };
  await api('POST', '/auth/register', { companyName: 'PT Portal', name: 'Admin', email: 'a@portal.test', password: 'rahasia123' });
  const put = (coll, id, data) => api('PUT', `/records/${coll}/${id}`, { data: { id, ...data }, baseRev: 0 });
  await put('customers', 'c1', { name: 'CV Pelanggan' });
  await put('customers', 'c2', { name: 'CV Lain' });
  await put('invoices', 'i1', { number: 'INV-77', date: '2026-01-10', dueDate: '2026-01-20', customerId: 'c1', taxRate: 0, lines: [{ desc: 'Jasa', qty: 1, rate: 1500000 }] });
  await put('invoices', 'i2', { number: 'INV-99', date: '2026-01-10', customerId: 'c2', taxRate: 0, lines: [{ desc: 'Jasa', qty: 1, rate: 1 }] });
  await put('estimates', 'e1', { number: 'EST-5', date: '2026-01-10', customerId: 'c1', status: 'pending', taxRate: 0, lines: [{ desc: 'Proyek', qty: 1, rate: 9000000 }] });
  let r = await api('POST', '/portal', { customerId: 'c1' });
  assert.equal(r.status, 200);
  const url = r.body.url;
  let page = await (await fetch(base + url)).text();
  assert.match(page, /INV-77/); assert.match(page, /EST-5/); assert.doesNotMatch(page, /INV-99/);
  assert.match(page, /Rp\s?1\.500\.000/);
  let res = await fetch(base + url + '/estimates/e1/accept', { method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'name=Pak+Budi' });
  assert.equal(res.status, 303);
  const est = (await api('GET', '/data')).body.collections.estimates.find(e => e.id === 'e1');
  assert.equal(est.status, 'accepted'); assert.equal(est.acceptedBy, 'Pak Budi');
  // penawaran pelanggan lain tidak bisa disetujui lewat portal ini
  await put('estimates', 'e2', { number: 'EST-6', date: '2026-01-10', customerId: 'c2', status: 'pending', lines: [] });
  res = await fetch(base + url + '/estimates/e2/accept', { method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'name=X' });
  assert.equal(res.status, 404);
  r = await api('POST', '/portal', { customerId: 'c1', rotate: true });
  assert.notEqual(r.body.url, url);
  assert.equal((await fetch(base + url)).status, 404);
  assert.equal((await fetch(base + r.body.url)).status, 200);
});
