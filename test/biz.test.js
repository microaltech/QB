'use strict';
/* Uji fitur bisnis lanjutan: 2FA, riwayat, persetujuan, API key, webhook,
   impor penjualan marketplace, pembayaran online, email dokumen, laporan terjadwal */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const http = require('node:http');
const crypto = require('node:crypto');
const { createApp } = require('../server/server');
const A = require('../server/auth');

let app, base, smtp, smtpPort, gw, gwBase;
const mails = [], hookCalls = [], gwCalls = [];
before(async () => {
  // Server gateway palsu (meniru Xendit & Midtrans)
  gw = http.createServer((req, res) => {
    let b = ''; req.on('data', d => b += d); req.on('end', () => {
      const body = JSON.parse(b || '{}');
      gwCalls.push({ url: req.url, auth: req.headers.authorization, body });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      if (req.url === '/v2/invoices') res.end(JSON.stringify({ id: 'x1', invoice_url: 'https://checkout.xendit.test/x1' }));
      else res.end(JSON.stringify({ token: 't1', redirect_url: 'https://app.midtrans.test/snap/t1' }));
    });
  });
  await new Promise(r => gw.listen(0, '127.0.0.1', r));
  gwBase = `http://127.0.0.1:${gw.address().port}`;
  const hookFetch = async (url, opts) => { hookCalls.push({ url, headers: opts.headers, body: opts.body }); return { status: 200 }; };
  app = createApp({ dbFile: ':memory:', timers: false, hookFetch, gatewayBase: { xendit: gwBase, midtrans: gwBase } });
  await new Promise(r => app.server.listen(0, r));
  base = `http://127.0.0.1:${app.server.address().port}`;
  smtp = net.createServer(sock => {
    let buf = '', inData = false, cur = null;
    sock.write('220 fake ESMTP\r\n');
    sock.on('data', d => {
      buf += d.toString('utf8');
      for (;;) {
        if (inData) {
          const end = buf.indexOf('\r\n.\r\n'); if (end < 0) return;
          cur.data = buf.slice(0, end); buf = buf.slice(end + 5); inData = false;
          mails.push(cur); sock.write('250 queued\r\n'); continue;
        }
        const i = buf.indexOf('\r\n'); if (i < 0) return;
        const line = buf.slice(0, i); buf = buf.slice(i + 2);
        if (/^EHLO/i.test(line)) sock.write('250-fake\r\n250-AUTH PLAIN LOGIN\r\n250 OK\r\n');
        else if (/^AUTH PLAIN/i.test(line)) sock.write('235 ok\r\n');
        else if (/^MAIL FROM/i.test(line)) { cur = { rcpt: [] }; sock.write('250 ok\r\n'); }
        else if (/^RCPT TO/i.test(line)) { cur.rcpt.push(line); sock.write('250 ok\r\n'); }
        else if (/^DATA/i.test(line)) { inData = true; sock.write('354 go\r\n'); }
        else if (/^QUIT/i.test(line)) { sock.write('221 bye\r\n'); sock.end(); }
        else sock.write('250 ok\r\n');
      }
    });
    sock.on('error', () => {});
  });
  await new Promise(r => smtp.listen(0, '127.0.0.1', r));
  smtpPort = smtp.address().port;
});
after(() => { app.server.close(); smtp.close(); gw.close(); });

function client(bearer) {
  let cookie = '';
  return async (method, path, body, headers = {}) => {
    const r = await fetch(base + (path.startsWith('/p/') ? '' : '/api') + path, {
      method, redirect: 'manual',
      headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}), ...(bearer ? { Authorization: 'Bearer ' + bearer } : {}), ...headers },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const sc = r.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    const ct = r.headers.get('content-type') || '';
    return { status: r.status, headers: r.headers, body: ct.includes('json') ? await r.json() : await r.text() };
  };
}
const admin = client(), staff = client();
const decoded = m => m.data + '\n' + m.data.split(/\r\n\r\n/).map(p => { try { return Buffer.from(p.replace(/\r\n--.*$/s, '').replace(/\s+/g, ''), 'base64').toString('utf8'); } catch (_) { return ''; } }).join('\n');
const revOf = async (coll, id) => (await admin('GET', '/data')).body.revs[coll + ':' + id] || 0;
const put = (who, coll, id, data, baseRev = 0) => who('PUT', `/records/${coll}/${id}`, { data: { id, ...data }, baseRev });
const tick = () => new Promise(r => setTimeout(r, 30));

test('persiapan perusahaan, staf & data dasar', async () => {
  let r = await admin('POST', '/auth/register', { companyName: 'PT Bisnis', name: 'Budi Admin', email: 'budi@bisnis.test', password: 'rahasia123' });
  assert.equal(r.status, 200);
  await admin('POST', '/users', { name: 'Sari Staf', email: 'sari@bisnis.test', password: 'rahasia123', role: 'standard' });
  assert.equal((await staff('POST', '/auth/login', { email: 'sari@bisnis.test', password: 'rahasia123' })).status, 200);
  await put(admin, 'accounts', 'bank1', { code: '1-1100', name: 'Bank BCA', type: 'bank' });
  await put(admin, 'accounts', 'inc1', { code: '4-1000', name: 'Penjualan', type: 'income' });
  await put(admin, 'accounts', 'exp1', { code: '6-1000', name: 'Biaya Marketplace', type: 'expense' });
  await put(admin, 'customers', 'c1', { name: 'CV Langganan', email: 'ap@langganan.test' });
  await put(admin, 'items', 'it1', { name: 'Kopi Arabika 250g', sku: 'KOPI-250', type: 'service', price: 85000, taxable: true });
  await admin('PUT', '/email/settings', { host: '127.0.0.1', port: smtpPort, secure: 'none', user: 'x', pass: 'y', fromName: 'PT Bisnis', fromEmail: 'buku@bisnis.test' });
});

test('2FA TOTP: setup, aktifkan, login wajib kode, nonaktifkan', async () => {
  let r = await staff('POST', '/me/2fa/setup', {});
  assert.equal(r.status, 200);
  assert.match(r.body.uri, /^otpauth:\/\/totp\//);
  const secret = r.body.secret;
  r = await staff('POST', '/me/2fa/enable', { code: '000000' });
  if (A.verifyTotp(secret, '000000')) return; // sangat jarang: kode kebetulan cocok
  assert.equal(r.status, 400);
  r = await staff('POST', '/me/2fa/enable', { code: A.totpAt(secret, Math.floor(Date.now() / 30000)) });
  assert.equal(r.status, 200);
  assert.equal((await admin('GET', '/users')).body.users.find(u => u.email === 'sari@bisnis.test').totp, true);

  const fresh = client();
  r = await fresh('POST', '/auth/login', { email: 'sari@bisnis.test', password: 'rahasia123' });
  assert.equal(r.status, 401);
  assert.equal(r.body.totpRequired, true);
  r = await fresh('POST', '/auth/login', { email: 'sari@bisnis.test', password: 'rahasia123', totp: '12345x' });
  assert.equal(r.status, 401);
  r = await fresh('POST', '/auth/login', { email: 'sari@bisnis.test', password: 'rahasia123', totp: A.totpAt(secret, Math.floor(Date.now() / 30000)) });
  assert.equal(r.status, 200);

  r = await staff('POST', '/me/2fa/disable', { code: A.totpAt(secret, Math.floor(Date.now() / 30000)) });
  assert.equal(r.status, 200);
  r = await client()('POST', '/auth/login', { email: 'sari@bisnis.test', password: 'rahasia123' });
  assert.equal(r.status, 200);
});

test('TOTP sesuai vektor uji RFC 6238 (SHA-1)', () => {
  // Kunci "12345678901234567890" dalam base32
  const key = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
  assert.equal(A.totpAt(key, Math.floor(59 / 30)), '287082');
  assert.equal(A.totpAt(key, Math.floor(1111111109 / 30)), '081804');
  assert.equal(A.totpAt(key, Math.floor(1234567890 / 30)), '005924');
});

test('riwayat perubahan per dokumen', async () => {
  await put(admin, 'invoices', 'inv1', { number: 'INV-1001', date: '2026-11-01', dueDate: '2026-12-01', customerId: 'c1', taxRate: 11, lines: [{ desc: 'Jasa', qty: 1, rate: 1000000, taxable: true }] });
  await put(staff, 'invoices', 'inv1', { number: 'INV-1001', date: '2026-11-01', dueDate: '2026-12-01', customerId: 'c1', taxRate: 11, lines: [{ desc: 'Jasa', qty: 2, rate: 1000000, taxable: true }] }, await revOf('invoices', 'inv1'));
  const r = await admin('GET', '/history/invoices/inv1');
  assert.equal(r.status, 200);
  assert.equal(r.body.history.length, 2);
  assert.equal(r.body.history[0].action, 'update');
  assert.equal(r.body.history[0].userName, 'Sari Staf');
  assert.equal(r.body.history[0].data.lines[0].qty, 2);
  assert.equal(r.body.history[1].action, 'create');
  assert.equal((await admin('GET', '/history/bogus/inv1')).status, 400);
});

test('persetujuan: gaji & karyawan hanya admin, tagihan & klaim disetujui admin', async () => {
  assert.equal((await put(staff, 'employees', 'e1', { name: 'Andi', salary: 8000000 })).status, 403);
  assert.equal((await put(admin, 'employees', 'e1', { name: 'Andi', salary: 8000000 })).status, 200);
  assert.equal((await put(staff, 'payruns', 'pr1', { number: 'PR-1', date: '2026-11-25', period: '2026-11', lines: [] })).status, 403);

  // Tagihan: staf boleh membuat (pending), tidak boleh menyetujui
  const bill = { number: 'B-1', date: '2026-11-03', vendorId: '', lines: [{ acct: 'exp1', desc: 'Sewa', qty: 1, rate: 50000000 }], approval: { status: 'pending' } };
  assert.equal((await put(staff, 'bills', 'b1', bill)).status, 200);
  let r = await put(staff, 'bills', 'b1', { ...bill, approval: { status: 'approved', by: 'Sari' } }, await revOf('bills', 'b1'));
  assert.equal(r.status, 403);
  r = await put(admin, 'bills', 'b1', { ...bill, approval: { status: 'approved', by: 'Budi' } }, await revOf('bills', 'b1'));
  assert.equal(r.status, 200);

  // Klaim: draft → submitted (staf), approved (admin saja), paid setelah disetujui
  const claim = { number: 'CLM-1', date: '2026-11-04', employeeName: 'Sari', status: 'submitted', lines: [{ acct: 'exp1', desc: 'Taksi', amount: 150000 }] };
  assert.equal((await put(staff, 'expenseClaims', 'cl1', claim)).status, 200);
  assert.equal((await put(staff, 'expenseClaims', 'cl1', { ...claim, status: 'paid' }, await revOf('expenseClaims', 'cl1'))).status, 403);
  assert.equal((await put(staff, 'expenseClaims', 'cl1', { ...claim, status: 'approved' }, await revOf('expenseClaims', 'cl1'))).status, 403);
  assert.equal((await put(admin, 'expenseClaims', 'cl1', { ...claim, status: 'approved' }, await revOf('expenseClaims', 'cl1'))).status, 200);
  r = await put(staff, 'expenseClaims', 'cl1', { ...claim, status: 'approved', lines: [{ acct: 'exp1', desc: 'Taksi', amount: 999000 }] }, await revOf('expenseClaims', 'cl1'));
  assert.equal(r.status, 403);
  assert.equal((await staff('DELETE', '/records/expenseClaims/cl1?baseRev=' + await revOf('expenseClaims', 'cl1'))).status, 403);
  assert.equal((await put(staff, 'expenseClaims', 'cl1', { ...claim, status: 'paid' }, await revOf('expenseClaims', 'cl1'))).status, 200);
});

let apiKey, hookSecret;
test('API key: buat, akses data, dibatasi, dicabut', async () => {
  assert.equal((await staff('POST', '/integrations/keys', { name: 'X' })).status, 403);
  let r = await admin('POST', '/integrations/keys', { name: 'Toko Online' });
  assert.equal(r.status, 200);
  assert.match(r.body.key, /^bk_/);
  apiKey = r.body.key;
  const api = client(apiKey);
  r = await api('GET', '/data');
  assert.equal(r.status, 200);
  assert.ok(r.body.collections.customers.some(c => c.id === 'c1'));
  assert.equal((await api('GET', '/users')).status, 403);
  assert.equal((await api('PUT', '/company', { settings: { name: 'Hack' } })).status, 403);
  assert.equal((await api('POST', '/integrations/keys', { name: 'lagi' })).status, 403);
  assert.equal((await client('bk_' + 'x'.repeat(32))('GET', '/data')).status, 401);
  const list = (await admin('GET', '/integrations/keys')).body.keys;
  assert.equal(list.length, 1);
  assert.ok(list[0].lastUsed);
});

test('webhook: ping bertanda tangan & event perubahan data', async () => {
  let r = await admin('POST', '/integrations/webhooks', { url: 'https://hook.example.test/bk', events: ['invoices', 'salesReceipts'] });
  assert.equal(r.status, 200);
  hookSecret = r.body.secret;
  const hid = r.body.id;
  r = await admin('POST', `/integrations/webhooks/${hid}/test`, {});
  assert.equal(r.body.ok, true);
  const ping = hookCalls.at(-1);
  assert.equal(ping.headers['X-BukuKas-Event'], 'ping');
  assert.equal(ping.headers['X-BukuKas-Signature'], 'sha256=' + crypto.createHmac('sha256', hookSecret).update(ping.body).digest('hex'));

  const n = hookCalls.length;
  await put(admin, 'customers', 'c2', { name: 'Tidak dipantau' });
  await put(admin, 'invoices', 'inv2', { number: 'INV-1002', date: '2026-11-05', customerId: 'c1', taxRate: 0, lines: [{ desc: 'X', qty: 1, rate: 100000 }] });
  await tick();
  const evs = hookCalls.slice(n).map(c => JSON.parse(c.body));
  assert.deepEqual(evs.map(e => e.event), ['invoices.create']);
  assert.equal(evs[0].data.number, 'INV-1002');
  assert.equal((await admin('GET', '/integrations/webhooks')).body.hooks[0].lastStatus, '200');
});

test('impor penjualan marketplace via API key: SKU, potongan, idempoten', async () => {
  const api = client(apiKey);
  const n = hookCalls.length;
  const order = { externalId: 'SHP-0001', channel: 'Shopee', date: '2026-11-10', taxRate: 0, depositAcct: '1-1100', feeAcct: '6-1000', fee: 8500, lines: [{ sku: 'KOPI-250', qty: 2, price: 80000 }] };
  let r = await api('POST', '/integrations/sales', order);
  assert.equal(r.status, 200);
  assert.equal(r.body.created, true);
  assert.equal(r.body.total, 160000);
  const data = (await admin('GET', '/data')).body.collections;
  const sr = data.salesReceipts.find(s => s.id === r.body.id);
  assert.equal(sr.lines[0].itemId, 'it1');
  assert.equal(sr.depositAcct, 'bank1');
  const fee = data.expenses.find(e => e.id === r.body.feeExpenseId);
  assert.equal(fee.lines[0].acct, 'exp1');
  assert.equal(fee.lines[0].rate, 8500);
  assert.ok(data.customers.some(c => c.name === 'Shopee'));

  r = await api('POST', '/integrations/sales', order);
  assert.equal(r.body.duplicate, true);
  assert.equal((await admin('GET', '/data')).body.collections.salesReceipts.length, 1);
  assert.equal((await api('POST', '/integrations/sales', { externalId: 'SHP-2', lines: [{ sku: 'TIDAK-ADA' }] })).status, 400);
  assert.equal((await api('POST', '/integrations/sales', { lines: [{ qty: 1 }] })).status, 400);
  await tick();
  assert.ok(hookCalls.slice(n).some(c => JSON.parse(c.body).event === 'salesReceipts.create'));
});

async function shareInvoice(id) {
  const r = await admin('POST', '/share', { coll: 'invoices', id });
  assert.equal(r.status, 200);
  return r.body.url.split('/').pop();
}

test('pembayaran online Xendit: buat tagihan, callback bertoken, idempoten', async () => {
  const token = await shareInvoice('inv1');
  let r = await admin('GET', '/p/' + token);
  assert.ok(!r.body.includes('/pay"'), 'tombol bayar belum ada sebelum gateway aktif');
  assert.equal((await staff('PUT', '/integrations/gateway', { provider: 'xendit', secretKey: 'k' })).status, 403);
  assert.equal((await admin('PUT', '/integrations/gateway', { provider: 'xendit' })).status, 400);
  r = await admin('PUT', '/integrations/gateway', { provider: 'xendit', secretKey: 'xnd_secret', callbackToken: 'cbtoken123', depositAcct: 'bank1' });
  assert.equal(r.status, 200);
  const g = (await admin('GET', '/integrations/gateway')).body.gateway;
  assert.equal(g.hasSecret, true);
  assert.equal(g.secretKey, undefined);
  r = await admin('GET', '/p/' + token);
  assert.ok(r.body.includes(`/p/${token}/pay`));

  r = await admin('POST', `/p/${token}/pay`);
  assert.equal(r.status, 303);
  assert.equal(r.headers.get('location'), 'https://checkout.xendit.test/x1');
  const call = gwCalls.at(-1);
  assert.equal(call.url, '/v2/invoices');
  assert.equal(call.auth, 'Basic ' + Buffer.from('xnd_secret:').toString('base64'));
  assert.equal(call.body.amount, 2220000);
  const orderId = call.body.external_id;

  const cb = (body, tok) => client()('POST', '/pay/callback/xendit', body, tok ? { 'x-callback-token': tok } : {});
  assert.equal((await cb({ external_id: orderId, status: 'PAID', paid_amount: 2220000 }, 'salah')).status, 401);
  assert.equal((await cb({ external_id: orderId, status: 'PAID', paid_amount: 2220000 })).status, 401);
  assert.equal((await cb({ external_id: orderId, status: 'PENDING' }, 'cbtoken123')).body.ignored, true);
  r = await cb({ external_id: orderId, status: 'PAID', paid_amount: 2220000 }, 'cbtoken123');
  assert.equal(r.status, 200);
  assert.ok(r.body.paymentId);
  assert.equal((await cb({ external_id: orderId, status: 'PAID', paid_amount: 2220000 }, 'cbtoken123')).body.duplicate, true);
  const pays = (await admin('GET', '/data')).body.collections.payments.filter(p => p.gateway?.orderId === orderId);
  assert.equal(pays.length, 1);
  assert.equal(pays[0].amount, 2220000);
  assert.equal(pays[0].depositAcct, 'bank1');
  assert.deepEqual(pays[0].applied, [{ docId: 'inv1', amount: 2220000 }]);
  // Faktur lunas: tombol bayar mengarah kembali ke halaman faktur
  r = await admin('POST', `/p/${token}/pay`);
  assert.equal(r.headers.get('location'), '/p/' + token);
});

test('pembayaran online Midtrans: tanda tangan SHA-512 diverifikasi', async () => {
  await admin('PUT', '/integrations/gateway', { provider: 'midtrans', secretKey: 'SB-Mid-server-abc', depositAcct: 'bank1' });
  const token = await shareInvoice('inv2');
  let r = await admin('POST', `/p/${token}/pay`);
  assert.equal(r.status, 303);
  assert.equal(r.headers.get('location'), 'https://app.midtrans.test/snap/t1');
  const call = gwCalls.at(-1);
  assert.equal(call.url, '/snap/v1/transactions');
  const orderId = call.body.transaction_details.order_id;
  assert.equal(call.body.transaction_details.gross_amount, 100000);
  const sign = (code, amt) => crypto.createHash('sha512').update(orderId + code + amt + 'SB-Mid-server-abc').digest('hex');
  const cb = body => client()('POST', '/pay/callback/midtrans', body);
  assert.equal((await cb({ order_id: orderId, status_code: '200', gross_amount: '100000.00', transaction_status: 'settlement', signature_key: 'f'.repeat(128) })).status, 401);
  assert.equal((await cb({ order_id: orderId, status_code: '201', gross_amount: '100000.00', transaction_status: 'pending', signature_key: sign('201', '100000.00') })).body.ignored, true);
  r = await cb({ order_id: orderId, status_code: '200', gross_amount: '100000.00', transaction_status: 'settlement', signature_key: sign('200', '100000.00') });
  assert.equal(r.status, 200);
  assert.ok(r.body.paymentId);
  assert.equal((await cb({ order_id: 'BK-tidak-ada', status_code: '200', gross_amount: '1', signature_key: 'x' })).status, 404);
});

test('email dokumen HTML: laporan rekening (staf) & slip gaji (admin), disanitasi', async () => {
  let r = await staff('POST', '/email/html', { kind: 'statement', ref: 'c1', to: 'ap@langganan.test', subject: 'Laporan rekening', intro: 'Terlampir.', html: '<h2>Saldo</h2><script>alert(1)</script><p onclick="x()">Rp 1.000</p>' });
  assert.equal(r.status, 200);
  const txt = decoded(mails.at(-1));
  assert.ok(txt.includes('Saldo'));
  assert.ok(!txt.includes('<script'));
  assert.ok(!txt.includes('onclick'));
  assert.equal((await staff('POST', '/email/html', { kind: 'payslip', to: 'andi@bisnis.test', html: '<p>x</p>' })).status, 403);
  assert.equal((await admin('POST', '/email/html', { kind: 'payslip', to: 'andi@bisnis.test', subject: 'Slip', html: '<p>Gaji bersih</p>' })).status, 200);
  assert.equal((await admin('POST', '/email/html', { kind: 'lain', to: 'a@b.test', html: '' })).status, 400);
  assert.equal((await admin('POST', '/email/html', { kind: 'statement', to: 'bukan-email', html: '' })).status, 400);
  const log = (await admin('GET', '/email/log')).body;
  assert.ok(JSON.stringify(log).includes('statement'));
});

test('laporan terjadwal: dijadwalkan admin & dikirim via mesin laporan', async () => {
  assert.equal((await staff('POST', '/reports/schedules', { key: 'pl', to: ['bos@bisnis.test'] })).status, 403);
  assert.equal((await admin('POST', '/reports/schedules', { key: 'pl', to: ['bukan'] })).status, 400);
  let r = await admin('POST', '/reports/schedules', { key: 'pl', freq: 'monthly', p: 'this_year', to: ['bos@bisnis.test'] });
  assert.equal(r.status, 200);
  const before = mails.length;
  const out = await app.runScheduledReports(new Date('2026-12-02T10:00:00'), false);
  assert.equal(out.sent, 0, 'bukan tanggal 1: belum jatuh tempo');
  const res = await app.runScheduledReports(new Date(), true);
  assert.deepEqual(res, { sent: 1, failed: 0 });
  assert.equal(mails.length, before + 1);
  const txt = decoded(mails.at(-1));
  assert.ok(/Laba Rugi/i.test(txt));
  assert.ok(txt.includes('Penjualan'));
  const sch = (await admin('GET', '/reports/schedules')).body.schedules;
  assert.ok(sch[0].lastSent);
  await admin('DELETE', '/reports/schedules/' + sch[0].id);
  assert.equal((await admin('GET', '/reports/schedules')).body.schedules.length, 0);
});

test('API key yang dicabut ditolak', async () => {
  const id = (await admin('GET', '/integrations/keys')).body.keys[0].id;
  assert.equal((await admin('DELETE', '/integrations/keys/' + id)).status, 200);
  assert.equal((await client(apiKey)('GET', '/data')).status, 401);
});
