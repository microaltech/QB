'use strict';
/* =========================================================
   Batch V (keuangan & treasury) — pinjaman bank & leasing,
   sewa PSAK 73 (aset hak guna), deposito berjangka, giro
   mundur, alokasi biaya bersama
   ========================================================= */
SYS_ACCOUNTS.push(
  ['a1130', '1-1130', 'Deposito Berjangka', 'oca', 'time_dep'],
  ['a1140', '1-1140', 'Giro Diterima Belum Cair', 'oca', 'giro_in'],
  ['a1560', '1-1560', 'Aset Hak Guna', 'fa', 'rou'],
  ['a1596', '1-1596', 'Akumulasi Penyusutan Aset Hak Guna', 'fa', 'rou_dep'],
  ['a2150', '2-2150', 'Giro Diberikan Belum Jatuh Tempo', 'ocl', 'giro_out'],
  ['a2160', '2-2160', 'Bagian Lancar Utang Jangka Panjang', 'ocl', 'loan_cur'],
  ['a2530', '2-2530', 'Liabilitas Sewa', 'ltl', 'lease_liab'],
  ['a6720', '6-6720', 'Beban Penyusutan Aset Hak Guna', 'expense', 'rou_exp'],
  ['a8200', '8-8200', 'Beban Pajak Final Bunga Deposito', 'oe', 'final_tax'],
);
const TREAS_TABS = [['#/financing', 'Pinjaman &amp; leasing'], ['#/leases', 'Sewa (PSAK 73)'], ['#/time-deposits', 'Deposito'], ['#/giro', 'Giro mundur']];
const acctPick = (sys, codes, type) => sysAcct(sys)?.id || DB.accounts.find(a => codes.includes(a.code))?.id || DB.accounts.find(a => a.type === type && a.active !== false)?.id || '';
const interestExp = () => acctPick('interest_exp', ['8-8000'], 'oe');
const interestInc = () => acctPick('interest_inc', ['7-7000'], 'oi');
const loanLiab = () => acctPick('loan', ['2-2500'], 'ltl');
const rp0 = v => Math.round(num(v));
/* Jurnal terjadwal: hanya yang jatuh tempo s/d tanggal & belum dicatat */
const postedSeqs = (key, id) => new Set(DB.journals.filter(j => j[key] === id).map(j => j[key.replace(/Id$/, '') + 'Seq']));
const acctSel = (name, sel, filter, blank) => `<select class="input" name="${name}">${options(DB.accounts.filter(a => a.active !== false && filter(a)), sel || '', { label: acctLabel, blank })}</select>`;

/* =========================================================
   Pinjaman bank & leasing (pembiayaan)
   ========================================================= */
const LOAN_METHODS = { annuity: 'Anuitas (angsuran tetap)', flat: 'Bunga flat', declining: 'Pokok tetap, bunga menurun', bullet: 'Bunga saja, pokok di akhir' };
const LOAN_KINDS = { loan: 'Pinjaman bank (KMK/KI)', leasing: 'Leasing / pembiayaan kendaraan & alat', mortgage: 'KPR / KPA', other: 'Pinjaman lain' };
function loanSchedule(L) {
  const P = rp0(L.principal), n = Math.max(1, Math.round(num(L.term))), r = num(L.rate) / 100 / 12, out = [];
  const ann = r ? P * r / (1 - Math.pow(1 + r, -n)) : P / n;
  let bal = P;
  for (let k = 1; k <= n; k++) {
    const int = L.method === 'flat' ? rp0(P * r) : rp0(bal * r);
    let prin = L.method === 'annuity' ? rp0(ann - int) : L.method === 'bullet' ? 0 : rp0(P / n);
    if (k === n) prin = bal;
    bal = round2(bal - prin);
    out.push({ k, due: addMonthsKeep(L.firstDue || addMonthsKeep(L.startDate, 1), k - 1), prin, int, pay: prin + int, bal });
  }
  return out;
}
function bankLoanStatus(L, asOf = todayISO()) {
  const sch = loanSchedule(L), done = postedSeqs('loanId', L.id);
  const paid = sch.filter(x => done.has(x.k)), due = sch.filter(x => !done.has(x.k) && x.due <= asOf);
  const bal = round2(rp0(L.principal) - sum(paid, x => x.prin));
  const in12 = addMonthsKeep(asOf, 12), cur = round2(sum(sch.filter(x => !done.has(x.k) && x.due <= in12), x => x.prin));
  const next = sch.find(x => !done.has(x.k));
  return { sch, done, paid, due, bal, cur: Math.min(cur, bal), lt: round2(bal - Math.min(cur, bal)), next, disbursed: done.has(0), totInt: sum(sch, x => x.int) };
}
function loanOps(L, asOf, alloc = numberAllocator()) {
  const s = bankLoanStatus(L, asOf), ops = [], liab = L.liabAcct || loanLiab(), now = new Date().toISOString();
  if (L.recordDisb && !s.disbursed && L.startDate <= asOf && !isClosedDate(L.startDate)) {
    const dp = rp0(L.downPayment);
    ops.push({ coll: 'journals', data: { id: uid(), number: alloc('journal'), date: L.startDate, memo: `Pencairan ${L.name}`, loanId: L.id, loanSeq: 0, created: now, lines: [
      { acct: L.disbAcct || firstBank(), debit: rp0(L.principal) + dp, credit: 0, desc: L.kind === 'leasing' ? 'Perolehan aset dibiayai' : 'Pencairan pinjaman', partyId: L.vendorId || '' },
      ...(dp ? [{ acct: L.payAcct || firstBank(), debit: 0, credit: dp, desc: 'Uang muka', partyId: L.vendorId || '' }] : []),
      { acct: liab, debit: 0, credit: rp0(L.principal), desc: 'Pokok pinjaman', partyId: L.vendorId || '' }] } });
  }
  for (const x of s.due) {
    if (isClosedDate(x.due)) continue;
    ops.push({ coll: 'journals', data: { id: uid(), number: alloc('journal'), date: x.due, memo: `Angsuran ke-${x.k} ${L.name}`, loanId: L.id, loanSeq: x.k, created: now, lines: [
      { acct: liab, debit: x.prin, credit: 0, desc: `Pokok angsuran ke-${x.k}`, partyId: L.vendorId || '' },
      { acct: L.intAcct || interestExp(), debit: x.int, credit: 0, desc: `Bunga angsuran ke-${x.k}`, partyId: L.vendorId || '' },
      { acct: L.payAcct || firstBank(), debit: 0, credit: x.pay, desc: `Angsuran ke-${x.k}`, partyId: L.vendorId || '' }].filter(l => l.debit || l.credit) } });
  }
  return ops;
}
function pageFinancing(params) {
  const asOf = params.at || todayISO(), w = can('write'), list = DB.loans.filter(l => l.status !== 'closed' || params.all);
  const rows = list.map(L => ({ L, s: bankLoanStatus(L, asOf) }));
  const pend = rows.reduce((a, r) => a + loanOps(r.L, asOf).length, 0);
  const tot = k => round2(sum(rows, r => r.s[k]));
  return pageHead('Pinjaman &amp; Leasing', w ? `<button class="btn primary" data-loan-new>${icon('plus', 16)} Pinjaman baru</button>` : '', 'Jadwal angsuran (anuitas, flat, pokok tetap, atau bunga saja), jurnal pencairan dan angsuran otomatis, serta pemisahan bagian lancar utang jangka panjang.') + tabs(TREAS_TABS, '#/financing') +
    `<div class="kpis row"><div class="kpi"><span>Sisa pokok</span><b>${money(tot('bal'))}</b></div><div class="kpi"><span>Jatuh tempo ≤ 12 bulan (lancar)</span><b>${money(tot('cur'))}</b></div><div class="kpi"><span>Jangka panjang</span><b>${money(tot('lt'))}</b></div>
      <div class="kpi"><span>Angsuran bulan ini</span><b>${money(sum(rows, r => sum(r.s.sch.filter(x => x.due.slice(0, 7) === asOf.slice(0, 7)), x => x.pay)))}</b></div></div>
    <div class="filters" data-filters><label class="inline-field"><span>Per tanggal</span><input class="input" type="date" name="at" value="${asOf}"></label><div class="grow"></div>
      ${w && pend ? `<button class="btn primary" data-loan-run="${asOf}">Catat ${pend} jurnal jatuh tempo</button>` : ''}${w && rows.length ? `<button class="btn" data-loan-reclass="${asOf}">Reklasifikasi bagian lancar</button>` : ''}</div>` +
    dataTable([
      { h: 'Pinjaman', f: r => `<a href="#" data-loan="${r.L.id}"><b>${esc(r.L.name)}</b></a><div class="muted small">${esc(LOAN_KINDS[r.L.kind] || '')} · ${esc(r.L.lender || partyName('vendor', r.L.vendorId))}</div>` },
      { h: 'Metode', f: r => `${LOAN_METHODS[r.L.method]}<div class="muted small">${_nf.format(num(r.L.rate))}% p.a. · ${r.L.term} bln</div>` },
      { h: 'Pokok awal', cls: 'num', f: r => money(rp0(r.L.principal)) }, { h: 'Sisa pokok', cls: 'num', f: r => `<b>${money(r.s.bal)}</b>` },
      { h: 'Lancar / jk. panjang', cls: 'num', f: r => `${money(r.s.cur)}<div class="muted small">${money(r.s.lt)}</div>` },
      { h: 'Angsuran berikut', f: r => r.s.next ? `${fmtDate(r.s.next.due)} · ${money(r.s.next.pay)}${r.s.due.length ? ` <span class="pill st-overdue">${r.s.due.length} belum dicatat</span>` : ''}` : '<span class="pill st-paid">Lunas</span>' },
      { h: 'Terbayar', f: r => `${r.s.paid.length}/${r.s.sch.length}` },
    ], rows, { empty: 'Belum ada pinjaman. Catat pinjaman bank, KPR, atau leasing kendaraan untuk membuat jadwal angsuran.' }) +
    '<p class="muted small">Angsuran dicatat sebagai jurnal: debit utang pinjaman (pokok) dan beban bunga, kredit rekening pembayar. Bila bank mendebet jumlah berbeda (mis. bunga mengambang), ubah jurnal angsuran tersebut. Reklasifikasi bagian lancar membuat jurnal per tanggal neraca yang dibalik otomatis keesokan harinya.</p>';
}
function openLoan(id) {
  const src = id ? byId('loans', id) : null, w = can('write');
  const L = src ? structuredClone(src) : { kind: 'loan', name: '', method: 'annuity', principal: '', rate: 10, term: 36, startDate: todayISO(), firstDue: addMonthsKeep(todayISO(), 1), recordDisb: true, status: 'active' };
  const s = src ? bankLoanStatus(src) : null;
  const m = openModal({ title: src ? esc(L.name) : 'Pinjaman baru', size: 'xl', body: `<form data-loan-f class="grid g3">
      ${field('Nama *', `<input class="input" name="name" value="${esc(L.name)}" placeholder="mis. KMK BCA 2026, Leasing Avanza B 1234 XY">`)}${field('Jenis', `<select class="input" name="kind">${Object.entries(LOAN_KINDS).map(([k, l]) => `<option value="${k}" ${k === L.kind ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}
      ${field('Kreditur', `<input class="input" name="lender" value="${esc(L.lender || '')}" placeholder="Bank / perusahaan pembiayaan">`)}
      ${field('Pokok pinjaman *', `<input class="input num" type="number" name="principal" value="${L.principal}">`)}${field('Bunga % per tahun', `<input class="input num" type="number" step="any" name="rate" value="${L.rate}">`)}${field('Tenor (bulan)', `<input class="input num" type="number" min="1" name="term" value="${L.term}">`)}
      ${field('Metode angsuran', `<select class="input" name="method">${Object.entries(LOAN_METHODS).map(([k, l]) => `<option value="${k}" ${k === L.method ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}${field('Tanggal pencairan / akad', `<input class="input" type="date" name="startDate" value="${L.startDate}">`)}${field('Angsuran pertama', `<input class="input" type="date" name="firstDue" value="${L.firstDue}">`)}
      ${field('Akun utang', acctSel('liabAcct', L.liabAcct || loanLiab(), a => ['ltl', 'ocl'].includes(a.type)))}${field('Akun beban bunga', acctSel('intAcct', L.intAcct || interestExp(), a => ['oe', 'expense'].includes(a.type)))}${field('Dibayar dari', acctSel('payAcct', L.payAcct || firstBank(), a => a.type === 'bank'))}
      <label class="check span3"><input type="checkbox" name="recordDisb" ${L.recordDisb ? 'checked' : ''}> Catat jurnal pencairan / perolehan</label>
      ${field('Debit pencairan ke', acctSel('disbAcct', L.disbAcct || firstBank(), a => ['bank', 'fa', 'oa', 'oca'].includes(a.type)))}${field('Uang muka (leasing)', `<input class="input num" type="number" name="downPayment" value="${L.downPayment || ''}">`)}
      <div class="span3" data-loan-prev></div></form>`,
    footer: `<div class="foot-left"><button class="btn ghost" data-close>Tutup</button>${src && w && !s.paid.length && !s.disbursed ? `<button class="btn ghost danger-text" data-loan-del>${icon('trash', 16)} Hapus</button>` : ''}</div><div class="foot-right">${w ? '<button class="btn primary" data-loan-save>Simpan</button>' : ''}</div>` });
  const f = $('[data-loan-f]', m.el);
  const read = () => ({ ...L, id: L.id || uid(), name: f.name.value.trim(), kind: f.kind.value, lender: f.lender.value.trim(), principal: rp0(f.principal.value), rate: num(f.rate.value), term: Math.max(1, Math.round(num(f.term.value))), method: f.method.value,
    startDate: f.startDate.value, firstDue: f.firstDue.value, liabAcct: f.liabAcct.value, intAcct: f.intAcct.value, payAcct: f.payAcct.value, recordDisb: f.recordDisb.checked, disbAcct: f.disbAcct.value, downPayment: rp0(f.downPayment.value) });
  const prev = () => {
    const x = read(), sch = loanSchedule(x), done = src ? bankLoanStatus(src).done : new Set();
    $('[data-loan-prev]', f).innerHTML = x.principal > 0 ? `<div class="muted small">Total bunga ${money(sum(sch, y => y.int))} · angsuran pertama ${money(sch[0].pay)}${x.method === 'flat' ? ` · bunga efektif ≈ ${_nf.format(Math.round(effRate(x) * 100) / 100)}% p.a.` : ''}</div>
      <div class="table-wrap" style="max-height:300px;overflow:auto"><table class="table compact"><thead><tr><th>Ke-</th><th>Jatuh tempo</th><th class="num">Pokok</th><th class="num">Bunga</th><th class="num">Angsuran</th><th class="num">Sisa pokok</th><th></th></tr></thead><tbody>
      ${sch.map(y => `<tr><td>${y.k}</td><td>${fmtDate(y.due)}</td><td class="num">${money(y.prin)}</td><td class="num">${money(y.int)}</td><td class="num"><b>${money(y.pay)}</b></td><td class="num">${money(y.bal)}</td><td>${done.has(y.k) ? '<span class="pill st-paid">Dicatat</span>' : ''}</td></tr>`).join('')}</tbody></table></div>` : '';
  };
  f.addEventListener('input', prev); f.addEventListener('change', prev); prev();
  if (src && (s.paid.length || s.disbursed)) for (const n of ['principal', 'rate', 'term', 'method', 'startDate', 'firstDue']) f[n].disabled = true;
  $('[data-loan-save]', m.el)?.addEventListener('click', async () => {
    const out = read();
    if (!out.name || !(out.principal > 0) || !out.startDate || !out.firstDue) return toast('Isi nama, pokok, tanggal pencairan, dan angsuran pertama', 'err');
    try { await putRecord('loans', out); toast('Pinjaman disimpan'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  });
  $('[data-loan-del]', m.el)?.addEventListener('click', async () => { if (!await confirmDialog('Hapus pinjaman ini?', { okText: 'Hapus', danger: true })) return; try { await commitBatch([{ coll: 'loans', id: L.id, delete: true }], 'Hapus pinjaman'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); } });
}
/* Bunga efektif dari skema flat (IRR bulanan × 12) */
function effRate(L) {
  const P = rp0(L.principal), sch = loanSchedule(L); if (!P) return 0;
  let lo = 0, hi = 1;
  for (let i = 0; i < 80; i++) { const mid = (lo + hi) / 2, pv = sum(sch, x => x.pay / Math.pow(1 + mid, x.k)); if (pv > P) lo = mid; else hi = mid; }
  return lo * 12 * 100;
}
async function runLoans(asOf) {
  const alloc = numberAllocator(), ops = DB.loans.filter(l => l.status !== 'closed').flatMap(L => loanOps(L, asOf, alloc));
  if (!ops.length) return toast('Tidak ada jurnal yang perlu dicatat');
  try { await commitBatch(ops, `Angsuran pinjaman: ${ops.length} jurnal`); toast(`${ops.length} jurnal pinjaman dicatat`); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
}
async function reclassLoans(asOf) {
  const cur = sysAcct('loan_cur')?.id, alloc = numberAllocator(), now = new Date().toISOString();
  const by = {};
  for (const L of DB.loans) { const s = bankLoanStatus(L, asOf), a = L.liabAcct || loanLiab(); if (s.cur > 0 && getAcct(a)?.type === 'ltl') by[a] = round2((by[a] || 0) + s.cur); }
  if (!Object.keys(by).length) return toast('Tidak ada bagian lancar untuk direklasifikasi');
  if (DB.journals.some(j => j.loanReclass === asOf)) return toast('Reklasifikasi per tanggal ini sudah dicatat', 'err');
  if (!await closeGuard([asOf])) return;
  const lines = rev => Object.entries(by).flatMap(([a, v]) => [{ acct: a, debit: rev ? 0 : v, credit: rev ? v : 0, desc: 'Bagian lancar utang jangka panjang' }, { acct: cur, debit: rev ? v : 0, credit: rev ? 0 : v, desc: 'Jatuh tempo ≤ 12 bulan' }]);
  const ops = [{ coll: 'journals', data: { id: uid(), number: alloc('journal'), date: asOf, memo: `Reklasifikasi bagian lancar utang per ${fmtDate(asOf)}`, loanReclass: asOf, lines: lines(false), created: now } },
    { coll: 'journals', data: { id: uid(), number: alloc('journal'), date: addDays(asOf, 1), memo: `Pembalik reklasifikasi bagian lancar per ${fmtDate(asOf)}`, loanReclassRev: asOf, lines: lines(true), created: now } }];
  try { await commitBatch(ops, 'Reklasifikasi bagian lancar utang'); toast('Reklasifikasi dicatat'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
}

/* =========================================================
   Sewa — PSAK 73 (penyewa)
   ========================================================= */
const LEASE_FREQ = { 1: 'Bulanan', 3: 'Triwulanan', 6: 'Semesteran', 12: 'Tahunan' };
function leaseCalc(S) {
  const T = Math.max(1, Math.round(num(S.term))), m = Math.max(1, Math.round(num(S.freq) || 1)), j = num(S.rate) / 100 / 12, pay = rp0(S.payment), adv = S.timing !== 'arrears';
  const pays = []; for (let t = 0; t < T; t += m) pays.push(adv ? t : Math.min(T, t + m));
  const pv = rp0(sum(pays, o => pay / Math.pow(1 + j, o)));
  const rou = pv + rp0(S.idc), dep = rou / T, rows = [];
  let bal = pv, depAcc = 0;
  for (let t = 0; t < T; t++) {
    const start = addMonthsKeep(S.startDate, t), end = addDays(addMonthsKeep(S.startDate, t + 1), -1);
    let payNow = 0;
    if (adv && t % m === 0) { payNow = pay; bal -= pay; }
    let int = rp0(Math.max(0, bal) * j);
    bal += int;
    if (!adv && ((t + 1) % m === 0 || t === T - 1)) { payNow = pay; bal -= pay; }
    /* Selisih pembulatan dihabiskan di bulan terakhir */
    if (t === T - 1 && bal) { int -= bal; bal = 0; }
    const d = t === T - 1 ? rou - depAcc : rp0(dep); depAcc += d;
    rows.push({ t: t + 1, start, end, pay: payNow, int, dep: d, bal: rp0(bal), rouNet: rou - depAcc });
  }
  return { pv, rou, rows, T, total: pay * pays.length };
}
function leaseStatus(S, asOf = todayISO()) {
  const c = leaseCalc(S), done = postedSeqs('leaseId', S.id);
  const due = c.rows.filter(r => !done.has(r.t) && r.end <= asOf);
  const last = c.rows.filter(r => r.end <= asOf).at(-1);
  return { ...c, done, due, init: done.has(0), liab: last ? last.bal : c.pv, rouNet: last ? last.rouNet : c.rou };
}
function leaseOps(S, asOf, alloc = numberAllocator()) {
  const s = leaseStatus(S, asOf), ops = [], now = new Date().toISOString(), L = sysAcct('lease_liab')?.id, R = sysAcct('rou')?.id, RD = sysAcct('rou_dep')?.id, RE = sysAcct('rou_exp')?.id, I = S.intAcct || interestExp(), pay = S.payAcct || firstBank(), party = S.vendorId || '';
  if (!s.init && S.startDate <= asOf && !isClosedDate(S.startDate)) ops.push({ coll: 'journals', data: { id: uid(), number: alloc('journal'), date: S.startDate, memo: `Pengakuan awal sewa ${S.name} (PSAK 73)`, leaseId: S.id, leaseSeq: 0, created: now, lines: [
    { acct: R, debit: s.rou, credit: 0, desc: 'Aset hak guna', partyId: party }, { acct: L, debit: 0, credit: s.pv, desc: 'Nilai kini pembayaran sewa', partyId: party },
    ...(rp0(S.idc) ? [{ acct: pay, debit: 0, credit: rp0(S.idc), desc: 'Biaya langsung awal', partyId: party }] : [])] } });
  for (const r of s.due) {
    if (isClosedDate(r.end)) continue;
    ops.push({ coll: 'journals', data: { id: uid(), number: alloc('journal'), date: r.end, memo: `Sewa ${S.name} bulan ke-${r.t} (PSAK 73)`, leaseId: S.id, leaseSeq: r.t, created: now, lines: [
      { acct: RE, debit: r.dep, credit: 0, desc: 'Penyusutan aset hak guna', partyId: party }, { acct: RD, debit: 0, credit: r.dep, desc: 'Akumulasi penyusutan', partyId: party },
      { acct: I, debit: r.int, credit: 0, desc: 'Beban bunga liabilitas sewa', partyId: party }, { acct: L, debit: 0, credit: r.int, desc: 'Akresi bunga', partyId: party },
      ...(r.pay ? [{ acct: L, debit: r.pay, credit: 0, desc: 'Pembayaran sewa', partyId: party }, { acct: pay, debit: 0, credit: r.pay, desc: 'Pembayaran sewa', partyId: party }] : [])].filter(l => l.debit || l.credit) } });
  }
  return ops;
}
function pageLeases(params) {
  const asOf = params.at || todayISO(), w = can('write'), rows = DB.leases.map(S => ({ S, s: leaseStatus(S, asOf) }));
  const pend = rows.reduce((a, r) => a + leaseOps(r.S, asOf).length, 0);
  return pageHead('Sewa (PSAK 73)', w ? `<button class="btn primary" data-lease-new>${icon('plus', 16)} Kontrak sewa baru</button>` : '', 'Penyewa mengakui aset hak guna dan liabilitas sewa sebesar nilai kini pembayaran sewa; setiap bulan dicatat penyusutan aset hak guna dan beban bunga liabilitas sewa.') + tabs(TREAS_TABS, '#/leases') +
    `<div class="kpis row"><div class="kpi"><span>Aset hak guna (neto)</span><b>${money(sum(rows, r => r.s.rouNet))}</b></div><div class="kpi"><span>Liabilitas sewa</span><b>${money(sum(rows, r => r.s.liab))}</b></div><div class="kpi"><span>Kontrak aktif</span><b>${rows.filter(r => r.s.rows.at(-1).end >= asOf).length}</b></div></div>
    <div class="filters" data-filters><label class="inline-field"><span>Per tanggal</span><input class="input" type="date" name="at" value="${asOf}"></label><div class="grow"></div>${w && pend ? `<button class="btn primary" data-lease-run="${asOf}">Catat ${pend} jurnal sewa</button>` : ''}</div>` +
    dataTable([
      { h: 'Kontrak', f: r => `<a href="#" data-lease="${r.S.id}"><b>${esc(r.S.name)}</b></a><div class="muted small">${esc(r.S.lessor || partyName('vendor', r.S.vendorId))}</div>` },
      { h: 'Masa', f: r => `${fmtDate(r.S.startDate)} – ${fmtDate(r.s.rows.at(-1).end)}<div class="muted small">${r.s.T} bln · ${LEASE_FREQ[r.S.freq] || ''} ${r.S.timing === 'arrears' ? 'di akhir' : 'di muka'}</div>` },
      { h: 'Pembayaran', cls: 'num', f: r => money(rp0(r.S.payment)) }, { h: 'Nilai kini awal', cls: 'num', f: r => money(r.s.pv) },
      { h: 'Aset hak guna neto', cls: 'num', f: r => money(r.s.rouNet) }, { h: 'Liabilitas sewa', cls: 'num', f: r => `<b>${money(r.s.liab)}</b>` },
      { h: 'Jurnal', f: r => r.s.due.length || !r.s.init ? `<span class="pill st-overdue">${r.s.due.length + (r.s.init ? 0 : 1)} belum dicatat</span>` : '<span class="pill st-paid">Terkini</span>' },
    ], rows, { empty: 'Belum ada kontrak sewa. Sewa kantor, gudang, kendaraan, atau alat lebih dari 12 bulan diakui sebagai aset hak guna.' }) +
    '<p class="muted small">Pengecualian PSAK 73: sewa jangka pendek (≤ 12 bulan) dan sewa aset bernilai rendah boleh langsung dibebankan — catat sebagai pengeluaran biasa atau biaya dibayar di muka. Tingkat diskonto memakai suku bunga implisit sewa atau suku bunga pinjaman inkremental penyewa.</p>';
}
function openLease(id) {
  const src = id ? byId('leases', id) : null, w = can('write');
  const S = src ? structuredClone(src) : { name: '', startDate: todayISO(), term: 36, freq: 1, timing: 'advance', payment: '', rate: 10, idc: '' };
  const locked = src && postedSeqs('leaseId', src.id).size;
  const m = openModal({ title: src ? esc(S.name) : 'Kontrak sewa baru', size: 'xl', body: `<form data-lease-f class="grid g3">
      ${field('Nama aset / kontrak *', `<input class="input" name="name" value="${esc(S.name)}" placeholder="mis. Sewa ruko Jl. Sudirman 12">`)}${field('Pemberi sewa', `<input class="input" name="lessor" value="${esc(S.lessor || '')}">`)}${field('Mulai sewa', `<input class="input" type="date" name="startDate" value="${S.startDate}">`)}
      ${field('Masa sewa (bulan)', `<input class="input num" type="number" min="1" name="term" value="${S.term}">`)}${field('Frekuensi bayar', `<select class="input" name="freq">${Object.entries(LEASE_FREQ).map(([k, l]) => `<option value="${k}" ${+k === +S.freq ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}
      ${field('Waktu bayar', `<select class="input" name="timing"><option value="advance" ${S.timing !== 'arrears' ? 'selected' : ''}>Di muka (awal periode)</option><option value="arrears" ${S.timing === 'arrears' ? 'selected' : ''}>Di akhir periode</option></select>`)}
      ${field('Pembayaran per periode', `<input class="input num" type="number" name="payment" value="${S.payment}">`)}${field('Tingkat diskonto % per tahun', `<input class="input num" type="number" step="any" name="rate" value="${S.rate}">`)}${field('Biaya langsung awal', `<input class="input num" type="number" name="idc" value="${S.idc || ''}">`)}
      ${field('Dibayar dari', acctSel('payAcct', S.payAcct || firstBank(), a => a.type === 'bank'))}${field('Akun beban bunga', acctSel('intAcct', S.intAcct || interestExp(), a => ['oe', 'expense'].includes(a.type)))}
      <div class="span3" data-lease-prev></div></form>`,
    footer: `<div class="foot-left"><button class="btn ghost" data-close>Tutup</button>${src && w && !locked ? `<button class="btn ghost danger-text" data-lease-del>${icon('trash', 16)} Hapus</button>` : ''}</div><div class="foot-right">${w ? '<button class="btn primary" data-lease-save>Simpan</button>' : ''}</div>` });
  const f = $('[data-lease-f]', m.el);
  const read = () => ({ ...S, id: S.id || uid(), name: f.name.value.trim(), lessor: f.lessor.value.trim(), startDate: f.startDate.value, term: Math.max(1, Math.round(num(f.term.value))), freq: +f.freq.value, timing: f.timing.value, payment: rp0(f.payment.value), rate: num(f.rate.value), idc: rp0(f.idc.value), payAcct: f.payAcct.value, intAcct: f.intAcct.value });
  const prev = () => {
    const x = read(); if (!(x.payment > 0)) { $('[data-lease-prev]', f).innerHTML = ''; return; }
    const c = leaseCalc(x), done = src ? postedSeqs('leaseId', src.id) : new Set();
    $('[data-lease-prev]', f).innerHTML = `<div class="kpis row"><div class="kpi"><span>Total pembayaran</span><b>${money(c.total)}</b></div><div class="kpi"><span>Liabilitas sewa awal (nilai kini)</span><b>${money(c.pv)}</b></div><div class="kpi"><span>Aset hak guna awal</span><b>${money(c.rou)}</b></div><div class="kpi"><span>Total bunga</span><b>${money(sum(c.rows, r => r.int))}</b></div></div>
      ${x.term <= 12 ? '<div class="alert warn">Masa sewa ≤ 12 bulan: boleh memakai pengecualian sewa jangka pendek (langsung dibebankan).</div>' : ''}
      <div class="table-wrap" style="max-height:300px;overflow:auto"><table class="table compact"><thead><tr><th>Bln</th><th>Periode</th><th class="num">Bayar</th><th class="num">Bunga</th><th class="num">Penyusutan</th><th class="num">Liabilitas akhir</th><th class="num">Aset hak guna neto</th><th></th></tr></thead><tbody>
      ${c.rows.map(r => `<tr><td>${r.t}</td><td>${fmtDate(r.start)} – ${fmtDate(r.end)}</td><td class="num">${r.pay ? money(r.pay) : ''}</td><td class="num">${money(r.int)}</td><td class="num">${money(r.dep)}</td><td class="num">${money(r.bal)}</td><td class="num">${money(r.rouNet)}</td><td>${done.has(r.t) ? '<span class="pill st-paid">Dicatat</span>' : ''}</td></tr>`).join('')}</tbody></table></div>`;
  };
  f.addEventListener('input', prev); f.addEventListener('change', prev); prev();
  if (locked) for (const n of ['startDate', 'term', 'freq', 'timing', 'payment', 'rate', 'idc']) f[n].disabled = true;
  $('[data-lease-save]', m.el)?.addEventListener('click', async () => {
    const out = read(); if (!out.name || !(out.payment > 0) || !out.startDate) return toast('Isi nama, tanggal mulai, dan pembayaran', 'err');
    try { await putRecord('leases', out); toast('Kontrak sewa disimpan'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  });
  $('[data-lease-del]', m.el)?.addEventListener('click', async () => { if (!await confirmDialog('Hapus kontrak sewa ini?', { okText: 'Hapus', danger: true })) return; try { await commitBatch([{ coll: 'leases', id: S.id, delete: true }], 'Hapus kontrak sewa'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); } });
}
async function runLeases(asOf) {
  const alloc = numberAllocator(), ops = DB.leases.flatMap(S => leaseOps(S, asOf, alloc));
  if (!ops.length) return toast('Tidak ada jurnal sewa yang perlu dicatat');
  try { await commitBatch(ops, `Sewa PSAK 73: ${ops.length} jurnal`); toast(`${ops.length} jurnal sewa dicatat`); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
}

/* =========================================================
   Deposito berjangka
   ========================================================= */
const depInterest = d => rp0(num(d.amount) * num(d.rate) / 100 * daysBetween(d.placeDate, d.maturity) / 365);
const DEP_ST = { active: ['Aktif', 'st-open'], matured: ['Dicairkan', 'st-paid'], rolled: ['Diperpanjang (ARO)', 'st-paid'] };
const deposits = () => DB.instruments.filter(x => x.kind === 'deposito');
function pageTimeDeposits(params) {
  const w = can('write'), list = deposits().sort((a, b) => (a.status === 'active' ? 0 : 1) - (b.status === 'active' ? 0 : 1) || a.maturity.localeCompare(b.maturity)), act = list.filter(d => d.status === 'active');
  return pageHead('Deposito Berjangka', w ? `<button class="btn primary" data-dep-new>${icon('plus', 16)} Penempatan deposito</button>` : '', 'Penempatan, jatuh tempo, bunga (dipotong PPh final), dan perpanjangan otomatis (ARO).') + tabs(TREAS_TABS, '#/time-deposits') +
    `<div class="kpis row"><div class="kpi"><span>Total deposito aktif</span><b>${money(sum(act, d => num(d.amount)))}</b></div><div class="kpi"><span>Perkiraan bunga bersih</span><b>${money(sum(act, d => depInterest(d) * (1 - num(d.taxPct) / 100)))}</b></div>
      <div class="kpi ${act.some(d => d.maturity <= addDays(todayISO(), 7)) ? 'warn' : ''}"><span>Jatuh tempo ≤ 7 hari</span><b>${act.filter(d => d.maturity <= addDays(todayISO(), 7)).length}</b></div></div>` +
    dataTable([
      { h: 'Bank / bilyet', f: d => `<b>${esc(d.bankName)}</b><div class="muted small">${esc(d.number || '')}</div>` }, { h: 'Penempatan', f: d => fmtDate(d.placeDate) },
      { h: 'Jatuh tempo', f: d => `<span class="${d.status === 'active' && d.maturity <= todayISO() ? 'neg' : ''}">${fmtDate(d.maturity)}</span>` }, { h: 'Nominal', cls: 'num', f: d => money(num(d.amount)) },
      { h: 'Bunga', f: d => `${_nf.format(num(d.rate))}% · ${d.aro === 'none' ? 'non-ARO' : d.aro === 'all' ? 'ARO pokok+bunga' : 'ARO pokok'}` }, { h: 'Bunga bersih', cls: 'num', f: d => money(d.netInterest ?? depInterest(d) * (1 - num(d.taxPct) / 100)) },
      { h: 'Status', f: d => `<span class="pill ${DEP_ST[d.status][1]}">${DEP_ST[d.status][0]}</span>` },
      { h: '', cls: 'right', f: d => w && d.status === 'active' ? `<button class="btn sm link" data-dep-mature="${d.id}">${d.maturity <= todayISO() ? 'Proses jatuh tempo' : 'Cairkan'}</button>` : '' },
    ], list, { empty: 'Belum ada deposito.' }) + '<p class="muted small">Bunga deposito dikenai PPh final 20% (PP 131/2000; tarif bunga deposito Devisa Hasil Ekspor dapat lebih rendah). Bunga dicatat bruto sebagai Pendapatan Bunga dan pajaknya sebagai Beban Pajak Final.</p>';
}
function openDeposit() {
  const m = openModal({ title: 'Penempatan deposito', body: `<form data-dep-f class="grid g2">
      ${field('Bank *', `<input class="input" name="bankName" placeholder="mis. Bank Mandiri">`)}${field('No. bilyet', `<input class="input" name="number">`)}
      ${field('Nominal *', `<input class="input num" type="number" name="amount">`)}${field('Bunga % p.a.', `<input class="input num" type="number" step="any" name="rate" value="4.5">`)}
      ${field('Tanggal penempatan', `<input class="input" type="date" name="placeDate" value="${todayISO()}">`)}${field('Tenor (bulan)', `<select class="input" name="tenor">${[1, 3, 6, 12, 24].map(n => `<option value="${n}">${n} bulan</option>`).join('')}</select>`)}
      ${field('Dana dari', acctSel('fromAcct', firstBank(), a => a.type === 'bank'))}${field('Perpanjangan', `<select class="input" name="aro"><option value="none">Non-ARO (cair ke rekening)</option><option value="principal">ARO pokok (bunga ke rekening)</option><option value="all">ARO pokok + bunga</option></select>`)}
      ${field('PPh final bunga %', `<input class="input num" type="number" step="any" name="taxPct" value="20">`)}</form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-dep-ok>Simpan &amp; catat penempatan</button>' });
  const f = $('[data-dep-f]', m.el);
  $('[data-dep-ok]', m.el).onclick = async () => {
    const d = { id: uid(), kind: 'deposito', bankName: f.bankName.value.trim(), number: f.number.value.trim(), amount: rp0(f.amount.value), rate: num(f.rate.value), placeDate: f.placeDate.value, tenor: +f.tenor.value,
      maturity: addMonthsKeep(f.placeDate.value, +f.tenor.value), fromAcct: f.fromAcct.value, aro: f.aro.value, taxPct: num(f.taxPct.value), status: 'active', created: new Date().toISOString() };
    if (!d.bankName || !(d.amount > 0)) return toast('Isi bank dan nominal', 'err');
    if (!await closeGuard([d.placeDate])) return;
    const j = { id: uid(), number: nextNumber('journal'), date: d.placeDate, memo: `Penempatan deposito ${d.bankName} ${d.number}`.trim(), instrId: d.id, created: d.created, lines: [
      { acct: sysAcct('time_dep').id, debit: d.amount, credit: 0, desc: 'Deposito ' + d.bankName }, { acct: d.fromAcct, debit: 0, credit: d.amount, desc: 'Penempatan deposito' }] };
    try { await commitBatch([{ coll: 'instruments', data: d }, { coll: 'journals', data: j }], 'Penempatan deposito'); toast('Deposito dicatat'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function matureDeposit(id) {
  const d = DB.instruments.find(x => x.id === id); if (!d) return;
  const early = d.maturity > todayISO(), date = early ? todayISO() : d.maturity, gross = early ? rp0(num(d.amount) * num(d.rate) / 100 * daysBetween(d.placeDate, date) / 365) : depInterest(d);
  const m = openModal({ title: `Deposito ${esc(d.bankName)} ${esc(d.number || '')}`, body: `<form data-dm-f class="grid g2">
      ${early ? '<div class="span2 alert warn">Deposito belum jatuh tempo. Pencairan lebih awal biasanya dikenai penalti / bunga lebih rendah — sesuaikan jumlah bunga dengan nota bank.</div>' : ''}
      ${field('Tanggal', `<input class="input" type="date" name="date" value="${date}">`)}${field('Tindakan', `<select class="input" name="aro">${early ? '' : `<option value="principal" ${d.aro === 'principal' ? 'selected' : ''}>Perpanjang pokok, bunga ke rekening</option><option value="all" ${d.aro === 'all' ? 'selected' : ''}>Perpanjang pokok + bunga</option>`}<option value="none" ${d.aro === 'none' || early ? 'selected' : ''}>Cairkan seluruhnya</option></select>`)}
      ${field('Bunga bruto', `<input class="input num" type="number" name="gross" value="${gross}">`)}${field('PPh final dipotong', `<input class="input num" type="number" name="tax" value="${rp0(gross * num(d.taxPct) / 100)}">`)}
      ${field('Ke rekening', acctSel('toAcct', d.fromAcct || firstBank(), a => a.type === 'bank'))}${field('Bunga baru % (bila diperpanjang)', `<input class="input num" type="number" step="any" name="rate" value="${d.rate}">`)}
      ${field('Penalti / biaya', `<input class="input num" type="number" name="fee" value="0">`)}</form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-dm-ok>Catat</button>' });
  const f = $('[data-dm-f]', m.el);
  f.gross.oninput = () => { f.tax.value = rp0(num(f.gross.value) * num(d.taxPct) / 100); };
  $('[data-dm-ok]', m.el).onclick = async () => {
    const dt = f.date.value, g = rp0(f.gross.value), tx = rp0(f.tax.value), fee = rp0(f.fee.value), net = g - tx - fee, aro = f.aro.value, now = new Date().toISOString(), TD = sysAcct('time_dep').id;
    if (!await closeGuard([dt])) return;
    const lines = [{ acct: interestInc(), debit: 0, credit: g, desc: 'Bunga deposito bruto' }, { acct: sysAcct('final_tax').id, debit: tx, credit: 0, desc: 'PPh final bunga deposito' }];
    if (fee) lines.push({ acct: DB.accounts.find(a => a.code === '6-6800')?.id || interestExp(), debit: fee, credit: 0, desc: 'Penalti / biaya deposito' });
    const ops = [];
    let next = null;
    if (aro === 'none') lines.push({ acct: TD, debit: 0, credit: num(d.amount), desc: 'Pencairan pokok deposito' }, { acct: f.toAcct.value, debit: num(d.amount) + net, credit: 0, desc: 'Pencairan deposito' });
    else if (aro === 'principal') lines.push({ acct: f.toAcct.value, debit: net, credit: 0, desc: 'Bunga deposito bersih' });
    else lines.push({ acct: TD, debit: net, credit: 0, desc: 'Bunga dikapitalisasi (ARO)' });
    if (aro !== 'none') { next = { ...d, id: uid(), placeDate: dt, maturity: addMonthsKeep(dt, d.tenor || 1), amount: aro === 'all' ? num(d.amount) + net : num(d.amount), rate: num(f.rate.value), status: 'active', rolledFrom: d.id, netInterest: undefined, created: now }; ops.push({ coll: 'instruments', data: next }); }
    ops.push({ coll: 'journals', data: { id: uid(), number: nextNumber('journal'), date: dt, memo: `${aro === 'none' ? 'Pencairan' : 'Perpanjangan'} deposito ${d.bankName} ${d.number || ''}`.trim(), instrId: d.id, created: now, lines: lines.filter(l => l.debit || l.credit) } });
    ops.push({ coll: 'instruments', data: { ...d, status: aro === 'none' ? 'matured' : 'rolled', closedDate: dt, netInterest: net, grossInterest: g, rolledTo: next?.id || '' } });
    try { await commitBatch(ops, 'Jatuh tempo deposito'); toast(aro === 'none' ? 'Deposito dicairkan' : 'Deposito diperpanjang'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}

/* =========================================================
   Giro mundur (bilyet giro / cek)
   ========================================================= */
const GIRO_ST = { held: ['Belum cair', 'st-open'], cleared: ['Cair', 'st-paid'], bounced: ['Ditolak', 'st-overdue'] };
function pageGiro(params) {
  const dir = params.dir || 'in', w = can('write'), T = todayISO();
  const list = DB.instruments.filter(x => x.kind === 'giro_' + dir).sort((a, b) => (a.status === 'held' ? 0 : 1) - (b.status === 'held' ? 0 : 1) || a.dueDate.localeCompare(b.dueDate));
  const held = list.filter(g => g.status === 'held');
  return pageHead('Giro Mundur', w ? `<button class="btn primary" data-giro-new="${dir}">${icon('plus', 16)} ${dir === 'in' ? 'Terima giro' : 'Terbitkan giro'}</button>` : '', 'Bilyet giro / cek bertanggal mundur: dicatat sebagai pelunasan faktur/tagihan saat diterima/diterbitkan, lalu dipindah ke bank saat cair. Giro ditolak membuka kembali faktur/tagihannya.') + tabs(TREAS_TABS, '#/giro') +
    `<nav class="seg"><a href="#/giro?dir=in" class="${dir === 'in' ? 'active' : ''}">Giro masuk (dari pelanggan)</a><a href="#/giro?dir=out" class="${dir === 'out' ? 'active' : ''}">Giro keluar (ke pemasok)</a></nav>
    <div class="kpis row"><div class="kpi"><span>Belum cair</span><b>${money(sum(held, g => num(g.amount)))}</b></div><div class="kpi ${held.some(g => g.dueDate <= T) ? 'warn' : ''}"><span>Sudah jatuh tempo, belum cair</span><b>${held.filter(g => g.dueDate <= T).length}</b></div><div class="kpi"><span>Jatuh tempo 7 hari</span><b>${money(sum(held.filter(g => g.dueDate > T && g.dueDate <= addDays(T, 7)), g => num(g.amount)))}</b></div></div>` +
    dataTable([
      { h: 'No. giro', f: g => `<b>${esc(g.number)}</b><div class="muted small">${esc(g.bankName || '')}</div>` }, { h: dir === 'in' ? 'Pelanggan' : 'Pemasok', f: g => esc(partyName(dir === 'in' ? 'customer' : 'vendor', g.partyId)) },
      { h: dir === 'in' ? 'Diterima' : 'Diterbitkan', f: g => fmtDate(g.date) }, { h: 'Tanggal efektif', f: g => `<span class="${g.status === 'held' && g.dueDate <= T ? 'neg' : ''}">${fmtDate(g.dueDate)}</span>` },
      { h: 'Untuk', f: g => (g.docs || []).map(n => esc(n)).join(', ') }, { h: 'Jumlah', cls: 'num', f: g => money(num(g.amount)) },
      { h: 'Status', f: g => `<span class="pill ${GIRO_ST[g.status][1]}">${GIRO_ST[g.status][0]}</span>${g.bounceReason ? `<div class="muted small">${esc(g.bounceReason)}</div>` : ''}` },
      { h: '', cls: 'right', f: g => w && g.status === 'held' ? `<button class="btn sm link" data-giro-clear="${g.id}">Cair</button><button class="btn sm link danger-text" data-giro-bounce="${g.id}">Ditolak</button>` : '' },
    ], list, { empty: dir === 'in' ? 'Belum ada giro dari pelanggan.' : 'Belum ada giro yang diterbitkan.' });
}
function openGiro(dir) {
  const isIn = dir === 'in', parties = isIn ? DB.customers.filter(c => c.active !== false) : DB.vendors.filter(v => v.active !== false);
  const m = openModal({ title: isIn ? 'Terima giro dari pelanggan' : 'Terbitkan giro ke pemasok', size: 'lg', body: `<form data-giro-f class="grid g3">
      ${field(isIn ? 'Pelanggan *' : 'Pemasok *', `<select class="input" name="partyId">${options(parties, '', { blank: '— Pilih —' })}</select>`)}${field('No. giro / cek *', `<input class="input" name="number">`)}${field('Bank penerbit', `<input class="input" name="bankName">`)}
      ${field(isIn ? 'Tanggal diterima' : 'Tanggal terbit', `<input class="input" type="date" name="date" value="${todayISO()}">`)}${field('Tanggal efektif (jatuh tempo)', `<input class="input" type="date" name="dueDate" value="${addDays(todayISO(), 30)}">`)}${field('Jumlah *', `<input class="input num" type="number" name="amount">`)}
      ${field(isIn ? 'Disetor ke (saat cair)' : 'Rekening penerbit', acctSel('bankAcct', firstBank(), a => a.type === 'bank'))}
      <div class="span3" data-giro-docs><p class="muted small">Pilih ${isIn ? 'pelanggan' : 'pemasok'} untuk melihat ${isIn ? 'faktur' : 'tagihan'} terbuka.</p></div></form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-giro-ok>Simpan</button>' });
  const f = $('[data-giro-f]', m.el), box = $('[data-giro-docs]', f);
  const docs = () => isIn ? DB.invoices.filter(d => d.customerId === f.partyId.value && invoiceBalance(d) > 0.004 && (d.currency || HOME_CUR) === HOME_CUR) : DB.bills.filter(d => d.vendorId === f.partyId.value && billBalance(d) > 0.004 && (d.currency || HOME_CUR) === HOME_CUR);
  const bal = d => isIn ? invoiceBalance(d) : billBalance(d);
  const fill = () => { let left = num(f.amount.value); for (const i of $$('[data-gd]', box)) { const v = Math.min(num(i.dataset.bal), Math.max(0, left)); i.value = v || ''; left = round2(left - v); } };
  f.partyId.onchange = () => {
    const ds = docs().sort((a, b) => (a.dueDate || a.date).localeCompare(b.dueDate || b.date));
    box.innerHTML = ds.length ? `<table class="table compact"><thead><tr><th>${isIn ? 'Faktur' : 'Tagihan'}</th><th>Jatuh tempo</th><th class="num">Sisa</th><th class="num">Dilunasi</th></tr></thead><tbody>${ds.map(d => `<tr><td>${esc(d.number || '')}</td><td>${fmtDate(d.dueDate || d.date)}</td><td class="num">${money(bal(d))}</td><td style="width:160px"><input class="input num" type="number" data-gd="${d.id}" data-bal="${bal(d)}"></td></tr>`).join('')}</tbody></table>` : '<p class="muted small">Tidak ada dokumen terbuka; giro dicatat sebagai uang muka.</p>';
    if (!num(f.amount.value)) f.amount.value = round2(sum(ds, bal)) || ''; fill();
  };
  f.amount.oninput = fill;
  $('[data-giro-ok]', m.el).onclick = async () => {
    const amt = round2(num(f.amount.value)), applied = $$('[data-gd]', box).map(i => ({ docId: i.dataset.gd, amount: round2(num(i.value)) })).filter(a => a.amount > 0);
    if (!f.partyId.value || !f.number.value.trim() || !(amt > 0)) return toast('Isi pihak, nomor giro, dan jumlah', 'err');
    if (sum(applied, a => a.amount) > amt + 0.004) return toast('Pelunasan melebihi jumlah giro', 'err');
    if (!await closeGuard([f.date.value])) return;
    const g = { id: uid(), kind: 'giro_' + dir, partyId: f.partyId.value, number: f.number.value.trim(), bankName: f.bankName.value.trim(), date: f.date.value, dueDate: f.dueDate.value, amount: amt, bankAcct: f.bankAcct.value, status: 'held',
      docs: applied.map(a => (isIn ? getTxn('invoice', a.docId) : getTxn('bill', a.docId))?.number || '').filter(Boolean), created: new Date().toISOString() };
    const pay = isIn ? { id: uid(), number: nextNumber('payment'), customerId: g.partyId, date: g.date, depositAcct: sysAcct('giro_in').id, method: 'Cek / Giro', refNo: g.number, amount: amt, applied, currency: HOME_CUR, fxRate: 1, memo: `Giro ${g.number} jatuh tempo ${fmtDate(g.dueDate)}`, giroId: g.id, created: g.created }
      : { id: uid(), number: nextNumber('billPayment'), vendorId: g.partyId, date: g.date, payAcct: sysAcct('giro_out').id, method: 'Cek / Giro', refNo: g.number, amount: amt, applied, currency: HOME_CUR, fxRate: 1, memo: `Giro ${g.number} jatuh tempo ${fmtDate(g.dueDate)}`, giroId: g.id, created: g.created };
    g.payId = pay.id;
    try { await commitBatch([{ coll: 'instruments', data: g }, { coll: isIn ? 'payments' : 'billPayments', data: pay }], isIn ? 'Giro diterima' : 'Giro diterbitkan'); toast('Giro dicatat'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
async function clearGiro(id) {
  const g = DB.instruments.find(x => x.id === id); if (!g) return;
  const isIn = g.kind === 'giro_in', date = g.dueDate > todayISO() ? todayISO() : g.dueDate;
  const d = await promptDialog(`Tanggal giro <b>${esc(g.number)}</b> ${money(num(g.amount))} cair di rekening:`, { title: 'Giro cair', type: 'date', value: date, okText: 'Catat' }); if (!d) return;
  if (!await closeGuard([d])) return;
  const t = { id: uid(), number: nextNumber('transfer'), date: d, fromAcct: isIn ? sysAcct('giro_in').id : g.bankAcct, toAcct: isIn ? g.bankAcct : sysAcct('giro_out').id, amount: num(g.amount), memo: `Giro ${g.number} cair · ${partyName(isIn ? 'customer' : 'vendor', g.partyId)}`, giroId: g.id, created: new Date().toISOString() };
  try { await commitBatch([{ coll: 'transfers', data: t }, { coll: 'instruments', data: { ...g, status: 'cleared', clearedDate: d, transferId: t.id } }], 'Giro cair'); toast('Giro cair dicatat'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
}
async function bounceGiro(id) {
  const g = DB.instruments.find(x => x.id === id); if (!g) return;
  const reason = await promptDialog(`Giro <b>${esc(g.number)}</b> ditolak. Pelunasan ${g.kind === 'giro_in' ? 'faktur' : 'tagihan'} terkait akan dibatalkan sehingga ${g.kind === 'giro_in' ? 'piutang' : 'utang'} terbuka kembali. Alasan penolakan:`, { title: 'Giro ditolak', value: 'Dana tidak cukup', okText: 'Tandai ditolak' });
  if (reason == null) return;
  const coll = g.kind === 'giro_in' ? 'payments' : 'billPayments', p = DB[coll].find(x => x.id === g.payId);
  if (p && !await closeGuard([p.date])) return;
  try { await commitBatch([...(p ? [{ coll, id: p.id, delete: true }] : []), { coll: 'instruments', data: { ...g, status: 'bounced', bounceReason: reason, bouncedDate: todayISO() } }], 'Giro ditolak'); toast('Giro ditandai ditolak'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
}

/* =========================================================
   Alokasi biaya bersama
   ========================================================= */
const ALLOC_BASIS = { fixed: 'Persentase tetap', revenue: 'Proporsional pendapatan', cost: 'Proporsional biaya langsung' };
const ALLOC_DIM = { project: ['Proyek', 'projectId', 'proj'], location: ['Lokasi / departemen', 'locationId', 'loc'] };
function allocPreview(rule, month) {
  const from = month + '-01', to = monthEnd(month + "-01"), dk = ALLOC_DIM[rule.dim][2], src = new Set(rule.accts || []);
  const L = ledger().filter(x => x.date >= from && x.date <= to && !(x.type === 'journal' && DB.journals.find(j => j.id === x.id)?.allocRule === rule.id && DB.journals.find(j => j.id === x.id)?.allocMonth === month));
  const pools = {};
  for (const x of L) if (src.has(x.acct) && !x[dk]) pools[x.acct] = round2((pools[x.acct] || 0) + x.dr - x.cr);
  const targets = (rule.targets || []).filter(t => byId('classes', t.classId));
  let w = {};
  if (rule.basis === 'fixed') for (const t of targets) w[t.classId] = num(t.pct);
  else for (const x of L) {
    const t = getAcct(x.acct)?.type, k = x[dk]; if (!k || !targets.some(y => y.classId === k)) continue;
    if (rule.basis === 'revenue' && ['income', 'oi'].includes(t)) w[k] = (w[k] || 0) + x.cr - x.dr;
    if (rule.basis === 'cost' && ['cogs', 'expense', 'oe'].includes(t) && !src.has(x.acct)) w[k] = (w[k] || 0) + x.dr - x.cr;
  }
  const W = sum(targets, t => Math.max(0, w[t.classId] || 0));
  const share = targets.map(t => ({ classId: t.classId, pct: W ? Math.max(0, w[t.classId] || 0) / W : 0 }));
  const rows = Object.entries(pools).filter(([, v]) => Math.abs(v) >= 0.5).map(([acct, v]) => {
    let left = v; const parts = share.map((s, i) => { const a = i === share.length - 1 ? round2(left) : rp0(v * s.pct); left = round2(left - a); return { classId: s.classId, amount: a }; });
    return { acct, amount: v, parts };
  });
  return { rows, share, total: round2(sum(rows, r => r.amount)), ok: W > 0 && targets.length > 0, done: DB.journals.filter(j => j.allocRule === rule.id && j.allocMonth === month) };
}
function allocOps(rule, month) {
  const p = allocPreview(rule, month), F = ALLOC_DIM[rule.dim][1], ops = p.done.map(j => ({ coll: 'journals', id: j.id, delete: true }));
  if (!p.ok || !p.rows.length) return ops;
  const lines = [];
  for (const r of p.rows) {
    lines.push({ acct: r.acct, debit: r.amount < 0 ? -r.amount : 0, credit: r.amount > 0 ? r.amount : 0, desc: `Alokasi ${rule.name} (sumber)` });
    for (const x of r.parts) lines.push({ acct: r.acct, debit: x.amount > 0 ? x.amount : 0, credit: x.amount < 0 ? -x.amount : 0, desc: `Alokasi ${rule.name} → ${className(x.classId)}`, [F]: x.classId });
  }
  ops.push({ coll: 'journals', data: { id: uid(), number: p.done[0]?.number || nextNumber('journal'), date: monthEnd(month + "-01"), memo: `Alokasi biaya ${rule.name} ${periodLabel(month)}`, allocRule: rule.id, allocMonth: month, lines, created: new Date().toISOString() } });
  return ops;
}
function pageAllocations(params) {
  const month = params.m || addMonthsKeep(todayISO(), -1).slice(0, 7), w = can('write');
  const rules = DB.allocRules.slice().sort((a, b) => a.name.localeCompare(b.name));
  const prev = rules.map(r => ({ r, p: allocPreview(r, month) }));
  return pageHead('Alokasi Biaya', w ? `<button class="btn primary" data-alloc-new>${icon('plus', 16)} Aturan alokasi</button>` : '', 'Bagi biaya bersama (sewa kantor, listrik, gaji administrasi) yang belum bertanda proyek/lokasi ke proyek atau departemen, dengan persentase tetap atau proporsional pendapatan/biaya langsung.') + tabs(ACCT_TABS, '#/allocations') +
    `<div class="filters" data-filters><label class="inline-field"><span>Bulan</span><input class="input" type="month" name="m" value="${month}"></label></div>` +
    (rules.length ? prev.map(({ r, p }) => `<div class="card"><div class="card-head"><div><h3>${esc(r.name)}</h3><div class="muted small">${ALLOC_BASIS[r.basis]} · ke ${ALLOC_DIM[r.dim][0].toLowerCase()} · ${(r.accts || []).map(a => esc(acctName(a))).join(', ')}</div></div>
        <div class="row-gap">${w ? `<button class="btn sm" data-alloc-edit="${r.id}">Ubah</button>` : ''}${w && p.ok && p.rows.length ? `<button class="btn sm primary" data-alloc-run="${r.id}" data-m="${month}">${p.done.length ? 'Jalankan ulang' : 'Catat jurnal alokasi'}</button>` : ''}</div></div>
      ${p.done.length ? `<div class="alert info">Sudah dialokasikan: <a href="#" data-open="journal" data-id="${p.done[0].id}">${esc(p.done[0].number)}</a></div>` : ''}
      ${!p.ok ? '<p class="muted small">Dasar alokasi bulan ini nol (tidak ada pendapatan/biaya bertanda pada target) — periksa aturan.</p>' : p.rows.length ? `<table class="table compact"><thead><tr><th>Akun</th><th class="num">Belum teralokasi</th>${p.share.map(s => `<th class="num">${esc(className(s.classId))}<div class="muted small">${_nf.format(Math.round(s.pct * 1000) / 10)}%</div></th>`).join('')}</tr></thead>
        <tbody>${p.rows.map(x => `<tr><td>${esc(acctName(x.acct))}</td><td class="num">${money(x.amount)}</td>${x.parts.map(y => `<td class="num">${money(y.amount)}</td>`).join('')}</tr>`).join('')}</tbody></table>` : `<p class="muted small">${p.done.length ? 'Seluruh biaya sumber bulan ini sudah teralokasi.' : 'Tidak ada biaya sumber tanpa tanda pada bulan ini.'}</p>`}</div>`).join('')
      : '<div class="empty">Belum ada aturan alokasi.</div>') + '<p class="muted small">Jurnal alokasi mengkredit akun sumber tanpa tanda dan mendebit akun yang sama dengan tanda proyek/lokasi tujuan, sehingga laba rugi total tidak berubah, tetapi laporan per proyek/lokasi menampilkan bagian biaya bersama.</p>';
}
function openAllocRule(id) {
  const src = id ? byId('allocRules', id) : null;
  const r = src ? structuredClone(src) : { name: '', dim: 'location', basis: 'fixed', accts: [], targets: [] };
  const tRow = (dim, t = {}) => `<tr><td><select class="input" name="tClass">${options(classesOf(dim, t.classId), t.classId || '', { blank: '— Pilih —' })}</select></td><td style="width:120px" class="t-pct"><input class="input num" type="number" step="any" name="tPct" value="${t.pct ?? ''}"></td><td><button class="icon-btn" type="button" data-row-del>${icon('trash', 16)}</button></td></tr>`;
  const exp = DB.accounts.filter(a => ['expense', 'cogs', 'oe'].includes(a.type) && a.active !== false);
  const m = openModal({ title: src ? 'Aturan alokasi' : 'Aturan alokasi baru', size: 'lg', body: `<form data-alloc-f class="grid g3">
      ${field('Nama *', `<input class="input" name="name" value="${esc(r.name)}" placeholder="mis. Sewa kantor pusat">`)}${field('Dialokasikan ke', `<select class="input" name="dim">${Object.entries(ALLOC_DIM).map(([k, [l]]) => `<option value="${k}" ${k === r.dim ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}
      ${field('Dasar alokasi', `<select class="input" name="basis">${Object.entries(ALLOC_BASIS).map(([k, l]) => `<option value="${k}" ${k === r.basis ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}
      <div class="span3"><h4>Akun biaya sumber</h4><div class="chk-grid">${exp.map(a => `<label class="check"><input type="checkbox" name="acct" value="${a.id}" ${(r.accts || []).includes(a.id) ? 'checked' : ''}> ${esc(acctLabel(a))}</label>`).join('')}</div></div>
      <div class="span3"><h4>Tujuan</h4><table class="table compact"><thead><tr><th>Proyek / lokasi</th><th class="num t-pct">%</th><th></th></tr></thead><tbody data-targets>${(r.targets.length ? r.targets : [{}, {}]).map(t => tRow(r.dim, t)).join('')}</tbody></table><button class="btn sm" type="button" data-t-add>${icon('plus', 14)} Tujuan</button> <span class="muted small" data-t-sum></span></div></form>`,
    footer: `<div class="foot-left"><button class="btn ghost" data-close>Batal</button>${src ? `<button class="btn ghost danger-text" data-alloc-del>${icon('trash', 16)} Hapus</button>` : ''}</div><div class="foot-right"><button class="btn primary" data-alloc-ok>Simpan</button></div>` });
  const f = $('[data-alloc-f]', m.el), tb = $('[data-targets]', f);
  const upd = () => { const fixed = f.basis.value === 'fixed'; for (const c of $$('.t-pct', f)) c.style.display = fixed ? '' : 'none'; $('[data-t-sum]', f).textContent = fixed ? `Total ${_nf.format(sum($$('[name=tPct]', tb), i => num(i.value)))}%` : ''; };
  f.addEventListener('input', upd); f.basis.onchange = upd;
  f.dim.onchange = () => { tb.innerHTML = tRow(f.dim.value) + tRow(f.dim.value); upd(); };
  f.addEventListener('click', e => { if (e.target.closest('[data-t-add]')) { tb.insertAdjacentHTML('beforeend', tRow(f.dim.value)); upd(); } const d = e.target.closest('[data-row-del]'); if (d) { d.closest('tr').remove(); upd(); } });
  upd();
  $('[data-alloc-ok]', m.el).onclick = async () => {
    const out = { ...r, id: r.id || uid(), name: f.name.value.trim(), dim: f.dim.value, basis: f.basis.value, accts: $$('[name=acct]:checked', f).map(i => i.value),
      targets: $$('tr', tb).map(tr => ({ classId: $('[name=tClass]', tr).value, pct: num($('[name=tPct]', tr).value) })).filter(t => t.classId) };
    if (!out.name || !out.accts.length || out.targets.length < 1) return toast('Isi nama, minimal satu akun sumber dan satu tujuan', 'err');
    if (out.basis === 'fixed' && Math.abs(sum(out.targets, t => t.pct) - 100) > 0.01) return toast('Total persentase harus 100%', 'err');
    try { await putRecord('allocRules', out); toast('Aturan alokasi disimpan'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
  $('[data-alloc-del]', m.el)?.addEventListener('click', async () => { if (!await confirmDialog('Hapus aturan alokasi ini? Jurnal yang sudah dibuat tidak terhapus.', { okText: 'Hapus', danger: true })) return; try { await commitBatch([{ coll: 'allocRules', id: r.id, delete: true }], 'Hapus aturan alokasi'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); } });
}
async function runAlloc(id, month) {
  const r = byId('allocRules', id); if (!r) return;
  if (!await closeGuard([monthEnd(month + "-01")])) return;
  const ops = allocOps(r, month); if (!ops.length) return toast('Tidak ada yang dialokasikan');
  try { await commitBatch(ops, `Alokasi biaya ${r.name} ${month}`); toast('Jurnal alokasi dicatat'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
}

/* ---------- Pendaftaran ---------- */
ACCT_TABS.splice(ACCT_TABS.findIndex(t => t[0] === '#/budgets') + 1, 0, ['#/allocations', 'Alokasi biaya']);
OPEN_EXT.loan = id => openLoan(id);
CLICK_EXT.push(
  ['[data-loan-new]', (x, e, { W }) => W(() => openLoan(null))], ['[data-loan]', (x, e) => { e.preventDefault(); openLoan(x.dataset.loan); }],
  ['[data-loan-run]', (x, e, { W }) => W(() => runLoans(x.dataset.loanRun))], ['[data-loan-reclass]', (x, e, { W }) => W(() => reclassLoans(x.dataset.loanReclass))],
  ['[data-lease-new]', (x, e, { W }) => W(() => openLease(null))], ['[data-lease]', (x, e) => { e.preventDefault(); openLease(x.dataset.lease); }], ['[data-lease-run]', (x, e, { W }) => W(() => runLeases(x.dataset.leaseRun))],
  ['[data-dep-new]', (x, e, { W }) => W(() => openDeposit())], ['[data-dep-mature]', (x, e, { W }) => W(() => matureDeposit(x.dataset.depMature))],
  ['[data-giro-new]', (x, e, { W }) => W(() => openGiro(x.dataset.giroNew))], ['[data-giro-clear]', (x, e, { W }) => W(() => clearGiro(x.dataset.giroClear))], ['[data-giro-bounce]', (x, e, { W }) => W(() => bounceGiro(x.dataset.giroBounce))],
  ['[data-alloc-new]', (x, e, { W }) => W(() => openAllocRule(null))], ['[data-alloc-edit]', (x, e, { W }) => W(() => openAllocRule(x.dataset.allocEdit))], ['[data-alloc-run]', (x, e, { W }) => W(() => runAlloc(x.dataset.allocRun, x.dataset.m))],
);
/* Giro: hapus pembayaran giro dari formulir → kembalikan status giro */
formExt({ types: ['payment', 'billPayment'], unlink: (type, doc) => { const g = doc.giroId && DB.instruments.find(x => x.id === doc.giroId); return g && g.status === 'held' ? [{ coll: 'instruments', id: g.id, delete: true }] : []; } });
{ const prev = typeof extraTodos === 'function' ? extraTodos : () => [];
  extraTodos = function () {
    const items = prev(), T = todayISO();
    const lp = DB.loans.reduce((a, L) => a + bankLoanStatus(L).due.length, 0) + DB.leases.reduce((a, S) => a + leaseStatus(S).due.length, 0);
    if (lp) items.push(`${icon('bank', 16)} <span><b>${lp} jurnal angsuran/sewa</b> jatuh tempo belum dicatat</span><a class="btn sm" href="#/financing">Lihat</a>`);
    const dm = deposits().filter(d => d.status === 'active' && d.maturity <= addDays(T, 7)).length;
    if (dm) items.push(`${icon('bank', 16)} <span><b>${dm} deposito</b> jatuh tempo dalam 7 hari</span><a class="btn sm" href="#/time-deposits">Lihat</a>`);
    const gd = DB.instruments.filter(g => g.kind?.startsWith('giro_') && g.status === 'held' && g.dueDate <= T).length;
    if (gd) items.push(`${icon('bank', 16)} <span><b>${gd} giro</b> sudah jatuh tempo, belum dicatat cair</span><a class="btn sm" href="#/giro">Lihat</a>`);
    return items;
  };
}
REPORTS.push({ group: 'Pembiayaan & treasury', items: [
  ['loan_sched', 'Jadwal Angsuran Pinjaman', 'Seluruh angsuran per pinjaman: pokok, bunga, sisa pokok, dan status pencatatan.'],
  ['debt_maturity', 'Profil Jatuh Tempo Utang', 'Pokok pinjaman & liabilitas sewa per tahun jatuh tempo, bagian lancar dan jangka panjang.'],
  ['lease_note', 'Catatan Sewa PSAK 73', 'Mutasi aset hak guna dan liabilitas sewa selama periode.'],
  ['giro_list', 'Daftar Giro Mundur', 'Giro masuk & keluar per tanggal efektif dan status.'],
] });
Object.assign(REPORT_META, { loan_sched: { title: 'Jadwal Angsuran Pinjaman', desc: '' }, debt_maturity: { title: 'Profil Jatuh Tempo Utang', desc: '' }, lease_note: { title: 'Catatan Sewa PSAK 73', desc: '' }, giro_list: { title: 'Daftar Giro Mundur', desc: '' } });
ASOF_REPORTS.push('loan_sched', 'debt_maturity', 'giro_list');
Object.assign(REPORT_EXT, {
  loan_sched(r, { asOf }) {
    const rows = []; for (const L of DB.loans) { const s = bankLoanStatus(L, asOf); for (const x of s.sch) rows.push({ L, x, done: s.done.has(x.k) }); }
    const cols = [{ h: 'Pinjaman', f: y => esc(y.L.name), csv: y => y.L.name }, { h: 'Ke-', cls: 'num', f: y => y.x.k, csv: y => y.x.k }, { h: 'Jatuh tempo', f: y => fmtDate(y.x.due), csv: y => y.x.due },
      ...[['prin', 'Pokok'], ['int', 'Bunga'], ['pay', 'Angsuran'], ['bal', 'Sisa pokok']].map(([k, h]) => ({ h, cls: 'num', f: y => money(y.x[k], false), csv: y => y.x[k] })), { h: 'Status', f: y => y.done ? 'Dicatat' : y.x.due <= asOf ? 'Terlambat dicatat' : '', csv: y => y.done ? 'dicatat' : '' }];
    r.html = gridTable(cols, rows); r.csv = gridCSV(cols, rows);
  },
  debt_maturity(r, { asOf }) {
    const g = {};
    const add = (y, k, v) => { (g[y] = g[y] || { y, loan: 0, lease: 0 })[k] += v; };
    for (const L of DB.loans) { const s = bankLoanStatus(L, asOf); for (const x of s.sch) if (!s.done.has(x.k) && x.due > asOf) add(x.due.slice(0, 4), 'loan', x.prin); }
    for (const S of DB.leases) { const c = leaseCalc(S); for (const x of c.rows) if (x.end > asOf && x.pay) add(x.end.slice(0, 4), 'lease', x.pay); }
    const rows = Object.values(g).sort((a, b) => a.y.localeCompare(b.y));
    const cols = [{ h: 'Tahun', f: x => x.y, csv: x => x.y }, { h: 'Pokok pinjaman', cls: 'num', f: x => money(x.loan, false), csv: x => x.loan }, { h: 'Pembayaran sewa (tidak didiskonto)', cls: 'num', f: x => money(x.lease, false), csv: x => x.lease }, { h: 'Total', cls: 'num', f: x => money(x.loan + x.lease, false), csv: x => x.loan + x.lease }];
    r.html = gridTable(cols, rows); r.csv = gridCSV(cols, rows);
  },
  lease_note(r, { range }) {
    const rows = DB.leases.map(S => {
      const c = leaseCalc(S), inP = x => x.end >= range.from && x.end <= range.to, before = c.rows.filter(x => x.end < range.from).at(-1), last = c.rows.filter(x => x.end <= range.to).at(-1);
      const started = S.startDate >= range.from && S.startDate <= range.to;
      return { S, rouOpen: before ? before.rouNet : (S.startDate < range.from ? c.rou : 0), add: started ? c.rou : 0, dep: sum(c.rows.filter(inP), x => x.dep), rouClose: last ? last.rouNet : (S.startDate <= range.to ? c.rou : 0),
        lOpen: before ? before.bal : (S.startDate < range.from ? c.pv : 0), lAdd: started ? c.pv : 0, int: sum(c.rows.filter(inP), x => x.int), pay: sum(c.rows.filter(inP), x => x.pay), lClose: last ? last.bal : (S.startDate <= range.to ? c.pv : 0) };
    });
    const cols = [{ h: 'Kontrak', f: x => esc(x.S.name), csv: x => x.S.name }, ...[['rouOpen', 'ROU awal'], ['add', 'Penambahan'], ['dep', 'Penyusutan'], ['rouClose', 'ROU akhir'], ['lOpen', 'Liabilitas awal'], ['lAdd', 'Penambahan'], ['int', 'Bunga'], ['pay', 'Pembayaran'], ['lClose', 'Liabilitas akhir']].map(([k, h]) => ({ h, cls: 'num', f: x => money(x[k], false), csv: x => x[k] }))];
    r.html = gridTable(cols, rows); r.csv = gridCSV(cols, rows);
  },
  giro_list(r, { asOf }) {
    const rows = DB.instruments.filter(g => g.kind?.startsWith('giro_')).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
    const cols = [{ h: 'Arah', f: g => g.kind === 'giro_in' ? 'Masuk' : 'Keluar', csv: g => g.kind }, { h: 'No.', f: g => esc(g.number), csv: g => g.number }, { h: 'Pihak', f: g => esc(partyName(null, g.partyId)), csv: g => partyName(null, g.partyId) },
      { h: 'Tanggal', f: g => fmtDate(g.date), csv: g => g.date }, { h: 'Efektif', f: g => fmtDate(g.dueDate), csv: g => g.dueDate }, { h: 'Jumlah', cls: 'num', f: g => money(num(g.amount), false), csv: g => num(g.amount) },
      { h: 'Status', f: g => GIRO_ST[g.status][0] + (g.status === 'held' && g.dueDate <= asOf ? ' (lewat jatuh tempo)' : ''), csv: g => g.status }];
    r.html = gridTable(cols, rows); r.csv = gridCSV(cols, rows);
  },
});
