'use strict';
/* Uji hak akses per modul, penyamaran data gaji, kode cadangan 2FA, QR & Code128 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../server/server');
const A = require('../server/auth');
const P = require('../js/perms');
const { QR, CODE128 } = require('../js/codes');

let app, base;
before(async () => {
  app = createApp({ dbFile: ':memory:', timers: false });
  await new Promise(r => app.server.listen(0, r));
  base = `http://127.0.0.1:${app.server.address().port}`;
});
after(() => app.server.close());
function client() {
  let cookie = '';
  return async (method, path, body) => {
    const r = await fetch(base + '/api' + path, { method, headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
    const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    const ct = r.headers.get('content-type') || '';
    return { status: r.status, body: ct.includes('json') ? await r.json() : await r.text() };
  };
}
const admin = client(), kasir = client(), gudang = client(), hr = client();
const put = (who, coll, id, data) => who('PUT', `/records/${coll}/${id}`, { data: { id, ...data }, baseRev: 0 });

test('persiapan: admin & tiga staf dengan paket akses berbeda', async () => {
  assert.equal((await admin('POST', '/auth/register', { companyName: 'PT Akses', name: 'Admin', email: 'admin@akses.test', password: 'rahasia123' })).status, 200);
  const mk = async (email, perms) => (await admin('POST', '/users', { name: email.split('@')[0], email, password: 'rahasia123', role: 'standard', perms })).status;
  assert.equal(await mk('kasir@akses.test', { preset: 'cashier' }), 200);
  assert.equal(await mk('gudang@akses.test', { preset: 'warehouse' }), 200);
  assert.equal(await mk('hr@akses.test', { preset: 'custom', modules: { payroll: 'edit', reports: 'view', bogus: 'edit' } }), 200);
  for (const [c, e] of [[kasir, 'kasir'], [gudang, 'gudang'], [hr, 'hr']]) assert.equal((await c('POST', '/auth/login', { email: e + '@akses.test', password: 'rahasia123' })).status, 200);
  const me = (await kasir('GET', '/me')).body.user;
  assert.equal(me.access.pos, 'edit');
  assert.equal(me.access.payroll, 'none');
  await put(admin, 'accounts', 'bank1', { code: '1-1100', name: 'Kas', type: 'bank' });
  await put(admin, 'employees', 'e1', { name: 'Andi', base: 7000000, nik: '3171000000000001', npwp: '123', bank: 'BCA', bankAcct: '999' });
  await put(admin, 'payruns', 'pr1', { period: '2026-01', lines: [{ employeeId: 'e1', name: 'Andi', base: 7000000, gross: 7500000, net: 7000000 }, { employeeId: 'e2', name: 'Budi', base: 5000000, gross: 5200000, net: 5000000 }] });
});

test('modul hak akses: preset & kustom', () => {
  assert.equal(P.effective({ role: 'admin' }).payroll, 'edit');
  assert.equal(P.effective({ role: 'viewer' }).payroll, 'none');
  assert.equal(P.effective({ role: 'standard' }).payroll, 'none');
  assert.equal(P.effective({ role: 'standard', perms: '{"preset":"custom","modules":{"payroll":"edit"}}' }).payroll, 'edit');
  assert.ok(P.canWrite({ role: 'standard', perms: { preset: 'cashier' } }, 'salesReceipts', { posSale: true }));
  assert.ok(!P.canWrite({ role: 'standard', perms: { preset: 'cashier' } }, 'salesReceipts', {}));
  assert.ok(!P.canWrite({ role: 'standard', perms: { preset: 'cashier' } }, 'invoices', {}));
});

test('server menegakkan hak tulis per modul', async () => {
  assert.equal((await put(kasir, 'salesReceipts', 'sr1', { posSale: true, date: '2026-01-05', lines: [] })).status, 200);
  assert.equal((await put(kasir, 'invoices', 'inv1', { date: '2026-01-05', lines: [] })).status, 403);
  assert.equal((await put(gudang, 'items', 'it1', { name: 'Kursi', type: 'inventory' })).status, 200);
  assert.equal((await put(gudang, 'bills', 'b1', { date: '2026-01-05', lines: [] })).status, 403);
  assert.equal((await gudang('DELETE', '/records/salesReceipts/sr1')).status, 403);
  const cf = await put(gudang, 'employees', 'e1', { name: 'Andi' });
  assert.equal(cf.status, 403, 'tidak boleh membocorkan data lewat konflik');
  assert.equal((await put(gudang, 'employees', 'e9', { name: 'X' })).status, 403);
  assert.equal((await put(hr, 'employees', 'e3', { name: 'Citra', base: 6000000 })).status, 200);
});

test('rincian gaji disamarkan bagi pengguna tanpa akses gaji', async () => {
  const d = (await gudang('GET', '/data')).body.collections;
  const e = d.employees.find(x => x.id === 'e1');
  assert.equal(e.name, 'Andi'); assert.equal(e.base, undefined); assert.equal(e.nik, undefined); assert.equal(e.redacted, true);
  const pr = d.payruns.find(x => x.id === 'pr1');
  assert.equal(pr.lines.length, 1);
  assert.equal(pr.lines[0].gross, 12700000);
  assert.equal(pr.lines[0].net, 12000000);
  const full = (await hr('GET', '/data')).body.collections;
  assert.equal(full.employees.find(x => x.id === 'e1').base, 7000000);
  assert.equal(full.payruns.find(x => x.id === 'pr1').lines.length, 2);
});

test('kode cadangan 2FA: sekali pakai, bisa dibuat ulang', async () => {
  let r = await hr('POST', '/me/2fa/setup', {});
  const secret = r.body.secret, now = () => A.totpAt(secret, Math.floor(Date.now() / 30000));
  r = await hr('POST', '/me/2fa/enable', { code: now() });
  assert.equal(r.status, 200);
  assert.equal(r.body.backupCodes.length, 10);
  const codes = r.body.backupCodes;
  assert.match(codes[0], /^[a-z0-9]{4}-[a-z0-9]{4}$/);
  const fresh = client();
  r = await fresh('POST', '/auth/login', { email: 'hr@akses.test', password: 'rahasia123', totp: codes[0].toUpperCase() });
  assert.equal(r.status, 200);
  r = await client()('POST', '/auth/login', { email: 'hr@akses.test', password: 'rahasia123', totp: codes[0] });
  assert.equal(r.status, 401);
  assert.equal((await fresh('GET', '/me')).body.user.backupLeft, 9);
  r = await hr('POST', '/me/2fa/backup-codes', { code: now() });
  assert.equal(r.status, 200);
  r = await client()('POST', '/auth/login', { email: 'hr@akses.test', password: 'rahasia123', totp: codes[1] });
  assert.equal(r.status, 401, 'kode lama tidak berlaku setelah dibuat ulang');
});

test('Code128: checksum & pola', () => {
  // "PJJ123C" seluruhnya di set B: 104 + 48·1 + 42·2 + 42·3 + 17·4 + 18·5 + 19·6 + 35·7 = 879 → 879 mod 103 = 55
  const c = CODE128.codes('PJJ123C');
  assert.equal(c[0], 104); assert.equal(c.at(-1), 106); assert.equal(c.at(-2), 55);
  assert.ok(CODE128.P.every((p, i) => [...p].reduce((a, b) => a + +b, 0) === (i === 106 ? 13 : 11)));
  assert.match(CODE128.svg('ABC-1'), /^<svg[\s\S]*<\/svg>$/);
});

test('QR: ukuran versi & pola penemu', () => {
  const m1 = QR.encode('hi');
  assert.equal(m1.length, 21);
  const m = QR.encode('otpauth://totp/BukuKas:hr%40akses.test?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP&issuer=BukuKas');
  assert.ok([33, 37, 41, 45].includes(m.length));
  const n = m.length;
  for (const [x, y] of [[0, 0], [n - 7, 0], [0, n - 7]]) { assert.equal(m[y][x], true); assert.equal(m[y + 1][x + 1], false); assert.equal(m[y + 3][x + 3], true); }
  assert.throws(() => QR.encode('x'.repeat(400)));
});
