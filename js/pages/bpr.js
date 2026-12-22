/* =========================================================
   Batch BU — Bank Perekonomian Rakyat (BPR)
   1. Dana pihak ketiga: rekening tabungan & deposito per nasabah, setoran/penarikan, bunga harian (saldo harian ×
      suku bunga / 365) dikreditkan tiap akhir bulan, PPh final 20% atas bunga bila saldo di atas batas, peringatan suku
      bunga di atas tingkat bunga penjaminan LPS, premi penjaminan LPS per semester
   2. Kredit: pencairan dengan provisi (ditangguhkan & diamortisasi), jadwal anuitas, angsuran dialokasikan ke bunga
      lalu pokok, hari tunggakan → kolektibilitas (Lancar, DPK, Kurang Lancar, Diragukan, Macet; batas hari dapat
      diatur), PPAP umum & khusus dengan pengurang agunan, hapus buku kredit macet & penerimaan kembali
   3. Rasio: LDR, NPL bruto/neto, perkiraan KPMM
   ========================================================= */
Object.assign(IND_MODS, {
  bpr: ['BPR', 'Tabungan & deposito dengan bunga harian, PPh final bunga, premi LPS; kredit dengan provisi, kolektibilitas & PPAP, hapus buku; LDR, NPL, KPMM.', '#/bpr'],
});
Object.assign(IND_ACCTS, {
  bpr: [['1-1201', 'Kredit yang Diberikan', 'oca', 'bpr_loan'], ['1-1202', 'Penyisihan Penghapusan Aset Produktif (PPAP)', 'oca', 'bpr_ppap'], ['2-2466', 'Tabungan', 'ocl', 'bpr_sav'], ['2-2467', 'Deposito Berjangka', 'ocl', 'bpr_dep'], ['2-2468', 'Pendapatan Provisi Kredit Ditangguhkan', 'ocl', 'bpr_fee_def'],
    ['4-4632', 'Pendapatan Bunga Kredit', 'income', 'bpr_int_inc'], ['4-4633', 'Pendapatan Provisi Kredit', 'income', 'bpr_fee'], ['5-5197', 'Beban Bunga Tabungan & Deposito', 'cogs', 'bpr_int_exp'], ['6-6832', 'Beban Penyisihan Kerugian Kredit', 'expense', 'bpr_ppap_exp'], ['6-6833', 'Beban Premi Penjaminan LPS', 'expense', 'bpr_lps'], ['7-7470', 'Penerimaan Kredit yang Dihapusbukukan', 'oi', 'bpr_recov']],
});
const bpA = k => sysAcct(k)?.id || '';
const bpJ = (date, memo, lines, extra = {}, alloc) => ({ id: uid(), number: (alloc || numberAllocator())('journal'), date, memo, created: new Date().toISOString(), ...extra, lines: lines.map(l => ({ ...l, debit: round2(l.debit || 0), credit: round2(l.credit || 0) })).filter(l => l.debit || l.credit) });
const BPR_DEF = { taxPct: 20, taxMin: 7500000, lpsMax: 6.75, lpsPct: 0.1, feePct: 1, days: [30, 90, 120, 180], ppap: { L: 0.5, DPK: 3, KL: 10, D: 50, M: 100 } };
const bprCfg = () => { const c = { ...BPR_DEF, ...(DB.company.bpr || {}) }; return { ...c, ppap: { ...BPR_DEF.ppap, ...(c.ppap || {}) } }; };
const BPR_COLL = { L: ['Lancar', 'st-paid'], DPK: ['Dalam perhatian khusus', 'st-partial'], KL: ['Kurang lancar', 'st-overdue'], D: ['Diragukan', 'st-overdue'], M: ['Macet', 'st-overdue'] };
const BPR_KIND = { tab: 'Tabungan', dep: 'Deposito' };

/* ---------- Dana pihak ketiga ---------- */
const bprBal = (a, asOf = '9999-12-31') => round2(sum((a.moves || []).filter(m => m.date <= asOf), m => ['wd', 'tax'].includes(m.kind) ? -num(m.amount) : num(m.amount)));
function bprMoveOps(a, { date, kind, amount, bank }, alloc = numberAllocator()) {
  amount = round2(num(amount)); if (!(amount > 0)) throw new Error('Isi jumlah');
  if (kind === 'wd' && amount > bprBal(a, '9999-12-31') + 0.001) throw new Error(`Saldo hanya ${money(bprBal(a))}`);
  if (kind === 'wd' && a.kind === 'dep' && date < a.maturity && round2(bprBal(a) - amount) > 0) throw new Error('Deposito hanya dapat dicairkan seluruhnya sebelum jatuh tempo');
  const acct = bpA(a.kind === 'dep' ? 'bpr_dep' : 'bpr_sav'), bk = bank || firstBank(), nm = `${BPR_KIND[a.kind]} ${a.number} — ${partyName('customers', a.customerId)}`;
  const j = bpJ(date, `${kind === 'wd' ? 'Penarikan' : 'Setoran'} ${nm}`, kind === 'wd' ? [{ acct, debit: amount, credit: 0 }, { acct: bk, debit: 0, credit: amount }] : [{ acct: bk, debit: amount, credit: 0 }, { acct, debit: 0, credit: amount }], { bprAcctId: a.id }, alloc);
  return [{ coll: 'journals', data: j }, { coll: 'bprAccounts', data: { ...a, moves: [...(a.moves || []), { date, kind, amount, journalId: j.id }], ...(kind === 'wd' && round2(bprBal(a) - amount) === 0 && a.kind === 'dep' ? { status: 'closed' } : {}) } }];
}
/* Bunga bulan berjalan dari saldo harian; PPh final bila saldo akhir di atas batas */
function bprInterestCalc(a, from, to, cfg = bprCfg()) {
  let s = 0; for (let d = from; d <= to; d = addDays(d, 1)) s += Math.max(0, bprBal(a, d));
  const gross = Math.round(s * num(a.rate) / 100 / 365), tax = bprBal(a, to) > num(cfg.taxMin) ? Math.round(gross * num(cfg.taxPct) / 100) : 0;
  return { gross, tax };
}

/* ---------- Kredit ---------- */
function bprSchedule(l) {
  const r = num(l.rate) / 1200, n = Math.round(num(l.tenor)), P = num(l.principal), inst = r ? Math.round(P * r / (1 - Math.pow(1 + r, -n))) : Math.round(P / n), out = []; let bal = P;
  for (let i = 1; i <= n; i++) { const int = Math.round(bal * r), prin = i === n ? bal : inst - int; bal = round2(bal - prin); out.push({ n: i, due: addMonthsKeep(l.start, i), int, prin, inst: round2(int + prin), bal }); }
  return out;
}
const bprPaid = (l, k, asOf = '9999-12-31') => round2(sum((l.payments || []).filter(p => p.date <= asOf), p => num(p[k])));
const bprOut = (l, asOf = '9999-12-31') => l.status === 'wo' && (l.woDate || '') <= asOf ? 0 : round2(num(l.principal) - bprPaid(l, 'prin', asOf));
/* Hari tunggakan dari angsuran tertua yang belum tertutup */
function bprDpd(l, asOf = todayISO()) {
  const paid = bprPaid(l, 'prin', asOf) + bprPaid(l, 'int', asOf); let cum = 0;
  for (const s of l.schedule || bprSchedule(l)) { cum += s.inst; if (cum > paid + 0.5) return s.due < asOf ? daysBetween(s.due, asOf) : 0; }
  return 0;
}
function bprColl(l, asOf = todayISO(), cfg = bprCfg()) { const d = bprDpd(l, asOf), [a, b, c, e] = cfg.days; return d <= a ? 'L' : d <= b ? 'DPK' : d <= c ? 'KL' : d <= e ? 'D' : 'M'; }
function bprLoanOps(l, alloc = numberAllocator()) {
  if (!l.customerId || !(num(l.principal) > 0) || !(num(l.tenor) > 0) || !(num(l.rate) >= 0)) throw new Error('Isi debitur, plafon, tenor, dan bunga');
  const fee = Math.round(num(l.principal) * num(l.feePct) / 100), x = { ...l, principal: round2(l.principal), fee, feeAmort: 0, payments: [], status: 'active' }; x.schedule = bprSchedule(x);
  const j = bpJ(l.start, `Pencairan kredit ${l.number} — ${partyName('customers', l.customerId)}`, [{ acct: bpA('bpr_loan'), debit: x.principal, credit: 0 }, { acct: l.bank || firstBank(), debit: 0, credit: round2(x.principal - fee) }, { acct: bpA('bpr_fee_def'), debit: 0, credit: fee, desc: `Provisi ${l.feePct}%` }], { bprLoanId: l.id }, alloc);
  return [{ coll: 'journals', data: j }, { coll: 'bprLoans', data: { ...x, journalId: j.id } }];
}
/* Alokasi pembayaran: bunga & pokok per angsuran secara berurutan, kelebihan menjadi pelunasan dipercepat */
function bprPayAlloc(l, amount) {
  let pi = bprPaid(l, 'int'), pp = bprPaid(l, 'prin'), a = round2(num(amount)), int = 0, prin = 0, ci = 0, cp = 0;
  for (const s of l.schedule) { ci += s.int; cp += s.prin; if (a <= 0) break;
    const ui = Math.max(0, Math.min(s.int, ci - pi)), x = Math.min(a, ui); a = round2(a - x); int += x; pi += x;
    const up = Math.max(0, Math.min(s.prin, cp - pp)), y = Math.min(a, up); a = round2(a - y); prin += y; pp += y; }
  return { int: round2(int), prin: round2(prin), left: a };
}
function bprPayOps(l, { date, amount, bank }, alloc = numberAllocator()) {
  amount = round2(num(amount)); if (!(amount > 0)) throw new Error('Isi jumlah');
  const bk = bank || firstBank();
  if (l.status === 'wo') { const j = bpJ(date, `Penerimaan kredit hapus buku ${l.number}`, [{ acct: bk, debit: amount, credit: 0 }, { acct: bpA('bpr_recov'), debit: 0, credit: amount }], { bprLoanId: l.id }, alloc);
    return [{ coll: 'journals', data: j }, { coll: 'bprLoans', data: { ...l, recoveries: [...(l.recoveries || []), { date, amount, journalId: j.id }] } }]; }
  const A = bprPayAlloc(l, amount); if (A.left > 0.5) throw new Error(`Melebihi kewajiban debitur (lebih ${money(A.left)})`);
  const j = bpJ(date, `Angsuran kredit ${l.number}`, [{ acct: bk, debit: amount, credit: 0 }, { acct: bpA('bpr_loan'), debit: 0, credit: A.prin, desc: 'Pokok' }, { acct: bpA('bpr_int_inc'), debit: 0, credit: A.int, desc: 'Bunga' }], { bprLoanId: l.id }, alloc);
  const x = { ...l, payments: [...(l.payments || []), { date, prin: A.prin, int: A.int, journalId: j.id }] }; if (bprOut(x) <= 0) x.status = 'paid';
  return [{ coll: 'journals', data: j }, { coll: 'bprLoans', data: x }];
}
/* PPAP: umum (Lancar) atas baki debet, khusus atas baki debet dikurangi agunan */
function bprPpapReq(l, asOf, cfg = bprCfg()) {
  const out = bprOut(l, asOf); if (!(out > 0)) return { coll: 'L', base: 0, req: 0, out: 0 };
  const c = bprColl(l, asOf, cfg), base = c === 'L' ? out : Math.max(0, out - num(l.collateral));
  return { coll: c, out, base, req: Math.round(base * num(cfg.ppap[c]) / 100) };
}
function bprWriteOffOps(l, date, alloc = numberAllocator()) {
  if (bprColl(l, date) !== 'M') throw new Error('Hanya kredit berkolektibilitas Macet yang dapat dihapus buku');
  const out = bprOut(l, date), have = -acctBalance(bpA('bpr_ppap'), null, date), use = Math.min(out, Math.max(0, have)), fee = round2(num(l.fee) - num(l.feeAmort));
  const j = bpJ(date, `Hapus buku kredit ${l.number} — ${partyName('customers', l.customerId)}`, [{ acct: bpA('bpr_ppap'), debit: use, credit: 0, desc: 'Dibebankan ke PPAP' }, { acct: bpA('bpr_ppap_exp'), debit: round2(out - use), credit: 0, desc: 'Kekurangan PPAP' }, { acct: bpA('bpr_loan'), debit: 0, credit: out }, { acct: bpA('bpr_fee_def'), debit: fee, credit: 0 }, { acct: bpA('bpr_fee'), debit: 0, credit: fee, desc: 'Sisa provisi ditangguhkan' }], { bprLoanId: l.id }, alloc);
  return [{ coll: 'journals', data: j }, { coll: 'bprLoans', data: { ...l, status: 'wo', woDate: date, woAmount: out, woJournal: j.id, feeAmort: num(l.fee) } }];
}
/* Tutup bulan: bunga DPK, amortisasi provisi, penyesuaian PPAP */
function bprMonthOps(month, alloc = numberAllocator()) {
  if (month > todayISO().slice(0, 7)) throw new Error('Bulan belum berjalan');
  if (DB.journals.some(j => j.bprMonth === month)) throw new Error(`Bulan ${month} sudah ditutup`);
  const me = monthEnd(month + '-01'), end = me < todayISO() ? me : todayISO(), from = month + '-01', cfg = bprCfg(), ops = [], lines = []; let gS = 0, gD = 0, tS = 0, tD = 0;
  for (const a of DB.bprAccounts.filter(a => a.openDate <= end)) {
    const I = bprInterestCalc(a, a.openDate > from ? a.openDate : from, end, cfg); if (!I.gross) continue;
    if (a.kind === 'dep') { gD += I.gross; tD += I.tax; } else { gS += I.gross; tS += I.tax; }
    ops.push({ coll: 'bprAccounts', data: { ...a, moves: [...(a.moves || []), { date: end, kind: 'int', amount: I.gross }, ...(I.tax ? [{ date: end, kind: 'tax', amount: I.tax }] : [])] } });
  }
  if (gS + gD) lines.push({ acct: bpA('bpr_int_exp'), debit: gS + gD, credit: 0, desc: 'Bunga tabungan & deposito' }, { acct: bpA('bpr_sav'), debit: 0, credit: gS - tS, desc: 'Bunga tabungan neto' }, { acct: bpA('bpr_dep'), debit: 0, credit: gD - tD, desc: 'Bunga deposito neto' }, { acct: sysAcct('pph42').id, debit: 0, credit: tS + tD, desc: `PPh final ${cfg.taxPct}% bunga simpanan` });
  let fee = 0; const L = DB.bprLoans.map(l => ({ ...l }));
  for (const l of L) { if (!['active', 'paid'].includes(l.status) || l.start > end || !(num(l.fee) > num(l.feeAmort))) continue; const rest = round2(num(l.fee) - num(l.feeAmort)), f = l.status === 'paid' ? rest : Math.min(rest, Math.round(num(l.fee) / num(l.tenor))); l.feeAmort = round2(num(l.feeAmort) + f); fee += f; l._chg = true; }
  if (fee) lines.push({ acct: bpA('bpr_fee_def'), debit: fee, credit: 0 }, { acct: bpA('bpr_fee'), debit: 0, credit: fee, desc: 'Amortisasi provisi kredit' });
  const req = sum(L.filter(l => l.status === 'active'), l => bprPpapReq(l, end, cfg).req), have = -acctBalance(bpA('bpr_ppap'), null, end), d = round2(req - have);
  if (d) lines.push(...(d > 0 ? [{ acct: bpA('bpr_ppap_exp'), debit: d, credit: 0, desc: 'Pembentukan PPAP' }, { acct: bpA('bpr_ppap'), debit: 0, credit: d }] : [{ acct: bpA('bpr_ppap'), debit: -d, credit: 0 }, { acct: bpA('bpr_ppap_exp'), debit: 0, credit: -d, desc: 'Pemulihan PPAP' }]));
  if (!lines.length) return [];
  return [{ coll: 'journals', data: bpJ(end, `Tutup bulan BPR ${periodName(month)}`, lines, { bprMonth: month, bprPpap: req }, alloc) }, ...ops, ...L.filter(l => l._chg).map(({ _chg, ...l }) => ({ coll: 'bprLoans', data: l }))];
}
/* Premi LPS per semester: rata-rata saldo akhir bulan simpanan × tarif */
function bprLpsOps(year, half, date, bank, alloc = numberAllocator()) {
  const key = `${year}-S${half}`; if (DB.journals.some(j => j.bprLps === key)) throw new Error(`Premi ${key} sudah dibayar`);
  const ms = [1, 2, 3, 4, 5, 6].map(i => `${year}-${String((half - 1) * 6 + i).padStart(2, '0')}`).filter(m => m <= todayISO().slice(0, 7));
  const avg = ms.length ? sum(ms, m => { const e = monthEnd(m + '-01') < todayISO() ? monthEnd(m + '-01') : todayISO(); return acctBalance(bpA('bpr_sav'), null, e) + acctBalance(bpA('bpr_dep'), null, e); }) / ms.length : 0, p = Math.round(avg * num(bprCfg().lpsPct) / 100);
  if (!(p > 0)) return [];
  return [{ coll: 'journals', data: bpJ(date, `Premi penjaminan LPS semester ${half} ${year} (${bprCfg().lpsPct}% × rata-rata simpanan ${money(Math.round(avg))})`, [{ acct: bpA('bpr_lps'), debit: p, credit: 0 }, { acct: bank || firstBank(), debit: 0, credit: p }], { bprLps: key }, alloc) }];
}
function bprRatios(asOf = todayISO()) {
  const cfg = bprCfg(), dpk = acctBalance(bpA('bpr_sav'), null, asOf) + acctBalance(bpA('bpr_dep'), null, asOf), loans = acctBalance(bpA('bpr_loan'), null, asOf), ppap = -acctBalance(bpA('bpr_ppap'), null, asOf);
  const R = DB.bprLoans.filter(l => l.status === 'active').map(l => bprPpapReq(l, asOf, cfg)), npl = sum(R.filter(r => ['KL', 'D', 'M'].includes(r.coll)), r => r.out), nplPpap = sum(R.filter(r => ['KL', 'D', 'M'].includes(r.coll)), r => r.req);
  let eq = 0; for (const a of DB.accounts) { const c = ATYPE[a.type]?.cls; if (c === 'asset') eq += acctBalance(a.id, null, asOf); else if (c === 'liability') eq -= acctBalance(a.id, null, asOf); }
  const atmr = Math.max(0, loans - ppap), by = {}; for (const r of R) by[r.coll] = round2((by[r.coll] || 0) + r.out);
  const pct = (a, b) => b ? Math.round(a / b * 10000) / 100 : 0;
  return { dpk: round2(dpk), loans: round2(loans), ppap: round2(ppap), ldr: pct(loans, dpk), npl: round2(npl), nplGross: pct(npl, loans), nplNet: pct(Math.max(0, npl - nplPpap), loans), eq: round2(eq), kpmm: pct(eq, atmr), req: round2(sum(R, r => r.req)), by };
}
function pageBpr(params) {
  const head = pageHead('BPR', '', 'Bank Perekonomian Rakyat: simpanan nasabah (tabungan & deposito) dan penyaluran kredit. Tutup bulan menghitung bunga simpanan dari saldo harian, mengamortisasi provisi, dan menyesuaikan PPAP menurut kolektibilitas.') + indTabs('#/bpr');
  if (!indOn('bpr')) return head + indGate('bpr');
  const w = can('write'), T = todayISO(), v = params.v || 'loans', cfg = bprCfg(), R = bprRatios(T);
  const top = head + `<div class="filters">${w ? `<button class="btn primary" data-bpr-loan>${icon('plus', 16)} Kredit</button><button class="btn" data-bpr-acct>${icon('plus', 16)} Rekening simpanan</button><button class="btn" data-bpr-month>Tutup bulan</button><button class="btn" data-bpr-lps>Premi LPS</button>` : ''}${can('admin') ? `<button class="btn" data-bpr-cfg>${icon('gear', 16)} Pengaturan</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Dana pihak ketiga</span><b>${money(R.dpk)}</b></div><div class="kpi"><span>Kredit (baki debet)</span><b>${money(R.loans)}</b><small>PPAP ${money(R.ppap)}${Math.abs(R.req - R.ppap) >= 1 ? ` · wajib ${money(R.req)}` : ''}</small></div><div class="kpi ${R.ldr > 94 ? 'warn' : ''}"><span>LDR</span><b>${R.ldr}%</b></div>
      <div class="kpi ${R.nplGross > 5 ? 'warn' : ''}"><span>NPL bruto</span><b>${R.nplGross}%</b><small>neto ${R.nplNet}%</small></div><div class="kpi ${R.kpmm < 12 ? 'warn' : ''}"><span>KPMM (perkiraan)</span><b>${R.kpmm}%</b><small>modal ${money(R.eq)}</small></div></div>` +
    `<nav class="seg">${[['loans', 'Kredit'], ['dpk', 'Tabungan & deposito'], ['coll', 'Kolektibilitas']].map(([k, l]) => `<a href="#/bpr?v=${k}" class="${v === k ? 'active' : ''}">${l}</a>`).join('')}</nav>`;
  if (v === 'dpk') return top + dataTable([{ h: 'Rekening', f: a => `<b>${esc(a.number)}</b><div class="muted small">${BPR_KIND[a.kind]}${a.kind === 'dep' ? ` · ${a.term} bln · jatuh tempo ${fmtDate(a.maturity)}` : ''}</div>` }, { h: 'Nasabah', f: a => esc(partyName('customers', a.customerId)) },
    { h: 'Bunga', cls: 'num', f: a => `${a.rate}%${num(a.rate) > num(cfg.lpsMax) ? '<div class="small neg">di atas bunga penjaminan LPS</div>' : ''}` }, { h: 'Saldo', cls: 'num', f: a => money(bprBal(a)) }, { h: 'Bunga diterima', cls: 'num', f: a => money(sum((a.moves || []).filter(m => m.kind === 'int'), m => num(m.amount))) },
    { h: '', cls: 'right', f: a => w && a.status !== 'closed' ? `<button class="btn sm" data-bpr-dep="${a.id}">Setor</button> <button class="btn sm" data-bpr-wd="${a.id}">Tarik</button>` : a.status === 'closed' ? '<span class="status st-void">Ditutup</span>' : '' }], DB.bprAccounts.slice().sort((a, b) => a.number.localeCompare(b.number)), { empty: 'Belum ada rekening simpanan.' }) +
    `<p class="muted small">PPh final ${cfg.taxPct}% atas bunga bila saldo di atas ${money(cfg.taxMin)}. Simpanan dengan suku bunga di atas ${cfg.lpsMax}% tidak dijamin LPS.</p>`;
  if (v === 'coll') { const L = DB.bprLoans.filter(l => l.status === 'active').map(l => ({ l, ...bprPpapReq(l, T, cfg) }));
    return top + dataTable([{ h: 'Kolektibilitas', f: k => `<span class="status ${BPR_COLL[k][1]}">${BPR_COLL[k][0]}</span>` }, { h: 'Debitur', cls: 'num', f: k => String(L.filter(x => x.coll === k).length) }, { h: 'Baki debet', cls: 'num', f: k => money(sum(L.filter(x => x.coll === k), x => x.out)) }, { h: '% PPAP', cls: 'num', f: k => cfg.ppap[k] + '%' }, { h: 'Dasar', cls: 'num', f: k => money(sum(L.filter(x => x.coll === k), x => x.base)) }, { h: 'PPAP wajib', cls: 'num', f: k => money(sum(L.filter(x => x.coll === k), x => x.req)) }], Object.keys(BPR_COLL)) +
      `<p class="muted small">Batas hari tunggakan: Lancar ≤ ${cfg.days[0]}, DPK ≤ ${cfg.days[1]}, Kurang lancar ≤ ${cfg.days[2]}, Diragukan ≤ ${cfg.days[3]}, Macet di atasnya (dapat diatur). PPAP khusus dihitung dari baki debet dikurangi nilai agunan.</p>`; }
  return top + dataTable([{ h: 'Kredit', f: l => `<b>${esc(l.number)}</b><div class="muted small">${fmtDate(l.start)} · ${l.tenor} bln · ${l.rate}% p.a.</div>` }, { h: 'Debitur', f: l => esc(partyName('customers', l.customerId)) }, { h: 'Plafon', cls: 'num', f: l => money(l.principal) }, { h: 'Angsuran', cls: 'num', f: l => money(l.schedule?.[0]?.inst || 0) },
    { h: 'Baki debet', cls: 'num', f: l => l.status === 'wo' ? `<span class="muted">dihapus buku ${money(l.woAmount)}</span>` : money(bprOut(l)) }, { h: 'Tunggakan', cls: 'num', f: l => l.status === 'active' ? (bprDpd(l, T) ? bprDpd(l, T) + ' hari' : '—') : '' },
    { h: 'Kolektibilitas', f: l => l.status === 'active' ? (c => `<span class="status ${BPR_COLL[c][1]}">${BPR_COLL[c][0]}</span>`)(bprColl(l, T, cfg)) : l.status === 'paid' ? '<span class="status st-paid">Lunas</span>' : '<span class="status st-void">Hapus buku</span>' },
    { h: '', cls: 'right', f: l => w && l.status !== 'paid' ? `<button class="btn sm" data-bpr-pay="${l.id}">${l.status === 'wo' ? 'Penerimaan' : 'Bayar'}</button>${l.status === 'active' && bprColl(l, T, cfg) === 'M' ? ` <button class="btn sm ghost" data-bpr-wo="${l.id}">Hapus buku</button>` : ''}` : '' }], DB.bprLoans.slice().sort((a, b) => b.start.localeCompare(a.start)), { empty: 'Belum ada kredit.' });
}
CLICK_EXT.push(
  ['[data-bpr-acct]', (x, e, { W }) => W(() => { const d = todayISO(), cfg = bprCfg();
    const m = openModal({ title: 'Rekening simpanan', body: `<form data-bpra class="grid g3" onsubmit="return false">${field('Jenis', '<select class="input" name="kind"><option value="tab">Tabungan</option><option value="dep">Deposito</option></select>')}${field('Nasabah *', `<select class="input" name="customerId">${options(DB.customers.filter(c => c.active !== false), '', { blank: 'Pilih nasabah' })}</select>`)}${field('Tanggal buka', `<input class="input" type="date" name="date" value="${d}">`)}${field('Suku bunga (% p.a.)', `<input class="input num" type="number" step="0.01" name="rate" value="3">`)}${field('Jangka waktu deposito (bulan)', '<input class="input num" type="number" name="term" value="3">')}${field('Setoran awal *', '<input class="input num" type="number" name="amount">')}</form><p class="muted small">Tingkat bunga penjaminan LPS ${cfg.lpsMax}%.</p>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Buka rekening</button>' });
    $('[data-ok]', m.el).onclick = async () => { const f = $('[data-bpra]', m.el), k = f.kind.value, n = DB.bprAccounts.filter(a => a.kind === k).length + 1;
      const a = { id: uid(), number: `${k === 'dep' ? 'DEP' : 'TAB'}-${String(n).padStart(6, '0')}`, kind: k, customerId: f.customerId.value, rate: num(f.rate.value), openDate: f.date.value, term: k === 'dep' ? Math.max(1, num(f.term.value)) : 0, maturity: k === 'dep' ? addMonthsKeep(f.date.value, Math.max(1, num(f.term.value))) : '', moves: [], status: 'open' };
      if (!a.customerId) return toast('Pilih nasabah', 'err');
      try { const ops = bprMoveOps(a, { date: a.openDate, kind: 'dep', amount: f.amount.value }); if (!await closeGuard([a.openDate])) return; await commitBatch(ops, 'Rekening ' + a.number); m.close(); toast('Rekening ' + a.number + ' dibuka'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }; })],
  ...[['dep', 'Setoran'], ['wd', 'Penarikan']].map(([k, l]) => [`[data-bpr-${k}]`, (x, e, { W }) => W(async () => { const a = byId('bprAccounts', x.dataset['bpr' + k[0].toUpperCase() + k.slice(1)]), d = todayISO(), v = await promptDialog(`${l} ${a.number} (saldo ${money(bprBal(a))}):`, { title: l, type: 'number', value: k === 'wd' && a.kind === 'dep' ? String(bprBal(a)) : '' }); if (v == null) return;
    try { const ops = bprMoveOps(a, { date: d, kind: k, amount: v }); if (!await closeGuard([d])) return; await commitBatch(ops, l); toast(l + ' dicatat'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })]),
  ['[data-bpr-loan]', (x, e, { W }) => W(() => { const d = todayISO(), cfg = bprCfg();
    const m = openModal({ title: 'Kredit baru', body: `<form data-bprl class="grid g3" onsubmit="return false">${field('Debitur *', `<select class="input" name="customerId">${options(DB.customers.filter(c => c.active !== false), '', { blank: 'Pilih debitur' })}</select>`)}${field('Tanggal pencairan', `<input class="input" type="date" name="start" value="${d}">`)}${field('Plafon *', '<input class="input num" type="number" name="principal">')}${field('Tenor (bulan) *', '<input class="input num" type="number" name="tenor" value="12">')}${field('Bunga (% p.a., anuitas)', '<input class="input num" type="number" step="0.01" name="rate" value="18">')}${field('Provisi (%)', `<input class="input num" type="number" step="0.01" name="feePct" value="${cfg.feePct}">`)}${field('Nilai agunan (pengurang PPAP)', '<input class="input num" type="number" name="collateral">')}${field('Jenis agunan', '<input class="input" name="colDesc" placeholder="BPKB / SHM">', 'span2')}</form><p class="small" data-bpr-prev></p>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Cairkan</button>' });
    const f = $('[data-bprl]', m.el), val = () => ({ id: uid(), number: `KRD-${f.start.value.slice(0, 4)}-${String(DB.bprLoans.length + 1).padStart(5, '0')}`, customerId: f.customerId.value, start: f.start.value, principal: num(f.principal.value), tenor: Math.round(num(f.tenor.value)), rate: num(f.rate.value), feePct: num(f.feePct.value), collateral: num(f.collateral.value), colDesc: f.colDesc.value.trim() });
    f.addEventListener('input', () => { try { const l = bprLoanOps(val()).at(-1).data; $('[data-bpr-prev]', m.el).textContent = `Angsuran ${money(l.schedule[0].inst)}/bln · provisi ${money(l.fee)} · diterima debitur ${money(l.principal - l.fee)}`; } catch (err) { $('[data-bpr-prev]', m.el).textContent = ''; } });
    $('[data-ok]', m.el).onclick = async () => { try { const ops = bprLoanOps(val()); if (!await closeGuard([f.start.value])) return; await commitBatch(ops, 'Kredit'); m.close(); toast('Kredit ' + ops.at(-1).data.number + ' dicairkan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }; })],
  ['[data-bpr-pay]', (x, e, { W }) => W(async () => { const l = byId('bprLoans', x.dataset.bprPay), d = todayISO(), due = l.status === 'wo' ? 0 : round2(sum(l.schedule.filter(r => r.due <= d), r => r.inst) - bprPaid(l, 'prin') - bprPaid(l, 'int'));
    const v = await promptDialog(l.status === 'wo' ? `Penerimaan atas kredit hapus buku ${l.number}:` : `Pembayaran ${l.number} (tunggakan s.d. hari ini ${money(Math.max(0, due))}, baki debet ${money(bprOut(l))}):`, { title: 'Pembayaran kredit', type: 'number', value: String(Math.max(0, due) || l.schedule?.find(r => r.due > d)?.inst || '') }); if (v == null) return;
    try { const ops = bprPayOps(l, { date: d, amount: v }); if (!await closeGuard([d])) return; await commitBatch(ops, 'Angsuran'); toast('Pembayaran dicatat'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-bpr-wo]', (x, e, { W }) => W(async () => { const l = byId('bprLoans', x.dataset.bprWo), d = todayISO(); if (!await confirmDialog(`Hapus buku kredit ${l.number} sebesar ${money(bprOut(l))}? Penagihan tetap dapat dicatat sebagai penerimaan.`, { danger: true })) return; if (!await closeGuard([d])) return;
    try { await commitBatch(bprWriteOffOps(l, d), 'Hapus buku'); toast('Kredit dihapus buku'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-bpr-month]', (x, e, { W }) => W(async () => { const mo = await promptDialog('Bulan yang ditutup (YYYY-MM):', { title: 'Tutup bulan BPR', value: todayISO().slice(0, 7) }); if (!mo) return; if (!/^\d{4}-\d{2}$/.test(mo.trim())) return toast('Format YYYY-MM', 'err');
    try { const ops = bprMonthOps(mo.trim()); if (!ops.length) return toast('Tidak ada yang dibukukan'); if (!await closeGuard([ops[0].data.date])) return; await commitBatch(ops, 'Tutup bulan BPR'); toast(`Tutup bulan dibukukan · PPAP wajib ${money(ops[0].data.bprPpap)}`); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-bpr-lps]', (x, e, { W }) => W(async () => { const T = todayISO(), def = `${T.slice(0, 4)}-${+T.slice(5, 7) <= 6 ? 1 : 2}`, v = await promptDialog('Semester (YYYY-1 atau YYYY-2):', { title: 'Premi LPS', value: def }); if (!v) return; const m = v.trim().match(/^(\d{4})-([12])$/); if (!m) return toast('Format YYYY-1 / YYYY-2', 'err');
    try { const ops = bprLpsOps(m[1], +m[2], T, firstBank()); if (!ops.length) return toast('Tidak ada simpanan'); if (!await closeGuard([T])) return; await commitBatch(ops, 'Premi LPS'); toast(`Premi LPS ${money(ops[0].data.lines[0].debit)}`); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-bpr-cfg]', (x, e, { A }) => A(() => { const c = bprCfg();
    const m = openModal({ title: 'Pengaturan BPR', body: `<form data-bprc class="grid g3" onsubmit="return false">${field('PPh final bunga (%)', `<input class="input num" type="number" step="0.01" name="taxPct" value="${c.taxPct}">`)}${field('Batas saldo bebas PPh', `<input class="input num" type="number" name="taxMin" value="${c.taxMin}">`)}${field('Bunga penjaminan LPS (%)', `<input class="input num" type="number" step="0.01" name="lpsMax" value="${c.lpsMax}">`)}${field('Premi LPS per semester (%)', `<input class="input num" type="number" step="0.001" name="lpsPct" value="${c.lpsPct}">`)}${field('Provisi bawaan (%)', `<input class="input num" type="number" step="0.01" name="feePct" value="${c.feePct}">`)}${field('Batas hari L / DPK / KL / D', `<input class="input" name="days" value="${c.days.join('/')}">`)}${field('PPAP % L / DPK / KL / D / M', `<input class="input" name="ppap" value="${Object.keys(BPR_COLL).map(k => c.ppap[k]).join('/')}">`, 'span2')}</form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
    $('[data-ok]', m.el).onclick = async () => { const f = $('[data-bprc]', m.el), days = f.days.value.split('/').map(num), pp = f.ppap.value.split('/').map(num);
      if (days.length !== 4 || days.some((d, i) => i && d <= days[i - 1])) return toast('Batas hari harus 4 angka menaik', 'err'); if (pp.length !== 5) return toast('Isi 5 persentase PPAP', 'err');
      try { await saveCompany({ ...DB.company, bpr: { taxPct: num(f.taxPct.value), taxMin: num(f.taxMin.value), lpsMax: num(f.lpsMax.value), lpsPct: num(f.lpsPct.value), feePct: num(f.feePct.value), days, ppap: Object.fromEntries(Object.keys(BPR_COLL).map((k, i) => [k, pp[i]])) } }); m.close(); toast('Disimpan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }; })],
);
