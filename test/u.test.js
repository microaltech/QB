'use strict';
/* Uji server Batch U: tanda tangan elektronik dokumen */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../server/server');
const M = require('../server/more');

let server, base;
before(async () => {
  ({ server } = createApp({ dbFile: ':memory:', timers: false }));
  await new Promise(r => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());
function client() {
  let cookie = '';
  return async (method, path, body) => {
    const r = await fetch(base + '/api' + path, { method, headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
    const sc = r.headers.get('set-cookie'); if (sc && sc.startsWith('bk')) cookie = sc.split(';')[0];
    return { status: r.status, body: await r.json() };
  };
}
const admin = client();
const PNG = 'data:image/png;base64,' + 'iVBORw0KGgo'.padEnd(400, 'A');
const form = (o) => new URLSearchParams(o).toString();
const post = (url, o) => fetch(base + url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'Ponsel/1' }, body: form(o), redirect: 'manual' });

test('hash dokumen stabil dan peka terhadap isi', () => {
  const d = { number: 'EST-1', date: '2026-01-01', customerId: 'c', taxRate: 11, lines: [{ desc: 'A', qty: 2, rate: 1000, taxable: true }], memo: 'catatan internal', status: 'pending' };
  assert.equal(M.docHash(d), M.docHash({ ...d, status: 'accepted', memo: 'ubah' }));
  assert.notEqual(M.docHash(d), M.docHash({ ...d, lines: [{ desc: 'A', qty: 3, rate: 1000, taxable: true }] }));
  assert.equal(M.canonical({ b: 1, a: [1, { d: 2, c: 3 }] }), '{"a":[1,{"c":3,"d":2}],"b":1}');
});

test('alur tanda tangan: minta → buka → tanda tangani → penawaran disetujui + sertifikat', async () => {
  let r = await admin('POST', '/auth/register', { companyName: 'PT Penjual', name: 'Sari Admin', email: 'sari@penjual.test', password: 'rahasia123' });
  assert.equal(r.status, 200);
  await admin('PUT', '/records/customers/c1', { data: { id: 'c1', name: 'PT Pembeli', email: 'beli@x.test' }, baseRev: 0 });
  const est = { id: 'e1', number: 'EST-1001', date: '2026-01-05', customerId: 'c1', taxRate: 11, discountPct: 0, status: 'pending', lines: [{ desc: 'Jasa instalasi', qty: 1, rate: 5000000, taxable: true }] };
  r = await admin('PUT', '/records/estimates/e1', { data: est, baseRev: 0 }); assert.equal(r.status, 200);
  r = await admin('POST', '/esign', { coll: 'estimates', id: 'e1', signerName: 'Andi Pembeli', signerEmail: 'andi@x.test', days: 7 });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const url = r.body.request.url;
  assert.match(url, /^\/sign\/[\w-]{20,}$/);
  // halaman publik: memuat dokumen & skrip dengan nonce
  let p = await fetch(base + url);
  assert.equal(p.status, 200);
  const csp = p.headers.get('content-security-policy'), html = await p.text();
  assert.match(csp, /script-src 'nonce-/);
  assert.ok(html.includes('Jasa instalasi') && html.includes('Andi Pembeli'));
  // tanpa persetujuan → ditolak
  p = await post(url, { action: 'sign', name: 'Andi', sig: PNG, hash: M.docHash(est) });
  assert.equal(p.status, 400);
  // tanda tangan gambar tidak valid
  p = await post(url, { action: 'sign', name: 'Andi', agree: '1', sig: 'data:text/html,x', hash: M.docHash(est) });
  assert.equal(p.status, 400);
  p = await post(url, { action: 'sign', name: 'Andi Pembeli', title: 'Direktur', agree: '1', sig: PNG, hash: M.docHash(est) });
  assert.equal(p.status, 200);
  assert.ok((await p.text()).includes('telah ditandatangani'));
  // penawaran berubah status
  const data = (await admin('GET', '/data')).body;
  const e1 = (data.collections || data).estimates.find(x => x.id === 'e1');
  assert.equal(e1.status, 'accepted'); assert.equal(e1.acceptedVia, 'esign'); assert.equal(e1.esign.name, 'Andi Pembeli'); assert.equal(e1.esign.title, 'Direktur');
  // tidak bisa ditandatangani dua kali
  p = await post(url, { action: 'sign', name: 'X', agree: '1', sig: PNG, hash: M.docHash(est) });
  assert.equal(p.status, 409);
  // sertifikat
  p = await fetch(base + url + '/cert'); const cert = await p.text();
  assert.equal(p.status, 200);
  assert.ok(cert.includes(M.docHash(est)) && cert.includes('Ponsel/1') && cert.includes('tidak berubah'));
  // daftar: belum berubah
  r = await admin('GET', '/esign?coll=estimates&id=e1');
  assert.equal(r.body.requests[0].status, 'signed'); assert.equal(r.body.requests[0].changed, false);
  // ubah isi dokumen setelah ditandatangani → terdeteksi
  const rev = (await admin('GET', '/data')).body;
  const cur = (rev.collections || rev).estimates.find(x => x.id === 'e1');
  const recRev = rev.revs?.estimates?.e1 ?? rev.rev ?? 0;
  r = await admin('PUT', '/records/estimates/e1', { data: { ...cur, lines: [{ desc: 'Jasa instalasi', qty: 2, rate: 5000000, taxable: true }] }, baseRev: 99 });
  r = await admin('GET', '/esign?coll=estimates&id=e1');
  assert.equal(r.body.requests[0].changed, true, String(recRev));
  p = await fetch(base + url + '/cert');
  assert.ok((await p.text()).includes('telah diubah'));
});

test('tolak, batalkan, kedaluwarsa, dan dokumen berubah sebelum ditandatangani', async () => {
  await admin('PUT', '/records/contracts/k1', { data: { id: 'k1', number: 'KTR-001', name: 'Renovasi gudang', customerId: 'c1', value: 100000000, taxable: true, retentionPct: 5, milestones: [{ name: 'DP', pct: 30 }, { name: 'Selesai', pct: 70 }] }, baseRev: 0 });
  let r = await admin('POST', '/esign', { coll: 'contracts', id: 'k1', signerName: 'Andi' });
  const url = r.body.request.url;
  let p = await fetch(base + url); const html = await p.text();
  assert.ok(html.includes('Renovasi gudang') && html.includes('Termin pembayaran'));
  p = await post(url, { action: 'decline', reason: 'Nilai terlalu tinggi' });
  assert.ok((await p.text()).includes('Penolakan'));
  r = await admin('GET', '/esign?coll=contracts&id=k1');
  assert.equal(r.body.requests[0].status, 'declined'); assert.equal(r.body.requests[0].declineReason, 'Nilai terlalu tinggi');
  // permintaan baru membatalkan yang lama; batalkan manual
  r = await admin('POST', '/esign', { coll: 'contracts', id: 'k1', signerName: 'Andi' });
  const id2 = r.body.request.id, url2 = r.body.request.url;
  r = await admin('POST', '/esign', { coll: 'contracts', id: 'k1', signerName: 'Budi' });
  const url3 = r.body.request.url;
  p = await fetch(base + url2); assert.ok((await p.text()).includes('dibatalkan'));
  r = await admin('POST', `/esign/${id2}/void`, {}); assert.equal(r.status, 400);
  // dokumen diubah setelah permintaan → tidak bisa ditandatangani
  await admin('PUT', '/records/contracts/k1', { data: { id: 'k1', number: 'KTR-001', name: 'Renovasi gudang', customerId: 'c1', value: 120000000, taxable: true, retentionPct: 5, milestones: [] }, baseRev: 99 });
  p = await fetch(base + url3); assert.ok((await p.text()).includes('telah diubah'));
  // jenis tidak didukung, tautan tidak valid
  r = await admin('POST', '/esign', { coll: 'invoices', id: 'x', signerName: 'A' }); assert.equal(r.status, 400);
  p = await fetch(base + '/sign/tidak-ada-tautan-seperti-ini'); assert.equal(p.status, 404);
  r = await admin('GET', '/esign'); assert.ok(r.body.requests.length >= 4);
});
