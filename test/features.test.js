'use strict';
/* Uji fitur lanjutan: tutup buku, lampiran, tautan publik, email (SMTP palsu), cadangan */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const { createApp } = require('../server/server');

let app, base, smtp, smtpPort;
const mails = [];
before(async () => {
  app = createApp({ dbFile: ':memory:', timers: false });
  await new Promise(r => app.server.listen(0, r));
  base = `http://127.0.0.1:${app.server.address().port}`;
  // Server SMTP palsu: menerima semua pesan, mencatat isi DATA
  smtp = net.createServer(sock => {
    let buf = '', inData = false, cur = null;
    sock.write('220 fake ESMTP\r\n');
    sock.on('data', d => {
      buf += d.toString('utf8');
      for (;;) {
        if (inData) {
          const end = buf.indexOf('\r\n.\r\n');
          if (end < 0) return;
          cur.data = buf.slice(0, end); buf = buf.slice(end + 5); inData = false;
          mails.push(cur); sock.write('250 queued\r\n'); continue;
        }
        const i = buf.indexOf('\r\n'); if (i < 0) return;
        const line = buf.slice(0, i); buf = buf.slice(i + 2);
        if (/^EHLO/i.test(line)) sock.write('250-fake\r\n250-AUTH PLAIN LOGIN\r\n250 OK\r\n');
        else if (/^AUTH PLAIN/i.test(line)) sock.write(Buffer.from(line.slice(11), 'base64').toString().endsWith('\0benar') ? '235 ok\r\n' : '535 bad\r\n');
        else if (/^MAIL FROM/i.test(line)) { cur = { from: line, rcpt: [] }; sock.write('250 ok\r\n'); }
        else if (/^RCPT TO/i.test(line)) { if (line.includes('tolak@')) sock.write('550 no such user\r\n'); else { cur.rcpt.push(line); sock.write('250 ok\r\n'); } }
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
after(() => { app.server.close(); smtp.close(); });

function client() {
  let cookie = '';
  const fn = async (method, path, body, headers = {}) => {
    const r = await fetch(base + '/api' + path, {
      method, headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}), ...headers },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const sc = r.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    const ct = r.headers.get('content-type') || '';
    return { status: r.status, headers: r.headers, body: ct.includes('json') && !path.includes('/download') ? await r.json() : await r.text() };
  };
  fn.raw = (path) => fetch(base + path, { headers: cookie ? { Cookie: cookie } : {} });
  return fn;
}
const admin = client(), staff = client(), outsider = client();
const decodeMail = m => {
  const parts = m.data.split(/\r\n\r\n/);
  return m.data + '\n' + parts.map(p => { try { return Buffer.from(p.replace(/\r\n--.*$/s, '').replace(/\s+/g, ''), 'base64').toString('utf8'); } catch (_) { return ''; } }).join('\n');
};

const revOf = async (coll, id) => (await admin('GET', '/data')).body.revs[coll + ':' + id] || 0;

test('persiapan perusahaan & pengguna', async () => {
  let r = await admin('POST', '/auth/register', { companyName: 'PT Fitur', name: 'Adi Admin', email: 'adi@fitur.test', password: 'rahasia123' });
  assert.equal(r.status, 200);
  assert.equal(r.body.company.hasClosePass, false);
  await admin('POST', '/users', { name: 'Sri Staf', email: 'sri@fitur.test', password: 'rahasia123', role: 'standard' });
  assert.equal((await staff('POST', '/auth/login', { email: 'sri@fitur.test', password: 'rahasia123' })).status, 200);
  await outsider('POST', '/auth/register', { companyName: 'PT Lain', name: 'Lia', email: 'lia@lain.test', password: 'rahasia123' });
  await admin('PUT', '/records/accounts/a1', { data: { id: 'a1', code: '1-1000', name: 'Kas', type: 'bank' }, baseRev: 0 });
  await admin('PUT', '/records/customers/c1', { data: { id: 'c1', name: 'CV Pelanggan', email: 'bayar@pelanggan.test', address: 'Jl. Merdeka 1' }, baseRev: 0 });
  await admin('PUT', '/company', { settings: { name: 'PT Fitur', payInstructions: 'Transfer ke BCA 123-456-789 a.n. PT Fitur', taxName: 'PPN' } });
});

test('tutup buku: staf ditolak, admin perlu konfirmasi/password', async () => {
  await admin('PUT', '/records/invoices/inv1', { data: { id: 'inv1', number: 'INV-1001', date: '2026-01-15', dueDate: '2026-02-14', customerId: 'c1', taxRate: 11, lines: [{ description: 'Kain <batik>', qty: 2, rate: 500000, taxable: true }] }, baseRev: 0 });
  let r = await admin('PUT', '/company/closing', { closeDate: '2026-01-31', password: 'kunci123' });
  assert.equal(r.status, 200);
  assert.equal(r.body.company.settings.closeDate, '2026-01-31');
  assert.equal(r.body.company.hasClosePass, true);
  assert.equal(r.body.company.settings.closeHash, undefined, 'hash tidak pernah dikirim ke klien');
  assert.equal((await staff('PUT', '/company/closing', { closeDate: '' })).status, 403);

  const rev = await revOf('invoices', 'inv1');
  const doc = { id: 'inv1', number: 'INV-1001', date: '2026-01-15', dueDate: '2026-02-14', customerId: 'c1', taxRate: 11, lines: [{ description: 'Kain', qty: 3, rate: 500000, taxable: true }] };
  r = await staff('PUT', '/records/invoices/inv1', { data: doc, baseRev: rev });
  assert.equal(r.status, 423); assert.ok(r.body.closed);
  r = await admin('PUT', '/records/invoices/inv1', { data: doc, baseRev: rev });
  assert.equal(r.status, 423, 'admin tanpa password ditolak');
  r = await admin('PUT', '/records/invoices/inv1', { data: doc, baseRev: rev }, { 'X-Close-Override': encodeURIComponent('salah') });
  assert.equal(r.status, 423); assert.ok(r.body.badPassword);
  // memindahkan dokumen dari periode terbuka ke periode tertutup juga dicegah
  await staff('PUT', '/records/invoices/inv9', { data: { id: 'inv9', number: 'INV-1009', date: '2026-03-01', lines: [] }, baseRev: 0 });
  r = await staff('PUT', '/records/invoices/inv9', { data: { id: 'inv9', number: 'INV-1009', date: '2026-01-02', lines: [] }, baseRev: await revOf('invoices', 'inv9') });
  assert.equal(r.status, 423);
  // transaksi di periode terbuka tetap normal
  r = await staff('PUT', '/records/invoices/inv9', { data: { id: 'inv9', number: 'INV-1009', date: '2026-03-02', lines: [] }, baseRev: await revOf('invoices', 'inv9') });
  assert.equal(r.status, 200);
  r = await staff('DELETE', `/records/invoices/inv9?baseRev=${await revOf('invoices', 'inv9')}`);
  assert.equal(r.status, 200);
  // admin dengan password benar
  r = await admin('PUT', '/records/invoices/inv1', { data: doc, baseRev: rev }, { 'X-Close-Override': encodeURIComponent('kunci123') });
  assert.equal(r.status, 200);
  // pengaturan perusahaan biasa tidak boleh menghapus tanggal tutup buku
  await admin('PUT', '/company', { settings: { name: 'PT Fitur', payInstructions: 'Transfer ke BCA 123-456-789 a.n. PT Fitur', closeDate: '' } });
  assert.equal((await admin('GET', '/me')).body.company.settings.closeDate, '2026-01-31');
  // tanpa password: admin cukup konfirmasi ('1')
  r = await admin('PUT', '/company/closing', { closeDate: '2026-01-31', clearPassword: true });
  assert.equal(r.body.company.hasClosePass, false);
  r = await admin('PUT', '/records/journals/j1', { data: { id: 'j1', number: 'JE-1001', date: '2026-01-20', lines: [] }, baseRev: 0 });
  assert.equal(r.status, 423);
  r = await admin('PUT', '/records/journals/j1', { data: { id: 'j1', number: 'JE-1001', date: '2026-01-20', lines: [] }, baseRev: 0 }, { 'X-Close-Override': '1' });
  assert.equal(r.status, 200);
  // koleksi non-posting (penawaran) tidak terkunci
  r = await staff('PUT', '/records/estimates/e1', { data: { id: 'e1', number: 'EST-1001', date: '2026-01-10', customerId: 'c1', lines: [{ description: 'Jasa', qty: 1, rate: 750000 }] }, baseRev: 0 });
  assert.equal(r.status, 200);
  await admin('PUT', '/company/closing', { closeDate: '' });
});

test('nota kredit yang diterapkan mencegah faktur dihapus', async () => {
  await staff('PUT', '/records/invoices/inv2', { data: { id: 'inv2', number: 'INV-1002', date: '2026-03-05', customerId: 'c1', lines: [{ qty: 1, rate: 100 }] }, baseRev: 0 });
  await staff('PUT', '/records/creditMemos/cm1', { data: { id: 'cm1', number: 'CM-1001', date: '2026-03-06', customerId: 'c1', lines: [{ qty: 1, rate: 50 }], applied: [{ docId: 'inv2', amount: 50 }] }, baseRev: 0 });
  let r = await staff('DELETE', `/records/invoices/inv2?baseRev=${await revOf('invoices', 'inv2')}`);
  assert.equal(r.status, 409);
  await staff('DELETE', `/records/creditMemos/cm1?baseRev=${await revOf('creditMemos', 'cm1')}`);
  r = await staff('DELETE', `/records/invoices/inv2?baseRev=${await revOf('invoices', 'inv2')}`);
  assert.equal(r.status, 200);
});

test('lampiran: unggah, unduh, terisolasi per perusahaan, HTML tidak dirender', async () => {
  let r = await staff('POST', '/files', { name: 'struk.png', mime: 'image/png', data: Buffer.from('PNGDATA').toString('base64') });
  assert.equal(r.status, 200); assert.equal(r.body.file.size, 7);
  const id = r.body.file.id;
  let f = await staff.raw('/api/files/' + id);
  assert.equal(f.status, 200); assert.equal(f.headers.get('content-type'), 'image/png');
  assert.equal(await f.text(), 'PNGDATA');
  assert.match(f.headers.get('content-security-policy'), /sandbox/);
  f = await outsider.raw('/api/files/' + id);
  assert.equal(f.status, 404, 'perusahaan lain tidak bisa mengakses');
  r = await staff('POST', '/files', { name: 'x.html', mime: 'text/html', data: Buffer.from('<script>alert(1)</script>').toString('base64') });
  f = await staff.raw('/api/files/' + r.body.file.id);
  assert.equal(f.headers.get('content-type'), 'application/octet-stream');
  assert.match(f.headers.get('content-disposition'), /^attachment/);
  r = await staff('POST', '/files', { name: 'kosong', mime: 'text/plain', data: '' });
  assert.equal(r.status, 400);
});

let shareUrl;
test('tautan publik faktur menampilkan sisa tagihan & cara bayar', async () => {
  await staff('PUT', '/records/payments/pay1', { data: { id: 'pay1', number: 'PAY-1001', date: '2026-02-01', customerId: 'c1', amount: 300000, applied: [{ docId: 'inv1', amount: 300000 }] }, baseRev: 0 });
  let r = await staff('POST', '/share', { coll: 'invoices', id: 'inv1' });
  assert.equal(r.status, 200); assert.match(r.body.url, /^\/p\/[\w-]+$/);
  shareUrl = r.body.url;
  assert.equal((await staff('POST', '/share', { coll: 'invoices', id: 'inv1' })).body.url, shareUrl, 'token dipakai ulang');
  assert.equal((await staff('POST', '/share', { coll: 'bills', id: 'x' })).status, 400);
  const page = await fetch(base + shareUrl);
  assert.equal(page.status, 200);
  const html = await page.text();
  // 3 x 500.000 + PPN 11% = 1.665.000; dibayar 300.000 → sisa 1.365.000
  assert.ok(html.includes('Rp 1.365.000'), 'sisa tagihan');
  assert.ok(html.includes('BCA 123-456-789'), 'cara pembayaran');
  assert.ok(html.includes('CV Pelanggan'));
  assert.ok(!html.includes('<batik>'));
  assert.match(page.headers.get('content-security-policy'), /default-src 'none'/);
  assert.equal((await fetch(base + '/p/tidakadatokenini123')).status, 404);
});

test('email: pengaturan, uji, kirim faktur, pengingat, log', async () => {
  let r = await staff('POST', '/email/send', { coll: 'invoices', id: 'inv1', to: 'x@y.test', subject: 's', message: 'm' });
  assert.equal(r.status, 400, 'SMTP belum diatur');
  assert.equal((await staff('PUT', '/email/settings', { host: 'x' })).status, 403);
  r = await admin('PUT', '/email/settings', { host: '127.0.0.1', port: smtpPort, secure: 'none', user: 'faktur', pass: 'benar', fromName: 'PT Fitur', fromEmail: 'faktur@fitur.test', autoRemind: true, remindDays: [1, 7] });
  assert.equal(r.status, 200);
  r = await admin('GET', '/email/settings');
  assert.equal(r.body.settings.hasPass, true); assert.equal(r.body.settings.pass, undefined);
  assert.deepEqual(r.body.settings.remindDays, [1, 7]);
  // simpan ulang tanpa password mempertahankan password lama
  await admin('PUT', '/email/settings', { ...r.body.settings, pass: undefined });
  r = await admin('POST', '/email/test', { to: 'adi@fitur.test' });
  assert.equal(r.status, 200);
  assert.equal(mails.length, 1);

  r = await staff('POST', '/email/send', { coll: 'invoices', id: 'inv1', to: 'bayar@pelanggan.test', cc: 'arsip@fitur.test', subject: 'Faktur INV-1001 dari PT Fitur — Rp ✓', message: 'Yth. Bapak/Ibu,\nTerlampir faktur.' });
  assert.equal(r.status, 200);
  const m = mails[mails.length - 1];
  assert.equal(m.rcpt.length, 2);
  const txt = decodeMail(m);
  assert.match(m.data, /Subject: =\?UTF-8\?B\?/);
  assert.ok(txt.includes('Terlampir faktur.'));
  assert.ok(txt.includes(shareUrl), 'email berisi tautan publik');
  assert.ok(txt.includes('Rp 1.365.000'));

  // penerima ditolak server → 502 + tercatat gagal
  r = await staff('POST', '/email/send', { coll: 'invoices', id: 'inv1', to: 'tolak@pelanggan.test', subject: 's', message: 'm' });
  assert.equal(r.status, 502);
  r = await staff('POST', '/email/send', { coll: 'invoices', id: 'inv1', to: 'bukan-email', subject: 's', message: 'm' });
  assert.equal(r.status, 502);
  r = await staff('GET', '/email/log?docId=inv1');
  assert.equal(r.body.entries.length, 3);
  assert.equal(r.body.entries.filter(e => e.status === 'failed').length, 2);

  // pengingat massal
  r = await staff('POST', '/email/reminders', { ids: ['inv1', 'tidakada'] });
  assert.deepEqual(r.body, { sent: 1, failed: 0, skipped: 1 });
  assert.ok(decodeMail(mails[mails.length - 1]).includes('telah jatuh tempo'));

  // pengingat otomatis: sekali per tahap
  const n0 = mails.length;
  let auto = await app.runAutoReminders('2026-02-20');
  assert.equal(auto.sent, 1, 'telat 6 hari → tahap hari ke-1');
  auto = await app.runAutoReminders('2026-02-21');
  assert.equal(auto.sent, 1, 'telat 7 hari → tahap hari ke-7');
  auto = await app.runAutoReminders('2026-02-25');
  assert.equal(auto.sent, 0, 'tahap yang sama tidak dikirim ulang');
  assert.equal(mails.length, n0 + 2);
  // kredensial salah
  await admin('PUT', '/email/settings', { host: '127.0.0.1', port: smtpPort, secure: 'none', user: 'faktur', pass: 'keliru', fromEmail: 'faktur@fitur.test' });
  r = await admin('POST', '/email/test', { to: 'adi@fitur.test' });
  assert.equal(r.status, 502); assert.match(r.body.error, /535/);
});

test('cadangan: buat, unduh, pulihkan, hapus', async () => {
  let r = await staff('GET', '/backups');
  assert.equal(r.status, 403);
  r = await admin('POST', '/backups', { note: 'Sebelum revisi' });
  assert.equal(r.status, 200);
  const snapId = r.body.id;
  r = await admin('GET', '/backups');
  const snap = r.body.snapshots.find(s => s.id === snapId);
  assert.equal(snap.note, 'Sebelum revisi'); assert.equal(snap.kind, 'manual'); assert.ok(snap.records >= 4);
  r = await admin('GET', `/backups/${snapId}/download`);
  const dump = JSON.parse(r.body);
  assert.equal(dump.company.name, 'PT Fitur');
  assert.ok(dump.invoices.some(i => i.id === 'inv1'));
  assert.ok(Array.isArray(dump.recurring));

  // ubah data lalu pulihkan
  await staff('PUT', '/records/customers/c2', { data: { id: 'c2', name: 'Pelanggan Baru' }, baseRev: 0 });
  const epoch0 = (await admin('GET', '/me')).body.company.epoch;
  r = await admin('POST', `/backups/${snapId}/restore`, {});
  assert.equal(r.status, 200);
  assert.equal(r.body.company.epoch, epoch0 + 1, 'klien lain memuat ulang');
  const data = (await staff('GET', '/data')).body;
  assert.ok(!data.collections.customers.some(c => c.id === 'c2'));
  assert.ok(data.collections.invoices.some(i => i.id === 'inv1'));
  r = await admin('GET', '/backups');
  assert.ok(r.body.snapshots.some(s => s.kind === 'pre_restore'), 'cadangan otomatis sebelum pemulihan');

  // impor juga membuat cadangan lebih dulu
  await admin('POST', '/company/import', { company: { name: 'PT Fitur' }, collections: { accounts: [{ id: 'a9', code: '1-1000', name: 'Kas', type: 'bank' }] }, reason: 'Mulai baru' });
  r = await admin('GET', '/backups');
  assert.ok(r.body.snapshots.some(s => s.kind === 'pre_import'));
  // cadangan otomatis harian hanya bila ada perubahan
  const before = r.body.snapshots.length;
  app.autoSnapshots();
  r = await admin('GET', '/backups');
  assert.equal(r.body.snapshots.length, before + 1);
  app.autoSnapshots();
  assert.equal((await admin('GET', '/backups')).body.snapshots.length, before + 1, 'tidak dobel dalam 24 jam');

  assert.equal((await outsider('POST', `/backups/${snapId}/restore`, {})).status, 404, 'perusahaan lain tidak bisa');
  r = await admin('DELETE', `/backups/${snapId}`);
  assert.equal(r.status, 200);
  assert.ok(!(await admin('GET', '/backups')).body.snapshots.some(s => s.id === snapId));
});
