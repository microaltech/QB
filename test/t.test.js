'use strict';
/* Uji server Batch T: sesi & perangkat, pembatasan IP, akses akuntan, login Google, push, kotak masuk email, feed data */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { createApp } = require('../server/server');
const X = require('../server/extras');

const pushed = [];
let tokenReply = null;
async function extFetch(url, init) {
  if (url === 'https://oauth2.googleapis.com/token') { const p = new URLSearchParams(init.body); tokenReply.seenCode = p.get('code'); return { ok: true, status: 200, json: async () => tokenReply.body }; }
  if (String(url).startsWith('https://push.example/')) { pushed.push({ url, headers: init.headers, body: init.body }); return { ok: true, status: 201 }; }
  throw new Error('unexpected ' + url);
}
let server, base;
before(async () => {
  ({ server } = createApp({ dbFile: ':memory:', timers: false, extFetch, googleClientId: 'cid.apps', googleClientSecret: 'sec' }));
  await new Promise(r => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

function client(ua = 'UjiAgent/1.0') {
  let cookie = '';
  const c = async (method, path, body) => {
    const r = await fetch(base + '/api' + path, { method, headers: { 'User-Agent': ua, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
    const sc = r.headers.get('set-cookie'); if (sc && sc.startsWith('bk')) cookie = sc.split(';')[0];
    return { status: r.status, body: await r.json() };
  };
  c.cookie = () => cookie; c.setCookie = v => { cookie = v; };
  return c;
}
const firmA = client(), clientA = client(), staffA = client(), laptop = client('Laptop/2'), gUser = client();

test('IP: parsing CIDR IPv4/IPv6', () => {
  assert.equal(X.ipAllowed('10.1.2.3', ['10.0.0.0/8']), true);
  assert.equal(X.ipAllowed('::ffff:10.1.2.3', ['10.1.2.3']), true);
  assert.equal(X.ipAllowed('11.1.2.3', ['10.0.0.0/8', '192.168.1.0/24']), false);
  assert.equal(X.ipAllowed('2001:db8::5', ['2001:db8::/32']), true);
  assert.equal(X.ipAllowed('2001:db9::5', ['2001:db8::/32']), false);
  assert.equal(X.parseCidr('300.1.1.1'), null); assert.equal(X.parseCidr('1.2.3.4/33'), null);
  assert.equal(X.ipAllowed('1.2.3.4', []), true);
});

test('Web Push: enkripsi aes128gcm dapat didekripsi agen pengguna & JWT VAPID valid', () => {
  const ua = crypto.createECDH('prime256v1'); ua.generateKeys(); const auth = crypto.randomBytes(16);
  const sub = { keys: { p256dh: ua.getPublicKey().toString('base64url'), auth: auth.toString('base64url') } };
  const body = X.encryptPush(sub, JSON.stringify({ title: 'Halo' }));
  assert.equal(body.readUInt32BE(16), 4096);
  assert.equal(X.decryptPush(body, ua, auth), '{"title":"Halo"}');
  const v = X.newVapid(), h = X.vapidAuth(v, 'https://push.example/abc', 'mailto:a@b.c');
  const [, jwt, k] = h.match(/^vapid t=([^,]+), k=(.+)$/);
  const [hd, pl, sig] = jwt.split('.'), pub = Buffer.from(k, 'base64url');
  const key = crypto.createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: pub.subarray(1, 33).toString('base64url'), y: pub.subarray(33).toString('base64url') }, format: 'jwk' });
  assert.ok(crypto.verify('sha256', Buffer.from(hd + '.' + pl), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(sig, 'base64url')));
  assert.equal(JSON.parse(Buffer.from(pl, 'base64url')).aud, 'https://push.example');
});

test('sesi: daftar perangkat, keluarkan perangkat lain', async () => {
  let r = await firmA('POST', '/auth/register', { companyName: 'KAP Teliti', name: 'Tia Akuntan', email: 'tia@kap.test', password: 'rahasia123' });
  assert.equal(r.status, 200);
  r = await laptop('POST', '/auth/login', { email: 'tia@kap.test', password: 'rahasia123' }); assert.equal(r.status, 200);
  r = await firmA('GET', '/me/sessions');
  assert.equal(r.body.sessions.length, 2);
  const other = r.body.sessions.find(s => !s.current);
  assert.equal(other.ua, 'Laptop/2'); assert.ok(other.ip);
  r = await firmA('DELETE', '/me/sessions/' + other.id); assert.equal(r.status, 200);
  r = await laptop('GET', '/me'); assert.equal(r.status, 401, 'perangkat dikeluarkan');
  await laptop('POST', '/auth/login', { email: 'tia@kap.test', password: 'rahasia123' });
  r = await firmA('POST', '/me/sessions/logout-others', {}); assert.equal(r.body.count, 1);
  r = await firmA('GET', '/me'); assert.equal(r.status, 200, 'sesi sendiri tetap');
});

test('akses akuntan: undang, bergabung, pindah perusahaan, statistik klien, cabut', async () => {
  let r = await clientA('POST', '/auth/register', { companyName: 'CV Klien Satu', name: 'Budi Pemilik', email: 'budi@klien.test', password: 'rahasia123' });
  const clientCid = r.body.company.id;
  await clientA('PUT', '/records/invoices/i1', { data: { id: 'i1', number: 'INV-1', date: '2025-01-01', dueDate: '2025-01-31', customerId: 'c1', taxRate: 0, discountPct: 0, lines: [{ desc: 'x', qty: 1, rate: 500000 }] }, baseRev: 0 });
  r = await staffA('POST', '/auth/register', { companyName: 'Lain', name: 'Lain', email: 'lain@x.test', password: 'rahasia123' });
  r = await clientA('POST', '/accountants/invite', { role: 'standard' }); assert.match(r.body.code, /^AK-[A-Z0-9]{8}$/);
  const code = r.body.code;
  r = await firmA('POST', '/accountant/join', { code: 'AK-SALAH000' }); assert.equal(r.status, 400);
  r = await firmA('POST', '/accountant/join', { code }); assert.equal(r.status, 200); assert.equal(r.body.company.name, 'CV Klien Satu');
  r = await staffA('POST', '/accountant/join', { code }); assert.equal(r.status, 400, 'kode sekali pakai');
  r = await firmA('GET', '/accountant/clients?stats=1');
  assert.deepEqual(r.body.clients.map(c => [c.name, c.role, c.home]), [['KAP Teliti', 'admin', true], ['CV Klien Satu', 'standard', false]]);
  assert.equal(r.body.clients[1].stats.overdueAR, 500000); assert.equal(r.body.clients[1].stats.overdueCount, 1);
  r = await staffA('POST', '/me/switch', { companyId: clientCid }); assert.equal(r.status, 403, 'tanpa akses ditolak');
  r = await firmA('POST', '/me/switch', { companyId: clientCid });
  assert.equal(r.body.company.name, 'CV Klien Satu'); assert.equal(r.body.user.role, 'standard');
  r = await firmA('GET', '/data'); assert.equal(r.status, 200); assert.ok(r.body.collections.invoices.some(i => i.number === 'INV-1'));
  r = await firmA('GET', '/users'); assert.equal(r.status, 403, 'peran akuntan dibatasi standard');
  r = await clientA('GET', '/accountants'); assert.equal(r.body.accountants[0].firm, 'KAP Teliti');
  r = await clientA('PATCH', '/accountants/' + r.body.accountants[0].id, { role: 'viewer' }); assert.equal(r.status, 200);
  r = await firmA('GET', '/me'); assert.equal(r.body.user.role, 'viewer');
  const tiaId = r.body.user.id;
  r = await clientA('DELETE', '/accountants/' + tiaId); assert.equal(r.status, 200);
  r = await firmA('GET', '/me'); assert.equal(r.body.company.name, 'KAP Teliti', 'kembali ke perusahaan sendiri setelah dicabut');
});

test('pembatasan IP: tidak boleh mengunci diri sendiri; IP di luar daftar ditolak', async () => {
  let r = await clientA('GET', '/security'); assert.ok(r.body.yourIp);
  r = await clientA('PUT', '/security', { ipAllow: '10.9.9.0/24' }); assert.equal(r.status, 400);
  r = await clientA('PUT', '/security', { ipAllow: 'bukan-ip' }); assert.equal(r.status, 400);
  r = await clientA('PUT', '/security', { ipAllow: ['127.0.0.1', '::1'] }); assert.equal(r.status, 200);
  r = await clientA('GET', '/me'); assert.equal(r.status, 200);
  r = await clientA('PUT', '/security', { ipAllow: [] }); assert.equal(r.status, 200);
});

test('login Google: kode → id_token diverifikasi, cocokkan email terdaftar', async () => {
  let r = await fetch(base + '/api/auth/providers'); assert.deepEqual(await r.json(), { google: true });
  r = await fetch(base + '/auth/google', { redirect: 'manual' });
  assert.equal(r.status, 302);
  const loc = new URL(r.headers.get('location')), state = loc.searchParams.get('state'), nonce = loc.searchParams.get('nonce');
  assert.equal(loc.host, 'accounts.google.com'); assert.equal(loc.searchParams.get('client_id'), 'cid.apps');
  const stCookie = r.headers.get('set-cookie').split(';')[0];
  const idt = claims => 'h.' + Buffer.from(JSON.stringify(claims)).toString('base64url') + '.s';
  const good = { iss: 'https://accounts.google.com', aud: 'cid.apps', sub: 'g-123', email: 'budi@klien.test', email_verified: true, exp: Math.floor(Date.now() / 1000) + 300, nonce };
  /* state tanpa cookie ditolak */
  tokenReply = { body: { id_token: idt(good) } };
  r = await fetch(base + `/auth/google/callback?state=${state}&code=abc`, { redirect: 'manual' });
  assert.match(decodeURIComponent(r.headers.get('location')), /kedaluwarsa/);
  /* alur lengkap */
  r = await fetch(base + '/auth/google', { redirect: 'manual' });
  const l2 = new URL(r.headers.get('location')), st2 = l2.searchParams.get('state'), ck2 = r.headers.get('set-cookie').split(';')[0];
  tokenReply = { body: { id_token: idt({ ...good, nonce: l2.searchParams.get('nonce') }) } };
  r = await fetch(base + `/auth/google/callback?state=${st2}&code=kode-1`, { redirect: 'manual', headers: { Cookie: ck2 } });
  assert.equal(r.headers.get('location'), '/#/'); assert.equal(tokenReply.seenCode, 'kode-1');
  gUser.setCookie(r.headers.get('set-cookie').split(';')[0]);
  r = await gUser('GET', '/me'); assert.equal(r.body.user.email, 'budi@klien.test');
  r = await gUser('GET', '/me/sessions'); assert.ok(r.body.sessions.some(s => s.via === 'google'));
  /* email tidak terdaftar & audiens salah */
  for (const [claims, re] of [[{ email: 'asing@x.test', sub: 'g-9' }, /belum terdaftar/], [{ aud: 'lain' }, /tidak valid/]]) {
    r = await fetch(base + '/auth/google', { redirect: 'manual' });
    const l3 = new URL(r.headers.get('location')), ck3 = r.headers.get('set-cookie').split(';')[0];
    tokenReply = { body: { id_token: idt({ ...good, nonce: l3.searchParams.get('nonce'), ...claims }) } };
    r = await fetch(base + `/auth/google/callback?state=${l3.searchParams.get('state')}&code=x`, { redirect: 'manual', headers: { Cookie: ck3 } });
    assert.match(decodeURIComponent(r.headers.get('location')), re);
  }
  void stCookie;
});

test('push: berlangganan, notifikasi peristiwa persetujuan ke pengguna lain, tes', async () => {
  let r = await clientA('GET', '/push/config'); assert.equal(Buffer.from(r.body.publicKey, 'base64url').length, 65);
  const ua = crypto.createECDH('prime256v1'); ua.generateKeys(); const auth = crypto.randomBytes(16);
  r = await clientA('POST', '/push/subscribe', { subscription: { endpoint: 'https://push.example/budi', keys: { p256dh: ua.getPublicKey().toString('base64url'), auth: auth.toString('base64url') } }, topics: ['approvals', 'inbox'] });
  assert.equal(r.status, 200);
  r = await clientA('POST', '/push/subscribe', { subscription: { endpoint: 'http://insecure/x', keys: {} } }); assert.equal(r.status, 400);
  r = await clientA('POST', '/push/test', {}); assert.equal(r.body.sent, 1);
  assert.equal(JSON.parse(X.decryptPush(pushed.at(-1).body, ua, auth)).tag, 'test');
  assert.match(pushed.at(-1).headers.Authorization, /^vapid t=/);
  await clientA('POST', '/users', { name: 'Staf', email: 'staf@klien.test', password: 'rahasia123', role: 'standard' });
  const staf = client(); await staf('POST', '/auth/login', { email: 'staf@klien.test', password: 'rahasia123' });
  const n0 = pushed.length;
  await staf('PUT', '/records/bills/b1', { data: { id: 'b1', number: 'BILL-9', date: '2025-02-01', vendorId: 'v', lines: [], approval: { status: 'pending' } }, baseRev: 0 });
  await new Promise(r2 => setTimeout(r2, 100));
  assert.equal(pushed.length, n0 + 1);
  const msg = JSON.parse(X.decryptPush(pushed.at(-1).body, ua, auth));
  assert.equal(msg.title, 'Tagihan menunggu persetujuan'); assert.equal(msg.company, 'CV Klien Satu');
  await clientA('PUT', '/records/bills/b2', { data: { id: 'b2', number: 'BILL-10', date: '2025-02-01', vendorId: 'v', lines: [], approval: { status: 'pending' } }, baseRev: 0 });
  await new Promise(r2 => setTimeout(r2, 100));
  assert.equal(pushed.length, n0 + 1, 'pembuat sendiri tidak diberi notifikasi');
});

test('kotak masuk email: webhook JSON (Postmark) menyimpan lampiran & memberi notifikasi', async () => {
  let r = await clientA('GET', '/inbox/config'); const hook = r.body.webhook;
  assert.match(hook, /\/inbound\/email\/[a-z0-9]+$/);
  const n0 = pushed.length;
  const pdf = Buffer.from('%PDF-1.4 uji').toString('base64');
  r = await fetch(hook, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ From: 'tagihan@pln.test', Subject: 'Tagihan Listrik Feb', TextBody: 'Terlampir', Attachments: [{ Name: 'tagihan.pdf', ContentType: 'application/pdf', Content: pdf }, { Name: 'virus.exe', ContentType: 'application/x-msdownload', Content: pdf }] }) });
  assert.equal(r.status, 200); assert.equal((await r.json()).files, 1);
  r = await fetch(base + '/inbound/email/tidakada123', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }); assert.equal(r.status, 404);
  r = await clientA('GET', '/inbox');
  const it = r.body.items[0];
  assert.equal(it.subject, 'Tagihan Listrik Feb'); assert.equal(it.files[0].name, 'tagihan.pdf'); assert.equal(it.status, 'new');
  const f = await fetch(base + '/api/files/' + it.files[0].id, { headers: { Cookie: clientA.cookie() } });
  assert.equal(await f.text(), '%PDF-1.4 uji');
  r = await clientA('PATCH', '/inbox/' + it.id, { status: 'done', ref: { type: 'bill', id: 'b1', number: 'BILL-9' } });
  assert.equal(r.body.item.ref.number, 'BILL-9');
  await new Promise(r2 => setTimeout(r2, 100));
  assert.equal(pushed.length, n0 + 1, 'notifikasi topik inbox');
});

test('feed data: token baca-saja untuk CSV/JSON, laporan, dicabut', async () => {
  let r = await clientA('POST', '/feeds', { name: 'Power BI' }); const { token, url } = r.body;
  assert.match(token, /^bkf_/);
  r = await clientA('GET', '/feeds'); assert.equal(r.body.feeds[0].name, 'Power BI'); assert.equal(r.body.feeds[0].hash, undefined);
  let f = await fetch(url); const idx = await f.json(); assert.ok(idx.tables.includes('ledger'));
  f = await fetch(url + 'invoices.csv'); const buf = Buffer.from(await f.arrayBuffer()), csv = buf.toString();
  assert.match(f.headers.get('content-type'), /text\/csv/); assert.deepEqual([...buf.subarray(0, 3)], [0xef, 0xbb, 0xbf], 'BOM untuk Excel'); assert.match(csv, /INV-1/);
  f = await fetch(url + 'transactions.json'); const tx = await f.json();
  assert.ok(tx.some(t => t.number === 'INV-1' && t.total === 500000), JSON.stringify(tx).slice(0, 600));
  f = await fetch(url + 'sales_lines.json?from=2025-01-01&to=2025-01-31'); assert.equal((await f.json()).length, 1);
  f = await fetch(url + 'ledger.csv'); assert.equal(f.status, 200);
  f = await fetch(url + 'report/ar_aging.json'); assert.equal(f.status, 200); assert.ok(Array.isArray(await f.json()));
  f = await fetch(url + 'employees.csv'); assert.equal(f.status, 404, 'data gaji tidak tersedia');
  f = await fetch(base + '/feed/bkf_salahsalahsalahsalahsalah/invoices.csv'); assert.equal(f.status, 404);
  r = await clientA('GET', '/feeds'); await clientA('DELETE', '/feeds/' + r.body.feeds[0].id);
  f = await fetch(url + 'invoices.csv'); assert.equal(f.status, 404, 'feed dicabut');
});

test('simulasi arus kas: penundaan penagihan, persentase tertagih, item bulanan, kas minimum', () => {
  const vm = require('node:vm');
  const { makeContext } = require('../server/reportvm');
  const ctx = makeContext();
  const r = JSON.parse(JSON.stringify(vm.runInContext(`(() => {
    DB = normalizeDB(buildDemoData()); ensureSysAccounts(DB); _ledger = null;
    const T = todayISO();
    DB.invoices = [{ id: 'a', number: 'INV-A', date: T, dueDate: addDays(T, 3), customerId: DB.customers[0].id, taxRate: 0, discountPct: 0, lines: [{ desc: 'x', qty: 1, rate: 1000000 }] }];
    DB.bills = []; DB.recurring = []; DB.payruns = []; DB.expenseClaims = []; _ledger = null;
    const base = cashForecast(13 * 7), rr = { inW: 0, outW: 0 };
    const a = cashSim({ weeks: 13, runRate: false }, base, rr);
    const b = cashSim({ weeks: 13, runRate: false, collectDelay: 14, collectPct: 50, minCash: base.start + 600000, items: [{ kind: 'monthly', date: addDays(T, 1), months: 3, amount: -100000, desc: 'Staf baru' }] }, base, rr);
    const c = cashSim({ weeks: 13, runRate: true, rrStart: 2, salesChg: -50 }, base, { inW: 1000, outW: 400 });
    return { aw: a.weeks.findIndex(w => w.inn > 0), ain: a.weeks[0].inn, bw: b.weeks.findIndex(w => w.inn > 0), bin: b.weeks[2].inn, d: round2(a.end - b.end), below: b.below ? b.below.i : null, c0: c.weeks[0].inn, c1: [c.weeks[1].inn, c.weeks[1].out] };
  })()`, ctx)));
  assert.equal(r.aw, 0); assert.equal(r.ain, 1000000);
  assert.equal(r.bw, 2, 'tertunda 14 hari'); assert.equal(r.bin, 500000, '50% tertagih');
  assert.equal(r.d, 500000 + 300000, 'selisih: piutang tak tertagih + 3 bulan biaya staf');
  assert.equal(r.below, 0);
  assert.equal(r.c0, 1000000, 'minggu 1 hanya piutang'); assert.deepEqual(r.c1, [500, 400], 'rata-rata mulai minggu ke-2, penjualan −50%');
});
