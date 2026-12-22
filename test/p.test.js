'use strict';
/* Uji laporan kustom, deteksi anomali, ringkasan bulanan pemilik, saran kategori AI */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const net = require('node:net');
const { makeContext, runReport } = require('../server/reportvm');
const AI = require('../server/ai');

const ctx = makeContext();
const run = code => JSON.parse(JSON.stringify(vm.runInContext(code, ctx)) ?? 'null');
const fresh = () => run(`DB = normalizeDB(buildDemoData()); ensureSysAccounts(DB); _ledger = null; 0`);

test('laporan kustom: pivot buku besar sama dengan laba rugi; sumber baris & rincian', () => {
  fresh();
  const r = run(`(() => {
    const range = periodRange('this_year'), pl = plSummary(range.from, range.to);
    const exp = crCompute(crClean({ source: 'ledger', rows: 'acctType', measure: 'amount', acctTypes: ['cogs', 'expense', 'oe'] }), range);
    const inc = crCompute(crClean({ source: 'ledger', rows: 'account', cols: 'month', acctTypes: ['income', 'oi'] }), range);
    const sales = crCompute(crClean({ source: 'sales', rows: 'party', measure: 'amount', limit: 2 }), range);
    const det = crCompute(crClean({ source: 'ledger', rows: 'none', acctTypes: ['bank'], minAmount: 1000000 }), range);
    const inR = d => d.date >= range.from && d.date <= range.to, gross = d => sum(d.lines, l => num(l.qty) * num(l.rate)) * fx(d);
    const sub = sum([...DB.invoices, ...DB.salesReceipts].filter(inR), gross) - sum(DB.creditMemos.filter(inR), gross), disc = 0;
    return { exp: exp.total, plExp: pl.cogs + pl.expense + pl.oe, inc: inc.total, plInc: pl.income + pl.oi, incCols: inc.cols.length, monthSum: Object.values(inc.totals).reduce((s, v) => s + v, 0),
      salesRows: sales.rows.map(x => x.label), salesOther: sales.rows[2]?.other, salesTotal: sales.total, sub, disc,
      detMin: Math.min(...det.rows.map(x => Math.abs(x.amount))), detCount: det.count };
  })()`);
  assert.equal(Math.round(r.exp), Math.round(r.plExp));
  assert.equal(Math.round(r.inc), Math.round(r.plInc));
  assert.ok(r.incCols >= 1);
  assert.equal(Math.round(r.monthSum), Math.round(r.inc), 'kolom bulan menjumlah ke total');
  assert.equal(r.salesRows.length, 3); assert.equal(r.salesRows[2], 'Lainnya'); assert.equal(r.salesOther, true);
  assert.equal(Math.round(r.salesTotal), Math.round(r.sub + r.disc), 'baris penjualan = qty × harga (sebelum diskon & pajak)');
  assert.ok(r.detCount > 0 && r.detMin >= 1000000, 'filter nilai minimum');
});

test('laporan kustom terdaftar di katalog & dapat dijalankan server (laporan terjadwal)', () => {
  const data = run(`(() => { DB = normalizeDB(buildDemoData()); ensureSysAccounts(DB); DB.company.customReports = [crClean({ id: 'k1', name: 'Beban per pemasok <b>', source: 'purchases', rows: 'party', cols: 'quarter' })]; return DB; })()`);
  const r = runReport(data, 'cr_k1', { p: 'this_year' });
  assert.equal(r.title, 'Beban per pemasok b', 'tanda < > dibuang dari nama');
  assert.match(r.csv, /^Pelanggan \/ pemasok,\d{4}-K\d/);
  assert.match(r.html, /TOTAL/);
  const cat = run(`(() => { syncCustomReports(); return CR_GROUP.items.map(x => x[0]); })()`);
  assert.deepEqual(cat, ['cr_k1']);
  run(`(() => { DB.company.customReports = []; syncCustomReports(); return 0; })()`);
  assert.equal(run(`REPORT_META.cr_k1 === undefined && CR_GROUP.items.length === 0`), true, 'laporan dihapus hilang dari katalog');
});

test('deteksi anomali: ganda, nomor terlewat, tanggal masa depan, di bawah HPP, lonjakan; dapat diabaikan', () => {
  fresh();
  const r = run(`(() => {
    const T = todayISO(), v = DB.vendors[0], c = DB.customers[0];
    const ex = DB.accounts.find(a => a.type === 'expense' && !a.sys);
    DB.bills.push({ id: 'b1', number: 'TG-9001', vendorId: v.id, date: addDays(T, -5), taxRate: 0, lines: [{ acct: ex.id, qty: 1, rate: 7777000 }] });
    DB.bills.push({ id: 'b2', number: 'TG-9002', vendorId: v.id, date: addDays(T, -2), taxRate: 0, lines: [{ acct: ex.id, qty: 1, rate: 7777000 }] });
    const inv = DB.invoices[0];
    DB.invoices.push({ ...inv, id: 'f1', number: 'ZZ-0001', date: addDays(T, -20), lines: inv.lines }, { ...inv, id: 'f2', number: 'ZZ-0002', date: addDays(T, -19) }, { ...inv, id: 'f3', number: 'ZZ-0003', date: addDays(T, -18) },
      { ...inv, id: 'f4', number: 'ZZ-0004', date: addDays(T, -17) }, { ...inv, id: 'f7', number: 'ZZ-0007', date: addDays(T, -10) });
    DB.invoices.push({ ...inv, id: 'fut', number: 'ZZ-0008', date: addDays(T, 90) });
    const it = DB.items.find(i => i.type === 'inventory' && num(i.cost) > 0);
    DB.salesReceipts.push({ id: 'sr1', number: 'KW-777', customerId: c.id, date: addDays(T, -3), depositAcct: DB.accounts.find(a => a.type === 'bank').id, taxRate: 0, lines: [{ itemId: it.id, qty: 1, rate: num(it.cost) / 2 }] });
    // lonjakan beban: 6 bulan sebelumnya ± 1 jt/bulan, bulan lalu 10 jt
    const sp = DB.accounts.find(a => a.type === 'expense' && a.id !== ex.id && !a.sys && !DB.expenses.some(e => e.lines.some(l => l.acct === a.id)) && !DB.bills.some(e => e.lines.some(l => l.acct === a.id)));
    const bank = DB.accounts.find(a => a.type === 'bank');
    const lm = addMonths(T.slice(0, 8) + '01', -1);
    for (let i = 1; i <= 6; i++) DB.expenses.push({ id: 'sp' + i, number: 'SP' + i, date: addMonths(lm, -i).slice(0, 8) + '10', payAcct: bank.id, payeeType: '', payeeId: '', lines: [{ acct: sp.id, qty: 1, rate: 1000000 }] });
    DB.expenses.push({ id: 'spx', number: 'SPX', date: lm.slice(0, 8) + '12', payAcct: bank.id, payeeType: '', payeeId: '', lines: [{ acct: sp.id, qty: 1, rate: 10000000 }] });
    _ledger = null;
    const L = detectAnomalies({ days: 90 });
    const kinds = k => L.filter(a => a.kind === k);
    const dup = kinds('dup_bill').find(a => a.id === 'b2');
    DB.company.anomalyDismissed = { [dup.key]: { at: T } };
    const after = detectAnomalies({ days: 90 }), all = detectAnomalies({ days: 90, all: true });
    return { dup: !!dup, dupSev: dup.sev, gap: kinds('gap').map(a => a.detail), fut: kinds('future').some(a => a.id === 'fut'), below: kinds('below_cost').some(a => a.id === 'sr1'),
      spike: kinds('spike').some(a => a.acct === sp.id), hidden: !after.some(a => a.key === dup.key), stillAll: all.find(a => a.key === dup.key)?.dismissed, sorted: L[0].sev };
  })()`);
  assert.ok(r.dup); assert.equal(r.dupSev, 'high');
  assert.ok(r.gap.some(d => /ZZ-0005, ZZ-0006/.test(d)), JSON.stringify(r.gap));
  assert.ok(r.fut); assert.ok(r.below); assert.ok(r.spike, 'lonjakan beban terdeteksi');
  assert.ok(r.hidden); assert.equal(r.stillAll, true); assert.equal(r.sorted, 'high');
  const rep = run(`buildReport('anomalies', { p: 'last12' }).csv`);
  assert.match(rep, /^Tingkat,Temuan,Rincian/);
});

test('ringkasan pemilik: angka sesuai laba rugi & kas, teks WhatsApp dan HTML', () => {
  fresh();
  const r = run(`(() => {
    const m = addMonths(todayISO(), -1).slice(0, 7), s = m + '-01', e = monthEnd(s), pl = plSummary(s, e);
    const o = ownerSummary(m), p = ownerSummaryPack(m, 'Catatan uji.');
    const banks = DB.accounts.filter(a => a.type === 'bank' && a.active !== false);
    return { net: o.cur.net, plNet: pl.net, inc: o.cur.income, plInc: pl.income + pl.oi, cash: o.cash.end, bank: sum(banks, a => acctBalance(a.id, null, e)), label: o.label,
      text: p.text, html: p.html, subject: p.subject, top: o.topCustomers.length, hl: o.highlights.length };
  })()`);
  assert.equal(Math.round(r.net), Math.round(r.plNet));
  assert.equal(Math.round(r.inc), Math.round(r.plInc));
  assert.equal(Math.round(r.cash), Math.round(r.bank));
  assert.match(r.text, /^\*Ringkasan /); assert.match(r.text, /Catatan uji\./); assert.match(r.text, /Laba bersih: \*/);
  assert.match(r.html, /<table/); assert.match(r.subject, new RegExp(r.label));
  assert.ok(r.top > 0 && r.hl > 0);
});

/* ---------- Server ---------- */
const calls = []; let script = [];
AI.setClient({ beta: { messages: { create: async p => { calls.push(JSON.parse(JSON.stringify(p))); const next = script.shift(); if (!next) throw new Error('skrip habis'); return next; } } } });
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
const decode = raw => raw + raw.split(/\r\n\r\n/).map(part => { try { return Buffer.from(part.replace(/\r\n/g, ''), 'base64').toString('utf8'); } catch (_) { return ''; } }).join('\n');

test('saran kategori AI: skema JSON, contoh dari riwayat, nama dipetakan ke id', async () => {
  const a = client();
  await a('POST', '/auth/register', { companyName: 'PT Kategori', name: 'K', email: 'k@kat.test', password: 'rahasia123' });
  const put = async (coll, data) => { const r = await a('PUT', `/records/${coll}/${data.id}`, { data, baseRev: 0 }); assert.equal(r.status, 200, JSON.stringify(r.body)); };
  const bank = { id: 'a-bank', name: 'Bank BCA', type: 'bank', active: true }, sewa = { id: 'a-listrik', name: 'Beban Listrik', type: 'expense', active: true };
  await put('accounts', bank); await put('accounts', sewa); await put('accounts', { id: 'a-ar', name: 'Piutang Usaha', type: 'ar', active: true });
  await put('vendors', { id: 'v1', name: 'PLN Persero', active: true });
  await put('bankLines', { id: 'h1', acct: bank.id, date: '2026-10-05', desc: 'TRF PLN TAGIHAN OKT', amount: -1500000, status: 'added', category: sewa.id, payee: 'vendor:v1', txnKey: 'expense:x' });
  await put('bankLines', { id: 'l1', acct: bank.id, date: '2026-11-05', desc: 'TRF PLN TAGIHAN NOV', amount: -1600000, status: 'review' });
  await put('bankLines', { id: 'l2', acct: bank.id, date: '2026-11-06', desc: 'BIAYA ADM', amount: -15000, status: 'review' });
  script.push({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ results: [
    { id: 'l1', account: sewa.name.toUpperCase(), payee: 'PLN Persero', confidence: 0.92, reason: 'Pola sama dengan bulan lalu' },
    { id: 'l2', account: 'Akun Fiktif', payee: '', confidence: 0.4, reason: 'tidak yakin' },
    { id: 'zz', account: sewa.name, payee: '', confidence: 1, reason: 'id asing' },
  ] }) }] });
  const r = await a('POST', '/ai/categorize', { lineIds: ['l1', 'l2', 'h1'] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const call = calls.at(-1);
  assert.equal(call.output_config.format.type, 'json_schema');
  assert.equal(call.output_config.effort, 'low');
  const prompt = call.messages[0].content;
  assert.match(prompt, /TRF PLN TAGIHAN OKT/, 'contoh riwayat dikirim'); assert.match(prompt, /id=l1/); assert.ok(!/id=h1/.test(prompt), 'baris yang sudah dikategorikan tidak dikirim');
  assert.ok(!prompt.includes(`- ${bank.name} |`), 'akun bank sumber tidak ditawarkan');
  assert.ok(!prompt.includes('Piutang Usaha |'), 'akun piutang tidak ditawarkan');
  assert.deepEqual(r.body.results.map(x => [x.id, x.acct, x.payee]), [['l1', sewa.id, 'vendor:v1'], ['l2', '', '']]);
  const none = await a('POST', '/ai/categorize', { lineIds: ['h1'] });
  assert.deepEqual(none.body.results, [], 'tanpa baris → tanpa panggilan AI');
});

test('ringkasan bulanan: kirim sekarang (email + narasi AI), otomatis sekali per bulan', async () => {
  const a = client();
  await a('POST', '/auth/register', { companyName: 'PT Ringkas', name: 'R', email: 'r@ringkas.test', password: 'rahasia123' });
  await a('PUT', '/email/settings', { host: '127.0.0.1', port: smtp.address().port, secure: 'none', user: 'u', pass: 'p', fromEmail: 'r@ringkas.test' });
  assert.equal((await a('POST', '/owner-summary/send', { month: '2026-13' })).status, 400);
  await a('PUT', '/company', { settings: { name: 'PT Ringkas', ownerSummary: { enabled: true, day: 2, emails: ['pemilik@ringkas.test'], admins: true, wa: [], ai: true } } });
  script.push({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'Bulan ini usaha masih sepi, belum ada pendapatan.' }] });
  const n0 = mails.length;
  const r = await a('POST', '/owner-summary/send', { month: '2026-11' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.email, 2);
  const m = decode(mails.slice(n0).join('\n'));
  assert.match(m, /Ringkasan November 2026/); assert.match(m, /pemilik@ringkas\.test/); assert.match(m, /belum ada pendapatan/);
  assert.equal(calls.at(-1).output_config.effort, 'low');
  // otomatis: sebelum tanggal kirim → tidak; setelahnya sekali saja
  const n1 = mails.length;
  await app.runOwnerSummaries(new Date('2026-12-01T03:00:00Z'));
  assert.equal(mails.length, n1, 'belum tanggal 2');
  await a('PUT', '/company', { settings: { name: 'PT Ringkas', ownerSummary: { enabled: true, day: 2, emails: [], admins: true, wa: [], ai: false } } });
  const o = await app.runOwnerSummaries(new Date('2026-12-02T03:00:00Z'));
  assert.ok(o.sent >= 1);
  const n2 = mails.length; assert.ok(n2 > n1);
  await app.runOwnerSummaries(new Date('2026-12-02T05:00:00Z'));
  assert.equal(mails.length, n2, 'tidak dikirim dua kali untuk bulan yang sama');
});
