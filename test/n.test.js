'use strict';
/* Uji absensi, lembur, potongan absen, cuti, THR, impor mesin absen, portal karyawan */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { makeContext } = require('../server/reportvm');

const ctx = makeContext();
const run = code => JSON.parse(JSON.stringify(vm.runInContext(code, ctx)) ?? 'null');
run(`DB = normalizeDB(buildDemoData()); ensureSysAccounts(DB); _ledger = null; 0`);

test('lembur Kepmenaker 102/2004: hari kerja & hari libur', () => {
  const r = run(`[otMultiplier(1, 'workday'), otMultiplier(3, 'workday'), otMultiplier(8, 'holiday'), otMultiplier(9, 'holiday'), otMultiplier(11, 'holiday'), Math.round(otHourly({ base: 5190000, allowance: 0 }))]`);
  assert.deepEqual(r, [1.5, 5.5, 16, 19, 27, 30000]);
});

test('THR: masa kerja ≥ 12 bulan, proporsional, < 1 bulan', () => {
  const r = run(`(() => { const e = j => ({ joinDate: j, base: 6000000, allowance: 1200000 }); return [thrFor(e('2024-01-10'), '2026-03-20'), thrFor(e('2025-09-15'), '2026-03-20'), thrFor(e('2026-03-01'), '2026-03-20'), thrFor(e('2025-03-21'), '2026-03-20')]; })()`);
  assert.deepEqual(r[0], { months: 26, amount: 7200000 });
  assert.deepEqual(r[1], { months: 6, amount: 3600000 });
  assert.equal(r[2].amount, 0);
  assert.deepEqual(r[3], { months: 11, amount: 6600000 });
});

test('rekap absensi: hadir, alpa → potongan, cuti disetujui, lembur', () => {
  const r = run(`(() => {
    DB.company.hr = { annualLeave: 12, workDays: [1, 2, 3, 4, 5], holidays: ['2026-03-18'], deductAbsent: true };
    const e = { id: 'eA', name: 'Ani', joinDate: '2020-01-01', base: 5190000, allowance: 0, active: true };
    DB.employees.push(e);
    const add = (date, status, extra = {}) => DB.attendance.push(Object.assign({ id: attId('eA', date), employeeId: 'eA', date, status }, extra));
    add('2026-03-02', 'present', { otHours: 2, otKind: 'workday' });
    add('2026-03-03', 'absent');
    add('2026-03-07', 'present', { otHours: 8 }); // Sabtu → tarif libur
    DB.leaves.push({ id: 'lv1', employeeId: 'eA', type: 'annual', from: '2026-03-09', to: '2026-03-11', days: 3, status: 'approved' });
    DB.leaves.push({ id: 'lv2', employeeId: 'eA', type: 'unpaid', from: '2026-03-12', to: '2026-03-12', days: 1, status: 'approved' });
    DB.leaves.push({ id: 'lv3', employeeId: 'eA', type: 'annual', from: '2026-03-16', to: '2026-03-16', days: 1, status: 'pending' });
    return { s: attSummary(e, '2026-03-01', '2026-03-31'), wd: workDaysIn('2026-03-01', '2026-03-31'), used: leaveUsedDays('eA', '2026'), day: dayStatus('eA', '2026-03-10').status, pend: dayStatus('eA', '2026-03-16') };
  })()`);
  assert.equal(r.wd, 21, '22 hari kerja − 1 libur');
  assert.equal(r.s.present, 2); assert.equal(r.s.absent, 1); assert.equal(r.s.leave, 4); assert.equal(r.s.unpaid, 1);
  assert.equal(r.s.otHours, 10);
  assert.equal(r.s.otPay, Math.round((3.5 + 16) * 30000));
  assert.equal(r.s.deduct, Math.round(5190000 / 21 * 2));
  assert.equal(r.used, 3); assert.equal(r.day, 'leave'); assert.equal(r.pend, null);
});

test('impor mesin absen: NIP/nama, format tanggal, beberapa ketukan', () => {
  const r = run(`(() => {
    DB.employees.find(e => e.id === 'eA').employeeNo = 'K-01';
    const p = parseAttendanceCSV('NIP,Tanggal,Jam Masuk,Jam Pulang\\nK-01,02/04/2026,07:58,17:05\\nAni,2026-04-03,08.10,\\nZZ,2026-04-03,08:00,17:00\\nK-01,xx,08:00,');
    return { n: p.recs.length, first: { d: p.recs[0].date, i: p.recs[0].in, o: p.recs[0].out }, second: { d: p.recs[1].date, i: p.recs[1].in }, errs: p.errors.length };
  })()`);
  assert.equal(r.n, 2); assert.deepEqual(r.first, { d: '2026-04-02', i: '07:58', o: '17:05' }); assert.deepEqual(r.second, { d: '2026-04-03', i: '08:10' }); assert.equal(r.errs, 2);
});

test('laporan SDM berjalan', () => {
  for (const k of ['attendance', 'leave_balance', 'thr']) assert.ok(run(`buildReport('${k}', { p: 'this_year' }).html.length`) > 50, k);
});

/* ---------- Portal karyawan ---------- */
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
const form = o => new URLSearchParams(o).toString();

test('portal karyawan: PIN, absen, cuti, klaim dengan bukti, kasbon, slip gaji', async () => {
  const a = client();
  await a('POST', '/auth/register', { companyName: 'PT Karya', name: 'HR', email: 'hr@karya.test', password: 'rahasia123' });
  await a('PUT', '/records/employees/e1', { data: { id: 'e1', name: 'Budi', base: 5000000, allowance: 500000, joinDate: '2024-01-01', active: true }, baseRev: 0 });
  await a('PUT', '/records/employees/e2', { data: { id: 'e2', name: 'Citra', base: 6000000, active: true }, baseRev: 0 });
  await a('PUT', '/records/accounts/x1', { data: { id: 'x1', code: '6-1', name: 'Transportasi', type: 'expense' }, baseRev: 0 });
  await a('PUT', '/records/payruns/r1', { data: { id: 'r1', number: 'PR-1', period: '2026-11', date: '2026-11-25', lines: [{ employeeId: 'e1', name: 'Budi', base: 5000000, allowance: 500000, gross: 5500000, employee: 110000, pph21: 50000, other: 0, net: 5340000 }, { employeeId: 'e2', name: 'Citra', base: 6000000, gross: 6000000, net: 5900000 }] }, baseRev: 0 });
  assert.equal((await a('POST', '/eportal', { employeeId: 'e1', pin: '12ab' })).status, 400);
  const link = await a('POST', '/eportal', { employeeId: 'e1', pin: '246810' });
  assert.equal(link.status, 200); assert.equal(link.body.pinSet, true);
  const url = base + link.body.url;

  let r = await fetch(url); let html = await r.text();
  assert.match(html, /Masukkan PIN/); assert.doesNotMatch(html, /5\.340\.000/);
  r = await fetch(url + '/login', { method: 'POST', body: form({ pin: '000000' }), headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, redirect: 'manual' });
  assert.equal(r.status, 401);
  r = await fetch(url + '/login', { method: 'POST', body: form({ pin: '246810' }), headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, redirect: 'manual' });
  assert.equal(r.status, 303);
  const ck = r.headers.get('set-cookie').split(';')[0];
  assert.match(r.headers.get('set-cookie'), /HttpOnly; SameSite=Strict/);
  const H = { Cookie: ck, 'Content-Type': 'application/x-www-form-urlencoded' };
  const post = (p, body) => fetch(url + p, { method: 'POST', body: form(body), headers: H, redirect: 'manual' });

  html = await (await fetch(url, { headers: { Cookie: ck } })).text();
  assert.match(html, /Absen masuk/); assert.match(html, /Sisa cuti tahunan/);
  assert.equal((await post('/clock', { kind: 'in' })).status, 303);
  assert.equal((await post('/clock', { kind: 'out' })).status, 303);
  const att = (await a('GET', '/data')).body.collections.attendance;
  assert.equal(att.length, 1); assert.ok(att[0].in && att[0].out); assert.equal(att[0].employeeId, 'e1');

  // slip: hanya milik sendiri
  html = await (await fetch(url + '?tab=slip', { headers: { Cookie: ck } })).text();
  assert.match(html, /November 2026/); assert.match(html, /5\.340\.000/); assert.doesNotMatch(html, /5\.900\.000/);
  html = await (await fetch(url + '/slip/r1', { headers: { Cookie: ck } })).text();
  assert.match(html, /SLIP GAJI/); assert.match(html, /Budi/); assert.doesNotMatch(html, /Citra/);

  // cuti
  r = await post('/leave', { type: 'annual', from: '2026-12-14', to: '2026-12-18', reason: 'Liburan' });
  assert.equal(r.status, 303);
  r = await post('/leave', { type: 'annual', from: '2026-12-16', to: '2026-12-16', reason: 'x' });
  assert.equal(r.status, 400, 'tumpang tindih');
  r = await post('/leave', { type: 'annual', from: '2026-12-21', to: '2027-01-08', reason: 'x' });
  assert.equal(r.status, 400, 'melebihi sisa cuti');
  const lv = (await a('GET', '/data')).body.collections.leaves;
  assert.equal(lv.length, 1); assert.equal(lv[0].days, 5); assert.equal(lv[0].status, 'pending');

  // klaim dengan bukti
  const fd = new FormData(); fd.append('date', '2026-12-01'); fd.append('acct', 'x1'); fd.append('amount', '75000'); fd.append('desc', 'Ojek ke klien');
  fd.append('file', new Blob([Buffer.from([0xff, 0xd8, 0xff])], { type: 'image/jpeg' }), 'struk.jpg');
  r = await fetch(url + '/claim', { method: 'POST', body: fd, headers: { Cookie: ck }, redirect: 'manual' });
  assert.equal(r.status, 303);
  const cl = (await a('GET', '/data')).body.collections.expenseClaims;
  assert.equal(cl.length, 1); assert.equal(cl[0].status, 'submitted'); assert.equal(cl[0].lines[0].amount, 75000); assert.equal(cl[0].attachments[0].mime, 'image/jpeg');

  // kasbon
  assert.equal((await post('/loan', { amount: '1000000', installment: '250000', memo: 'Sekolah anak' })).status, 303);
  const lr = await a('GET', '/loan-requests');
  assert.equal(lr.body.requests.length, 1); assert.equal(lr.body.requests[0].installment, 250000);

  // keluar → kembali ke PIN
  await post('/logout', {});
  html = await (await fetch(url, { headers: { Cookie: ck } })).text();
  assert.match(html, /Masukkan PIN/);
  // token karyawan lain tidak bisa dipakai dengan sesi ini
  const link2 = await a('POST', '/eportal', { employeeId: 'e2', pin: '135790' });
  html = await (await fetch(base + link2.body.url, { headers: { Cookie: ck } })).text();
  assert.match(html, /Masukkan PIN/);
  // PIN salah berulang → terkunci
  for (let i = 0; i < 6; i++) await fetch(base + link2.body.url + '/login', { method: 'POST', body: form({ pin: '111111' }), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
  r = await fetch(base + link2.body.url + '/login', { method: 'POST', body: form({ pin: '135790' }), headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, redirect: 'manual' });
  assert.equal(r.status, 429);
});
