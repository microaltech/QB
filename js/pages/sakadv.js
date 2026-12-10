'use strict';
/* =========================================================
   Batch AQ — Pelaporan keuangan lanjutan (SAK)
   1. Imbalan pascakerja PSAK 24: metode projected unit credit sederhana atas manfaat pensiun PP 35/2021,
      biaya jasa kini, biaya bunga, pengukuran kembali ke penghasilan komprehensif lain
   2. Revaluasi aset tetap PSAK 16: model revaluasi per aset, surplus revaluasi (OCI), rugi revaluasi,
      penyusutan dihitung ulang, pemindahan surplus ke saldo laba
   3. Aset takberwujud (PSAK 19) & aset dalam penyelesaian dengan kapitalisasi biaya pinjaman (PSAK 26)
   4. Laporan segmen (PSAK 5), laba per saham (PSAK 56), arus kas metode langsung (PSAK 2)
   ========================================================= */
SYS_ACCOUNTS.push(
  ['a1585', '1-1585', 'Selisih Revaluasi Aset Tetap', 'fa', 'reval_adj'],
  ['a1700', '1-1700', 'Aset Takberwujud', 'oa', 'intangible'],
  ['a1705', '1-1705', 'Akumulasi Amortisasi Aset Takberwujud', 'oa', 'intangible_acc'],
  ['a1710', '1-1710', 'Aset Takberwujud dalam Pengembangan', 'oa', 'intangible_dev'],
  ['a3620', '3-3620', 'Surplus Revaluasi Aset Tetap', 'equity', 'reval_surplus'],
  ['a3630', '3-3630', 'Pengukuran Kembali Program Imbalan Pasti', 'equity', 'db_remeas'],
  ['a6835', '6-6835', 'Rugi Revaluasi Aset Tetap', 'oe', 'reval_loss'],
  ['a6895', '6-6895', 'Beban Amortisasi Aset Takberwujud', 'expense', 'intangible_exp'],
  ['a6985', '6-6985', 'Beban Imbalan Kerja (PSAK 24)', 'expense', 'db_exp'],
);
Object.assign(FISCAL_SYS_DEFAULT, { db_exp: 'nd', reval_loss: 'nd' });
ACCT_TABS.push(['#/sak', 'SAK lanjutan']);
const sakPct = v => _nf.format(Math.round(v * 100) / 100) + '%';
const yearsBetween = (a, b) => serviceLength(a, b).total / 12;

/* ---------------------------------------------------------
   1. Imbalan pascakerja (PSAK 24)
   --------------------------------------------------------- */
const dbCfg = () => ({ discount: 6.75, salaryInc: 6, turnover: 5, retireAge: 56, defaultAge: 35, ...(DB.company.psak24 || {}) });
/* Manfaat pensiun saat usia pensiun (UP × 1,75 + UPMK) dari upah yang diproyeksikan, diatribusikan ke masa kerja s/d tanggal penilaian */
function dbEmployee(e, asOf, c = dbCfg()) {
  const age = e.birthDate ? yearsBetween(e.birthDate, asOf) : num(c.defaultAge), s = Math.max(0, yearsBetween(e.joinDate, asOf));
  const n = Math.max(0, num(c.retireAge) - age), S = s + n, r = num(c.discount) / 100, g = num(c.salaryInc) / 100, t = num(c.turnover) / 100;
  const W = (num(e.base) + num(e.allowance)) * Math.pow(1 + g, n), yrs = Math.floor(S + 1e-9);
  const benefit = Math.round(upMonths(yrs) * W * (SEV_REASONS.pensiun?.[1] ?? 1.75) + upmkMonths(yrs) * W);
  const disc = Math.pow(1 + r, -n), surv = Math.pow(1 - t, n), unit = S > 0 ? benefit / S * disc * surv : 0;
  return { e, age, s, n, S, wage: num(e.base) + num(e.allowance), projWage: Math.round(W), benefit, disc, surv, dbo: Math.round(unit * s), csc: Math.round(unit), noBirth: !e.birthDate };
}
function dbValuation(asOf, c = dbCfg()) {
  const rows = DB.employees.filter(e => e.active !== false && e.joinDate && e.joinDate <= asOf).map(e => dbEmployee(e, asOf, c));
  return { rows, dbo: round2(sum(rows, x => x.dbo)), csc: round2(sum(rows, x => x.csc)), cfg: c };
}
const dbPosted = () => DB.journals.filter(j => j.dbVal).sort((a, b) => a.date.localeCompare(b.date));
/* Rekonsiliasi: beban (jasa kini periode lalu + bunga atas DBO awal) ke laba rugi, sisanya pengukuran kembali ke OCI.
   Penilaian pertama: selisih di luar biaya jasa kini dibebankan ke saldo laba (penyesuaian awal). */
function dbPostCalc(asOf, V = dbValuation(asOf)) {
  const prev = dbPosted().filter(j => j.date < asOf).at(-1)?.dbVal, L = sysAcct('emp_benefit'), book = L ? round2(balancesMap(null, asOf)[L.id] || 0) : 0;
  const adj = round2(V.dbo - book), frac = prev ? Math.min(1, Math.max(0, daysBetween(prev.asOf, asOf) / 365)) : 1;
  const csc = Math.round((prev ? num(prev.csc) : V.csc) * frac), interest = prev ? Math.round(num(prev.dbo) * num(V.cfg.discount) / 100 * frac) : 0;
  const pl = round2(csc + interest), rest = round2(adj - pl);
  return { asOf, dbo: V.dbo, book, adj, csc, interest, pl, oci: prev ? rest : 0, opening: prev ? 0 : rest, first: !prev, nextCsc: V.csc, prev };
}
function dbJournal(P, alloc = numberAllocator()) {
  const S = k => sysAcct(k).id, ln = (acct, v, desc) => ({ acct, debit: v > 0 ? v : 0, credit: v < 0 ? -v : 0, desc });
  const lines = [ln(S('db_exp'), P.pl, `Biaya jasa kini ${money(P.csc)} + biaya bunga ${money(P.interest)}`), ln(S('db_remeas'), P.oci, P.oci >= 0 ? 'Kerugian aktuarial (OCI)' : 'Keuntungan aktuarial (OCI)'),
    ln(S('retained'), P.opening, 'Penyesuaian awal liabilitas imbalan kerja'), ln(S('emp_benefit'), -P.adj, 'Liabilitas imbalan kerja (DBO)')].filter(l => l.debit || l.credit);
  return { id: uid(), number: alloc('journal'), date: P.asOf, memo: `Imbalan kerja PSAK 24 per ${fmtDate(P.asOf)}`, created: new Date().toISOString(), dbVal: { asOf: P.asOf, dbo: P.dbo, csc: P.nextCsc, cfg: dbCfg(), P: { book: P.book, adj: P.adj, csc: P.csc, interest: P.interest, pl: P.pl, oci: P.oci, opening: P.opening, first: P.first } }, lines };
}

/* ---------------------------------------------------------
   2. Revaluasi aset tetap (PSAK 16)
   --------------------------------------------------------- */
const revalSum = (a, asOf = '9999') => round2(sum((a.revals || []).filter(x => x.date <= asOf), x => num(x.change)));
const revalSurplus = a => round2(sum(a.revals || [], x => num(x.oci)) - sum(a.revalXfer || [], x => num(x.amount)));
const revalLossNet = a => round2(sum(a.revals || [], x => num(x.pl)));
/* Kenaikan: memulihkan rugi revaluasi sebelumnya dulu (laba rugi), sisanya ke surplus (OCI).
   Penurunan: mengurangi surplus aset tersebut dulu, sisanya rugi. */
function revalCalc(a, date, fv) {
  const carrying = assetCarrying(a, date).carrying, change = round2(num(fv) - carrying), surplus = revalSurplus(a), lossNet = Math.max(0, revalLossNet(a));
  let oci, pl;
  if (change >= 0) { const rec = Math.min(change, lossNet); pl = -rec; oci = round2(change - rec); }
  else { const use = Math.min(-change, Math.max(0, surplus)); oci = -use; pl = round2(-change - use); }
  return { carrying, fv: round2(num(fv)), change, oci: round2(oci), pl: round2(pl), surplus };
}
function revalJournal(a, date, R, alloc = numberAllocator()) {
  const S = k => sysAcct(k).id, ln = (acct, v, desc) => ({ acct, debit: v > 0 ? v : 0, credit: v < 0 ? -v : 0, desc, assetId: a.id });
  return { id: uid(), number: alloc('journal'), date, memo: `Revaluasi ${a.name} — nilai wajar ${money(R.fv)}`, revalOf: a.id, created: new Date().toISOString(),
    lines: [ln(S('reval_adj'), R.change, 'Penyesuaian nilai tercatat ' + a.name), ln(S('reval_surplus'), -R.oci, R.oci >= 0 ? 'Surplus revaluasi' : 'Pengurangan surplus revaluasi'), ln(S('reval_loss'), R.pl, R.pl >= 0 ? 'Rugi revaluasi' : 'Pemulihan rugi revaluasi')].filter(l => l.debit || l.credit) };
}
function revalOps(a, date, fv, info = {}, alloc = numberAllocator()) {
  const R = revalCalc(a, date, fv); if (!R.change) return [];
  const j = revalJournal(a, date, R, alloc);
  return [{ coll: 'journals', data: j }, { coll: 'assets', data: { ...a, revals: [...(a.revals || []), { date, fv: R.fv, carrying: R.carrying, change: R.change, oci: R.oci, pl: R.pl, journalId: j.id, appraiser: info.appraiser || '', ref: info.ref || '' }] } }];
}
/* Selisih penyusutan karena revaluasi dalam setahun = pemindahan surplus ke saldo laba */
function revalExcessDep(a, year) {
  const y = String(year), inY = s => s.month.startsWith(y);
  return round2(sum(assetSchedule(a).filter(inY), s => s.amount) - sum(assetSchedule({ ...a, revals: [] }).filter(inY), s => s.amount));
}
function revalXferOps(year, alloc = numberAllocator()) {
  const rows = DB.assets.filter(a => (a.revals || []).length && !(a.revalXfer || []).some(x => String(x.year) === String(year))).map(a => ({ a, amt: Math.min(Math.max(0, revalSurplus(a)), Math.max(0, revalExcessDep(a, year))) })).filter(x => x.amt > 0);
  if (!rows.length) return [];
  const S = k => sysAcct(k).id, j = { id: uid(), number: alloc('journal'), date: `${year}-12-31`, memo: `Pemindahan surplus revaluasi ke saldo laba ${year}`, revalXferYear: String(year), created: new Date().toISOString(),
    lines: rows.flatMap(({ a, amt }) => [{ acct: S('reval_surplus'), debit: amt, credit: 0, desc: 'Surplus terealisasi ' + a.name, assetId: a.id }, { acct: S('retained'), debit: 0, credit: amt, desc: 'Surplus terealisasi ' + a.name, assetId: a.id }]) };
  return [{ coll: 'journals', data: j }, ...rows.map(({ a, amt }) => ({ coll: 'assets', data: { ...a, revalXfer: [...(a.revalXfer || []), { year: String(year), amount: amt, journalId: j.id }] } }))];
}
/* Dipakai jurnal pelepasan aset: hapus selisih revaluasi & pindahkan sisa surplus ke saldo laba */
function revalDisposalLines(a) {
  const rev = revalSum(a), sur = Math.max(0, revalSurplus(a)), S = k => sysAcct(k)?.id, out = [];
  if (rev && S('reval_adj')) out.push({ acct: S('reval_adj'), debit: rev < 0 ? -rev : 0, credit: rev > 0 ? rev : 0, desc: 'Hapus selisih revaluasi ' + a.name, assetId: a.id });
  if (sur && S('reval_surplus')) out.push({ acct: S('reval_surplus'), debit: sur, credit: 0, desc: 'Surplus revaluasi terealisasi ' + a.name, assetId: a.id }, { acct: S('retained'), debit: 0, credit: sur, desc: 'Surplus revaluasi terealisasi ' + a.name, assetId: a.id });
  return out;
}

/* ---------------------------------------------------------
   3. Aset takberwujud & aset dalam penyelesaian (PSAK 19 & 26)
   --------------------------------------------------------- */
const ADP_KIND = { intangible: ['Aset takberwujud (pengembangan)', 'intangible_dev'], cip: ['Aset tetap dalam penyelesaian', 'cip'] };
const FISCAL_INTANG = { 1: ['Kelompok 1', 48], 2: ['Kelompok 2', 96], 3: ['Kelompok 3', 192], 4: ['Kelompok 4', 240] };
const adpAcct = p => sysAcct(ADP_KIND[p.kind]?.[1] || 'cip')?.id;
const adpNo = () => 'ADP-' + String(DB.devProjects.length + 1).padStart(3, '0');
function adpBalance(p, asOf = '9999-12-31') { const A = adpAcct(p); return round2(sum(ledger().filter(x => x.acct === A && x.proj === p.projectId && x.date <= asOf), x => x.dr - x.cr)); }
/* Biaya bertanda proyek di akun beban sejak tahap pengembangan dimulai (biaya riset sebelumnya tetap beban) */
function adpCostPending(p, upto) {
  const m = new Map(), intA = new Set([interestExp(), ...DB.loans.map(L => L.intAcct).filter(Boolean)]);
  for (const x of ledger()) {
    if (x.proj !== p.projectId || x.date < (p.devFrom || '0000') || x.date > upto) continue;
    const a = getAcct(x.acct); if (!a || !['expense', 'cogs', 'oe'].includes(a.type) || intA.has(a.id)) continue;
    m.set(a.id, round2((m.get(a.id) || 0) + x.dr - x.cr));
  }
  return [...m].filter(([, v]) => Math.abs(v) >= 1).map(([acct, amount]) => ({ acct, amount }));
}
function loanInterest(L, from, to) {
  const ia = L.intAcct || interestExp();
  return round2(sum(DB.journals.filter(j => j.loanId === L.id && j.date >= from && j.date <= to), j => sum(j.lines.filter(l => l.acct === ia), l => num(l.debit) - num(l.credit))));
}
/* Biaya pinjaman: pinjaman spesifik = bunga aktual; pinjaman umum = (rata-rata pengeluaran − pokok spesifik) × tingkat kapitalisasi; dibatasi total bunga periode */
function adpInterest(p, from, to) {
  const days = daysBetween(from, to) + 1, avg = round2((adpBalance(p, addDays(from, -1)) + adpBalance(p, to)) / 2);
  const L = DB.loans.filter(l => (p.loanIds || []).includes(l.id)), specific = round2(sum(L, l => loanInterest(l, from, to))), principal = sum(L, l => num(l.principal));
  const general = Math.round(Math.max(0, avg - principal) * num(p.genRate) / 100 * days / 365);
  const intA = new Set([interestExp(), ...DB.loans.map(l => l.intAcct).filter(Boolean)]), limit = round2(sum(ledger().filter(x => intA.has(x.acct) && x.date >= from && x.date <= to), x => x.dr - x.cr));
  const total = Math.max(0, Math.min(round2(specific + general), limit));
  return { from, to, avg, specific, general, limit, total, genPart: round2(Math.max(0, total - specific)), specPart: round2(Math.min(specific, total)) };
}
function adpCapOps(p, upto, withInt = null, alloc = numberAllocator()) {
  const C = adpCostPending(p, upto), A = adpAcct(p), lines = [], caps = [...(p.caps || [])];
  for (const c of C) lines.push({ acct: A, debit: c.amount > 0 ? c.amount : 0, credit: c.amount < 0 ? -c.amount : 0, desc: 'Kapitalisasi ' + acctName(c.acct), projectId: p.projectId }, { acct: c.acct, debit: c.amount < 0 ? -c.amount : 0, credit: c.amount > 0 ? c.amount : 0, desc: 'Dipindahkan ke ' + p.name, projectId: p.projectId });
  const cost = round2(sum(C, c => c.amount));
  if (withInt && withInt.total > 0) {
    lines.push({ acct: A, debit: withInt.total, credit: 0, desc: `Biaya pinjaman dikapitalisasi ${fmtDate(withInt.from)}–${fmtDate(withInt.to)}`, projectId: p.projectId });
    const L = DB.loans.filter(l => (p.loanIds || []).includes(l.id)); let left = withInt.specPart;
    for (const l of L) { const v = Math.min(left, loanInterest(l, withInt.from, withInt.to)); if (v > 0) { lines.push({ acct: l.intAcct || interestExp(), debit: 0, credit: v, desc: 'Bunga dikapitalisasi ' + p.name }); left = round2(left - v); } }
    if (withInt.genPart + left > 0) lines.push({ acct: interestExp(), debit: 0, credit: round2(withInt.genPart + left), desc: 'Bunga pinjaman umum dikapitalisasi ' + p.name });
  }
  if (!lines.length) return [];
  const j = { id: uid(), number: alloc('journal'), date: upto, memo: `Kapitalisasi ${p.number} ${p.name}`, adpId: p.id, created: new Date().toISOString(), lines };
  caps.push({ date: upto, cost, interest: withInt?.total || 0, journalId: j.id, from: withInt?.from || '', to: withInt?.to || '' });
  return [{ coll: 'journals', data: j }, { coll: 'devProjects', data: { ...p, caps } }];
}
/* Selesai: saldo dipindahkan ke aset & didaftarkan di register aset untuk diamortisasi/disusutkan */
function adpCompleteOps(p, date, { assetAcct, accumAcct, expenseAcct, lifeMonths, name } = {}, alloc = numberAllocator(), extra = 0) {
  const bal = round2(adpBalance(p, date) + extra); if (bal <= 0) return [];
  const intang = p.kind === 'intangible', S = k => sysAcct(k).id, aAcct = assetAcct || (intang ? S('intangible') : DB.accounts.find(a => a.type === 'fa' && !/akumulasi|penyelesaian|revaluasi/i.test(a.name))?.id);
  const asset = { id: uid(), name: name || p.name, code: p.number, acquisitionDate: date, cost: bal, salvage: 0, lifeMonths: Math.max(1, Math.round(num(lifeMonths) || (intang ? 48 : 96))), method: 'sl', assetAcct: aAcct,
    accumAcct: accumAcct || (intang ? S('intangible_acc') : DB.accounts.find(a => a.type === 'fa' && /akumulasi penyusutan/i.test(a.name))?.id), expenseAcct: expenseAcct || (intang ? S('intangible_exp') : DB.accounts.find(a => /beban penyusutan/i.test(a.name))?.id), active: true, intangible: intang, fiscalGroup: p.fiscalGroup || '' };
  const j = { id: uid(), number: alloc('journal'), date, memo: `${intang ? 'Aset takberwujud' : 'Aset'} siap digunakan: ${asset.name}`, adpId: p.id, created: new Date().toISOString(),
    lines: [{ acct: aAcct, debit: bal, credit: 0, desc: asset.name, assetId: asset.id }, { acct: adpAcct(p), debit: 0, credit: bal, desc: 'Reklasifikasi ' + p.number, projectId: p.projectId }] };
  return [{ coll: 'journals', data: j }, { coll: 'assets', data: asset }, { coll: 'devProjects', data: { ...p, status: 'done', doneDate: date, assetId: asset.id, doneJournalId: j.id } }];
}

/* ---------------------------------------------------------
   Halaman
   --------------------------------------------------------- */
function pageSak(params) {
  const v = params.v || 'db', w = can('write'), T = todayISO();
  const seg = `<nav class="seg">${[['db', 'Imbalan kerja'], ['reval', 'Revaluasi aset'], ['adp', 'Pengembangan & konstruksi']].map(([k, l]) => `<a href="#/sak?v=${k}" class="${v === k ? 'active' : ''}">${l}</a>`).join('')}</nav>`;
  const head = pageHead('SAK Lanjutan', '', 'Liabilitas imbalan pascakerja (PSAK 24), model revaluasi aset tetap (PSAK 16), serta aset takberwujud dan aset dalam penyelesaian dengan kapitalisasi biaya pinjaman (PSAK 19 & 26).') + tabs(ACCT_TABS, '#/sak') + seg;
  if (v === 'reval') {
    const L = DB.assets.filter(a => a.active !== false && !a.disposed).map(a => ({ a, C: assetCarrying(a, T), rev: revalSum(a), sur: revalSurplus(a) }));
    const H = DB.assets.flatMap(a => (a.revals || []).map(r => ({ a, r }))).sort((x, y) => y.r.date.localeCompare(x.r.date)), Y = +T.slice(0, 4) - (T.slice(5) < '12-31' ? 1 : 0);
    return head + `<div class="filters">${w ? `<button class="btn primary" data-reval>${icon('plus', 16)} Revaluasi aset</button><button class="btn" data-reval-xfer="${Y}">Pindahkan surplus terealisasi ${Y}</button>` : ''}</div>
      <div class="kpis row"><div class="kpi"><span>Aset direvaluasi</span><b>${DB.assets.filter(a => (a.revals || []).length).length}</b></div><div class="kpi"><span>Selisih revaluasi</span><b>${money(sum(L, x => x.rev))}</b></div><div class="kpi"><span>Surplus revaluasi</span><b>${money(sum(L, x => x.sur))}</b></div><div class="kpi"><span>Rugi revaluasi bersih</span><b>${money(sum(DB.assets, a => revalLossNet(a)))}</b></div></div>` +
      dataTable([{ h: 'Aset', f: x => `<b>${esc(x.a.name)}</b><div class="muted small">${esc(acctName(x.a.assetAcct))}</div>` }, { h: 'Harga perolehan', cls: 'num', f: x => money(x.C.cost) }, { h: 'Akum. penyusutan', cls: 'num', f: x => money(x.C.accum) }, { h: 'Selisih revaluasi', cls: 'num', f: x => x.rev ? money(x.rev) : '' },
        { h: 'Nilai tercatat', cls: 'num', f: x => money(x.C.carrying) }, { h: 'Surplus', cls: 'num', f: x => x.sur ? money(x.sur) : '' }, { h: 'Revaluasi terakhir', f: x => { const r = (x.a.revals || []).at(-1); return r ? fmtDate(r.date) : '—'; } }], L, { empty: 'Belum ada aset tetap.' }) +
      `<div class="card"><h3>Riwayat revaluasi</h3>${dataTable([{ h: 'Tanggal', f: x => fmtDate(x.r.date) }, { h: 'Aset', f: x => esc(x.a.name) }, { h: 'Penilai', f: x => esc([x.r.appraiser, x.r.ref].filter(Boolean).join(' · ')) }, { h: 'Nilai tercatat', cls: 'num', f: x => money(x.r.carrying) }, { h: 'Nilai wajar', cls: 'num', f: x => money(x.r.fv) },
        { h: 'Ke OCI', cls: 'num', f: x => money(x.r.oci) }, { h: 'Ke laba rugi', cls: 'num', f: x => money(-x.r.pl) }, { h: 'Jurnal', f: x => { const j = byId('journals', x.r.journalId); return j ? `<a href="#" data-open="journal" data-id="${j.id}">${esc(j.number)}</a>` : ''; } }], H, { empty: 'Belum ada revaluasi.' })}</div>
      <p class="muted small">Model revaluasi diterapkan pada seluruh kelompok aset yang sejenis dan dilakukan cukup teratur (umumnya 3–5 tahun, oleh KJPP). Penyusutan bulan berikutnya dihitung dari nilai revaluasi selama sisa masa manfaat. Secara fiskal revaluasi tidak diakui kecuali mengikuti PMK revaluasi (PPh final 10%); selisihnya menjadi beda temporer untuk pajak tangguhan.</p>`;
  }
  if (v === 'adp') {
    const L = DB.devProjects.slice().sort((a, b) => (a.status === 'done') - (b.status === 'done') || String(b.devFrom).localeCompare(String(a.devFrom)));
    return head + `<div class="filters">${w ? `<button class="btn primary" data-adp>${icon('plus', 16)} Proyek baru</button>` : ''}</div>
      <div class="kpis row"><div class="kpi"><span>Aset takberwujud dalam pengembangan</span><b>${money(sum(L.filter(p => p.kind === 'intangible'), p => adpBalance(p)))}</b></div><div class="kpi"><span>Aset dalam penyelesaian</span><b>${money(sum(L.filter(p => p.kind === 'cip'), p => adpBalance(p)))}</b></div><div class="kpi"><span>Bunga dikapitalisasi</span><b>${money(sum(L, p => sum(p.caps || [], c => num(c.interest))))}</b></div></div>` +
      dataTable([{ h: 'Proyek', f: p => `<a href="#" data-adp="${p.id}"><b>${esc(p.number)}</b> ${esc(p.name)}</a><div class="muted small">${ADP_KIND[p.kind]?.[0] || ''} · ${esc(className(p.projectId))}</div>` }, { h: 'Mulai pengembangan', f: p => fmtDate(p.devFrom) },
        { h: 'Belum dikapitalisasi', cls: 'num', f: p => p.status === 'done' ? '' : money(sum(adpCostPending(p, T), c => c.amount)) }, { h: 'Saldo', cls: 'num', f: p => money(adpBalance(p)) }, { h: 'Bunga dikapitalisasi', cls: 'num', f: p => money(sum(p.caps || [], c => num(c.interest))) },
        { h: 'Status', f: p => p.status === 'done' ? `<span class="pill st-paid">Siap digunakan ${fmtDate(p.doneDate)}</span>` : '<span class="pill st-open">Berjalan</span>' }], L, { empty: 'Belum ada proyek pengembangan atau konstruksi.' }) +
      `<p class="muted small">PSAK 19: biaya tahap riset dibebankan; biaya tahap pengembangan dikapitalisasi setelah kelayakan teknis, niat & kemampuan menyelesaikan, dan manfaat ekonomis dapat dibuktikan. PSAK 26: biaya pinjaman yang dapat diatribusikan langsung pada aset kualifikasian dikapitalisasi selama masa konstruksi, dihentikan saat aset siap digunakan. Beri tanda proyek pada tagihan, gaji/klaim, dan jurnal yang berkaitan agar terbaca di sini. Secara fiskal harta takberwujud diamortisasi menurut kelompok Pasal 11A UU PPh.</p>`;
  }
  const asOf = params.at || `${T.slice(0, 4)}-12-31`, V = dbValuation(asOf), posted = dbPosted(), done = posted.find(j => j.date === asOf), P = done?.dbVal.P ? { ...done.dbVal.P, dbo: done.dbVal.dbo } : dbPostCalc(asOf, V), c = V.cfg;
  return head + `<div class="filters"><label class="muted small">Tanggal penilaian</label><input class="input" type="date" value="${asOf}" data-db-at>${can('admin') ? `<button class="btn" data-db-cfg>${icon('gear', 16)} Asumsi aktuaria</button>` : ''}${w ? `<button class="btn" data-db-birth>Tanggal lahir karyawan</button>` : ''}${w && Math.abs(P.adj) >= 1 && !done ? `<button class="btn primary" data-db-post="${asOf}">Bukukan ${money(P.adj)}</button>` : ''}</div>
    <div class="kpis row"><div class="kpi"><span>Kewajiban imbalan pasti (DBO)</span><b>${money(V.dbo)}</b></div><div class="kpi"><span>Liabilitas tercatat</span><b>${money(done ? round2(P.book + P.adj) : P.book)}</b></div><div class="kpi ${Math.abs(P.adj) >= 1 && !done ? 'warn' : ''}"><span>${done ? 'Sudah dibukukan' : 'Penyesuaian'}</span><b>${money(P.adj)}</b></div><div class="kpi"><span>Biaya jasa kini tahun depan</span><b>${money(V.csc)}</b></div></div>
    <div class="card"><h3>Rincian penyesuaian${done ? ` <span class="pill st-paid">dibukukan ${esc(done.number)}</span>` : ''}</h3><table class="rpt"><tbody><tr><td>Biaya jasa kini</td><td class="num">${money(P.csc)}</td></tr><tr><td>Biaya bunga (${sakPct(c.discount)} × DBO awal)</td><td class="num">${money(P.interest)}</td></tr><tr class="k-sub"><td>Beban imbalan kerja di laba rugi</td><td class="num">${money(P.pl)}</td></tr>
      ${P.first ? `<tr><td>Penyesuaian awal ke saldo laba (penilaian pertama)</td><td class="num">${money(P.opening)}</td></tr>` : `<tr><td>Pengukuran kembali ke penghasilan komprehensif lain</td><td class="num">${money(P.oci)}</td></tr>`}<tr class="k-total"><td>Kenaikan (penurunan) liabilitas</td><td class="num">${money(P.adj)}</td></tr></tbody></table>
      <p class="muted small">Asumsi: tingkat diskonto ${sakPct(c.discount)}, kenaikan gaji ${sakPct(c.salaryInc)}/tahun, tingkat pengunduran diri ${sakPct(c.turnover)}/tahun, usia pensiun ${c.retireAge} tahun. Manfaat: pesangon pensiun PP 35/2021 (UP × 1,75 + UPMK).</p></div>` +
    dataTable([{ h: 'Karyawan', f: x => `<b>${esc(x.e.name)}</b>${x.noBirth ? ` <span class="pill st-overdue" title="Usia diasumsikan ${c.defaultAge} tahun">tgl lahir?</span>` : ''}` }, { h: 'Usia', cls: 'num', f: x => _nf.format(Math.floor(x.age)) }, { h: 'Masa kerja', cls: 'num', f: x => _nf.format(Math.round(x.s * 10) / 10) + ' th' }, { h: 'Sisa s.d. pensiun', cls: 'num', f: x => _nf.format(Math.round(x.n * 10) / 10) + ' th' },
      { h: 'Upah kini', cls: 'num', f: x => money(x.wage) }, { h: 'Manfaat saat pensiun', cls: 'num', f: x => money(x.benefit) }, { h: 'DBO', cls: 'num', f: x => money(x.dbo) }, { h: 'Biaya jasa kini', cls: 'num', f: x => money(x.csc) }], V.rows, { empty: 'Belum ada karyawan aktif.' }) +
    `<div class="card"><h3>Riwayat penilaian</h3>${dataTable([{ h: 'Per tanggal', f: j => fmtDate(j.date) }, { h: 'DBO', cls: 'num', f: j => money(j.dbVal.dbo) }, { h: 'Diskonto', cls: 'num', f: j => sakPct(j.dbVal.cfg?.discount || 0) }, { h: 'Jurnal', f: j => `<a href="#" data-open="journal" data-id="${j.id}">${esc(j.number)}</a>` }], posted.slice().reverse(), { empty: 'Belum ada penilaian dibukukan.' })}</div>
    <p class="muted small">Perhitungan ini pendekatan sederhana untuk pembukuan internal dan entitas SAK EP/EMKM. Entitas yang laporannya diaudit dengan SAK umumnya memakai laporan aktuaris independen; masukkan DBO dari laporan aktuaris dengan menyesuaikan asumsi hingga hasilnya sama. Beban imbalan kerja yang masih berupa cadangan tidak dapat dikurangkan secara fiskal; yang dapat dikurangkan adalah pembayaran aktual.</p>`;
}

function openDbCfg() {
  const c = dbCfg();
  const m = openModal({ title: 'Asumsi aktuaria', body: `<form data-dbc onsubmit="return false"><div class="grid g2">${field('Tingkat diskonto (%/tahun)', `<input class="input num" type="number" step="any" name="discount" value="${c.discount}">`)}${field('Kenaikan gaji (%/tahun)', `<input class="input num" type="number" step="any" name="salaryInc" value="${c.salaryInc}">`)}
    ${field('Tingkat pengunduran diri (%/tahun)', `<input class="input num" type="number" step="any" name="turnover" value="${c.turnover}">`)}${field('Usia pensiun normal', `<input class="input num" type="number" name="retireAge" value="${c.retireAge}">`)}${field('Usia bila tanggal lahir kosong', `<input class="input num" type="number" name="defaultAge" value="${c.defaultAge}">`)}</div>
    <p class="muted small">Tingkat diskonto mengacu pada imbal hasil obligasi pemerintah dengan jangka waktu serupa sisa masa kerja rata-rata.</p></form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  const f = $('[data-dbc]', m.el);
  $('[data-ok]', m.el).onclick = async () => { const x = Object.fromEntries(['discount', 'salaryInc', 'turnover', 'retireAge', 'defaultAge'].map(k => [k, num(f[k].value)])); try { await saveCompany({ ...DB.company, psak24: x }); m.close(); toast('Disimpan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
}
function openDbBirth() {
  const E = DB.employees.filter(e => e.active !== false).sort((a, b) => a.name.localeCompare(b.name));
  const m = openModal({ title: 'Tanggal lahir karyawan', body: `<form data-dbb onsubmit="return false"><table class="table compact"><thead><tr><th>Karyawan</th><th>Mulai bekerja</th><th>Tanggal lahir</th></tr></thead><tbody>${E.map(e => `<tr><td>${esc(e.name)}</td><td>${fmtDate(e.joinDate)}</td><td><input class="input" type="date" name="b_${e.id}" value="${e.birthDate || ''}"></td></tr>`).join('')}</tbody></table></form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  const f = $('[data-dbb]', m.el);
  $('[data-ok]', m.el).onclick = async () => {
    const ops = E.filter(e => (f['b_' + e.id].value || '') !== (e.birthDate || '')).map(e => ({ coll: 'employees', data: { ...e, birthDate: f['b_' + e.id].value } }));
    if (!ops.length) { m.close(); return; } try { await commitBatch(ops, 'Tanggal lahir'); m.close(); toast(`${ops.length} karyawan diperbarui`); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function openReval() {
  const A = DB.assets.filter(a => a.active !== false && !a.disposed); if (!A.length) return toast('Belum ada aset tetap', 'err');
  const m = openModal({ title: 'Revaluasi aset tetap', body: `<form data-rvf onsubmit="return false"><div class="grid g2">${field('Aset', `<select class="input" name="asset">${A.map(a => `<option value="${a.id}">${esc(a.name)}</option>`).join('')}</select>`)}${field('Tanggal penilaian', `<input class="input" type="date" name="date" value="${todayISO()}">`)}
    ${field('Nilai wajar (laporan penilai)', '<input class="input num" type="number" name="fv">')}${field('Penilai (KJPP)', '<input class="input" name="appraiser">')}${field('No. laporan', '<input class="input" name="ref">')}</div><div class="muted small" data-rv-sum></div></form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Bukukan revaluasi</button>' });
  const f = $('[data-rvf]', m.el), get = () => byId('assets', f.asset.value);
  const sm = () => { const a = get(), R = revalCalc(a, f.date.value, f.fv.value || 0); $('[data-rv-sum]', f).innerHTML = `Nilai tercatat ${money(R.carrying)} · surplus saat ini ${money(R.surplus)}${f.fv.value ? ` · selisih <b>${money(R.change)}</b>: OCI ${money(R.oci)}, laba rugi ${money(-R.pl)}` : ''}`; };
  f.addEventListener('input', sm); f.addEventListener('change', sm); sm();
  $('[data-ok]', m.el).onclick = async () => {
    if (!num(f.fv.value)) return toast('Isi nilai wajar', 'err'); if (!await closeGuard([f.date.value])) return;
    const ops = revalOps(get(), f.date.value, num(f.fv.value), { appraiser: f.appraiser.value.trim(), ref: f.ref.value.trim() }); if (!ops.length) return toast('Nilai wajar sama dengan nilai tercatat', 'err');
    try { await commitBatch(ops, 'Revaluasi'); m.close(); toast('Revaluasi dibukukan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function openAdp(id) {
  const p = id ? structuredClone(byId('devProjects', id)) : { number: adpNo(), name: '', kind: 'intangible', devFrom: todayISO(), loanIds: [], genRate: 0, fiscalGroup: '1', caps: [], status: 'open' }, done = p.status === 'done', T = todayISO();
  const pend = id && !done ? adpCostPending(p, T) : [], Q = id && !done ? adpInterest(p, p.caps?.at(-1)?.to ? addDays(p.caps.at(-1).to, 1) : p.devFrom, T) : null;
  const m = openModal({ title: id ? `${p.number} · ${p.name}` : 'Proyek pengembangan / konstruksi baru', size: 'lg', body: `<form data-adf onsubmit="return false"><div class="grid g3">${field('Nama *', `<input class="input" name="name" value="${esc(p.name)}" placeholder="Aplikasi pemesanan online">`)}${field('Jenis', `<select class="input" name="kind" ${id ? 'disabled' : ''}>${Object.entries(ADP_KIND).map(([k, [l]]) => `<option value="${k}" ${p.kind === k ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}
    ${field('Tahap pengembangan/konstruksi mulai', `<input class="input" type="date" name="devFrom" value="${p.devFrom}">`)}${field('Pinjaman spesifik', `<select class="input" name="loanIds" multiple size="3">${DB.loans.map(l => `<option value="${l.id}" ${(p.loanIds || []).includes(l.id) ? 'selected' : ''}>${esc(l.name || l.number || l.id)}</option>`).join('')}</select>`)}
    ${field('Tingkat kapitalisasi pinjaman umum (%/tahun)', `<input class="input num" type="number" step="any" name="genRate" value="${p.genRate || ''}">`)}${field('Kelompok fiskal (harta takberwujud)', `<select class="input" name="fiscalGroup">${Object.entries(FISCAL_INTANG).map(([k, [l, mo]]) => `<option value="${k}" ${String(p.fiscalGroup) === k ? 'selected' : ''}>${l} (${mo / 12} tahun)</option>`).join('')}</select>`)}</div>
    ${id ? `<h4>Saldo ${money(adpBalance(p))}</h4>${done ? '' : `<p class="small">Biaya bertanda proyek belum dikapitalisasi: ${pend.map(c => `${esc(acctName(c.acct))} ${money(c.amount)}`).join(' · ') || '—'}</p><p class="small">Biaya pinjaman ${fmtDate(Q.from)}–${fmtDate(Q.to)}: rata-rata pengeluaran ${money(Q.avg)}, spesifik ${money(Q.specific)}, umum ${money(Q.general)}, batas bunga periode ${money(Q.limit)} → <b>${money(Q.total)}</b></p>`}
      ${dataTable([{ h: 'Tanggal', f: c => fmtDate(c.date) }, { h: 'Biaya', cls: 'num', f: c => money(c.cost) }, { h: 'Bunga', cls: 'num', f: c => money(c.interest) }, { h: 'Jurnal', f: c => { const j = byId('journals', c.journalId); return j ? `<a href="#" data-open="journal" data-id="${j.id}">${esc(j.number)}</a>` : ''; } }], p.caps || [], { empty: 'Belum ada kapitalisasi.' })}
      ${done ? '' : `<h4>Selesai & siap digunakan</h4><div class="grid g3">${field('Tanggal siap digunakan', `<input class="input" type="date" name="doneDate" value="${T}">`)}${field('Masa manfaat (bulan)', `<input class="input num" type="number" name="life" value="${p.kind === 'intangible' ? 48 : 96}">`)}${p.kind === 'cip' ? field('Akun aset tetap', acctSel('assetAcct', DB.accounts.find(a => a.type === 'fa' && !/akumulasi|penyelesaian|revaluasi/i.test(a.name))?.id, a => a.type === 'fa')) : ''}</div>`}` : ''}</form>`,
    footer: `<button class="btn" data-close>Batal</button>${id && !done && can('write') ? `<button class="btn" data-adp-cap>Kapitalisasi s.d. hari ini</button><button class="btn" data-adp-done>Selesaikan</button>` : ''}${done ? '' : '<button class="btn primary" data-ok>Simpan</button>'}` });
  const f = $('[data-adf]', m.el), read = () => ({ ...p, name: f.name.value.trim(), kind: f.kind.value, devFrom: f.devFrom.value, loanIds: [...f.loanIds.selectedOptions].map(o => o.value), genRate: num(f.genRate.value), fiscalGroup: f.fiscalGroup.value });
  const ok = $('[data-ok]', m.el); if (ok) ok.onclick = async () => {
    const x = read(); if (!x.name) return toast('Isi nama', 'err'); const ops = [];
    if (!id) { x.id = uid(); const c = { id: uid(), name: `${x.number} ${x.name}`, kind: 'project', active: true }; ops.push({ coll: 'classes', data: c }); x.projectId = c.id; }
    ops.push({ coll: 'devProjects', data: x }); try { await commitBatch(ops, 'Proyek'); m.close(); toast('Disimpan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
  const cap = $('[data-adp-cap]', m.el); if (cap) cap.onclick = async () => { if (!await closeGuard([T])) return; const ops = adpCapOps(read(), T, Q); if (!ops.length) return toast('Tidak ada yang perlu dikapitalisasi', 'err'); try { await commitBatch(ops, 'Kapitalisasi'); m.close(); toast('Kapitalisasi dibukukan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
  const dn = $('[data-adp-done]', m.el); if (dn) dn.onclick = async () => {
    const d = f.doneDate.value; if (!await closeGuard([d])) return; const alloc = numberAllocator(), x = read(), ops = adpCapOps(x, d, null, alloc), x2 = ops.length ? ops[1].data : x;
    const extra = ops.length ? round2(sum(ops[0].data.lines.filter(l => l.acct === adpAcct(x)), l => num(l.debit) - num(l.credit))) : 0;
    const fin = adpCompleteOps(x2, d, { lifeMonths: f.life.value, assetAcct: f.assetAcct?.value }, alloc, extra); if (!fin.length) return toast('Saldo proyek masih nol', 'err');
    try { await commitBatch([...ops.slice(0, 1), ...fin], 'Selesai'); m.close(); toast('Aset dicatat di register aset'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}

/* ---------------------------------------------------------
   4. Laporan: segmen, laba per saham, arus kas langsung
   --------------------------------------------------------- */
function segmentReport(from, to, dim = 'loc') {
  const kind = dim === 'proj' ? 'project' : 'location', by = new Map(), get = k => by.get(k) || (by.set(k, { id: k, rev: 0, cogs: 0, opex: 0, other: 0, assets: 0 }), by.get(k));
  for (const x of ledger()) {
    if (x.date > to) continue; const a = getAcct(x.acct); if (!a) continue; const k = x[dim] || '', r = get(k), cls = ATYPE[a.type]?.cls;
    if (cls === 'asset') { r.assets += x.dr - x.cr; continue; }
    if (x.date < from) continue;
    if (a.type === 'income') r.rev += x.cr - x.dr; else if (a.type === 'cogs') r.cogs += x.dr - x.cr; else if (a.type === 'expense') r.opex += x.dr - x.cr; else if (a.type === 'oi') r.other += x.cr - x.dr; else if (a.type === 'oe') r.other -= x.dr - x.cr;
  }
  const rows = [...by.values()].map(r => ({ ...r, name: r.id ? className(r.id) || '(dihapus)' : 'Tidak dialokasikan', gross: round2(r.rev - r.cogs), result: round2(r.rev - r.cogs - r.opex), net: round2(r.rev - r.cogs - r.opex + r.other), assets: round2(r.assets) })).filter(r => r.rev || r.cogs || r.opex || r.other || r.assets);
  const seg = rows.filter(r => r.id), tRev = sum(seg, r => r.rev), prof = sum(seg.filter(r => r.result > 0), r => r.result), loss = -sum(seg.filter(r => r.result < 0), r => r.result), tA = sum(seg, r => Math.max(0, r.assets)), base = Math.max(prof, loss);
  for (const r of rows) r.reportable = !!r.id && ((tRev && r.rev >= tRev * 0.1) || (base && Math.abs(r.result) >= base * 0.1) || (tA && r.assets >= tA * 0.1));
  const repRev = sum(rows.filter(r => r.reportable), r => r.rev);
  return { rows: rows.sort((a, b) => (!a.id) - (!b.id) || b.rev - a.rev), kind, cover: tRev ? repRev / tRev * 100 : 0, totals: ['rev', 'cogs', 'gross', 'opex', 'result', 'other', 'net', 'assets'].reduce((o, k) => (o[k] = round2(sum(rows, r => r[k])), o), {}) };
}
const epsCfg = () => ({ prefDiv: 0, dilutive: 0, dilAddBack: 0, shares: 0, ...(DB.company.eps || {}) });
/* Rata-rata tertimbang saham beredar: setiap mutasi dibobot jumlah hari beredar dalam periode */
function weightedShares(from, to) {
  const days = daysBetween(from, to) + 1, M = DB.shareMoves.filter(m => m.date <= to);
  if (!M.length) return { avg: num(epsCfg().shares), end: num(epsCfg().shares), moves: [] };
  let w = 0, end = 0; for (const m of M) { const s = num(m.shares); end += s; w += s * (m.date < from ? days : daysBetween(m.date, to) + 1); }
  return { avg: w / days, end, moves: M.filter(m => m.date >= from) };
}
function epsCalc(from, to) {
  const c = epsCfg(), ni = plSummary(from, to).net, attrib = round2(ni - num(c.prefDiv)), W = weightedShares(from, to);
  const basic = W.avg ? attrib / W.avg : 0, dNum = attrib + num(c.dilAddBack), dDen = W.avg + num(c.dilutive), dil = dDen ? dNum / dDen : 0;
  return { ni, attrib, W, basic, diluted: Math.min(basic, dil), antidilutive: dil > basic, c };
}
const CF_DIRECT = [['cust', 'Penerimaan dari pelanggan', 'op'], ['supp', 'Pembayaran kepada pemasok', 'op'], ['emp', 'Pembayaran kepada karyawan', 'op'], ['opx', 'Pembayaran beban operasional lainnya', 'op'], ['tax', 'Pembayaran pajak', 'op'], ['inti', 'Penerimaan bunga', 'op'], ['into', 'Pembayaran bunga', 'op'], ['othi', 'Penerimaan lainnya', 'op'],
  ['fa', 'Perolehan / pelepasan aset tetap & takberwujud', 'inv'], ['invx', 'Investasi & aset lainnya', 'inv'], ['loan', 'Penerimaan / pembayaran pinjaman', 'fin'], ['eq', 'Setoran modal / dividen / prive', 'fin']];
const CF_TAX_SYS = new Set(['vat_in', 'vat_out', 'pph21', 'pph23', 'pph42', 'pph25', 'pph29', 'final_tax', 'pph_prepaid', 'pbjt', 'tax_payable', 'pph26', 'pph22', 'tax']);
function cfClassify(a) {
  if (!a) return 'opx'; const t = a.type, n = a.name || '';
  if (t === 'ar' || t === 'income' || a.sys === 'cust_deposit') return 'cust';
  if (t === 'ap' || t === 'inventory' || t === 'cogs') return 'supp';
  if (CF_TAX_SYS.has(a.sys) || /^(ppn|pph|pajak)/i.test(n)) return 'tax';
  if (/gaji|upah|tunjangan|thr|lembur|bpjs|pesangon|imbalan kerja|karyawan/i.test(n) || ['bpjs', 'reimb', 'emp_loan', 'emp_benefit', 'sev_exp'].includes(a.sys)) return 'emp';
  if (/bunga/i.test(n)) return t === 'oi' ? 'inti' : 'into';
  if (t === 'fa' || ['intangible', 'intangible_dev'].includes(a.sys)) return 'fa';
  if (t === 'oa') return 'invx';
  if (t === 'ltl' || /pinjaman|utang bank|sewa pembiayaan|liabilitas sewa/i.test(n)) return 'loan';
  if (t === 'equity' || /dividen/i.test(n)) return 'eq';
  if (t === 'oi') return 'othi';
  return 'opx';
}
/* Setiap transaksi yang menyentuh kas/bank: arus kas bersihnya dialokasikan proporsional ke akun lawannya */
function cfDirect(from, to) {
  const banks = new Set(DB.accounts.filter(a => a.type === 'bank').map(a => a.id)), tx = new Map();
  for (const x of ledger()) { if (x.date < from || x.date > to) continue; const k = x.type + ':' + x.id, t = tx.get(k) || (tx.set(k, { cash: 0, other: [] }), tx.get(k)); if (banks.has(x.acct)) t.cash += x.dr - x.cr; else t.other.push(x); }
  const v = Object.fromEntries(CF_DIRECT.map(([k]) => [k, 0]));
  for (const t of tx.values()) {
    if (Math.abs(t.cash) < 0.005) continue; const tot = sum(t.other, x => x.cr - x.dr);
    if (!t.other.length || Math.abs(tot) < 0.005) { v.opx += t.cash; continue; }
    /* Pajak yang ikut dalam transaksi lain (PPN penjualan/pembelian, PPh dipotong dari gaji) mengikuti kelompok transaksi utamanya */
    const K = t.other.map(x => cfClassify(getAcct(x.acct))), main = t.other.reduce((m, x, i) => K[i] !== 'tax' && (m < 0 || Math.abs(x.cr - x.dr) > Math.abs(t.other[m].cr - t.other[m].dr)) ? i : m, -1);
    t.other.forEach((x, i) => { v[K[i] === 'tax' && main >= 0 ? K[main] : K[i]] += t.cash * (x.cr - x.dr) / tot; });
  }
  for (const k in v) v[k] = round2(v[k]);
  const sec = s => round2(sum(CF_DIRECT.filter(c => c[2] === s), c => v[c[0]])), bal = d => round2(sum(DB.accounts.filter(a => banks.has(a.id)), a => balancesMap(null, d)[a.id] || 0));
  return { v, op: sec('op'), inv: sec('inv'), fin: sec('fin'), start: bal(addDays(from, -1)), end: bal(to) };
}

REPORTS.push({ group: 'Pelaporan SAK', items: [
  ['segment', 'Laporan Segmen Operasi', 'Pendapatan, laba segmen, dan aset per lokasi atau proyek dengan uji ambang 10% (PSAK 5).'],
  ['eps', 'Laba per Saham', 'Laba per saham dasar dan dilusian dengan rata-rata tertimbang saham beredar (PSAK 56).'],
  ['cf_direct', 'Arus Kas (Metode Langsung)', 'Penerimaan dan pembayaran kas bruto per kelompok aktivitas (PSAK 2).'],
] });
Object.assign(REPORT_META, { segment: { title: 'Laporan Segmen Operasi', desc: '' }, eps: { title: 'Laba per Saham', desc: '' }, cf_direct: { title: 'Arus Kas (Metode Langsung)', desc: '' } });
Object.assign(REPORT_EXT, {
  segment(r, { range, params }) {
    const dim = params.dim === 'proj' ? 'proj' : 'loc', R = segmentReport(range.from, range.to, dim), q = Object.entries({ ...params, dim: '' }).filter(([k, v]) => v && k !== 'dim').map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
    const cols = [{ h: 'Segmen', f: x => `${esc(x.name)}${x.reportable ? ' <span class="pill st-paid">dilaporkan</span>' : ''}` }, { h: 'Pendapatan', cls: 'num', f: x => money(x.rev, false) }, { h: 'HPP', cls: 'num', f: x => money(x.cogs, false) }, { h: 'Laba kotor', cls: 'num', f: x => money(x.gross, false) },
      { h: 'Beban usaha', cls: 'num', f: x => money(x.opex, false) }, { h: 'Hasil segmen', cls: 'num', f: x => money(x.result, false) }, { h: 'Lain-lain', cls: 'num', f: x => money(x.other, false) }, { h: 'Laba sebelum pajak', cls: 'num', f: x => money(x.net, false) }, { h: 'Aset', cls: 'num', f: x => money(x.assets, false) }];
    r.html = `<nav class="seg no-print">${[['loc', 'Per lokasi'], ['proj', 'Per proyek']].map(([k, l]) => `<a href="#/report/segment?${q ? q + '&' : ''}dim=${k}" class="${dim === k ? 'active' : ''}">${l}</a>`).join('')}</nav>` + gridTable(cols, [...R.rows, { name: 'Total', ...R.totals, _cls: 'k-total' }]) +
      `<p class="muted small">Segmen dilaporkan bila pendapatan, laba/rugi, atau asetnya ≥ 10% dari gabungan seluruh segmen. Segmen yang dilaporkan mencakup ${sakPct(R.cover)} pendapatan${R.cover < 75 && R.cover ? ' — kurang dari 75%, tambahkan segmen lain hingga terpenuhi' : ''}. Beri tanda ${dim === 'proj' ? 'proyek' : 'lokasi'} pada transaksi agar teralokasi; aset dibaca per tanggal akhir periode.</p>`;
    r.csv = gridCSV(cols.map((c, i) => i ? c : { h: c.h, f: x => x.name }), [...R.rows, { name: 'Total', ...R.totals }]);
  },
  eps(r, { range }) {
    const E = epsCalc(range.from, range.to), f = v => _nf.format(Math.round(v * 100) / 100);
    const rows = [{ label: 'Laba bersih periode berjalan', v: [E.ni] }, { label: 'Dikurangi: dividen saham preferen', v: [-num(E.c.prefDiv)], indent: 1 }, { label: 'Laba yang diatribusikan ke pemegang saham biasa', v: [E.attrib], kind: 'sub' },
      { label: 'Saham beredar akhir periode (lembar)', v: [f(E.W.end)] }, { label: 'Rata-rata tertimbang saham beredar (lembar)', v: [f(E.W.avg)] }, { label: 'LABA PER SAHAM DASAR', v: [f(E.basic)], kind: 'total' },
      { label: 'Efek berpotensi saham biasa (opsi, waran, konversi)', v: [f(num(E.c.dilutive))], indent: 1 }, { label: 'Penyesuaian laba (mis. bunga obligasi konversi setelah pajak)', v: [num(E.c.dilAddBack)], indent: 1 }, { label: 'LABA PER SAHAM DILUSIAN', v: [f(E.diluted)], kind: 'grand' }];
    r.html = rptTable(['Jumlah'], rows) + (E.W.moves.length ? `<h4>Mutasi saham dalam periode</h4>${gridTable([{ h: 'Tanggal', f: m => fmtDate(m.date) }, { h: 'Pemegang', f: m => esc(byId('shareholders', m.holderId)?.name || '') }, { h: 'Lembar', cls: 'num', f: m => _nf.format(num(m.shares)) }], E.W.moves)}` : '') +
      `<p class="muted small">${E.antidilutive ? 'Efek berpotensi saham bersifat antidilutif sehingga laba per saham dilusian sama dengan dasar. ' : ''}Jumlah saham dibaca dari modul Ekuitas${DB.shareMoves.length ? '' : ' (belum ada data — memakai jumlah saham pada pengaturan laba per saham)'}. ${can('admin') ? '<a href="#" data-eps-cfg>Atur dividen preferen & efek dilutif</a>' : ''}</p>`;
    r.csv = rptCSV(['Jumlah'], rows);
  },
  cf_direct(r, { range }) {
    const C = cfDirect(range.from, range.to), lab = Object.fromEntries(CF_DIRECT.map(c => [c[0], c[1]]));
    const sec = (title, s, tot) => [{ label: title, kind: 'section' }, ...CF_DIRECT.filter(c => c[2] === s && C.v[c[0]]).map(c => ({ label: lab[c[0]], v: [C.v[c[0]]], indent: 1 })), { label: tot, v: [C[s]], kind: 'sub' }];
    const rows = [...sec('AKTIVITAS OPERASI', 'op', 'Kas bersih dari aktivitas operasi'), ...sec('AKTIVITAS INVESTASI', 'inv', 'Kas bersih dari aktivitas investasi'), ...sec('AKTIVITAS PENDANAAN', 'fin', 'Kas bersih dari aktivitas pendanaan'),
      { label: 'KENAIKAN (PENURUNAN) KAS BERSIH', v: [round2(C.op + C.inv + C.fin)], kind: 'total' }, { label: 'Kas awal periode', v: [C.start] }, { label: 'KAS AKHIR PERIODE', v: [C.end], kind: 'grand' }];
    r.html = rptTable(['Total'], rows) + '<p class="muted small">Setiap transaksi kas dialokasikan ke kelompok menurut akun lawannya. Transfer antar rekening kas/bank tidak dihitung. Laporan arus kas metode tidak langsung tersedia di laporan Arus Kas.</p>'; r.csv = rptCSV(['Total'], rows);
  },
});
function openEpsCfg() {
  const c = epsCfg();
  const m = openModal({ title: 'Pengaturan laba per saham', body: `<form data-epf onsubmit="return false"><div class="grid g2">${field('Dividen saham preferen periode ini', `<input class="input num" type="number" name="prefDiv" value="${c.prefDiv}">`)}${field('Efek berpotensi saham biasa (lembar)', `<input class="input num" type="number" name="dilutive" value="${c.dilutive}">`)}
    ${field('Penyesuaian laba atas efek dilutif', `<input class="input num" type="number" name="dilAddBack" value="${c.dilAddBack}">`)}${field('Jumlah saham (bila modul Ekuitas belum diisi)', `<input class="input num" type="number" name="shares" value="${c.shares}">`)}</div></form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  const f = $('[data-epf]', m.el);
  $('[data-ok]', m.el).onclick = async () => { try { await saveCompany({ ...DB.company, eps: Object.fromEntries(['prefDiv', 'dilutive', 'dilAddBack', 'shares'].map(k => [k, num(f[k].value)])) }); m.close(); toast('Disimpan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
}

CLICK_EXT.push(
  ['[data-db-cfg]', (x, e, { W }) => W(() => openDbCfg())],
  ['[data-db-birth]', (x, e, { W }) => W(() => openDbBirth())],
  ['[data-db-post]', (x, e, { W }) => W(async () => {
    const d = x.dataset.dbPost, P = dbPostCalc(d); if (!confirm(`Bukukan penyesuaian liabilitas imbalan kerja ${money(P.adj)} per ${fmtDate(d)}?`)) return; if (!await closeGuard([d])) return;
    try { await commitBatch([{ coll: 'journals', data: dbJournal(P) }], 'Imbalan kerja'); toast('Penilaian imbalan kerja dibukukan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); }
  })],
  ['[data-reval-xfer]', (x, e, { W }) => W(async () => {
    const y = x.dataset.revalXfer, ops = revalXferOps(y); if (!ops.length) return toast('Tidak ada surplus yang perlu dipindahkan', 'err'); if (!await closeGuard([`${y}-12-31`])) return;
    try { await commitBatch(ops, 'Surplus revaluasi'); toast(`Surplus ${money(sum(ops[0].data.lines, l => num(l.credit)))} dipindahkan ke saldo laba`); refresh(); } catch (err) { toast(errMsg(err), 'err'); }
  })],
  ['[data-reval]', (x, e, { W }) => W(() => openReval())],
  ['[data-adp]', (x, e, { W }) => { e.preventDefault(); return W(() => openAdp(x.dataset.adp || null)); }],
  ['[data-eps-cfg]', (x, e, { W }) => { e.preventDefault(); return W(() => openEpsCfg()); }],
);
document.addEventListener('change', e => { const t = e.target.closest?.('[data-db-at]'); if (t) location.hash = '#/sak?v=db&at=' + t.value; });
