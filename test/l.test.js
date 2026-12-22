'use strict';
/* Uji batas kredit, termin & retensi, langganan + prorata, konsinyasi, penagihan bertahap (server) */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const net = require('node:net');
const http = require('node:http');
const { makeContext } = require('../server/reportvm');

const ctx = makeContext();
const run = code => JSON.parse(JSON.stringify(vm.runInContext(code, ctx)) ?? 'null');
run(`DB = normalizeDB(buildDemoData()); ensureSysAccounts(DB); _ledger = null; 0`);

test('batas kredit: piutang terbuka, cek dokumen baru, perilaku bayar', () => {
  const r = run(`(() => {
    const c = DB.customers.find(c => DB.invoices.some(i => i.customerId === c.id && invoiceBalance(i) > 0));
    const open = custOpenAR(c.id);
    c.creditLimit = open + 1000000;
    const doc = { customerId: c.id, taxRate: 0, discountPct: 0, lines: [{ qty: 1, rate: 2000000, taxable: false }] };
    const chk = creditCheck('invoice', doc);
    const small = creditCheck('invoice', Object.assign({}, doc, { lines: [{ qty: 1, rate: 500000 }] }));
    DB.company.creditMode = 'off'; const off = creditCheck('invoice', doc); DB.company.creditMode = 'warn';
    const noLim = creditCheck('invoice', Object.assign({}, doc, { customerId: DB.customers.find(x => x.id !== c.id).id }));
    return { open, chk, small, off, noLim, b: payBehaviour(c.id), banner: creditBanner(c.id) };
  })()`);
  assert.ok(r.open > 0);
  assert.equal(r.chk.over, 1000000); assert.equal(r.chk.after, r.open + 2000000);
  assert.ok(r.small.over < 0);
  assert.equal(r.off, null); assert.equal(r.noLim, null);
  assert.ok(r.b.payments >= 0 && 'avgLate' in r.b);
  assert.match(r.banner, /Batas kredit/);
});

test('kontrak: faktur termin dengan retensi → Piutang Retensi, lalu pelepasan', () => {
  const r = run(`(() => {
    const cust = DB.customers[0];
    const k = { id: 'k1', number: 'KTR-1', name: 'Gedung', customerId: cust.id, value: 100000000, taxable: true, retentionPct: 5, milestones: [{ name: 'DP', pct: 30 }, { name: 'Selesai', pct: 70 }], status: 'active' };
    DB.contracts.push(k);
    const lines = terminLines(k, 0, 30, 'DP');
    const inv = { id: 'kinv1', number: 'INV-K1', date: '2026-11-01', dueDate: '2026-12-01', customerId: cust.id, taxRate: 11, discountPct: 0, contractId: 'k1', lines };
    DB.invoices.push(inv); _ledger = null;
    const t = salesTotals(inv), ra = sysAcct('retention_ar').id;
    const st = contractStatus(k);
    const retBal = acctBalance(ra, null, '2026-12-31');
    DB.invoices.push({ id: 'kinv2', number: 'INV-K2', date: '2026-12-01', dueDate: '2026-12-31', customerId: cust.id, taxRate: 11, discountPct: 0, contractId: 'k1', retentionRelease: true, lines: [{ desc: 'Pelepasan', qty: 1, rate: st.retHeld, taxable: false, incAcct: ra }] });
    _ledger = null;
    const st2 = contractStatus(k);
    return { lines, total: t.total, tax: t.tax, st, retBal, st2, retBal2: acctBalance(ra, null, '2026-12-31') };
  })()`);
  assert.equal(r.lines.length, 2);
  assert.equal(r.lines[0].rate, 30000000); assert.equal(r.lines[1].rate, -1500000); assert.equal(r.lines[1].taxable, false);
  assert.equal(r.tax, 3300000, 'PPN atas nilai termin penuh');
  assert.equal(r.total, 30000000 + 3300000 - 1500000);
  assert.equal(r.st.billed, 30000000); assert.equal(r.st.billedPct, 30); assert.equal(r.st.retHeld, 1500000);
  assert.equal(r.retBal, 1500000, 'retensi menjadi piutang retensi');
  assert.equal(r.st2.retHeld, 0); assert.equal(r.retBal2, 0);
});

test('langganan: faktur per periode, akhir & perpanjangan, prorata ubah paket', () => {
  const r = run(`(() => {
    const cust = DB.customers[0];
    const s = { id: 's1', customerId: cust.id, itemId: '', desc: 'Paket Pro', qty: 1, price: 300000, interval: 'monthly', start: '2026-01-31', nextDate: '2026-01-31', anchorDay: 31, count: 0, status: 'active', endDate: '2026-03-31', autoRenew: false };
    const a = subscriptionOps(s, '2026-05-15', numberAllocator());
    const s2 = Object.assign({}, s, { autoRenew: true });
    const b = subscriptionOps(s2, '2026-05-15', numberAllocator());
    const mid = Object.assign({}, s, { nextDate: '2026-12-31' });
    return { aDates: a.created.map(d => d.date), aSub: a.ops.find(o => o.coll === 'subscriptions').data, bDates: b.created.map(d => d.date), bSub: b.ops.find(o => o.coll === 'subscriptions').data,
      line: a.created[0].lines[0], due: a.created[1].dueDate, terms: a.created[1].terms,
      start: subPeriodStart(mid), up: prorate(mid, '2026-12-16', 600000), down: prorate(mid, '2026-12-16', 150000) };
  })()`);
  assert.deepEqual(r.aDates, ['2026-01-31', '2026-02-28', '2026-03-31']);
  assert.equal(r.aSub.status, 'ended'); assert.equal(r.aSub.nextDate, '2026-04-30');
  assert.deepEqual(r.bDates, ['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30']);
  assert.equal(r.bSub.status, 'active'); assert.ok(r.bSub.endDate >= '2026-04-30');
  assert.match(r.line.desc, /Paket Pro · periode/); assert.equal(r.line.rate, 300000);
  assert.equal(r.start, '2026-11-30');
  assert.equal(r.up.total, 31); assert.equal(r.up.left, 15); assert.equal(r.up.diff, Math.round(300000 * 15 / 31 * 100) / 100);
  assert.ok(r.down.diff < 0);
});

test('konsinyasi: stok di gudang mitra & penjualan terlapor', () => {
  const r = run(`(() => {
    const it = DB.items.find(i => i.type === 'inventory' && qtyOnHand(i) >= 5), cust = DB.customers[1];
    if (!DB.warehouses.length) DB.warehouses.push({ id: 'main', name: 'Gudang utama', isDefault: true });
    DB.warehouses.push({ id: 'wk', name: 'Konsinyasi Toko', consigneeId: cust.id, consignPct: 20, active: true });
    DB.stockTransfers.push({ id: 'tk', number: 'TS-K', date: todayISO(), fromWh: defaultWh(), toWh: 'wk', lines: [{ itemId: it.id, qty: 5 }] });
    DB.invoices.push({ id: 'kinv3', number: 'INV-K3', date: todayISO(), customerId: cust.id, taxRate: 0, discountPct: 20, warehouseId: 'wk', lines: [{ itemId: it.id, qty: 2, rate: 100 }] });
    _stock = null;
    return { wh: consignWh().map(w => w.id), q: qtyOnHand(it, 'wk'), sold: consignSales('wk')[it.id], page: pageConsignment().includes('Konsinyasi Toko') };
  })()`);
  assert.deepEqual(r.wh, ['wk']); assert.equal(r.q, 3); assert.equal(r.sold, 2); assert.ok(r.page);
});

test('laporan batch L berjalan', () => {
  for (const k of ['credit', 'contracts', 'subscriptions', 'consignment']) {
    const out = run(`(() => { const r = buildReport('${k}', { p: 'this_year' }); return { html: r.html.length, csv: r.csv.length }; })()`);
    assert.ok(out.html > 50, k);
  }
});

/* ---------- Penagihan bertahap di server ---------- */
let app, base, smtp, graph;
const mails = [], was = [];
before(async () => {
  graph = http.createServer((req, res) => { let b = ''; req.on('data', c => b += c); req.on('end', () => { was.push(JSON.parse(b)); res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{"messages":[{"id":"wamid.D"}]}'); }); });
  await new Promise(r => graph.listen(0, r));
  process.env.WA_API_BASE = `http://127.0.0.1:${graph.address().port}/v21.0`;
  smtp = net.createServer(sock => {
    let buf = '', inData = false;
    sock.write('220 fake\r\n');
    sock.on('data', d => {
      buf += d.toString();
      for (;;) {
        if (inData) { const e = buf.indexOf('\r\n.\r\n'); if (e < 0) return; mails.push(buf.slice(0, e)); buf = buf.slice(e + 5); inData = false; sock.write('250 ok\r\n'); continue; }
        const i = buf.indexOf('\r\n'); if (i < 0) return; const line = buf.slice(0, i); buf = buf.slice(i + 2);
        if (/^EHLO/i.test(line)) sock.write('250-fake\r\n250-AUTH PLAIN LOGIN\r\n250 OK\r\n');
        else if (/^AUTH/i.test(line)) sock.write('235 ok\r\n');
        else if (/^DATA/i.test(line)) { inData = true; sock.write('354 go\r\n'); }
        else if (/^QUIT/i.test(line)) { sock.write('221 bye\r\n'); sock.end(); }
        else sock.write('250 ok\r\n');
      }
    });
    sock.on('error', () => {});
  });
  await new Promise(r => smtp.listen(0, '127.0.0.1', r));
  const { createApp } = require('../server/server');
  app = createApp({ dbFile: ':memory:', timers: false });
  await new Promise(r => app.server.listen(0, r)); base = `http://127.0.0.1:${app.server.address().port}`;
});
after(() => { app.server.close(); app.server.closeAllConnections?.(); smtp.close(); graph.close(); });
const client = () => {
  let cookie = '';
  return async (method, path, body) => { const r = await fetch(base + '/api' + path, { method, headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, body: body ? JSON.stringify(body) : undefined }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; return { status: r.status, body: await r.json() }; };
};

test('dunning: pengaturan admin, tahap sekali per saluran, lewati yang dinonaktifkan', async () => {
  const a = client();
  await a('POST', '/auth/register', { companyName: 'PT Tagih', name: 'A', email: 'a@tagih.test', password: 'rahasia123' });
  const def = await a('GET', '/dunning');
  assert.equal(def.body.config.enabled, false); assert.equal(def.body.config.steps.length, 4);
  assert.equal((await a('PUT', '/dunning', { enabled: true, steps: [{ days: 1, email: true, text: 'a' }, { days: 1, email: true, text: 'b' }] })).status, 400);
  const put = await a('PUT', '/dunning', { enabled: true, steps: [{ days: 7, email: true, wa: true, text: 'Yth. {pelanggan}, {nomor} {jumlah} telat {hari} hari {perusahaan}' }, { days: -3, email: true, wa: false, text: 'Segera jatuh tempo {nomor}' }] });
  assert.deepEqual(put.body.config.steps.map(s => s.days), [-3, 7]);
  await a('PUT', '/email/settings', { host: '127.0.0.1', port: smtp.address().port, secure: 'none', user: 'u', pass: 'p', fromEmail: 'tagih@tagih.test' });
  await a('PUT', '/wa/settings', { phoneNumberId: '1234567890', token: 'T' });
  await a('PUT', '/records/customers/c1', { data: { id: 'c1', name: 'CV Satu', email: 'satu@c.test', phone: '0812-1111-2222' }, baseRev: 0 });
  await a('PUT', '/records/customers/c2', { data: { id: 'c2', name: 'CV Dua', email: 'dua@c.test', dunningOff: true }, baseRev: 0 });
  await a('PUT', '/records/invoices/i1', { data: { id: 'i1', number: 'INV-1', date: '2026-01-01', dueDate: '2026-01-31', customerId: 'c1', taxRate: 0, lines: [{ desc: 'x', qty: 1, rate: 1000000 }] }, baseRev: 0 });
  await a('PUT', '/records/invoices/i2', { data: { id: 'i2', number: 'INV-2', date: '2026-01-01', dueDate: '2026-01-31', customerId: 'c2', taxRate: 0, lines: [{ desc: 'x', qty: 1, rate: 1000000 }] }, baseRev: 0 });
  await a('PUT', '/records/invoices/i3', { data: { id: 'i3', number: 'INV-3', date: '2026-01-01', dueDate: '2026-02-10', customerId: 'c1', taxRate: 0, lines: [{ desc: 'x', qty: 1, rate: 500000 }] }, baseRev: 0 });

  let r = await app.runDunning(null, '2026-02-08');   // i1: +8 hari → tahap 7; i3: −2 → tahap −3
  assert.deepEqual(r, { sent: 3, failed: 0, skipped: 0 });
  assert.equal(mails.length, 2); assert.equal(was.length, 1);
  assert.match(was[0].text.body, /Yth\. CV Satu, INV-1 Rp\s?1\.000\.000 telat 8 hari PT Tagih/);
  assert.equal(was[0].to, '6281211112222');
  r = await app.runDunning(null, '2026-02-09');
  assert.equal(r.sent, 0, 'tahap yang sama tidak dikirim ulang');
  r = await app.runDunning(null, '2026-03-30');      // 58 hari lewat tahap terakhir → tidak dikirim lagi
  assert.equal(r.sent, 0);
  const log = await a('GET', '/dunning/log');
  assert.equal(log.body.log.length, 3); assert.ok(log.body.log.every(l => l.tag.startsWith('dun:') && l.doc_id !== 'i2'));

  // dinonaktifkan → putaran terjadwal melewati perusahaan; jalankan manual tetap bisa
  await a('PUT', '/dunning', { enabled: false, steps: put.body.config.steps });
  await a('PUT', '/records/invoices/i4', { data: { id: 'i4', number: 'INV-4', date: '2026-01-01', dueDate: '2026-02-01', customerId: 'c1', taxRate: 0, lines: [{ desc: 'x', qty: 1, rate: 1 }] }, baseRev: 0 });
  assert.equal((await app.runDunning(null, '2026-02-09')).sent, 0);
  const man = await a('POST', '/dunning/run');
  assert.equal(man.status, 200);
});
