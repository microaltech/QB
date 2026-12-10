'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../server/server');

let server, base;
before(async () => {
  ({ server } = createApp({ dbFile: ':memory:' }));
  await new Promise(r => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

/* Klien kecil yang menyimpan cookie sesi */
function client() {
  let cookie = '';
  return async (method, path, body) => {
    const r = await fetch(base + '/api' + path, {
      method, headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const sc = r.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    return { status: r.status, body: await r.json() };
  };
}

const admin = client(), staff = client(), viewer = client(), other = client();

test('registrasi perusahaan & login', async () => {
  let r = await admin('POST', '/auth/register', { companyName: 'PT Uji', name: 'Ani Admin', email: 'ani@uji.test', password: 'rahasia123' });
  assert.equal(r.status, 200); assert.equal(r.body.user.role, 'admin');
  r = await admin('POST', '/auth/register', { companyName: 'X', name: 'X', email: 'ANI@uji.test', password: 'rahasia123' });
  assert.equal(r.status, 409, 'email unik tanpa memperhatikan huruf besar');
  r = await client()('POST', '/auth/login', { email: 'ani@uji.test', password: 'salah' });
  assert.equal(r.status, 401);
  r = await admin('GET', '/me'); assert.equal(r.body.user.email, 'ani@uji.test');
  r = await client()('GET', '/data'); assert.equal(r.status, 401, 'tanpa sesi ditolak');
});

test('admin menambah pengguna dengan peran', async () => {
  let r = await admin('POST', '/users', { name: 'Sari Staf', email: 'sari@uji.test', password: 'rahasia123', role: 'standard' });
  assert.equal(r.status, 200);
  r = await admin('POST', '/users', { name: 'Vina Viewer', email: 'vina@uji.test', password: 'rahasia123', role: 'viewer' });
  assert.equal(r.status, 200);
  assert.equal((await staff('POST', '/auth/login', { email: 'sari@uji.test', password: 'rahasia123' })).status, 200);
  assert.equal((await viewer('POST', '/auth/login', { email: 'vina@uji.test', password: 'rahasia123' })).status, 200);
  assert.equal((await staff('GET', '/users')).status, 403, 'staf tidak bisa kelola pengguna');
});

test('simpan, sinkronisasi, konflik, dan penomoran', async () => {
  const acc = { id: 'a1', code: '1-1000', name: 'Kas', type: 'bank' };
  let r = await admin('PUT', '/records/accounts/a1', { data: acc, baseRev: 0 });
  assert.equal(r.status, 200);
  const rev1 = r.body.rev;
  // staf melihat perubahan lewat sync
  r = await staff('GET', '/sync?since=0');
  assert.ok(r.body.changes.some(c => c.id === 'a1'));
  // staf mengubah dengan rev terbaru → ok
  r = await staff('PUT', '/records/accounts/a1', { data: { ...acc, name: 'Kas Kecil' }, baseRev: rev1 });
  assert.equal(r.status, 200);
  // admin masih memakai rev lama → konflik 409 berisi data terbaru
  r = await admin('PUT', '/records/accounts/a1', { data: { ...acc, name: 'Kas Besar' }, baseRev: rev1 });
  assert.equal(r.status, 409); assert.equal(r.body.record.name, 'Kas Kecil');
  // nomor faktur ganda pada dokumen baru → diberi nomor berikutnya
  await admin('PUT', '/records/invoices/i1', { data: { id: 'i1', number: 'INV-1001', lines: [] }, baseRev: 0 });
  r = await staff('PUT', '/records/invoices/i2', { data: { id: 'i2', number: 'INV-1001', lines: [] }, baseRev: 0 });
  assert.equal(r.body.record.number, 'INV-1002'); assert.equal(r.body.renumberedFrom, 'INV-1001');
});

test('viewer hanya bisa membaca', async () => {
  assert.equal((await viewer('GET', '/data')).status, 200);
  const r = await viewer('PUT', '/records/customers/c1', { data: { id: 'c1', name: 'X' }, baseRev: 0 });
  assert.equal(r.status, 403);
});

test('hapus dicegah bila masih direferensikan pembayaran', async () => {
  let r = await admin('PUT', '/records/payments/p1', { data: { id: 'p1', number: 'PAY-1001', applied: [{ docId: 'i1', amount: 10 }] }, baseRev: 0 });
  const data = (await admin('GET', '/data')).body;
  r = await admin('DELETE', `/records/invoices/i1?baseRev=${data.revs['invoices:i1']}`);
  assert.equal(r.status, 409);
  r = await admin('DELETE', `/records/payments/p1?baseRev=${data.revs['payments:p1']}`);
  assert.equal(r.status, 200);
  r = await admin('DELETE', `/records/invoices/i1?baseRev=${data.revs['invoices:i1']}`);
  assert.equal(r.status, 200);
  r = await staff('GET', '/sync?since=0');
  assert.ok(r.body.changes.find(c => c.id === 'i1').deleted, 'hapus tersinkron sebagai tombstone');
});

test('isolasi antar perusahaan', async () => {
  await other('POST', '/auth/register', { companyName: 'CV Lain', name: 'Budi', email: 'budi@lain.test', password: 'rahasia123' });
  const r = await other('GET', '/data');
  assert.equal(r.body.collections.accounts.length, 0);
  assert.equal(r.body.company.name, 'CV Lain');
});

test('impor mengganti data & menaikkan epoch', async () => {
  const before = (await staff('GET', '/me')).body.company.epoch;
  let r = await staff('POST', '/company/import', { collections: { accounts: [] } });
  assert.equal(r.status, 403);
  r = await admin('POST', '/company/import', { company: { name: 'PT Uji Baru', taxRate: 11 }, collections: { accounts: [{ id: 'z', name: 'Bank', type: 'bank' }], customers: [{ id: 'c9', name: 'Pelanggan' }] } });
  assert.equal(r.status, 200);
  const d = (await staff('GET', '/data')).body;
  assert.equal(d.company.epoch, before + 1);
  assert.equal(d.company.name, 'PT Uji Baru');
  assert.deepEqual(d.collections.accounts.map(a => a.id), ['z']);
});

test('pengaturan perusahaan hanya untuk admin', async () => {
  assert.equal((await staff('PUT', '/company', { settings: { name: 'Coba' } })).status, 403);
  assert.equal((await admin('PUT', '/company', { settings: { name: 'PT Uji', taxRate: 12 } })).body.company.settings.taxRate, 12);
});

test('nonaktifkan pengguna mencabut sesinya; admin terakhir dilindungi', async () => {
  const users = (await admin('GET', '/users')).body.users;
  const sari = users.find(u => u.email === 'sari@uji.test'), ani = users.find(u => u.email === 'ani@uji.test');
  assert.equal((await admin('PATCH', '/users/' + sari.id, { active: false })).status, 200);
  assert.equal((await staff('GET', '/data')).status, 401);
  assert.equal((await staff('POST', '/auth/login', { email: 'sari@uji.test', password: 'rahasia123' })).status, 403);
  assert.equal((await admin('PATCH', '/users/' + ani.id, { role: 'viewer' })).status, 400);
});

test('ganti password & riwayat aktivitas', async () => {
  assert.equal((await admin('POST', '/me/password', { current: 'salah', next: 'baru12345' })).status, 400);
  assert.equal((await admin('POST', '/me/password', { current: 'rahasia123', next: 'baru12345' })).status, 200);
  assert.equal((await client()('POST', '/auth/login', { email: 'ani@uji.test', password: 'baru12345' })).status, 200);
  const a = (await admin('GET', '/audit')).body.entries;
  assert.ok(a.some(e => e.action === 'delete' && e.coll === 'invoices'));
  assert.ok(a.some(e => e.action === 'user_update'));
});

test('file statis & proteksi path', async () => {
  assert.equal((await fetch(base + '/')).status, 200);
  assert.equal((await fetch(base + '/js/app.js')).status, 200);
  assert.equal((await fetch(base + '/server/server.js')).status, 404);
  assert.equal((await fetch(base + '/js/../server/db.js')).status, 404);
  assert.equal((await fetch(base + '/package.json')).status, 404);
});

test('operasi bulk bersifat atomik', async () => {
  const c = client();
  await c('POST', '/auth/register', { companyName: 'PT Bulk', name: 'Bu', email: 'bulk@uji.test', password: 'rahasia123' });
  let r = await c('POST', '/records/bulk', { ops: [
    { coll: 'bankLines', data: { id: 'l1', acct: 'a', amount: -10, status: 'review' }, baseRev: 0 },
    { coll: 'expenses', data: { id: 'e1', number: 'EXP-1001', lines: [] }, baseRev: 0 },
  ], summary: 'Uji bulk' });
  assert.equal(r.status, 200); assert.equal(r.body.results.length, 2);
  const revL1 = r.body.results[0].rev;
  // operasi kedua gagal (konflik) → operasi pertama ikut dibatalkan
  r = await c('POST', '/records/bulk', { ops: [
    { coll: 'bankLines', data: { id: 'l2', acct: 'a', amount: 5, status: 'review' }, baseRev: 0 },
    { coll: 'bankLines', data: { id: 'l1', acct: 'a', amount: -10, status: 'added' }, baseRev: revL1 - 1 },
  ] });
  assert.equal(r.status, 409);
  const d = (await c('GET', '/data')).body;
  assert.deepEqual(d.collections.bankLines.map(l => l.id), ['l1']);
  assert.equal(d.collections.bankLines[0].status, 'review');
  r = await c('POST', '/records/bulk', { ops: [{ coll: 'expenses', id: 'e1', delete: true, baseRev: d.revs['expenses:e1'] }] });
  assert.equal(r.status, 200);
  assert.ok((await c('GET', '/audit')).body.entries.some(e => e.action === 'bulk' && e.summary === 'Uji bulk'));
});
