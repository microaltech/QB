'use strict';
/* Uji persetujuan bertingkat, kontrol anggaran, file transfer massal, portal pemasok */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { makeContext } = require('../server/reportvm');

const ctx = makeContext();
const run = code => JSON.parse(JSON.stringify(vm.runInContext(code, ctx)) ?? 'null');
run(`DB = normalizeDB(buildDemoData()); ensureSysAccounts(DB); _ledger = null; API.user = { id: 'u-mgr', name: 'Manajer', role: 'standard' }; API.mode = 'remote'; 0`);

test('persetujuan bertingkat: tingkat sesuai nilai, berurutan, batal bila nilai berubah', () => {
  const r = run(`(() => {
    DB.company.approvalLevels = [{ name: 'Manajer', min: 5000000, types: ['bill', 'purchaseOrder'], approvers: ['u-mgr'] }, { name: 'Direktur', min: 50000000, types: ['bill'], approvers: ['u-dir'] }];
    const exp = DB.accounts.find(a => a.type === 'expense');
    const mk = rate => ({ id: uid(), number: 'B-' + rate, date: todayISO(), vendorId: DB.vendors[0].id, taxRate: 0, lines: [{ acct: exp.id, qty: 1, rate }] });
    const small = mk(1000000), mid = mk(10000000), big = mk(80000000);
    const s1 = apState('bill', small).status, s2 = apState('bill', mid), s3 = apState('bill', big);
    const myMid = apMyLevels('bill', mid).map(l => l.name), myBig = apMyLevels('bill', big).map(l => l.name);
    big.approvals = [{ level: 0, byId: 'u-mgr', by: 'Manajer', at: 'x', amount: 80000000 }];
    const s4 = apState('bill', big); const myBig2 = apMyLevels('bill', big).length;
    big.approvals.push({ level: 1, byId: 'u-dir', by: 'Direktur', at: 'y', amount: 80000000 });
    const s5 = apState('bill', big).status; apSummarize('bill', big); const sum5 = big.approval;
    big.lines[0].rate = 90000000; const s6 = apState('bill', big).status;
    const exp1 = apState('expense', mk(90000000)).status;
    const legacy = Object.assign(mk(10000000), { approval: { status: 'approved', by: 'lama' } });
    DB.bills.push(mid); const pend = billApproved(mid); const inList = pendingBillApprovals().some(b => b.id === mid.id); DB.bills.pop();
    return { s1, s2: s2.req.map(l => l.name), s3: s3.req.map(l => l.name), myMid, myBig, s4: s4.next.name, myBig2, s5, sum5, s6, exp1, legacy: apState('bill', legacy).status, pend, inList };
  })()`);
  assert.equal(r.s1, 'none');
  assert.deepEqual(r.s2, ['Manajer']); assert.deepEqual(r.s3, ['Manajer', 'Direktur']);
  assert.deepEqual(r.myMid, ['Manajer']); assert.deepEqual(r.myBig, ['Manajer'], 'manajer tidak bisa menyetujui tingkat direktur');
  assert.equal(r.s4, 'Direktur'); assert.equal(r.myBig2, 0);
  assert.equal(r.s5, 'approved'); assert.equal(r.sum5.status, 'approved'); assert.equal(r.sum5.by, 'Direktur');
  assert.equal(r.s6, 'pending', 'mengubah nilai membatalkan persetujuan');
  assert.equal(r.exp1, 'none', 'tingkat tidak berlaku untuk pengeluaran');
  assert.equal(r.legacy, 'approved');
  assert.equal(r.pend, false); assert.equal(r.inList, true);
  run(`DB.company.approvalLevels = []; API.mode = 'local'; 0`);
});

test('kontrol anggaran: realisasi + komitmen PO + dokumen baru vs anggaran s/d bulan', () => {
  const r = run(`(() => {
    const exp = DB.accounts.find(a => a.type === 'expense' && !a.sys);
    const fy = fiscalYearStart(todayISO()), mi = ymDiff(fy.slice(0, 7), todayISO().slice(0, 7));
    const act = balancesMap(fy, monthEnd(todayISO()))[exp.id] || 0;
    const per = Math.ceil((act + 1000000) / (mi + 1));
    DB.budgets.push({ id: 'bud1', name: 'Uji', fyStart: fy, amounts: { [exp.id]: Array(12).fill(per) } });
    const ytd = per * (mi + 1);
    const doc = r => ({ id: 'nb', date: todayISO(), vendorId: DB.vendors[0].id, taxRate: 0, lines: [{ acct: exp.id, qty: 1, rate: r }] });
    const ok = budgetIssues('bill', doc(Math.floor(ytd - act - 10))).length;
    DB.purchaseOrders.push({ id: 'po-b', number: 'PO-B', date: todayISO(), vendorId: DB.vendors[0].id, status: 'open', lines: [{ acct: exp.id, qty: 1, rate: 600000 }] });
    const withPO = budgetIssues('bill', doc(500000));
    DB.company.budgetMode = 'off'; const off = budgetIssues('bill', doc(1e9)).length; DB.company.budgetMode = 'warn';
    const rpt = buildReport('budget_control', { p: 'this_year' });
    DB.purchaseOrders.pop(); DB.budgets.pop();
    return { ok, withPO, off, rpt: rpt.csv };
  })()`);
  assert.equal(r.ok, 0);
  assert.equal(r.withPO.length, 1); assert.equal(r.withPO[0].committed, 600000); assert.ok(r.withPO[0].over > 0);
  assert.equal(r.off, 0);
  assert.match(r.rpt, /Komitmen PO/);
});

test('file transfer massal: BCA, Mandiri, CSV umum', () => {
  const r = run(`(() => {
    const rows = [{ v: { name: 'PT A, Tbk', bankAcct: '1234567890', bankHolder: 'PT A', bankCode: '014', email: 'a@a.id' }, amount: 1500000, ref: 'INV-9' }, { v: { name: 'CV B', bankAcct: '9876543210', bankCode: '008' }, amount: 250000.4, ref: 'BM1' }];
    return { bca: bankFile('bca', rows, { date: '2026-12-06', source: '111', ref: 'BM1' }), mdr: bankFile('mandiri', rows, { date: '2026-12-06', source: '1230009999', ref: 'BM1' }), gen: bankFile('generic', rows, { date: '2026-12-06', source: '', ref: 'BM1' }) };
  })()`);
  const bca = r.bca.split('\r\n'); assert.equal(bca.length, 3); assert.equal(bca[1], '1,1234567890,PT A,014,1500000,INV-9,BM1,a@a.id');
  const m = r.mdr.split('\r\n'); assert.equal(m[0], 'P,20261206,1230009999,2,1750000'); assert.match(m[2], /^9876543210,CV B,,,,IDR,250000,BM1,/);
  assert.match(r.gen, /^rekening_tujuan/); assert.ok(!r.gen.includes('PT A, Tbk'));
});

/* ---------- Server: penegakan persetujuan & portal pemasok ---------- */
let app, base;
before(async () => {
  const { createApp } = require('../server/server');
  app = createApp({ dbFile: ':memory:', timers: false });
  await new Promise(r => app.server.listen(0, r)); base = `http://127.0.0.1:${app.server.address().port}`;
});
after(() => { app.server.close(); app.server.closeAllConnections?.(); });
const client = () => {
  let cookie = '';
  return async (method, path, body) => { const r = await fetch(base + '/api' + path, { method, headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, body: body ? JSON.stringify(body) : undefined }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; return { status: r.status, body: await r.json() }; };
};

test('server: penyetuju hanya di tingkatnya & atas nama sendiri; portal pemasok unggah faktur', async () => {
  const a = client(), s = client(), t = client();
  await a('POST', '/auth/register', { companyName: 'PT Setuju', name: 'Admin', email: 'a@setuju.test', password: 'rahasia123' });
  const u1 = (await a('POST', '/users', { name: 'Mira', email: 'mira@setuju.test', role: 'standard', password: 'rahasia123' })).body.user;
  const u2 = (await a('POST', '/users', { name: 'Tono', email: 'tono@setuju.test', role: 'standard', password: 'rahasia123' })).body.user;
  await s('POST', '/auth/login', { email: 'mira@setuju.test', password: 'rahasia123' });
  await t('POST', '/auth/login', { email: 'tono@setuju.test', password: 'rahasia123' });
  const co = (await a('GET', '/me')).body.company;
  await a('PUT', '/company', { settings: { ...(co.settings || {}), name: 'PT Setuju', approvalLevels: [{ name: 'Manajer', min: 1000, types: ['bill'], approvers: [u1.id] }] } });
  const brief = await t('GET', '/users/brief');
  assert.equal(brief.status, 200); assert.ok(brief.body.users.every(u => !u.email));
  await a('PUT', '/records/vendors/v1', { data: { id: 'v1', name: 'CV Pemasok' }, baseRev: 0 });
  const bill = { id: 'b1', number: 'F-1', date: '2026-12-01', vendorId: 'v1', lines: [{ qty: 1, rate: 5000 }], approval: { status: 'pending' } };
  let r = await t('PUT', '/records/bills/b1', { data: bill, baseRev: 0 });
  assert.equal(r.status, 200); const rev = r.body.rev;
  const ap = id => ({ level: 0, name: 'Manajer', by: 'X', byId: id, at: '2026-12-02T01:00:00Z', amount: 5000 });
  r = await t('PUT', '/records/bills/b1', { data: { ...bill, approvals: [ap(u2.id)], approval: { status: 'approved' } }, baseRev: rev });
  assert.equal(r.status, 403, 'Tono bukan penyetuju tingkat Manajer');
  r = await t('PUT', '/records/bills/b1', { data: { ...bill, approvals: [ap(u1.id)], approval: { status: 'approved' } }, baseRev: rev });
  assert.equal(r.status, 403, 'tidak boleh atas nama orang lain');
  r = await t('PUT', '/records/bills/b1', { data: { ...bill, approval: { status: 'approved' } }, baseRev: rev });
  assert.equal(r.status, 403, 'status disetujui tanpa entri persetujuan');
  r = await s('PUT', '/records/bills/b1', { data: { ...bill, approvals: [ap(u1.id)], approval: { status: 'approved' } }, baseRev: rev });
  assert.equal(r.status, 200, JSON.stringify(r.body));

  // portal pemasok
  r = await a('POST', '/vportal', { vendorId: 'v1' });
  assert.match(r.body.url, /^\/vportal\//);
  const page = await fetch(base + r.body.url); const html = await page.text();
  assert.equal(page.status, 200); assert.match(html, /Portal pemasok untuk <b>CV Pemasok<\/b>/); assert.match(html, /F-1/); assert.match(html, /Lunas|Belum dibayar|persetujuan/);
  const fd = new FormData();
  fd.append('number', 'INV-77'); fd.append('date', '2026-12-05'); fd.append('amount', '1250000'); fd.append('note', 'Pengiriman Desember');
  fd.append('file', new Blob([Buffer.from('%PDF-1.4 uji')], { type: 'application/pdf' }), 'inv77.pdf');
  const up = await fetch(base + r.body.url + '/upload', { method: 'POST', body: fd, redirect: 'manual' });
  assert.equal(up.status, 303);
  const dup = await fetch(base + r.body.url + '/upload', { method: 'POST', body: fd, redirect: 'manual' });
  assert.equal(dup.status, 400); assert.match(await dup.text(), /sudah pernah dikirim/);
  const bad = new FormData(); bad.append('number', 'X'); bad.append('date', '2026-12-05'); bad.append('amount', '5'); bad.append('file', new Blob(['MZ'], { type: 'application/x-msdownload' }), 'a.exe');
  assert.equal((await fetch(base + r.body.url + '/upload', { method: 'POST', body: bad, redirect: 'manual' })).status, 400);
  const inbox = await s('GET', '/vendor-inbox');
  assert.equal(inbox.body.inbox.length, 1);
  const it = inbox.body.inbox[0];
  assert.equal(it.number, 'INV-77'); assert.equal(it.amount, 1250000); assert.equal(it.file.mime, 'application/pdf');
  const file = await fetch(base + '/api/files/' + it.file.id, { headers: { Cookie: '' } });
  assert.equal(file.status, 401, 'file butuh login');
  r = await s('PUT', '/vendor-inbox/' + it.id, { status: 'rejected', reason: 'Nominal salah' });
  assert.equal(r.body.item.status, 'rejected');
  assert.match(await (await fetch(base + (await a('POST', '/vportal', { vendorId: 'v1' })).body.url)).text(), /Nominal salah/);
  assert.equal((await fetch(base + '/vportal/tokenpalsu12345')).status, 404);
});
