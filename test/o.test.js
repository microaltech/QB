'use strict';
/* Uji revaluasi kurs, kalender pajak, antar-perusahaan otomatis, migrasi data */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const net = require('node:net');
const { makeContext } = require('../server/reportvm');

const ctx = makeContext();
const run = code => JSON.parse(JSON.stringify(vm.runInContext(code, ctx)) ?? 'null');
const fresh = () => run(`DB = normalizeDB(buildDemoData()); ensureSysAccounts(DB); _ledger = null; 0`);

test('revaluasi kurs: sisa valas per tanggal, jurnal seimbang, pembalik hari berikutnya', () => {
  fresh();
  const r = run(`(() => {
    DB.invoices = DB.invoices.filter(d => !d.currency || d.currency === HOME_CUR);
    DB.bills = DB.bills.filter(d => !d.currency || d.currency === HOME_CUR);
    const c = DB.customers[0], v = DB.vendors[0];
    DB.invoices.push({ id: 'fxi', number: 'INV-FX', customerId: c.id, date: '2026-10-05', dueDate: '2026-11-05', currency: 'USD', fxRate: 16000, taxRate: 0, discountPct: 0, lines: [{ desc: 'Ekspor', qty: 1, rate: 1000 }] });
    DB.payments.push({ id: 'fxp', number: 'PAY-FX', customerId: c.id, date: '2026-10-20', depositAcct: DB.accounts.find(a => a.type === 'bank').id, currency: 'USD', fxRate: 16100, applied: [{ docId: 'fxi', amount: 400 }] });
    DB.bills.push({ id: 'fxb', number: 'B-FX', vendorId: v.id, date: '2026-10-07', currency: 'USD', fxRate: 16050, taxRate: 0, lines: [{ acct: DB.accounts.find(a => a.type === 'expense').id, qty: 1, rate: 200 }] });
    _ledger = null;
    const exp = fxExposure('2026-10-31', { USD: 16500 });
    const before = fxExposure('2026-10-10', { USD: 16500 }).find(x => x.doc.id === 'fxi').bal;
    const j = fxRevalJournals('2026-10-31', { USD: 16500 });
    DB.journals.push(...j.journals); _ledger = null;
    const FX = sysAcct('fx').id;
    return { exp: exp.map(x => [x.doc.id, x.bal, x.gain]), before, net: j.net, dates: j.journals.map(x => x.date),
      bal: j.journals.map(x => Math.round((sum(x.lines, l => l.debit) - sum(x.lines, l => l.credit)) * 100)),
      fxAt: acctBalance(FX, '2026-10-31', '2026-10-31'), fxAfter: acctBalance(FX, '2026-10-31', '2026-11-01'), rev: j.journals[1].fxRevalRev };
  })()`);
  assert.deepEqual(r.exp, [['fxi', 600, 300000], ['fxb', 200, -90000]]);
  assert.equal(r.before, 1000, 'pembayaran setelah tanggal tidak mengurangi sisa');
  assert.equal(r.net, 210000);
  assert.deepEqual(r.dates, ['2026-10-31', '2026-11-01']);
  assert.deepEqual(r.bal, [0, 0]);
  assert.equal(r.fxAt, 210000, 'laba kurs belum terealisasi pada tanggal neraca');
  assert.equal(r.fxAfter, 0, 'dibalik pada hari berikutnya');
  assert.equal(r.rev, '2026-10-31');
});

test('kalender pajak: tenggat bergeser dari akhir pekan/libur, jumlah dari buku besar', () => {
  fresh();
  const r = run(`(() => {
    DB.company.taxRate = 11; DB.company.hr = { holidays: ['2026-12-15'] };
    const L = taxDeadlines('2026-12-01', '2026-12-31');
    const get = k => L.find(t => t.key === k);
    return { sun: taxShift('2026-12-20'), pph21: get('pph21:setor:2026-11')?.date, lapor: get('pph21:lapor:2026-11')?.date, ppn: get('ppn:setor:2026-11'),
      bpjs: get('bpjs:setor:2026-11')?.date, ppnAmt: Math.round(taxMovement('tax', '2026-11', true) + taxMovement('vat_in', '2026-11', true)) };
  })()`);
  assert.equal(r.sun, '2026-12-21');
  assert.equal(r.pph21, '2026-12-16', 'tgl 15 libur → 16');
  assert.equal(r.lapor, '2026-12-21', 'tgl 20 Minggu → Senin');
  assert.equal(r.ppn.date, '2026-12-31');
  assert.equal(Math.round(r.ppn.amount), r.ppnAmt);
  assert.equal(r.bpjs, '2026-12-10');
  const due = run(`(() => { DB.company.taxDone = { 'pph21:setor:2026-11': { at: '2026-12-10' } }; return taxRemindersDue('2026-12-13').map(t => t.key); })()`);
  assert.ok(due.includes('pph23:setor:2026-11@3') || due.includes('pph42:setor:2026-11@3'));
  assert.ok(!due.some(k => k.startsWith('pph21:setor')), 'yang sudah ditandai tidak diingatkan');
});

test('migrasi: tipe akun Accurate/Jurnal/QuickBooks, tanggal & angka per sumber', () => {
  const r = run(`(() => {
    const t = ['Kas & Bank', 'Akun Piutang', 'Accounts receivable (A/R)', 'Aktiva Lancar Lainnya', 'Akumulasi Penyusutan', 'Depresiasi & Amortisasi', 'Fixed Assets', 'Hutang Usaha', 'Accounts payable (A/P)', 'Credit Card', 'Kewajiban Lancar Lainnya', 'Long Term Liabilities', 'Modal', 'Pendapatan', 'Beban Pokok Penjualan', 'Cost of Goods Sold', 'Beban Penyusutan', 'Expenses', 'Pendapatan Lain-lain', 'Other Expense', 'Persediaan', '???'].map(mapAcctType);
    IMPORT_SRC = 'qbo'; const q = [normDate('03/04/2026'), impNum('1,234.50'), impNum('(2,000.00)')];
    IMPORT_SRC = 'accurate'; const a = [normDate('03/04/2026'), impNum('1.234,50'), normDate('5 Des 2026'), normDate(46000)];
    return { t, q, a };
  })()`);
  assert.deepEqual(r.t, ['bank', 'ar', 'ar', 'oca', 'fa', 'fa', 'fa', 'ap', 'ap', 'cc', 'ocl', 'ltl', 'equity', 'income', 'cogs', 'cogs', 'expense', 'expense', 'oi', 'oe', 'inventory', null]);
  assert.deepEqual(r.q, ['2026-03-04', 1234.5, -2000]);
  assert.deepEqual(r.a.slice(0, 3), ['2026-04-03', 1234.5, '2026-12-05']);
  assert.match(r.a[3], /^2025-12-/);
});

test('konsolidasi: dokumen antar-perusahaan dieliminasi otomatis', () => {
  const r = run(`(() => {
    const base = buildDemoData();
    const mk = (id, name, coll) => ({ id, name, settings: { name }, collections: Object.assign(Object.fromEntries(ALL_COLLECTIONS.map(k => [k, []])), { accounts: structuredClone(base.accounts) }, coll) });
    const inc = base.accounts.find(a => a.type === 'income').id, exp = base.accounts.find(a => a.type === 'expense').id;
    const A = mk('cA', 'Induk', { customers: [{ id: 'k1', name: 'Anak', intercoCompanyId: 'cB' }, { id: 'k2', name: 'Luar' }], invoices: [
      { id: 'i1', number: 'I1', customerId: 'k1', date: '2026-06-01', taxRate: 0, lines: [{ qty: 1, rate: 1000000, incAcct: inc }] },
      { id: 'i2', number: 'I2', customerId: 'k2', date: '2026-06-01', taxRate: 0, lines: [{ qty: 1, rate: 500000, incAcct: inc }] }] });
    const B = mk('cB', 'Anak', { vendors: [{ id: 'v1', name: 'Induk', intercoCompanyId: 'cA' }], bills: [{ id: 'b1', number: 'I1', vendorId: 'v1', date: '2026-06-01', taxRate: 0, lines: [{ acct: exp, qty: 1, rate: 1000000 }] }] });
    const res = consolidate([A, B], '2026-01-01', '2026-12-31');
    const ic = intercoBalances([A, B], '2026-12-31');
    return { net: res.netTotal, check: res.check, incRows: res.pl.income.map(x => [x.name, x.total]), ic };
  })()`);
  assert.equal(r.net, 500000, 'hanya penjualan ke pihak luar');
  assert.equal(r.check, 0);
  assert.ok(r.incRows.some(([n, t]) => /antar-perusahaan/.test(n) && t === 0));
  assert.deepEqual(r.ic.map(x => [x.from, x.to, x.side, x.amount]), [['cA', 'cB', 'ar', 1000000], ['cB', 'cA', 'ap', 1000000]]);
});

/* ---------- Server: pencerminan antar-perusahaan & pengingat pajak ---------- */
let app, base, smtp;
const mails = [];
before(async () => {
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
after(() => { app.server.close(); app.server.closeAllConnections?.(); smtp.close(); });
const client = () => {
  let cookie = '';
  return async (method, path, body) => { const r = await fetch(base + '/api' + path, { method, headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, body: body ? JSON.stringify(body) : undefined }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; return { status: r.status, body: await r.json() }; };
};
const tick = () => new Promise(r => setTimeout(r, 30));

test('antar-perusahaan: faktur → tagihan, pembayaran → penerimaan, ubah & hapus', async () => {
  const a = client(), b = client(), x = client();
  await a('POST', '/auth/register', { companyName: 'PT Induk', name: 'A', email: 'a@induk.test', password: 'rahasia123' });
  await b('POST', '/auth/register', { companyName: 'PT Anak', name: 'B', email: 'b@anak.test', password: 'rahasia123' });
  await x('POST', '/auth/register', { companyName: 'PT Lain', name: 'X', email: 'x@lain.test', password: 'rahasia123' });
  const code = (await a('POST', '/group/invite')).body.code;
  assert.equal((await b('POST', '/group/join', { code })).status, 200);
  const peersB = (await b('GET', '/group/peers')).body.peers, peersA = (await a('GET', '/group/peers')).body.peers;
  assert.deepEqual(peersB.map(p => p.name), ['PT Induk']); assert.deepEqual(peersA.map(p => p.name), ['PT Anak']);
  assert.deepEqual((await x('GET', '/group/peers')).body.peers, []);
  const cidB = peersA[0].id, cidA = peersB[0].id;
  const revs = new Map();
  const save = async (c, key, coll, data) => { const r = await c('PUT', `/records/${coll}/${data.id}`, { data, baseRev: revs.get(key + coll + data.id) || 0 }); assert.equal(r.status, 200, JSON.stringify(r.body)); revs.set(key + coll + data.id, r.body.rev); return r.body; };
  await save(a, 'a', 'accounts', { id: 'ab', code: '1-1', name: 'Bank Induk', type: 'bank' });
  await save(a, 'a', 'items', { id: 'it1', name: 'Kursi', sku: 'KRS', type: 'inventory', price: 100000 });
  await save(b, 'b', 'accounts', { id: 'bx', code: '6-1', name: 'Beban Umum', type: 'expense' });
  await save(b, 'b', 'accounts', { id: 'bb', code: '1-1', name: 'Bank Anak', type: 'bank' });
  await save(b, 'b', 'items', { id: 'bit', name: 'Kursi kantor', sku: 'KRS', type: 'inventory' });
  await save(a, 'a', 'customers', { id: 'c1', name: 'PT Anak', intercoCompanyId: cidB });
  await save(a, 'a', 'customers', { id: 'c2', name: 'PT Lain', intercoCompanyId: 'bukan-grup' });
  const inv = { id: 'i1', number: 'INV-001', customerId: 'c1', date: '2026-11-03', dueDate: '2026-12-03', terms: 30, taxRate: 11, discountPct: 10, lines: [{ itemId: 'it1', desc: 'Kursi', qty: 2, rate: 100000, taxable: true }, { desc: 'Jasa pasang', qty: 1, rate: 50000, taxable: true }] };
  await save(a, 'a', 'invoices', inv); await tick();
  await save(a, 'a', 'invoices', { id: 'i2', number: 'INV-002', customerId: 'c2', date: '2026-11-03', taxRate: 0, lines: [{ desc: 'x', qty: 1, rate: 1 }] }); await tick();
  let dB = (await b('GET', '/data')).body.collections;
  assert.equal(dB.vendors.length, 1); assert.equal(dB.vendors[0].intercoCompanyId, cidA); assert.equal(dB.vendors[0].name, 'PT Induk');
  assert.equal(dB.bills.length, 1, 'hanya pelanggan dalam grup yang dicerminkan');
  const bill = dB.bills[0];
  assert.equal(bill.id, 'ic-i1'); assert.equal(bill.number, 'INV-001'); assert.equal(bill.taxRate, 11); assert.equal(bill.dueDate, '2026-12-03');
  assert.deepEqual(bill.lines.map(l => [l.itemId || l.acct, l.qty, l.rate]), [['bit', 2, 90000], ['bx', 1, 45000]]);
  assert.deepEqual(bill.intercoSrc, { cid: cidA, coll: 'invoices', id: 'i1' });

  // ubah faktur → tagihan ikut berubah
  await save(a, 'a', 'invoices', { ...inv, lines: [{ ...inv.lines[0], qty: 3 }, inv.lines[1]] }); await tick();
  dB = (await b('GET', '/data')).body.collections;
  assert.equal(dB.bills[0].lines[0].qty, 3); assert.equal(dB.vendors.length, 1);

  // anak membayar → penerimaan di induk
  await save(b, 'b', 'billPayments', { id: 'bp1', number: 'BP-1', vendorId: dB.vendors[0].id, date: '2026-11-20', payAcct: 'bb', applied: [{ docId: 'ic-i1', amount: 200000 }] }); await tick();
  let dA = (await a('GET', '/data')).body.collections;
  const pay = dA.payments.find(p => p.id === 'ic-bp1');
  assert.ok(pay); assert.equal(pay.customerId, 'c1'); assert.equal(pay.depositAcct, 'ab'); assert.deepEqual(pay.applied, [{ docId: 'i1', amount: 200000, pph: 0 }]); assert.equal(pay.amount, 200000);

  // faktur yang tagihannya sudah dibayar: tidak diperbarui, tercatat di log
  await save(a, 'a', 'invoices', { ...inv, memo: 'ubah lagi' }); await tick();
  dB = (await b('GET', '/data')).body.collections;
  assert.equal(dB.bills[0].lines[0].qty, 3);
  const logA = (await a('GET', '/interco/log')).body.log;
  assert.match(logA[0].msg, /sudah dibayar/); assert.equal(logA[0].ok, false);

  // hapus pembayaran di anak → penerimaan di induk ikut terhapus; lalu hapus faktur → tagihan terhapus
  let r = await b('DELETE', `/records/billPayments/bp1?baseRev=${revs.get('bbillPaymentsbp1')}`); assert.equal(r.status, 200); await tick();
  dA = (await a('GET', '/data')).body.collections;
  assert.ok(!dA.payments.some(p => p.id === 'ic-bp1'));
  r = await a('DELETE', `/records/invoices/i1?baseRev=${revs.get('ainvoicesi1')}`); assert.equal(r.status, 200, JSON.stringify(r.body)); await tick();
  dB = (await b('GET', '/data')).body.collections;
  assert.equal(dB.bills.length, 0);

  // pencerminan dapat dimatikan oleh perusahaan penerima
  const setB = (await b('GET', '/company')).body.company?.settings || {};
  await b('PUT', '/company', { settings: { ...setB, name: 'PT Anak', interco: { off: true } } });
  await save(a, 'a', 'invoices', { ...inv, id: 'i3', number: 'INV-003' }); await tick();
  assert.equal((await b('GET', '/data')).body.collections.bills.length, 0);
});

test('pengingat pajak: email ke admin 3 hari sebelum tenggat, sekali saja', async () => {
  const a = client();
  await a('POST', '/auth/register', { companyName: 'PT Pajak', name: 'P', email: 'p@pajak.test', password: 'rahasia123' });
  await a('PUT', '/email/settings', { host: '127.0.0.1', port: smtp.address().port, secure: 'none', user: 'u', pass: 'p', fromEmail: 'p@pajak.test' });
  await a('PUT', '/company', { settings: { name: 'PT Pajak', taxRate: 11, taxRemind: true } });
  const n0 = mails.length;
  const at = new Date('2026-12-28T03:00:00Z'); // 28 Des WIB → PPN masa Nov jatuh tempo 31 Des
  const r1 = await app.runTaxReminders(at);
  assert.ok(r1.sent >= 1);
  const raw = mails.slice(n0).join('\n');
  const m = raw + raw.split(/\r\n\r\n/).map(part => { try { return Buffer.from(part.replace(/\r\n/g, ''), 'base64').toString('utf8'); } catch (_) { return ''; } }).join('\n');
  assert.match(m, /PPN/); assert.match(m, /p@pajak\.test/);
  const n1 = mails.length;
  await app.runTaxReminders(at);
  assert.equal(mails.length, n1, 'tidak dikirim dua kali');
  await a('PUT', '/company', { settings: { name: 'PT Pajak', taxRate: 11, taxRemind: false } });
  assert.equal((await app.runTaxReminders(new Date('2026-12-30T03:00:00Z'))).sent, 0, 'nonaktif');
});
