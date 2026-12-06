'use strict';
/* Uji WhatsApp Cloud API dengan server Graph tiruan */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const got = [];
const graph = http.createServer((req, res) => {
  let b = ''; req.on('data', c => b += c); req.on('end', () => {
    got.push({ url: req.url, auth: req.headers.authorization, body: JSON.parse(b) });
    const fail = got.at(-1).body.to === '6281999999999';
    res.writeHead(fail ? 400 : 200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(fail ? { error: { message: 'Recipient not in allowed list' } } : { messages: [{ id: 'wamid.X1' }] }));
  });
});
let app, base;
before(async () => {
  await new Promise(r => graph.listen(0, r));
  process.env.WA_API_BASE = `http://127.0.0.1:${graph.address().port}/v21.0`;
  const { createApp } = require('../server/server');
  app = createApp({ dbFile: ':memory:', timers: false }); await new Promise(r => app.server.listen(0, r)); base = `http://127.0.0.1:${app.server.address().port}`;
});
after(() => { app.server.close(); app.server.closeAllConnections?.(); graph.close(); });
const client = () => {
  let cookie = '';
  return async (method, path, body) => { const r = await fetch(base + '/api' + path, { method, headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, body: body ? JSON.stringify(body) : undefined }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; return { status: r.status, body: await r.json() }; };
};

test('WhatsApp: pengaturan admin, token tidak dikembalikan, kirim teks & template, log', async () => {
  const a = client();
  await a('POST', '/auth/register', { companyName: 'PT WA', name: 'A', email: 'a@wa.test', password: 'rahasia123' });
  assert.equal((await a('GET', '/wa/status')).body.configured, false);
  assert.equal((await a('POST', '/wa/send', { to: '0812', text: 'x' })).status, 409);
  assert.equal((await a('PUT', '/wa/settings', { phoneNumberId: 'abc' })).status, 400);
  const s = await a('PUT', '/wa/settings', { phoneNumberId: '1234567890', token: 'RAHASIA-TOKEN' });
  assert.equal(s.body.configured, true); assert.equal(s.body.tokenSet, true); assert.equal(s.body.token, undefined);
  assert.ok(!JSON.stringify((await a('GET', '/wa/settings')).body).includes('RAHASIA'));
  // simpan ulang tanpa token mempertahankan token lama
  assert.equal((await a('PUT', '/wa/settings', { phoneNumberId: '1234567890' })).body.tokenSet, true);

  const r = await a('POST', '/wa/send', { to: '0812-3456-7890', text: 'Halo\nFaktur INV-1', coll: 'invoices', docId: 'i1' });
  assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.id, 'wamid.X1');
  const m = got.at(-1);
  assert.equal(m.url, '/v21.0/1234567890/messages');
  assert.equal(m.auth, 'Bearer RAHASIA-TOKEN');
  assert.deepEqual(m.body, { messaging_product: 'whatsapp', to: '6281234567890', type: 'text', text: { body: 'Halo\nFaktur INV-1', preview_url: true } });

  await a('PUT', '/wa/settings', { phoneNumberId: '1234567890', template: 'tagihan_pelanggan', lang: 'id' });
  await a('POST', '/wa/send', { to: '+6281234567890', text: 'Baris 1\nBaris 2' });
  assert.deepEqual(got.at(-1).body.template, { name: 'tagihan_pelanggan', language: { code: 'id' }, components: [{ type: 'body', parameters: [{ type: 'text', text: 'Baris 1 Baris 2' }] }] });

  const f = await a('POST', '/wa/send', { to: '081999999999', text: 'gagal' });
  assert.equal(f.status, 502); assert.match(f.body.error, /allowed list/);
  assert.equal((await a('POST', '/wa/send', { to: '12', text: 'x' })).status, 400);
});
