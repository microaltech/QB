'use strict';
/* Uji Batch X: aturan otomatisasi (server), pembersihan jejak data pribadi (UU PDP), sampling audit */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { createApp } = require('../server/server');
const AUT = require('../server/automate');
const { makeContext } = require('../server/reportvm');

let server, base;
before(async () => {
  ({ server } = createApp({ dbFile: ':memory:', timers: false }));
  await new Promise(r => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());
let cookie = '';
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
const wait = ms => new Promise(r => setTimeout(r, ms));
const rec = async (coll, id) => { const d = (await api('GET', '/data')).body; return (d.collections || d)[coll].find(x => x.id === id); };

test('kondisi: total dokumen, operator, edge', () => {
  const inv = { lines: [{ qty: 2, rate: 1000, taxable: true }], taxRate: 11, discountPct: 10 };
  assert.equal(AUT.docTotal('invoices', inv), 1998);
  const rule = { conds: [{ field: '$total', op: '>', value: '1500' }, { field: 'memo', op: 'empty' }] };
  assert.equal(AUT.matches(rule, 'invoices', inv, null, '2026-01-01'), true);
  assert.equal(AUT.matches(rule, 'invoices', { ...inv, memo: 'x' }, null, '2026-01-01'), false);
  assert.equal(AUT.matches({ ...rule, match: 'any' }, 'invoices', { ...inv, memo: 'x' }, null, '2026-01-01'), true);
  assert.equal(AUT.testCond({ field: '$overdueDays', op: '>=', value: '30' }, 'invoices', { dueDate: '2026-01-01' }, null, '2026-02-15'), true);
  assert.equal(AUT.testCond({ field: 'status', op: 'changed' }, 'bills', { status: 'b' }, { status: 'a' }, '2026-01-01'), true);
});

test('aturan saat simpan: tandai & ubah kolom, tidak terpicu ulang, log', async () => {
  let r = await api('POST', '/auth/register', { companyName: 'PT Otomasi', name: 'Rina', email: 'rina@otomasi.test', password: 'rahasia123' });
  assert.equal(r.status, 200);
  await put('customers', { id: 'c1', name: 'PT Pelanggan' });
  await put('automations', { id: 'r1', name: 'Faktur besar', active: true, trigger: { coll: 'invoices', on: 'any' }, match: 'all', conds: [{ field: '$total', op: '>', value: '10000000' }],
    actions: [{ type: 'flag', text: 'Faktur {number} {party} {total} perlu reviu' }, { type: 'setField', field: 'reviewNeeded', value: 'true' }, { type: 'webhook', url: 'http://tidak-aman.test' }] });
  await put('invoices', { id: 'i1', number: 'INV-1', date: '2026-11-01', dueDate: '2026-11-15', customerId: 'c1', taxRate: 11, lines: [{ desc: 'A', qty: 1, rate: 5000000, taxable: true }] });
  await wait(150);
  assert.equal((await rec('invoices', 'i1')).autoFlags, undefined, 'di bawah ambang');
  const big = await put('invoices', { id: 'i2', number: 'INV-2', date: '2026-11-02', dueDate: '2026-11-20', customerId: 'c1', taxRate: 11, lines: [{ desc: 'B', qty: 1, rate: 12000000, taxable: true }] });
  await wait(300);
  const i2 = await rec('invoices', 'i2');
  assert.equal(i2.reviewNeeded, true);
  assert.equal(i2.autoFlags.length, 1); assert.match(i2.autoFlags[0].text, /INV-2 PT Pelanggan Rp 13\.320\.000/);
  r = await api('GET', '/automations/log');
  assert.equal(r.body.log.length, 1); assert.equal(r.body.log[0].status, 'error'); assert.match(r.body.log[0].detail, /ditandai.*reviewNeeded = true.*webhook: gagal \(URL webhook harus https\)/);
  // ubah memo saja → kondisi sudah terpenuhi sebelumnya → tidak dijalankan lagi
  const d = (await api('GET', '/data')).body; const cur = (d.collections || d).invoices.find(x => x.id === 'i2');
  revs.invoicesi2 = 999999; await put('invoices', { ...cur, memo: 'ubah' }); await wait(200);
  assert.equal((await api('GET', '/automations/log')).body.log.length, 1);
  // uji kondisi
  r = await api('POST', '/automations/test', { rule: { trigger: { coll: 'invoices' }, conds: [{ field: '$total', op: '>', value: '1000' }] } });
  assert.equal(r.body.count, 2);
  // aturan nonaktif tidak berjalan
  await put('automations', { id: 'r1', name: 'Faktur besar', active: false, trigger: { coll: 'invoices', on: 'any' }, conds: [], actions: [{ type: 'flag', text: 'x' }] });
  await put('invoices', { id: 'i3', number: 'INV-3', date: '2026-11-03', customerId: 'c1', lines: [{ desc: 'C', qty: 1, rate: 99000000 }] }); await wait(150);
  assert.equal((await rec('invoices', 'i3')).autoFlags, undefined);
  void big;
});

test('aturan harian: lewat jatuh tempo & sisa belum dibayar, sekali per dokumen', async () => {
  await put('automations', { id: 'r2', name: 'Telat 10 hari', active: true, trigger: { coll: 'invoices', on: 'daily' }, conds: [{ field: '$overdueDays', op: '>=', value: '10' }, { field: '$balance', op: '>', value: '0' }], actions: [{ type: 'flag', text: 'Telat: {number}' }] });
  await put('payments', { id: 'p1', number: 'PAY-1', customerId: 'c1', date: '2026-11-10', depositAcct: 'a1000', amount: 5550000, applied: [{ docId: 'i1', amount: 5550000 }] });
  let r = await api('POST', '/automations/run-daily', {});
  assert.equal(r.body.fired, 1, 'hanya INV-2 (INV-1 lunas, INV-3 tanpa jatuh tempo)');
  assert.match((await rec('invoices', 'i2')).autoFlags.at(-1).text, /Telat: INV-2/);
  assert.equal((await rec('invoices', 'i1')).autoFlags, undefined);
  r = await api('POST', '/automations/run-daily', {}); assert.equal(r.body.fired, 0, 'tidak berulang');
});

test('UU PDP: hapus jejak riwayat setelah anonimisasi', async () => {
  await put('customers', { id: 'c9', name: 'Budi Pribadi', email: 'budi@pribadi.test', phone: '0812' });
  await put('customers', { id: 'c9', name: 'Budi Pribadi', email: 'budi@pribadi.test', phone: '08123' });
  let r = await api('GET', '/pdp/traces?coll=customers&id=c9&email=budi@pribadi.test');
  assert.equal(r.body.history, 2);
  r = await api('POST', '/pdp/purge', { coll: 'customers', id: 'c9' }); assert.equal(r.status, 400, 'harus dianonimkan dulu');
  await put('customers', { id: 'c9', name: 'Subjek dihapus #C9', email: '', phone: '', pdpErased: { at: '2026-12-01' } });
  r = await api('POST', '/pdp/purge', { coll: 'customers', id: 'c9', email: 'budi@pribadi.test' });
  assert.equal(r.status, 200); assert.equal(r.body.history, 2);
  r = await api('GET', '/pdp/traces?coll=customers&id=c9');
  assert.equal(r.body.history, 1);
  r = await api('GET', '/history/customers/c9');
  const txt = JSON.stringify(r.body);
  assert.ok(!txt.includes('Budi Pribadi'), 'nama lama tidak tersisa di riwayat');
  r = await api('POST', '/pdp/purge', { coll: 'invoices', id: 'i1' }); assert.equal(r.status, 400);
});

test('sampling audit: acak dapat diulang, MUS & item kunci', () => {
  const ctx = makeContext();
  const run = code => JSON.parse(JSON.stringify(vm.runInContext(code, ctx)));
  run(`DB = normalizeDB(buildDemoData()); ensureSysAccounts(DB); _ledger = null; 0`);
  const r = run(`(() => {
    const y = +todayISO().slice(0, 4), pop = auPopulation('invoices', y);
    const a = auDrawSample(pop, 'random', 10, 42).map(x => x.id), b = auDrawSample(pop, 'random', 10, 42).map(x => x.id), c = auDrawSample(pop, 'random', 10, 7).map(x => x.id);
    const big = Math.max(...pop.map(x => x.amount)), k = auDrawSample(pop, 'mus', 5, 1, big);
    const top = auDrawSample(pop, 'top', 3, 1).map(x => x.amount), sorted = pop.map(x => x.amount).sort((p, q) => q - p).slice(0, 3);
    const lead = auditLead(y), tbOk = lead.every(l => Math.abs(l.open + (['asset'].includes(ATYPE[l.a.type].cls) ? l.dr - l.cr : l.cr - l.dr) - l.close) < 0.02 || l.a.sys === 'retained');
    return { n: pop.length, a, b, same: JSON.stringify(a) === JSON.stringify(b), diff: JSON.stringify(a) !== JSON.stringify(c), uniq: new Set(a).size, k: k.length, kFirst: k[0].key && k[0].amount === big, top: JSON.stringify(top) === JSON.stringify(sorted), lead: lead.length, tbOk };
  })()`);
  assert.ok(r.n > 10); assert.ok(r.same); assert.ok(r.diff); assert.equal(r.uniq, 10);
  assert.ok(r.k >= 5 && r.k <= 6, 'item kunci + 5 sampel MUS'); assert.ok(r.kFirst); assert.ok(r.top);
  assert.ok(r.lead > 5); assert.ok(r.tbOk, 'saldo awal + mutasi = saldo akhir');
});
