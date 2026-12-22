'use strict';
/* Uji PPh Final UMKM, amortisasi, checklist tutup buku, nota retur & faktur pajak masukan */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { makeContext, runReport } = require('../server/reportvm');

const ctx = makeContext();
const run = code => JSON.parse(JSON.stringify(vm.runInContext(code, ctx)) ?? 'null');
const fresh = () => run(`DB = normalizeDB(buildDemoData()); ensureSysAccounts(DB); _ledger = null; 0`);

test('PPh Final UMKM: batas Rp 500 juta untuk orang pribadi, tarif 0,5%, masuk kalender pajak', () => {
  fresh();
  const r = run(`(() => {
    const y = +todayISO().slice(0, 4);
    DB.company.umkm = { enabled: true, kind: 'op', since: String(y - 1) };
    const op = umkmYear(y);
    DB.company.umkm.kind = 'pt';
    const pt = umkmYear(y);
    const last = addMonths(todayISO(), -1).slice(0, 7);
    const cal = taxDeadlines(addMonths(todayISO(), -1), monthEnd(todayISO())).filter(t => t.kind === 'pph_umkm' && t.period === last);
    DB.company.umkm.since = String(y - 3);
    return { op, pt, cal, last, ptLast: umkmTax(last), exp: umkmExpiry() };
  })()`);
  const tot = r.op.at(-1).cum;
  assert.ok(tot > 500000000, 'data demo melebihi Rp 500 juta');
  assert.equal(Math.round(r.op.reduce((s, x) => s + x.taxable, 0)), Math.round(tot - 500000000), 'OP: omzet kena pajak = kumulatif − 500 juta');
  for (const x of r.pt) assert.equal(x.tax, Math.round(x.omzet * 0.005), 'PT: 0,5% dari seluruh omzet');
  assert.equal(r.cal.length, 1); assert.equal(r.cal[0].amount, r.ptLast);
  assert.ok(r.cal[0].date >= r.last + '-15');
  assert.equal(r.exp.expired, true, 'PT hanya 3 tahun');
});

test('PPh Final UMKM: omzet dikurangi nota kredit dan setoran tercatat', () => {
  fresh();
  const r = run(`(() => {
    const per = DB.creditMemos[0].date.slice(0, 7);
    const s = per + '-01', e = monthEnd(s), inR = d => d.date >= s && d.date <= e;
    const dpp = sum([...DB.invoices, ...DB.salesReceipts].filter(inR), d => salesTotals(d).dpp * fx(d)) - sum(DB.creditMemos.filter(inR), d => salesTotals(d).dpp * fx(d));
    DB.journals.push({ id: 'jx', number: 'J-X', date: e, umkmPeriod: per, lines: [{ acct: 'a6000', debit: 1000, credit: 0 }, { acct: 'a1000', debit: 0, credit: 1000 }] });
    return { omzet: umkmOmzet(per), dpp, paid: umkmPaid(per) };
  })()`);
  assert.equal(Math.round(r.omzet), Math.round(r.dpp));
  assert.equal(r.paid, 1000);
});

test('amortisasi: jadwal membagi rata, sisa di bulan terakhir, jurnal idempoten, arah debit/kredit', () => {
  fresh();
  const r = run(`(() => {
    const start = addMonths(todayISO(), -2).slice(0, 7);
    DB.amortizations = [
      { id: 'p1', kind: 'prepaid', name: 'Sewa', balAcct: 'a1150', plAcct: 'a6000', amount: 1000000, months: 3, start },
      { id: 'd1', kind: 'deferred', name: 'Kontrak', balAcct: 'a2200', plAcct: 'a4000', amount: 900000, months: 12, start },
      { id: 'x1', kind: 'prepaid', name: 'Nonaktif', balAcct: 'a1150', plAcct: 'a6000', amount: 500000, months: 2, start, active: false },
    ];
    const sch = amortSchedule(DB.amortizations[0]).map(s => s.amount);
    const ops = amortOps(todayISO().slice(0, 7));
    for (const o of ops) DB.journals.push(o.data);
    _ledger = null;
    const again = amortOps(todayISO().slice(0, 7)).length;
    const bal = ops.every(o => Math.abs(sum(o.data.lines, l => l.debit) - sum(o.data.lines, l => l.credit)) < 0.001);
    const pl = ops[0].data.lines.find(l => l.amortId === 'p1' && l.debit > 0).acct, dl = ops[0].data.lines.find(l => l.amortId === 'd1' && l.debit > 0).acct;
    const rep = buildReport('amort_sched', {}).csv;
    return { sch, n: ops.length, again, bal, pl, dl, done: amortStatus(DB.amortizations[0]).done, left: amortStatus(DB.amortizations[1]).left, nonaktif: ops.some(o => o.data.lines.some(l => l.amortId === 'x1')), rep };
  })()`);
  assert.deepEqual(r.sch, [333333.33, 333333.33, 333333.34]);
  assert.equal(r.n, 3, 'satu jurnal per bulan');
  assert.equal(r.again, 0, 'tidak dijurnal dua kali');
  assert.ok(r.bal);
  assert.equal(r.pl, 'a6000', 'dibayar di muka: debit beban');
  assert.equal(r.dl, 'a2200', 'diterima di muka: debit kewajiban');
  assert.equal(r.done, 1000000);
  assert.equal(r.left, 675000);
  assert.equal(r.nonaktif, false);
  assert.match(r.rep, /Sewa,Biaya dibayar di muka,1000000,1000000,1000000,0/);
});

test('tutup buku: pemeriksaan otomatis, tugas manual, kemajuan & periode terkunci dilewati amortisasi', () => {
  fresh();
  const r = run(`(() => {
    const m = addMonths(todayISO(), -1).slice(0, 7);
    const before = closeProgress(m);
    DB.company.closeState = { [m]: { done: { 't-kas': { at: todayISO(), by: 'x' }, banklines: { at: todayISO(), by: 'x', note: 'ok' } } } };
    const after = closeProgress(m);
    DB.amortizations = [{ id: 'p1', kind: 'prepaid', name: 'Sewa', balAcct: 'a1150', plAcct: 'a6000', amount: 1200, months: 12, start: addMonths(todayISO(), -3).slice(0, 7) }];
    const open = amortOps(todayISO().slice(0, 7)).length;
    DB.company.closeDate = monthEnd(m + '-01');
    const afterLock = amortOps(todayISO().slice(0, 7)).length;
    return { keys: before.auto.map(c => c.key), bankOk: !!before.auto.find(c => c.key === 'banklines')?.ok, before: before.ok, after: after.ok, total: after.total, open, afterLock, html: pageClose({ m }).includes('Terkunci') };
  })()`);
  assert.ok(r.keys.includes('banklines') && r.keys.includes('tax'));
  assert.equal(r.after, r.before + (r.bankOk ? 1 : 2), 'centang manual & "tandai beres" menambah kemajuan');
  assert.equal(r.total, r.keys.length + 4, '4 tugas manual bawaan');
  assert.equal(r.open, 4); assert.equal(r.afterLock, 1, 'bulan yang sudah dikunci tidak dijurnal');
  assert.ok(r.html);
});

test('nota retur: nota kredit kena PPN mengacu faktur asal; CSV & cetak', () => {
  fresh();
  const r = run(`(() => {
    const cm = DB.creditMemos[0]; cm.returnOf = DB.invoices.find(i => i.customerId === cm.customerId)?.id || DB.invoices[0].id;
    const inv = getTxn('invoice', cm.returnOf); inv.fpNumber = '04002600000000001';
    const rows = notaReturRows('2000-01-01', '2100-12-31');
    return { n: rows.length, inv: rows[0].inv.number, fp: rows[0].inv.fpNumber, ppn: rows[0].ppn, exp: salesTotals(cm).tax * fx(cm), html: notaReturView({ p: 'this_year' }, '').includes(inv.number) };
  })()`);
  assert.equal(r.n, 1); assert.equal(r.fp, '04002600000000001');
  assert.equal(Math.round(r.ppn), Math.round(r.exp)); assert.ok(r.html);
});

test('faktur pajak masukan: baca ekspor Coretax, cocokkan dengan NPWP/PPN/tanggal, nomor faktur tersimpan', () => {
  fresh();
  const r = run(`(() => {
    const taxed = DB.bills.filter(b => purchaseTotals(b).tax > 0);
    const b = taxed[0], v = getVendor(b.vendorId); v.npwp = '01.234.567.8-901.000';
    const ppn = purchaseTotals(b).tax * fx(b);
    const rows = [['Daftar Pajak Masukan'], ['No', 'NPWP Penjual', 'Nama Penjual', 'Nomor Faktur Pajak', 'Tanggal Faktur Pajak', 'DPP', 'PPN', 'Status Faktur'],
      [1, '0012345678901000', v.name, '040026 0000000777', b.date.split('-').reverse().join('/'), '1.000.000,00', ppn.toFixed(2).replace('.', ','), 'APPROVED'],
      [2, '999999999999999', 'Lain', '04002600000000888', '01/01/2020', 100, 11, '']];
    const parsed = parseFpIn(rows);
    const m = matchFpIn(parsed);
    b.fpIn = m[0].number;
    const again = matchFpIn(parsed);
    return { parsed: parsed.map(p => [p.number, p.date, p.ppn]), ppn, match: m[0].match && m[0].match[1].id, bid: b.id, how: m[0].how, none: m[1].match, again: again[0].how,
      bad: (() => { try { parseFpIn([['a', 'b']]); return 'ok'; } catch (e) { return e.message; } })() };
  })()`);
  assert.equal(r.parsed[0][0], '0400260000000777', 'spasi dibuang dari nomor faktur');
  assert.equal(r.parsed[0][2], Math.round(r.ppn * 100) / 100, 'angka format Indonesia dibaca');
  assert.equal(r.match, r.bid); assert.equal(r.how, 'NPWP + PPN');
  assert.equal(r.none, null);
  assert.equal(r.again, 'nomor', 'dokumen yang sudah bernomor dicocokkan lewat nomor faktur');
  assert.match(r.bad, /Nomor Faktur/);
});

test('laporan UMKM & amortisasi dapat dijalankan server', () => {
  const data = run(`(() => { DB = normalizeDB(buildDemoData()); ensureSysAccounts(DB); DB.company.umkm = { enabled: true, kind: 'cv' }; return DB; })()`);
  const r = runReport(data, 'umkm_tax', { p: 'this_year' });
  assert.equal(r.title, 'PPh Final UMKM');
  assert.equal(r.csv.trim().split('\n').length, 1 + +new Date().toISOString().slice(5, 7));
  assert.ok(runReport(data, 'amort_sched', {}).csv.startsWith('Nama,'));
});
