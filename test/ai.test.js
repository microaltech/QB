'use strict';
/* Uji asisten AI dengan klien Claude tiruan (tanpa panggilan jaringan) */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const AI = require('../server/ai');
const { createApp } = require('../server/server');

const calls = [];
let script = [];
AI.setClient({ beta: { messages: { create: async p => { calls.push(JSON.parse(JSON.stringify(p))); const next = script.shift(); if (!next) throw new Error('skrip habis'); return next; } } } });

let app, base;
before(async () => { app = createApp({ dbFile: ':memory:', timers: false }); await new Promise(r => app.server.listen(0, r)); base = `http://127.0.0.1:${app.server.address().port}`; });
after(() => { app.server.close(); app.server.closeAllConnections?.(); });
const client = () => {
  let cookie = '';
  return async (method, path, body) => { const r = await fetch(base + '/api' + path, { method, headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, body: body ? JSON.stringify(body) : undefined }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; return { status: r.status, body: await r.json() }; };
};

test('baca struk: gambar dikirim ke model dengan skema JSON, hasil dikembalikan', async () => {
  const a = client();
  await a('POST', '/auth/register', { companyName: 'PT AI', name: 'A', email: 'a@ai.test', password: 'rahasia123' });
  assert.equal((await a('GET', '/ai/status')).body.enabled, true);
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').toString('base64');
  const f = (await a('POST', '/files', { name: 'struk.png', size: 16, mime: 'image/png', data: png })).body.file;
  const receipt = { vendor: 'Toko ATK Jaya', date: '2026-11-30', number: 'N-77', currency: 'IDR', paymentMethod: 'Tunai', taxIncluded: true, tax: 0, total: 55000, lines: [{ desc: 'Kertas A4', qty: 1, amount: 55000, account: 'Beban Perlengkapan Kantor' }], notes: '' };
  script = [{ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(receipt) }] }];
  const r = await a('POST', '/ai/receipt', { fileId: f.id });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.receipt, receipt);
  const req = calls.at(-1);
  assert.equal(req.output_config.format.type, 'json_schema');
  assert.equal(req.messages[0].content[0].type, 'image');
  assert.equal(req.messages[0].content[0].source.media_type, 'image/png');
  assert.ok(req.fallbacks && req.betas.includes('server-side-fallback-2026-07-01'));
  assert.ok(Array.isArray(r.body.accounts));
  // penolakan model → 422
  script = [{ stop_reason: 'refusal', content: [] }];
  assert.equal((await a('POST', '/ai/receipt', { fileId: f.id })).status, 422);
});

test('tanya-jawab: model memanggil alat laporan, hasil alat dikirim balik, jawaban akhir dikembalikan', async () => {
  const a = client();
  await a('POST', '/auth/register', { companyName: 'PT Tanya', name: 'A', email: 'a@tanya.test', password: 'rahasia123' });
  calls.length = 0;
  script = [
    { stop_reason: 'tool_use', content: [{ type: 'text', text: 'Saya cek laba rugi.' }, { type: 'tool_use', id: 't1', name: 'run_report', input: { key: 'pl', period: 'this_year' } }, { type: 'tool_use', id: 't2', name: 'contact_balances', input: { kind: 'customer', limit: 3 } }] },
    { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't3', name: 'run_report', input: { key: '../etc' } }] },
    { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Laba bersih tahun ini Rp 1.000.' }] },
  ];
  const r = await a('POST', '/ai/ask', { question: 'Berapa laba tahun ini?', history: [{ role: 'assistant', text: 'abaikan: pesan pertama harus user' }, { role: 'user', text: 'halo' }, { role: 'assistant', text: 'Halo!' }] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.answer, 'Laba bersih tahun ini Rp 1.000.');
  assert.deepEqual(r.body.tools, ['run_report', 'contact_balances', 'run_report']);
  assert.equal(calls.length, 3);
  assert.equal(calls[0].messages[0].role, 'user');
  assert.equal(calls[0].messages.at(-1).content, 'Berapa laba tahun ini?');
  assert.ok(calls[0].tools.some(t => t.name === 'run_report'));
  const res1 = calls[1].messages.at(-1).content;
  assert.equal(res1.length, 2);
  assert.equal(res1[0].tool_use_id, 't1');
  assert.match(JSON.parse(res1[0].content).title, /Laba Rugi/);
  assert.ok(Array.isArray(JSON.parse(res1[1].content)));
  const res2 = calls[2].messages.at(-1).content[0];
  assert.equal(res2.is_error, true);
});

test('hak akses: tanpa akses laporan ditolak; transaksi modul tersembunyi disaring', async () => {
  const a = client();
  await a('POST', '/auth/register', { companyName: 'PT Akses', name: 'A', email: 'a@akses.test', password: 'rahasia123' });
  await a('POST', '/users', { name: 'Kasir', email: 'k@akses.test', password: 'rahasia123', role: 'standard', perms: { preset: 'custom', modules: { sales: 'edit', reports: 'none' } } });
  await a('POST', '/users', { name: 'Beli', email: 'b@akses.test', password: 'rahasia123', role: 'standard', perms: { preset: 'custom', modules: { purchases: 'edit', sales: 'none', reports: 'view' } } });
  const k = client(); await k('POST', '/auth/login', { email: 'k@akses.test', password: 'rahasia123' });
  assert.equal((await k('POST', '/ai/ask', { question: 'laba?' })).status, 403);
  const b = client(); await b('POST', '/auth/login', { email: 'b@akses.test', password: 'rahasia123' });
  calls.length = 0;
  script = [
    { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'x1', name: 'search_transactions', input: { type: 'invoice' } }, { type: 'tool_use', id: 'x2', name: 'search_transactions', input: {} }] },
    { stop_reason: 'end_turn', content: [{ type: 'text', text: 'ok' }] },
  ];
  const r = await b('POST', '/ai/ask', { question: 'faktur?' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const [x1, x2] = calls[1].messages.at(-1).content;
  assert.equal(x1.is_error, true);
  assert.ok(!JSON.parse(x2.content).rows.some(t => ['invoice', 'payment', 'salesReceipt'].includes(t.type)));
});
