'use strict';
/* Uji Batch Y: cadangan cloud terenkripsi (enkripsi, SigV4, alur S3 tiruan), sewa aset, rolling forecast */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { createApp } = require('../server/server');
const CLOUD = require('../server/cloud');
const { makeContext } = require('../server/reportvm');

test('enkripsi: bolak-balik, frasa sandi salah, berkas asing', () => {
  const data = Buffer.from(JSON.stringify({ a: 'x'.repeat(5000), n: 42 }));
  const enc = CLOUD.encrypt(data, 'frasa-sandi-panjang');
  assert.equal(enc.subarray(0, 6).toString(), 'BKENC1');
  assert.ok(enc.length < data.length, 'dikompresi sebelum dienkripsi');
  assert.ok(!enc.includes(Buffer.from('xxxxxxxx')), 'isi tidak terbaca');
  assert.deepEqual(CLOUD.decrypt(enc, 'frasa-sandi-panjang'), data);
  assert.throws(() => CLOUD.decrypt(enc, 'salah-sandi-panjang'), /Frasa sandi salah/);
  const bad = Buffer.from(enc); bad[bad.length - 1] ^= 1;
  assert.throws(() => CLOUD.decrypt(bad, 'frasa-sandi-panjang'), /salah atau berkas rusak/);
  assert.throws(() => CLOUD.decrypt(Buffer.from('bukan cadangan apa pun, hanya teks biasa yang cukup panjang'), 'x'), /bukan cadangan/);
});

test('AWS SigV4: vektor uji resmi (GET objek dengan Range)', () => {
  const r = CLOUD.sigv4({ method: 'GET', url: 'https://examplebucket.s3.amazonaws.com/test.txt', region: 'us-east-1', accessKeyId: 'AKIAIOSFODNN7EXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY', headers: { Range: 'bytes=0-9' }, amzDate: '20130524T000000Z' });
  assert.equal(r.signature, 'f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41');
  assert.match(r.headers.authorization, /Credential=AKIAIOSFODNN7EXAMPLE\/20130524\/us-east-1\/s3\/aws4_request, SignedHeaders=host;range;x-amz-content-sha256;x-amz-date,/);
});

/* ---------- Server dengan S3 tiruan ---------- */
const bucket = new Map(), calls = [];
async function fakeS3(url, opt = {}) {
  const u = new URL(url), m = opt.method || 'GET';
  if (u.host !== 's3.test.local') return new Response('not found', { status: 404 });
  calls.push(m + ' ' + u.pathname + u.search);
  assert.match(opt.headers.authorization, /^AWS4-HMAC-SHA256 Credential=AKTEST\//);
  const key = decodeURIComponent(u.pathname.split('/').slice(2).join('/'));
  if (m === 'PUT') { bucket.set(key, Buffer.from(opt.body)); return new Response('', { status: 200 }); }
  if (m === 'DELETE') { bucket.delete(key); return new Response(null, { status: 204 }); }
  if (u.searchParams.get('list-type') === '2') {
    const p = u.searchParams.get('prefix') || '';
    const items = [...bucket].filter(([k]) => k.startsWith(p)).map(([k, v]) => `<Contents><Key>${k}</Key><LastModified>2026-12-01T00:00:00.000Z</LastModified><Size>${v.length}</Size></Contents>`).join('');
    return new Response(`<?xml version="1.0"?><ListBucketResult>${items}</ListBucketResult>`, { status: 200 });
  }
  if (!bucket.has(key)) return new Response('<Error><Message>NoSuchKey</Message></Error>', { status: 404 });
  return new Response(bucket.get(key), { status: 200 });
}
let server, base, cookie = '';
before(async () => {
  ({ server } = createApp({ dbFile: ':memory:', timers: false, extFetch: fakeS3 }));
  await new Promise(r => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());
async function api(method, path, body) {
  const r = await fetch(base + '/api' + path, { method, headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
  const sc = r.headers.get('set-cookie'); if (sc && sc.startsWith('bk')) cookie = sc.split(';')[0];
  return { status: r.status, body: await r.json() };
}
const revs = {};
async function put(coll, data) {
  const r = await api('PUT', `/records/${coll}/${data.id}`, { data, baseRev: revs[coll + data.id] || 0 });
  assert.equal(r.status, 200, JSON.stringify(r.body)); revs[coll + data.id] = r.body.rev; return r.body;
}
const data = async () => { const d = (await api('GET', '/data')).body; return d.collections || d; };

test('cadangan cloud S3: pengaturan, cadangkan, retensi, periksa, pulihkan', async () => {
  let r = await api('POST', '/auth/register', { companyName: 'PT Awan Aman', name: 'Sari', email: 'sari@awan.test', password: 'rahasia123' });
  assert.equal(r.status, 200);
  await put('customers', { id: 'c1', name: 'Pelanggan Asli' });
  r = await api('PUT', '/cloud-backup', { provider: 's3', enabled: true, passphrase: 'pendek' });
  assert.equal(r.status, 400); assert.match(r.body.error, /minimal 12/);
  r = await api('PUT', '/cloud-backup', { provider: 's3', s3: { endpoint: 'http://evil.test', bucket: 'b', accessKeyId: 'AKTEST', secretAccessKey: 's' } });
  assert.equal(r.status, 400, 'endpoint tanpa https ditolak');
  r = await api('PUT', '/cloud-backup', { provider: 's3', enabled: true, keep: 2, schedule: 'daily', passphrase: 'kuda-terbang-di-awan-42', passHint: 'kuda', s3: { endpoint: 'https://s3.test.local', region: 'ap-southeast-3', bucket: 'cadangan', prefix: 'bk/', accessKeyId: 'AKTEST', secretAccessKey: 'RAHASIA' } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.config.s3.hasSecret, true); assert.equal(JSON.stringify(r.body).includes('RAHASIA'), false, 'secret tidak dikirim balik');
  assert.equal(JSON.stringify(r.body).includes('kuda-terbang'), false, 'frasa sandi tidak dikirim balik');
  r = await api('PUT', '/cloud-backup', { passphrase: 'frasa-sandi-lain-sekali' }); assert.equal(r.status, 400, 'ganti frasa sandi perlu konfirmasi');

  const names = [];
  for (let i = 0; i < 3; i++) { r = await api('POST', '/cloud-backup/run', {}); assert.equal(r.status, 200, JSON.stringify(r.body)); names.push(r.body.name); await new Promise(z => setTimeout(z, 5)); }
  assert.match(names[0], /^bukukas-pt-awan-aman-.*\.bkenc$/);
  assert.equal(bucket.size, 2, 'retensi: hanya 2 salinan terbaru');
  assert.ok([...bucket.keys()].every(k => k.startsWith('bk/')));
  const raw = bucket.get('bk/' + names[2]); assert.equal(raw.subarray(0, 6).toString(), 'BKENC1'); assert.equal(raw.includes(Buffer.from('Pelanggan Asli')), false, 'terenkripsi');

  r = await api('GET', '/cloud-backup/files'); assert.deepEqual(r.body.files.map(f => f.name), [names[2], names[1]]);
  r = await api('POST', '/cloud-backup/decrypt-check', { name: names[2], passphrase: 'salah-total-sekali' }); assert.equal(r.status, 400);
  r = await api('POST', '/cloud-backup/decrypt-check', { name: names[2], passphrase: 'kuda-terbang-di-awan-42' });
  assert.equal(r.body.ok, true); assert.equal(r.body.company, 'PT Awan Aman'); assert.ok(r.body.records >= 1);

  // ubah data, lalu pulihkan
  await put('customers', { id: 'c1', name: 'Diubah Setelah Cadangan' });
  await put('customers', { id: 'c2', name: 'Pelanggan Baru' });
  r = await api('POST', '/cloud-backup/restore', { name: names[2], passphrase: 'kuda-terbang-di-awan-42' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const d = await data();
  assert.equal(d.customers.find(c => c.id === 'c1').name, 'Pelanggan Asli');
  assert.equal(d.customers.find(c => c.id === 'c2'), undefined);
  r = await api('GET', '/backups'); assert.ok(r.body.snapshots.some(s => s.kind === 'pre_restore'), 'cuplikan sebelum pemulihan');
  r = await api('GET', '/cloud-backup'); assert.deepEqual(r.body.log.slice(0, 2).map(l => l.action), ['restore', 'backup']);
  assert.ok(calls.some(c => c.startsWith('DELETE')));
});

/* ---------- Klien: sewa aset & rolling forecast ---------- */
function ctx() {
  const c = makeContext();
  vm.runInContext(`DB = normalizeDB(buildDemoData()); ensureSysAccounts(DB); _ledger = null; 0`, c);
  return { run: code => JSON.parse(JSON.stringify(vm.runInContext(code, c)) ?? 'null') };
}
test('sewa aset: tarif, bentrok jadwal, denda, potong jaminan, utilisasi', () => {
  const { run } = ctx();
  const r = run(`(() => {
    const a = DB.assets[0]; Object.assign(a, { rentable: true, rentRates: { day: 500000, week: 3000000 }, rentDeposit: 2000000, rentLate: 750000 });
    const c = DB.customers[0].id, R = { id: 'r1', number: 'RNT-1001', status: 'out', customerId: c, assetId: a.id, start: '2026-11-01', end: '2026-11-08', checkoutDate: '2026-11-01', basis: 'week', rate: 3000000, deposit: 2000000, depositHeld: true, depositAcct: firstBank(), lateFee: 750000, taxRate: 11 };
    DB.rentals.push(R, { id: 'r2', number: 'RNT-1002', status: 'booked', customerId: c, assetId: a.id, start: '2026-11-20', end: '2026-11-23', basis: 'day', rate: 500000 });
    const per = [rentPeriods('2026-11-01', '2026-11-08', 'week'), rentPeriods('2026-11-01', '2026-11-09', 'week'), rentPeriods('2026-11-01', '2026-11-01', 'day')];
    R.status = 'booked';
    const clash = [rentConflicts(a.id, '2026-11-21', '2026-11-25').map(x => x.number), rentConflicts(a.id, '2026-11-23', '2026-11-25').length, rentConflicts(a.id, '2026-11-15', '2026-11-20').length];
    R.status = 'out'; const overdueBlocks = rentConflicts(a.id, todayISO(), addDays(todayISO(), 1)).map(x => x.number);
    const s = rentSettlement(R, { date: '2026-11-10', damage: 400000, depositMode: 'apply' });
    const { ops, inv } = rentReturnOps(R, { date: '2026-11-10', damage: 400000, depositMode: 'apply', cond: 'lecet' });
    for (const o of ops) { const L = DB[o.coll], i = L.findIndex(x => x.id === o.data.id); if (i >= 0) L[i] = o.data; else L.push(o.data); }
    _ledger = null;
    const b = balancesMap(null, '2026-12-31'), RD = sysAcct('rent_deposit').id, INC = sysAcct('rent_inc').id;
    const invNow = DB.invoices.find(x => x.id === inv.id), u = rentUtil(a.id, '2026-11-01', '2026-11-30');
    const s2 = rentSettlement({ ...R, deposit: 2000000 }, { date: '2026-11-08', depositMode: 'refund' });
    return { per, clash, overdueBlocks, s, kinds: ops.map(o => o.coll), lines: invNow.lines.length, bal: invoiceBalance(invNow), total: salesTotals(invNow).total, rd: b[RD], inc: b[INC], st: DB.rentals.find(x => x.id === 'r1').status, u, s2 };
  })()`);
  assert.deepEqual(r.per, [1, 2, 1]);
  assert.deepEqual(r.clash, [['RNT-1002'], 0, 0]);
  assert.deepEqual(r.overdueBlocks, ['RNT-1001'], 'unit terlambat kembali tetap terpakai sampai dikembalikan');
  // sewa 3.000.000 + denda 2 hari 1.500.000 (kena PPN) + kerusakan 400.000 (tanpa PPN)
  assert.equal(r.s.base, 3000000); assert.equal(r.s.lateDays, 2); assert.equal(r.s.late, 1500000); assert.equal(r.s.tax, 495000);
  assert.equal(r.s.total, 5395000); assert.equal(r.s.applied, 2000000); assert.equal(r.s.refund, 0); assert.equal(r.s.due, 3395000);
  assert.deepEqual(r.kinds, ['invoices', 'payments', 'rentals']);
  assert.equal(r.lines, 3); assert.equal(r.total, 5395000); assert.equal(r.bal, 3395000);
  assert.equal(r.rd, -2000000, 'jaminan dipakai: liabilitas berkurang (jurnal terima jaminan tidak ada di uji ini)');
  assert.equal(r.inc, 4900000); assert.equal(r.st, 'returned');
  assert.equal(r.u.used, 9, '1–10 Nov = 9 hari'); assert.equal(r.u.total, 30); assert.equal(r.u.rev, 4900000);
  assert.equal(r.s2.applied, 0); assert.equal(r.s2.refund, 2000000); assert.equal(r.s2.late, 0);
});

test('rolling forecast: metode proyeksi, ubahan manual, jendela bergulir', () => {
  const { run } = ctx();
  const r = run(`(() => {
    const s = { '2026-01': 100, '2026-02': 110, '2026-03': 120, '2026-04': 130, '2026-05': 140, '2026-06': 150, '2026-07': 160, '2026-08': 170, '2026-09': 180, '2026-10': 190, '2026-11': 200, '2025-12': 90 };
    const p = { avg3: fcProject(s, 'avg3', '2026-12', '2026-11'), avg6: fcProject(s, 'avg6', '2026-12', '2026-11'), trend: fcProject(s, 'trend', '2026-12', '2026-11'), trend3: fcProject(s, 'trend', '2027-02', '2026-11'),
      yoy: fcProject({ '2025-12': 90 }, 'yoy', '2026-12', '2026-11', 10), zero: fcProject(s, 'zero', '2026-12', '2026-11'), g: fcProject(s, 'avg3', '2026-12', '2026-11', 50) };
    const inc = DB.accounts.find(a => a.type === 'income');
    const B0 = fcBuild(null, { asOf: '2026-12-15' });
    const fc = { id: 'f', overrides: { [inc.id]: { '2027-01': 99999999, '2026-11': 5 } }, acctMethod: { [inc.id]: 'zero' } };
    const B1 = fcBuild(fc, { asOf: '2026-12-15' }), row = B1.rows.find(x => x.a.id === inc.id);
    const B2 = fcBuild(fc, { asOf: '2027-02-03' }), row2 = B2.rows.find(x => x.a.id === inc.id);
    const netOk = B1.months.every(m => Math.abs(B1.net[m] - (B1.tot(['income', 'oi'], m) - B1.tot(['cogs', 'expense', 'oe'], m))) < 0.01);
    return { p, months: [B0.past, B0.fut[0], B0.fut.length, B0.fut[11]], r0: B0.rows.length, ov: row.vals['2027-01'], src: row.src['2027-01'], z: row.vals['2027-03'], past: row.src['2026-11'], pastV: row.vals['2026-11'] === 5,
      roll: [B2.past.at(-1), B2.fut[0], row2.src['2027-01'], row2.vals['2027-01'] === 99999999], netOk };
  })()`);
  assert.equal(r.p.avg3, 190); assert.equal(r.p.avg6, 175); assert.equal(r.p.trend, 210); assert.equal(r.p.trend3, 230);
  assert.equal(r.p.yoy, 99); assert.equal(r.p.zero, 0); assert.equal(r.p.g, 285);
  assert.deepEqual(r.months, [['2026-09', '2026-10', '2026-11'], '2026-12', 12, '2027-11']);
  assert.ok(r.r0 > 3, 'akun laba rugi dengan riwayat muncul');
  assert.equal(r.ov, 99999999); assert.equal(r.src, 'ov'); assert.equal(r.z, 0);
  assert.equal(r.past, 'act'); assert.equal(r.pastV, false, 'ubahan untuk bulan lalu diabaikan — aktual dipakai');
  assert.deepEqual(r.roll, ['2027-01', '2027-02', 'act', false], 'bulan yang lewat menjadi aktual');
  assert.ok(r.netOk);
});
