/* =========================================================
   Batch BL — Pajak & pelaporan korporat
   1. Pajak minimum global (Pilar 2, PMK 136/2024): tarif pajak efektif GloBE per yurisdiksi, pengecualian
      berbasis substansi (SBIE), safe harbour transisi CbCR, de minimis, pajak tambahan (QDMTT/IIR), jurnal akrual
   2. Ekspor XBRL: pemetaan akun ke elemen taksonomi (dapat diubah), validasi, instance XBRL tahun berjalan & pembanding
   3. Uji cut-off akhir periode: surat jalan belum difakturkan / faktur sebelum kirim, tagihan beban sesudah tanggal
      tutup, GRNI; usulan jurnal akrual dengan pembalik otomatis awal periode berikutnya
   ========================================================= */
SYS_ACCOUNTS.push(
  ['a1157', '1-1157', 'Pendapatan Masih Harus Diterima', 'oca', 'unbilled_ar'],
  ['a2430', '2-2430', 'Beban Masih Harus Dibayar', 'ocl', 'accrued_exp'],
  ['a2275', '2-2275', 'Utang Pajak Minimum Global (Pilar 2)', 'ocl', 'qdmtt_pay'],
  ['a9200', '9-9200', 'Beban Pajak Tambahan Global (Pilar 2)', 'oe', 'qdmtt_exp'],
);
ACCT_TABS.push(['#/pillar2', 'Pajak minimum global'], ['#/xbrl', 'XBRL'], ['#/cutoff', 'Uji cut-off']);
const blA = k => sysAcct(k)?.id || '';
const blJ = (date, memo, lines, extra = {}, alloc) => ({ id: uid(), number: (alloc || numberAllocator())('journal'), date, memo, created: new Date().toISOString(), ...extra, lines: lines.map(l => ({ ...l, debit: round2(l.debit || 0), credit: round2(l.credit || 0) })).filter(l => l.debit || l.credit) });

/* ---------- 1. Pilar 2 ---------- */
/* Tarif pengecualian substansi transisi [gaji %, aset berwujud %] menurut tahun buku */
const GLOBE_SBIE = { 2023: [10, 8], 2024: [9.8, 7.8], 2025: [9.6, 7.6], 2026: [9.4, 7.4], 2027: [9.2, 7.2], 2028: [9, 7], 2029: [8.2, 6.6], 2030: [7.4, 6.2], 2031: [6.6, 5.8], 2032: [5.8, 5.4] };
const globeSbieRate = y => GLOBE_SBIE[y] || (y < 2023 ? GLOBE_SBIE[2023] : [5, 5]);
const GLOBE_SH_ETR = { 2024: 15, 2025: 16, 2026: 17 };
/* Data entitas sendiri (yurisdiksi Indonesia) dari buku besar */
function globeLocal(year) {
  const from = `${year}-01-01`, to = `${year}-12-31`, P = plSummary(from, to), tax = round2(acctBalance(blA('tax_cur'), from, to) + acctBalance(blA('tax_def'), from, to) + acctBalance(blA('qdmtt_exp'), from, to));
  const payroll = round2(sum(DB.payruns.filter(r => String(r.period).startsWith(String(year))), r => sum(r.lines || [], l => num(l.gross) + num(l.employer ?? (num(l.kesC) + num(l.jhtC) + num(l.jkk) + num(l.jkm) + num(l.jpC))))));
  const tangible = round2(sum(DB.accounts.filter(a => a.type === 'fa'), a => acctBalance(a.id, null, to)) + (sysAcct('ip_asset') ? acctBalance(blA('ip_asset'), null, to) + acctBalance(blA('ip_accum'), null, to) : 0));
  return { name: 'Indonesia', local: true, qdmtt: true, revenue: round2(P.income + P.oi), income: round2(P.net + tax), taxes: tax, payroll, tangible };
}
function globeCalc(run) {
  const y = +run.year, rate = num(run.eurRate) || 17000, [pr, ar] = globeSbieRate(y), inScope = num(run.groupRevenueEur) >= 750e6;
  const rows = (run.jurisdictions || []).map(j => {
    const inc = num(j.income), tax = num(j.taxes), etr = inc > 0 ? tax / inc : null, sbie = Math.round(num(j.payroll) * pr / 100 + num(j.tangible) * ar / 100);
    const deMin = num(j.revenue) / rate < 10e6 && inc / rate < 1e6, shEtr = y <= 2026 && etr != null && etr * 100 >= (GLOBE_SH_ETR[y] || 15), shRoutine = y <= 2026 && inc <= sbie, safe = y <= 2026 && (deMin || shEtr || shRoutine);
    const excess = Math.max(0, inc - sbie), pct = etr == null ? 0 : Math.max(0, 0.15 - etr), topup = !inScope || safe || (y > 2026 && deMin) || inc <= 0 ? 0 : Math.round(excess * pct);
    const via = !topup ? '' : j.qdmtt ? (j.local ? 'QDMTT Indonesia' : 'QDMTT ' + j.name) : run.isUpe ? 'IIR (dibayar di Indonesia)' : 'IIR/UTPR entitas induk';
    return { ...j, etr, sbie, deMin, shEtr, shRoutine, safe, excess, pct, topup, via, payIdn: topup && ((j.local && j.qdmtt) || (!j.qdmtt && run.isUpe)) ? topup : 0 };
  });
  return { inScope, rows, pr, ar, total: sum(rows, r => r.topup), payIdn: sum(rows, r => r.payIdn) };
}
function globeAccrualOps(run, alloc = numberAllocator()) {
  const C = globeCalc(run), d = `${run.year}-12-31`, old = run.accrualJournalId ? [{ coll: 'journals', id: run.accrualJournalId, delete: true }] : [];
  if (!C.payIdn) return [...old, { coll: 'globeRuns', data: { ...run, accrualJournalId: '', accrued: 0 } }];
  const j = blJ(d, `Pajak minimum global (Pilar 2) tahun ${run.year}`, [{ acct: blA('qdmtt_exp'), debit: C.payIdn }, { acct: blA('qdmtt_pay'), credit: C.payIdn }], { globeRunId: run.id }, alloc);
  return [...old, { coll: 'journals', data: j }, { coll: 'globeRuns', data: { ...run, accrualJournalId: j.id, accrued: C.payIdn } }];
}
const gbPct = v => v == null ? '—' : (v * 100).toFixed(1) + '%';
function pagePillar2(params) {
  const w = can('write'), runs = DB.globeRuns.slice().sort((a, b) => b.year - a.year), run = byId('globeRuns', params.id) || runs[0];
  const head = pageHead('Pajak Minimum Global (Pilar 2)', w ? `<button class="btn primary" data-gb-new>${icon('plus', 16)} Perhitungan tahun buku</button>` : '', 'PMK 136/2024: grup multinasional dengan peredaran bruto konsolidasi ≥ EUR 750 juta dikenai pajak tambahan bila tarif pajak efektif GloBE suatu yurisdiksi di bawah 15%. Pajak Minimum Domestik Tambahan (QDMTT) dipungut di Indonesia atas entitas Indonesia; IIR dipungut di entitas induk.') + tabs(ACCT_TABS, '#/pillar2');
  if (!run) return head + '<div class="empty">Belum ada perhitungan. Buat perhitungan tahun buku — data Indonesia diisi otomatis dari buku besar, yurisdiksi lain dari paket pelaporan grup.</div>';
  const C = globeCalc(run);
  return head + `<nav class="seg">${runs.map(r => `<a href="#/pillar2?id=${r.id}" class="${r.id === run.id ? 'active' : ''}">${r.year}</a>`).join('')}<div class="grow"></div>${w ? `<button class="btn sm" data-gb-edit="${run.id}">Ubah data</button><button class="btn sm" data-gb-accrue="${run.id}">${run.accrualJournalId ? 'Perbarui' : 'Bukukan'} akrual</button>` : ''}</nav>
    <div class="kpis row"><div class="kpi ${C.inScope ? 'warn' : ''}"><span>Grup dalam cakupan</span><b>${C.inScope ? 'Ya' : 'Tidak'}</b><small>peredaran grup EUR ${_nf.format(Math.round(num(run.groupRevenueEur) / 1e6))} juta</small></div><div class="kpi"><span>Pajak tambahan grup</span><b>${money(C.total)}</b></div><div class="kpi"><span>Terutang di Indonesia</span><b>${money(C.payIdn)}</b><small>${run.accrualJournalId ? 'sudah diakrualkan' : 'belum diakrualkan'}</small></div><div class="kpi"><span>Tarif SBIE ${run.year}</span><b>${C.pr}% gaji · ${C.ar}% aset</b></div></div>` +
    dataTable([{ h: 'Yurisdiksi', f: r => `<b>${esc(r.name)}</b>${r.local ? ' <span class="pill">entitas ini</span>' : ''}<div class="muted small">${r.qdmtt ? 'menerapkan QDMTT' : 'tanpa QDMTT'}</div>` }, { h: 'Pendapatan', cls: 'num', f: r => money(r.revenue) }, { h: 'Laba GloBE', cls: 'num', f: r => money(r.income) }, { h: 'Pajak tercakup', cls: 'num', f: r => money(r.taxes) },
      { h: 'ETR', cls: 'num', f: r => `<b class="${r.etr != null && r.etr < 0.15 ? 'neg' : ''}">${gbPct(r.etr)}</b>` }, { h: 'SBIE', cls: 'num', f: r => `${money(r.sbie)}<div class="muted small">laba lebih ${money(r.excess)}</div>` },
      { h: 'Safe harbour / de minimis', f: r => r.safe || r.deMin ? `<span class="status st-paid">${[r.deMin && 'de minimis', r.shEtr && 'ETR sederhana', r.shRoutine && 'laba rutin'].filter(Boolean).join(', ')}</span>` : '<span class="muted">tidak memenuhi</span>' },
      { h: 'Pajak tambahan', cls: 'num', f: r => r.topup ? `<b class="neg">${money(r.topup)}</b><div class="muted small">${gbPct(r.pct)} · ${esc(r.via)}</div>` : '—' }], C.rows) +
    `<p class="muted small">Laba GloBE dan pajak tercakup entitas Indonesia diambil dari laba sebelum pajak dan beban pajak kini + tangguhan; penyesuaian GloBE (dividen dikecualikan, laba/rugi ekuitas, pajak tangguhan dihitung ulang 15%, dll.) perlu ditambahkan manual. Safe harbour transisi CbCR berlaku untuk tahun buku 2024–2026 (uji ETR sederhana ${Object.entries(GLOBE_SH_ETR).map(([y, v]) => `${y}: ${v}%`).join(', ')}). GloBE Information Return dan SPT pajak minimum disampaikan paling lambat 15 bulan setelah akhir tahun buku (18 bulan untuk tahun pertama). PSAK 46 memberi pengecualian wajib atas pengakuan pajak tangguhan terkait Pilar 2.</p>`;
}
function openGlobe(id) {
  const y0 = +todayISO().slice(0, 4) - (todayISO().slice(5, 7) < '04' ? 1 : 0), r = id ? structuredClone(byId('globeRuns', id)) : { year: y0, eurRate: 17500, groupRevenueEur: 0, isUpe: false, jurisdictions: [globeLocal(y0)] };
  const jrow = j => `<tr data-j${j.local ? ' data-local' : ''}><td><input class="input" name="jn" value="${esc(j.name)}" ${j.local ? 'readonly' : ''}></td>${['revenue', 'income', 'taxes', 'payroll', 'tangible'].map(k => `<td><input class="input num" type="number" name="${k}" value="${num(j[k])}"></td>`).join('')}<td><input type="checkbox" name="qdmtt" ${j.qdmtt ? 'checked' : ''}></td><td>${j.local ? `<button type="button" class="btn sm" data-gbref title="Ambil ulang dari buku besar">↻</button>` : `<button type="button" class="icon-btn" data-gbdel>${icon('trash', 16)}</button>`}</td></tr>`;
  const m = openModal({ title: 'Pajak minimum global — data per yurisdiksi', size: 'lg', body: `<form data-glbf onsubmit="return false"><div class="grid g3">${field('Tahun buku', `<input class="input num" type="number" name="year" value="${r.year}">`)}${field('Peredaran bruto konsolidasi grup (EUR)', `<input class="input num" type="number" name="groupRevenueEur" value="${r.groupRevenueEur}">`)}${field('Kurs EUR → IDR', `<input class="input num" type="number" name="eurRate" value="${r.eurRate}">`)}</div>
    <label class="check"><input type="checkbox" name="isUpe" ${r.isUpe ? 'checked' : ''}> Entitas ini adalah entitas induk utama (UPE) — IIR atas yurisdiksi tanpa QDMTT dibayar di Indonesia</label>
    <table class="table compact"><thead><tr><th>Yurisdiksi</th><th>Pendapatan</th><th>Laba GloBE</th><th>Pajak tercakup</th><th>Biaya gaji</th><th>Aset berwujud</th><th>QDMTT</th><th></th></tr></thead><tbody data-jrows>${r.jurisdictions.map(jrow).join('')}</tbody></table><button type="button" class="btn sm" data-gbadd>${icon('plus', 14)} Yurisdiksi</button></form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan &amp; hitung</button>' });
  const f = $('[data-glbf]', m.el);
  m.el.addEventListener('click', e => { const t = e.target; if (t.closest('[data-gbadd]')) $('[data-jrows]', f).insertAdjacentHTML('beforeend', jrow({ name: '', qdmtt: false })); const d = t.closest('[data-gbdel]'); if (d) d.closest('tr').remove();
    if (t.closest('[data-gbref]')) { const L = globeLocal(+f.year.value), tr = $('tr[data-local]', f); for (const k of ['revenue', 'income', 'taxes', 'payroll', 'tangible']) $(`[name=${k}]`, tr).value = L[k]; } });
  $('[data-ok]', m.el).onclick = async () => {
    const out = { ...r, id: id || uid(), year: Math.round(num(f.year.value)), eurRate: num(f.eurRate.value), groupRevenueEur: num(f.groupRevenueEur.value), isUpe: f.isUpe.checked,
      jurisdictions: $$('tr[data-j]', f).map(tr => ({ name: $('[name=jn]', tr).value.trim(), local: tr.hasAttribute('data-local'), qdmtt: $('[name=qdmtt]', tr).checked, ...Object.fromEntries(['revenue', 'income', 'taxes', 'payroll', 'tangible'].map(k => [k, num($(`[name=${k}]`, tr).value)])) })).filter(j => j.name) };
    if (DB.globeRuns.some(x => x.year === out.year && x.id !== out.id)) return toast('Tahun buku sudah ada', 'err');
    try { await commitBatch([{ coll: 'globeRuns', data: out }], 'Pilar 2'); m.close(); location.hash = '#/pillar2?id=' + out.id; refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}

/* ---------- 2. XBRL ---------- */
/* [elemen, label, kelompok]; kelompok: ca/nca/cl/ncl/eq (posisi keuangan), rev/cos/opx/oin/oex/tax (laba rugi) */
const XBRL_ELEMENTS = [
  ['CashAndCashEquivalents', 'Kas dan setara kas', 'ca'], ['TradeReceivablesThirdParties', 'Piutang usaha', 'ca'], ['OtherReceivablesThirdParties', 'Piutang lain-lain', 'ca'], ['CurrentInventories', 'Persediaan', 'ca'], ['PrepaidTaxes', 'Pajak dibayar dimuka', 'ca'], ['OtherCurrentAssets', 'Aset lancar lainnya', 'ca'], ['NonCurrentAssetsHeldForSale', 'Aset dimiliki untuk dijual', 'ca'],
  ['PropertyPlantAndEquipment', 'Aset tetap', 'nca'], ['InvestmentProperties', 'Properti investasi', 'nca'], ['DeferredTaxAssets', 'Aset pajak tangguhan', 'nca'], ['OtherNonCurrentAssets', 'Aset tidak lancar lainnya', 'nca'],
  ['TradePayablesThirdParties', 'Utang usaha', 'cl'], ['TaxesPayable', 'Utang pajak', 'cl'], ['ShortTermBankLoans', 'Pinjaman bank jangka pendek', 'cl'], ['AccruedExpenses', 'Beban akrual', 'cl'], ['OtherCurrentLiabilities', 'Liabilitas jangka pendek lainnya', 'cl'],
  ['LongTermBankLoans', 'Pinjaman bank jangka panjang', 'ncl'], ['DeferredTaxLiabilities', 'Liabilitas pajak tangguhan', 'ncl'], ['OtherNonCurrentLiabilities', 'Liabilitas jangka panjang lainnya', 'ncl'],
  ['IssuedCapital', 'Modal saham', 'eq'], ['AdditionalPaidInCapital', 'Tambahan modal disetor', 'eq'], ['RetainedEarnings', 'Saldo laba', 'eq'], ['OtherEquityComponents', 'Komponen ekuitas lainnya', 'eq'],
  ['SalesAndRevenue', 'Penjualan dan pendapatan usaha', 'rev'], ['CostOfSalesAndRevenue', 'Beban pokok penjualan', 'cos'], ['SellingExpenses', 'Beban penjualan', 'opx'], ['GeneralAndAdministrativeExpenses', 'Beban umum dan administrasi', 'opx'],
  ['FinanceIncome', 'Pendapatan keuangan', 'oin'], ['OtherIncome', 'Pendapatan lainnya', 'oin'], ['FinanceCosts', 'Beban keuangan', 'oex'], ['OtherExpenses', 'Beban lainnya', 'oex'], ['TaxBenefitExpenses', 'Beban pajak penghasilan', 'tax'],
];
const XBRL_EL = Object.fromEntries(XBRL_ELEMENTS.map(e => [e[0], e]));
const XBRL_BS = ['ca', 'nca', 'cl', 'ncl', 'eq'];
function xbrlDefault(a) {
  const n = a.name.toLowerCase(), s = a.sys || '';
  if (['tax_cur', 'tax_def', 'qdmtt_exp'].includes(s)) return 'TaxBenefitExpenses';
  if (s === 'hfs') return 'NonCurrentAssetsHeldForSale'; if (s === 'ip_asset' || s === 'ip_accum') return 'InvestmentProperties'; if (s === 'dta') return 'DeferredTaxAssets'; if (s === 'dtl') return 'DeferredTaxLiabilities'; if (s === 'accrued_exp') return 'AccruedExpenses';
  switch (a.type) {
    case 'bank': return 'CashAndCashEquivalents'; case 'ar': return 'TradeReceivablesThirdParties'; case 'inventory': return 'CurrentInventories';
    case 'oca': return /pajak|ppn masukan|pph/.test(n) ? 'PrepaidTaxes' : /piutang/.test(n) ? 'OtherReceivablesThirdParties' : 'OtherCurrentAssets';
    case 'fa': return 'PropertyPlantAndEquipment'; case 'oa': return 'OtherNonCurrentAssets'; case 'ap': return 'TradePayablesThirdParties';
    case 'ocl': return /ppn|pph|pajak|pbjt/.test(n) ? 'TaxesPayable' : /pinjaman bank|utang bank/.test(n) ? 'ShortTermBankLoans' : 'OtherCurrentLiabilities';
    case 'ltl': return /bank/.test(n) ? 'LongTermBankLoans' : 'OtherNonCurrentLiabilities';
    case 'equity': return /agio|tambahan modal/.test(n) ? 'AdditionalPaidInCapital' : /modal|saham/.test(n) ? 'IssuedCapital' : /laba ditahan|saldo laba|laba tahun/.test(n) ? 'RetainedEarnings' : 'OtherEquityComponents';
    case 'income': return 'SalesAndRevenue'; case 'cogs': return 'CostOfSalesAndRevenue';
    case 'expense': return /penjualan|iklan|promosi|pemasaran|komisi/.test(n) ? 'SellingExpenses' : 'GeneralAndAdministrativeExpenses';
    case 'oi': return /bunga|jasa giro|deposito/.test(n) ? 'FinanceIncome' : 'OtherIncome';
    case 'oe': return /bunga|keuangan/.test(n) ? 'FinanceCosts' : 'OtherExpenses';
  }
  return ({ asset: 'OtherCurrentAssets', liability: 'OtherCurrentLiabilities', equity: 'OtherEquityComponents', income: 'OtherIncome', expense: 'OtherExpenses' })[ATYPE[a.type]?.cls] || 'OtherCurrentAssets';
}
const xbrlMap = () => ({ ...(DB.company.xbrlMap || {}) });
const xbrlElOf = (a, M = xbrlMap()) => M[a.id] && XBRL_EL[M[a.id]] ? M[a.id] : xbrlDefault(a);
/* Nilai per elemen: posisi keuangan per tanggal `to` (saldo laba termasuk laba rugi kumulatif), laba rugi per periode */
function xbrlValues(from, to) {
  const M = xbrlMap(), cum = balancesMap(null, to), per = balancesMap(from, to), V = Object.fromEntries(XBRL_ELEMENTS.map(e => [e[0], 0])), typ = Object.fromEntries(ACCOUNT_TYPES.map(t => [t.key, t.cls]));
  let pl = 0;
  for (const a of DB.accounts) {
    const el = xbrlElOf(a, M), g = XBRL_EL[el][2], c = typ[a.type];
    if (c === 'income' || c === 'expense') { pl += c === 'income' ? cum[a.id] : -cum[a.id]; if (!XBRL_BS.includes(g)) V[el] += per[a.id]; }
    else if (XBRL_BS.includes(g)) V[el] += cum[a.id];
  }
  V.RetainedEarnings += pl;
  for (const k in V) V[k] = round2(V[k]);
  const t = g => round2(sum(XBRL_ELEMENTS.filter(e => e[2] === g), e => V[e[0]]));
  const T = { CurrentAssets: t('ca'), NonCurrentAssets: t('nca'), CurrentLiabilities: t('cl'), NonCurrentLiabilities: t('ncl'), Equity: t('eq') };
  T.Assets = round2(T.CurrentAssets + T.NonCurrentAssets); T.Liabilities = round2(T.CurrentLiabilities + T.NonCurrentLiabilities); T.LiabilitiesAndEquity = round2(T.Liabilities + T.Equity);
  T.GrossProfit = round2(V.SalesAndRevenue - V.CostOfSalesAndRevenue); T.ProfitLossBeforeIncomeTax = round2(T.GrossProfit - t('opx') + t('oin') - t('oex')); T.ProfitLoss = round2(T.ProfitLossBeforeIncomeTax - V.TaxBenefitExpenses);
  return { V, T };
}
function xbrlChecks(X) {
  const out = [];
  if (Math.abs(X.T.Assets - X.T.LiabilitiesAndEquity) > 1) out.push(['err', `Total aset ${money(X.T.Assets)} ≠ liabilitas + ekuitas ${money(X.T.LiabilitiesAndEquity)}`]);
  for (const [k, l, g] of XBRL_ELEMENTS) if (['ca', 'nca'].includes(g) && X.V[k] < -1) out.push(['warn', `${l} bernilai negatif (${money(X.V[k])}) — periksa pemetaan akun kontra`]);
  if (!DB.company.xbrlEntity && !DB.company.npwp) out.push(['warn', 'Kode emiten / identitas entitas belum diisi']);
  return out;
}
function xbrlInstance(year) {
  const y = +year, cur = [`${y}-01-01`, `${y}-12-31`], prv = [`${y - 1}-01-01`, `${y - 1}-12-31`], A = xbrlValues(...cur), P = xbrlValues(...prv), id = xmlEsc(DB.company.xbrlEntity || DB.company.npwp || 'ENTITY'), ns = DB.company.xbrlNs || 'http://www.idx.co.id/xbrl/taxonomy/2020-01-01/cor', schema = DB.company.xbrlSchema || 'https://www.idx.co.id/taxonomy/2020-01-01/idx-cor.xsd';
  const ctx = (cid, s, e) => `<xbrli:context id="${cid}"><xbrli:entity><xbrli:identifier scheme="http://www.idx.co.id">${id}</xbrli:identifier></xbrli:entity><xbrli:period>${s ? `<xbrli:startDate>${s}</xbrli:startDate><xbrli:endDate>${e}</xbrli:endDate>` : `<xbrli:instant>${e}</xbrli:instant>`}</xbrli:period></xbrli:context>`;
  const fact = (el, c, v) => Math.abs(v) < 0.5 ? '' : `  <idx-cor:${el} contextRef="${c}" unitRef="IDR" decimals="0">${Math.round(v)}</idx-cor:${el}>\n`;
  let facts = '';
  for (const [X, ci, cd] of [[A, 'CurrentYearInstant', 'CurrentYearDuration'], [P, 'PriorEndYearInstant', 'PriorYearDuration']]) {
    for (const [k, , g] of XBRL_ELEMENTS) facts += fact(k, XBRL_BS.includes(g) ? ci : cd, X.V[k]);
    for (const k of ['CurrentAssets', 'NonCurrentAssets', 'Assets', 'CurrentLiabilities', 'NonCurrentLiabilities', 'Liabilities', 'Equity', 'LiabilitiesAndEquity']) facts += fact(k, ci, X.T[k]);
    for (const k of ['GrossProfit', 'ProfitLossBeforeIncomeTax', 'ProfitLoss']) facts += fact(k, cd, X.T[k]);
  }
  return `<?xml version="1.0" encoding="UTF-8"?>
<xbrli:xbrl xmlns:xbrli="http://www.xbrl.org/2003/instance" xmlns:link="http://www.xbrl.org/2003/linkbase" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:iso4217="http://www.xbrl.org/2003/iso4217" xmlns:idx-cor="${xmlEsc(ns)}">
  <link:schemaRef xlink:type="simple" xlink:href="${xmlEsc(schema)}"/>
  ${ctx('CurrentYearInstant', null, cur[1])}
  ${ctx('PriorEndYearInstant', null, prv[1])}
  ${ctx('CurrentYearDuration', ...cur)}
  ${ctx('PriorYearDuration', ...prv)}
  <xbrli:unit id="IDR"><xbrli:measure>iso4217:IDR</xbrli:measure></xbrli:unit>
${facts}</xbrli:xbrl>
`;
}
function pageXbrl(params) {
  const w = can('write'), y = +(params.y || (+todayISO().slice(0, 4) - 1)), X = xbrlValues(`${y}-01-01`, `${y}-12-31`), C = xbrlChecks(X), M = xbrlMap(), v = params.v || 'map';
  const used = DB.accounts.filter(a => a.active !== false), byEl = {}; for (const a of used) (byEl[xbrlElOf(a, M)] = byEl[xbrlElOf(a, M)] || []).push(a);
  return pageHead('Ekspor XBRL', `<button class="btn primary" data-xbrl-dl="${y}" ${C.some(c => c[0] === 'err') ? 'disabled' : ''}>${icon('download', 16)} Unduh instance XBRL ${y}</button>`, 'Laporan posisi keuangan dan laba rugi dipetakan ke elemen taksonomi XBRL (format IDX/OJK) dan diekspor sebagai berkas instance dengan angka pembanding tahun sebelumnya. Pemetaan bawaan menurut jenis akun dapat diubah per akun.') + tabs(ACCT_TABS, '#/xbrl') +
    `<nav class="seg">${[0, 1, 2].map(i => +todayISO().slice(0, 4) - i).map(k => `<a href="#/xbrl?y=${k}&v=${v}" class="${k === y ? 'active' : ''}">${k}</a>`).join('')}<div class="grow"></div>${[['map', 'Pemetaan akun'], ['facts', 'Pratinjau fakta']].map(([k, l]) => `<a href="#/xbrl?y=${y}&v=${k}" class="${v === k ? 'active' : ''}">${l}</a>`).join('')}${w ? '<button class="btn sm" data-xbrl-cfg>Identitas & taksonomi</button>' : ''}</nav>` +
    (C.length ? C.map(([k, t]) => `<div class="alert ${k}">${esc(t)}</div>`).join('') : '<div class="alert ok">Validasi dasar lolos: neraca seimbang, tidak ada aset negatif.</div>') +
    `<div class="kpis row"><div class="kpi"><span>Total aset</span><b>${money(X.T.Assets)}</b></div><div class="kpi"><span>Liabilitas</span><b>${money(X.T.Liabilities)}</b></div><div class="kpi"><span>Ekuitas</span><b>${money(X.T.Equity)}</b></div><div class="kpi"><span>Laba (rugi) ${y}</span><b>${money(X.T.ProfitLoss)}</b></div></div>` +
    (v === 'facts' ? dataTable([{ h: 'Elemen', f: e => `<code>idx-cor:${e[0]}</code>` }, { h: 'Label', f: e => esc(e[1]) }, { h: 'Kelompok', f: e => ({ ca: 'Aset lancar', nca: 'Aset tidak lancar', cl: 'Liabilitas jangka pendek', ncl: 'Liabilitas jangka panjang', eq: 'Ekuitas', rev: 'Pendapatan', cos: 'Beban pokok', opx: 'Beban usaha', oin: 'Pendapatan lain', oex: 'Beban lain', tax: 'Pajak' })[e[2]] }, { h: String(y), cls: 'num', f: e => money(X.V[e[0]]) }, { h: 'Akun', cls: 'num', f: e => (byEl[e[0]] || []).length }], XBRL_ELEMENTS.filter(e => Math.abs(X.V[e[0]]) >= 0.5 || (byEl[e[0]] || []).length))
      : dataTable([{ h: 'Akun', f: a => `<b>${esc(a.code)}</b> ${esc(a.name)}` }, { h: 'Jenis', f: a => esc(ATYPE[a.type]?.label || a.type) }, { h: 'Elemen XBRL', f: a => w ? `<select class="input" data-xbrl-map="${a.id}">${XBRL_ELEMENTS.map(e => `<option value="${e[0]}" ${xbrlElOf(a, M) === e[0] ? 'selected' : ''}>${esc(e[1])} (${e[0]})</option>`).join('')}</select>${M[a.id] ? ' <span class="pill">diubah</span>' : ''}` : esc(xbrlElOf(a, M)) }], used)) +
    '<p class="muted small">Nama elemen mengikuti konvensi taksonomi idx-cor; sesuaikan ruang nama dan lokasi skema dengan taksonomi berlaku (menu Identitas & taksonomi) dan validasi berkas dengan aplikasi XBRL OJK/IDX sebelum disampaikan. Saldo laba mencakup laba rugi kumulatif yang belum ditutup.</p>';
}

/* ---------- 3. Uji cut-off ---------- */
const coDelValue = d => { const so = d.soId ? byId('salesOrders', d.soId) : null; return round2(sum(d.lines || [], l => { const it = getItem(l.itemId) || {}, sl = so?.lines?.find(x => x.itemId === l.itemId); return num(l.qty) * num(sl?.rate ?? it.price); })); };
const coDelCost = d => round2(sum(d.lines || [], l => num(l.qty) * num(getItem(l.itemId)?.cost)));
function cutoffFindings(E, N = 7) {
  const E2 = addDays(E, N), E0 = addDays(E, -60), out = [], expT = new Set(DB.accounts.filter(a => ['expense', 'cogs', 'oe'].includes(a.type)).map(a => a.id));
  for (const d of DB.deliveries) {
    const inv = d.invoiceId ? byId('invoices', d.invoiceId) : DB.invoices.find(i => (i.deliveryIds || []).includes(d.id));
    if (d.date <= E && d.date >= E0 && (!inv || inv.date > E)) out.push({ key: 'del-' + d.id, kind: 'unbilled', date: d.date, ref: d.number, party: partyName('customer', d.customerId), amount: coDelValue(d), cost: coDelCost(d), docId: d.id, note: inv ? `difakturkan ${fmtDate(inv.date)} (${inv.number})` : 'belum difakturkan' });
    if (d.date > E && d.date <= E2 && inv && inv.date <= E) out.push({ key: 'early-' + d.id, kind: 'early', date: d.date, ref: d.number, party: partyName('customer', d.customerId), amount: round2(salesTotals(inv).subtotal), docId: d.id, note: `faktur ${inv.number} tanggal ${fmtDate(inv.date)} sebelum barang dikirim` });
  }
  for (const b of DB.bills) {
    if (b.date <= E || b.date > E2) continue;
    const lines = (b.lines || []).filter(l => expT.has(l.acct)); if (!lines.length) continue;
    out.push({ key: 'bill-' + b.id, kind: 'bill', date: b.date, ref: b.number || b.refNo || '', party: partyName('vendor', b.vendorId), amount: round2(sum(lines, l => num(l.qty || 1) * num(l.rate ?? l.amount))), acct: lines[0].acct, docId: b.id, note: 'tagihan beban sesudah tanggal tutup — akrualkan bila jasa diterima sebelum ' + fmtDate(E) });
  }
  for (const g of DB.goodsReceipts) if (g.date <= E && g.date >= E0 && !g.billId) out.push({ key: 'grn-' + g.id, kind: 'grni', date: g.date, ref: g.number, party: partyName('vendor', g.vendorId), amount: 0, docId: g.id, note: 'sudah tercatat di Barang Diterima Belum Ditagih' });
  return out.sort((a, b) => a.date.localeCompare(b.date));
}
const CO_KIND = { unbilled: ['Dikirim, belum difakturkan', 'st-overdue'], early: ['Difakturkan sebelum dikirim', 'st-overdue'], bill: ['Tagihan beban setelah periode', 'st-partial'], grni: ['GRN belum ditagih', 'st-open'] };
/* Jurnal akrual per tanggal tutup + pembalik pada hari berikutnya */
function cutoffAccrualOps(E, items, alloc = numberAllocator()) {
  const L = [], inc = DB.accounts.find(a => a.type === 'income')?.id, cogs = sysAcct('cogs')?.id, inv = sysAcct('inventory')?.id;
  for (const x of items) {
    if (x.kind === 'unbilled') { L.push({ acct: blA('unbilled_ar'), debit: x.amount, desc: `Pendapatan ${x.ref} belum difakturkan` }, { acct: inc, credit: x.amount, desc: `Pendapatan ${x.ref}` }); if (x.cost) L.push({ acct: cogs, debit: x.cost, desc: `HPP ${x.ref}` }, { acct: inv, credit: x.cost, desc: `Persediaan ${x.ref}` }); }
    else if (x.kind === 'early') L.push({ acct: inc, debit: x.amount, desc: `Tangguhkan pendapatan ${x.ref} (belum dikirim)` }, { acct: blA('unbilled_ar'), credit: x.amount, desc: `Tangguhkan pendapatan ${x.ref}` });
    else if (x.kind === 'bill') L.push({ acct: x.acct, debit: x.amount, desc: `Beban ${x.party} ${x.ref}` }, { acct: blA('accrued_exp'), credit: x.amount, desc: `Akrual ${x.party} ${x.ref}` });
  }
  if (!L.length) return [];
  const id = uid(), j = blJ(E, `Penyesuaian cut-off per ${fmtDate(E)}`, L, { cutoffRunId: id }, alloc), r = blJ(addDays(E, 1), `Pembalik penyesuaian cut-off per ${fmtDate(E)}`, j.lines.map(l => ({ ...l, debit: l.credit, credit: l.debit })), { cutoffRunId: id, reversalOf: j.id }, alloc);
  return [{ coll: 'journals', data: j }, { coll: 'journals', data: r }, { coll: 'cutoffRuns', data: { id, end: E, items: items.map(x => x.key), total: round2(sum(items, x => x.amount)), journalId: j.id, reversalId: r.id, created: new Date().toISOString(), by: API.user?.name || '' } }];
}
function pageCutoff(params) {
  const w = can('write'), E = params.end || monthEnd(addMonthsKeep(todayISO(), -1).slice(0, 8) + '01'), N = +(params.n || 7), F = cutoffFindings(E, N), done = new Set(DB.cutoffRuns.filter(r => r.end === E).flatMap(r => r.items)), act = F.filter(x => x.kind !== 'grni' && !done.has(x.key));
  return pageHead('Uji Cut-off', '', 'Transaksi di sekitar tanggal tutup buku diuji agar pendapatan dan beban dicatat di periode yang benar: barang dikirim sebelum tanggal tutup tetapi difakturkan sesudahnya, faktur yang mendahului pengiriman, dan tagihan beban yang datang setelah periode ditutup.') + tabs(ACCT_TABS, '#/cutoff') +
    `<form class="filters" data-co-form onsubmit="return false"><label>Tanggal tutup <input class="input" type="date" name="end" value="${E}"></label><label>Jendela (hari sesudah) <input class="input num" type="number" name="n" value="${N}" style="max-width:80px"></label><button class="btn" data-co-go>Uji</button></form>` +
    `<div class="kpis row">${Object.entries(CO_KIND).map(([k, [l]]) => `<div class="kpi ${k !== 'grni' && F.some(x => x.kind === k && !done.has(x.key)) ? 'warn' : ''}"><span>${l}</span><b>${F.filter(x => x.kind === k).length}</b><small>${money(sum(F.filter(x => x.kind === k), x => x.amount))}</small></div>`).join('')}</div>` +
    `<div class="actions">${w && act.length ? `<button class="btn primary" data-co-post="${E}">Bukukan penyesuaian terpilih</button>` : ''}</div>` +
    dataTable([{ h: '', f: x => x.kind !== 'grni' && !done.has(x.key) ? `<input type="checkbox" data-co-pick="${x.key}" checked>` : done.has(x.key) ? '✓' : '' }, { h: 'Tanggal', f: x => `<span class="${x.date > E ? 'muted' : ''}">${fmtDate(x.date)}</span>` }, { h: 'Temuan', f: x => `<span class="status ${CO_KIND[x.kind][1]}">${CO_KIND[x.kind][0]}</span>` },
      { h: 'Dokumen', f: x => `<b>${esc(x.ref || '')}</b><div class="muted small">${esc(x.party || '')}</div>` }, { h: 'Nilai', cls: 'num', f: x => x.amount ? money(x.amount) : '—' }, { h: 'Keterangan', f: x => `<span class="small">${esc(x.note)}</span>` }], F, { empty: 'Tidak ada temuan cut-off untuk tanggal ini.' }) +
    (DB.cutoffRuns.length ? `<h3 class="section-title">Riwayat penyesuaian</h3>` + dataTable([{ h: 'Per tanggal', f: r => fmtDate(r.end) }, { h: 'Item', cls: 'num', f: r => r.items.length }, { h: 'Nilai', cls: 'num', f: r => money(r.total) }, { h: 'Jurnal', f: r => `${esc(byId('journals', r.journalId)?.number || '')} · pembalik ${esc(byId('journals', r.reversalId)?.number || '')}` }, { h: 'Oleh', f: r => esc(r.by || '') }], DB.cutoffRuns.slice().sort((a, b) => b.end.localeCompare(a.end))) : '') +
    '<p class="muted small">Penyesuaian dibukukan pada tanggal tutup dan dibalik otomatis pada hari berikutnya, sehingga faktur/tagihan yang terbit kemudian tidak menimbulkan pencatatan ganda. Nilai barang dikirim memakai harga pesanan penjualan (atau harga jual produk) dan HPP memakai biaya produk.</p>';
}

CLICK_EXT.push(
  ['[data-gb-new]', (x, e, { W }) => W(() => openGlobe(null))],
  ['[data-gb-edit]', (x, e, { W }) => W(() => openGlobe(x.dataset.gbEdit))],
  ['[data-gb-accrue]', (x, e, { W }) => W(async () => { const r = byId('globeRuns', x.dataset.gbAccrue), C = globeCalc(r); if (!await confirmDialog(`Bukukan akrual pajak minimum global ${r.year} sebesar ${money(C.payIdn)} per 31 Desember?`)) return; if (!await closeGuard([`${r.year}-12-31`])) return;
    try { await commitBatch(globeAccrualOps(r), 'Akrual Pilar 2'); toast('Akrual dibukukan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-xbrl-dl]', x => { const y = x.dataset.xbrlDl; download(`xbrl-${(DB.company.xbrlEntity || 'entitas').replace(/\W+/g, '')}-${y}.xbrl`, xbrlInstance(y), 'application/xml'); }],
  ['[data-xbrl-cfg]', (x, e, { W }) => W(async () => { const c = DB.company, id = await promptDialog('Kode emiten / identitas entitas di XBRL:', { title: 'Identitas XBRL', value: c.xbrlEntity || '' }); if (id == null) return;
    const ns = await promptDialog('Ruang nama taksonomi (idx-cor):', { title: 'Taksonomi', value: c.xbrlNs || 'http://www.idx.co.id/xbrl/taxonomy/2020-01-01/cor' }); if (ns == null) return;
    const sc = await promptDialog('Lokasi skema (schemaRef):', { title: 'Taksonomi', value: c.xbrlSchema || 'https://www.idx.co.id/taxonomy/2020-01-01/idx-cor.xsd' }); if (sc == null) return;
    try { await saveCompany({ ...c, xbrlEntity: id.trim(), xbrlNs: ns.trim(), xbrlSchema: sc.trim() }); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-co-go]', () => { const f = $('[data-co-form]'); location.hash = `#/cutoff?end=${f.end.value}&n=${f.n.value}`; }],
  ['[data-co-post]', (x, e, { W }) => W(async () => { const E = x.dataset.coPost, P = currentRoute?.params || {}, keys = new Set($$('[data-co-pick]:checked').map(c => c.dataset.coPick)), items = cutoffFindings(E, +(P.n || 7)).filter(f => keys.has(f.key));
    if (!items.length) return toast('Pilih temuan', 'err'); if (!await confirmDialog(`Bukukan penyesuaian cut-off untuk ${items.length} temuan per ${fmtDate(E)} (dengan jurnal pembalik ${fmtDate(addDays(E, 1))})?`)) return; if (!await closeGuard([E, addDays(E, 1)])) return;
    try { await commitBatch(cutoffAccrualOps(E, items), 'Penyesuaian cut-off'); toast('Penyesuaian dibukukan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
);
document.addEventListener('change', async e => {
  const s = e.target.closest?.('[data-xbrl-map]'); if (!s) return;
  const a = byId('accounts', s.dataset.xbrlMap), M = xbrlMap(); if (s.value === xbrlDefault(a)) delete M[a.id]; else M[a.id] = s.value;
  try { await saveCompany({ ...DB.company, xbrlMap: M }); refresh(); } catch (err) { toast(errMsg(err), 'err'); }
});
