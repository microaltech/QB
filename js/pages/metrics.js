/* =========================================================
   Batch BH — Pendanaan & metrik
   1. Covenant pinjaman: DSCR, ICR, DER, rasio lancar, kas minimum, utang neto/EBITDA, ekuitas minimum;
      uji bulanan/triwulanan, ruang aman (headroom), peringatan dini & proyeksi bulan pelanggaran, sertifikat kepatuhan
   2. Metrik langganan (SaaS): MRR/ARR dari faktur langganan, pergerakan MRR (baru, ekspansi, kontraksi, churn,
      reaktivasi), churn logo & pendapatan, NRR, ARPA, LTV, CAC payback, kohort retensi
   3. Tindak lanjut opname aset tetap: usulan hapus buku (hilang/rusak), penurunan nilai, mutasi lokasi/penanggung jawab,
      persetujuan oleh pengguna lain, lalu dibukukan; berita acara mutasi
   ========================================================= */
TREAS_TABS.push(['#/covenants', 'Covenant']);
SALES_TABS.push(['#/saas-metrics', 'Metrik langganan']);
ACCT_TABS.splice(ACCT_TABS.findIndex(t => t[0] === '#/asset-care') + 1, 0, ['#/asset-actions', 'Tindak lanjut opname']);

/* ---------- 1. Covenant ---------- */
const COV_METRIC = {
  dscr: { l: 'DSCR (EBITDA ÷ angsuran pokok+bunga 12 bln)', s: 'DSCR', op: '>=', x: true, def: 1.25 },
  icr: { l: 'Interest coverage (EBITDA ÷ bunga 12 bln)', s: 'ICR', op: '>=', x: true, def: 3 },
  der: { l: 'Debt to equity (total liabilitas ÷ ekuitas)', s: 'DER', op: '<=', x: true, def: 2.5 },
  cr: { l: 'Rasio lancar', s: 'Rasio lancar', op: '>=', x: true, def: 1.2 },
  nde: { l: 'Utang berbunga neto ÷ EBITDA', s: 'Utang neto/EBITDA', op: '<=', x: true, def: 3 },
  cash: { l: 'Saldo kas & bank minimum', s: 'Kas minimum', op: '>=', x: false, def: 100000000 },
  equity: { l: 'Ekuitas (tangible net worth) minimum', s: 'Ekuitas minimum', op: '>=', x: false, def: 1000000000 },
};
const covFmt = (k, v) => v == null || !isFinite(v) ? '—' : COV_METRIC[k].x ? _nf.format(Math.round(v * 100) / 100) + '×' : money(v);
const covMonthEnds = (asOf, n, quarterly) => { const out = []; let m = monthEnd(asOf) === asOf ? asOf : monthEnd(addMonthsKeep(asOf, -1)); while (out.length < n) { if (!quarterly || [3, 6, 9, 12].includes(+m.slice(5, 7))) out.unshift(m); m = monthEnd(addMonthsKeep(m.slice(0, 8) + '01', -1)); } return out; };
/* Angka keuangan per tanggal: neraca kumulatif + laba rugi 12 bulan terakhir (TTM) */
function covMetrics(asOf) {
  const from = addDays(addMonthsKeep(asOf, -12), 1), P = balancesMap(from, asOf), B = balancesMap(null, asOf);
  const cls = a => ATYPE[a.type]?.cls, A = DB.accounts;
  const tot = (M, f) => round2(sum(A.filter(f), a => num(M[a.id])));
  const income = tot(P, a => cls(a) === 'income'), expense = tot(P, a => cls(a) === 'expense'), ni = round2(income - expense);
  const intIds = new Set([typeof interestExp === 'function' ? interestExp() : '', ...(DB.loans || []).map(L => L.intAcct)].filter(Boolean));
  const interest = tot(P, a => intIds.has(a.id) && cls(a) === 'expense');
  const dep = round2(sum(DB.journals.filter(j => j.date >= from && j.date <= asOf), j => sum((j.lines || []).filter(l => l.assetId && !j.disposalOf && !j.impairOf && cls(getAcct(l.acct) || {}) === 'expense'), l => num(l.debit) - num(l.credit))));
  const tax = tot(P, a => cls(a) === 'expense' && /pajak penghasilan|pph badan|beban pajak kini|pajak tangguhan/i.test(a.name));
  const ebitda = round2(ni + interest + dep + tax);
  const ds = round2(sum(DB.loans || [], L => sum(loanSchedule(L).filter(x => x.due >= from && x.due <= asOf), x => x.pay)));
  const assets = tot(B, a => cls(a) === 'asset'), liab = tot(B, a => cls(a) === 'liability'), equity = round2(assets - liab);
  const curA = tot(B, a => ['bank', 'ar', 'oca', 'inventory'].includes(a.type)), curL = tot(B, a => ['ap', 'cc', 'ocl'].includes(a.type));
  const cash = tot(B, a => a.type === 'bank');
  const debt = (DB.loans || []).length ? round2(sum(DB.loans, L => L.startDate <= asOf ? bankLoanStatus(L, asOf).bal : 0)) : tot(B, a => a.type === 'ltl');
  const div = (x, y) => y > 0 ? Math.round(x / y * 10000) / 10000 : null;
  return { from, asOf, income, expense, ni, interest, dep, tax, ebitda, ds, assets, liab, equity, curA, curL, cash, debt,
    dscr: div(ebitda, ds), icr: div(ebitda, interest), der: equity > 0 ? div(liab, equity) : null, cr: div(curA, curL), nde: ebitda > 0 ? Math.round((debt - cash) / ebitda * 10000) / 10000 : null };
}
function covEval(c, M) {
  const v = M[c.metric], th = num(c.threshold), ge = COV_METRIC[c.metric].op === '>=';
  if (v == null) return { v, st: 'na', head: null };
  const ok = ge ? v >= th - 1e-9 : v <= th + 1e-9, head = th ? (ge ? v - th : th - v) / Math.abs(th) : null;
  return { v, head, st: !ok ? 'breach' : head != null && head < num(c.warnPct ?? 10) / 100 ? 'warn' : 'ok' };
}
const COV_ST = { ok: ['Patuh', 'st-paid'], warn: ['Peringatan', 'st-partial'], breach: ['Dilanggar', 'st-overdue'], na: ['Tidak terukur', ''] };
/* Proyeksi: tren linear dari nilai terakhir; bila bergerak ke arah ambang, perkiraan berapa periode lagi dilanggar */
function covProject(c, vals) {
  const pts = vals.map((v, i) => [i, v]).filter(p => p[1] != null).slice(-6); if (pts.length < 3) return null;
  const n = pts.length, mx = sum(pts, p => p[0]) / n, my = sum(pts, p => p[1]) / n;
  const den = sum(pts, p => (p[0] - mx) ** 2), slope = den ? sum(pts, p => (p[0] - mx) * (p[1] - my)) / den : 0;
  const ge = COV_METRIC[c.metric].op === '>=', last = pts[n - 1][1], th = num(c.threshold);
  if (!slope || (ge ? slope >= 0 : slope <= 0)) return { slope, periods: null };
  const k = (th - last) / slope; return { slope, periods: k > 0 ? Math.ceil(k) : 0 };
}
function covHistory(c, asOf, n = 12) {
  const ends = covMonthEnds(asOf, n, c.freq === 'quarterly'), cache = {};
  return ends.map(d => { const M = cache[d] || (cache[d] = covMetrics(d)); return { d, ...covEval(c, M) }; });
}
function pageCovenants(params) {
  const asOf = params.at || todayISO(), w = can('write'), M = covMetrics(asOf);
  const rows = (DB.covenants || []).filter(c => c.active !== false).map(c => { const H = covHistory(c, asOf, 12), E = covEval(c, M); return { c, E, H, P: covProject(c, [...H.map(h => h.v), E.v]) }; });
  const nb = rows.filter(r => r.E.st === 'breach').length, nw = rows.filter(r => r.E.st === 'warn' || (r.P?.periods != null && r.P.periods <= 3)).length;
  return pageHead('Covenant Pinjaman', w ? `<button class="btn primary" data-cov-new>${icon('plus', 16)} Covenant baru</button>${rows.length ? `<button class="btn" data-cov-cert="${asOf}">${icon('print', 16)} Sertifikat kepatuhan</button>` : ''}` : '',
    'Persyaratan keuangan dalam perjanjian kredit diuji otomatis dari buku besar: laba rugi 12 bulan terakhir (TTM) dan neraca per tanggal uji. Ruang aman di bawah batas peringatan atau tren yang mengarah ke pelanggaran memicu peringatan dini sebelum bank menemukannya.') + tabs(TREAS_TABS, '#/covenants') +
    `<div class="filters" data-filters><label class="inline-field"><span>Per tanggal</span><input class="input" type="date" name="at" value="${asOf}"></label></div>
    <div class="kpis row"><div class="kpi"><span>EBITDA (12 bln)</span><b>${money(M.ebitda)}</b></div><div class="kpi"><span>Angsuran 12 bln</span><b>${money(M.ds)}</b></div><div class="kpi"><span>Utang berbunga</span><b>${money(M.debt)}</b></div><div class="kpi"><span>Ekuitas</span><b>${money(M.equity)}</b></div>
      <div class="kpi ${nb ? 'warn' : ''}"><span>Dilanggar</span><b>${nb}</b></div><div class="kpi ${nw ? 'warn' : ''}"><span>Peringatan dini</span><b>${nw}</b></div></div>` +
    dataTable([{ h: 'Covenant', f: r => `<a href="#" data-cov-edit="${r.c.id}"><b>${esc(COV_METRIC[r.c.metric].s)}</b></a><div class="muted small">${esc(r.c.loanId ? (byId('loans', r.c.loanId)?.name || '') : r.c.lender || 'Semua fasilitas')} · ${r.c.freq === 'quarterly' ? 'triwulanan' : 'bulanan'}</div>` },
      { h: 'Syarat', f: r => `${COV_METRIC[r.c.metric].op === '>=' ? '≥' : '≤'} ${covFmt(r.c.metric, num(r.c.threshold))}` }, { h: 'Aktual', cls: 'num', f: r => `<b>${covFmt(r.c.metric, r.E.v)}</b>` },
      { h: 'Ruang aman', cls: 'num', f: r => r.E.head == null ? '—' : `<span class="${r.E.head < 0 ? 'neg' : ''}">${(r.E.head * 100).toFixed(1)}%</span>` },
      { h: 'Status', f: r => `<span class="status ${COV_ST[r.E.st][1]}">${COV_ST[r.E.st][0]}</span>${r.P?.periods != null && r.P.periods <= 12 && r.E.st !== 'breach' ? `<div class="small neg">tren: dilanggar dalam ±${r.P.periods} ${r.c.freq === 'quarterly' ? 'triwulan' : 'bulan'}</div>` : ''}` },
      { h: '12 periode terakhir', f: r => `<span class="cov-hist">${r.H.map(h => `<span class="status ${COV_ST[h.st][1]}" title="${fmtDate(h.d)}: ${covFmt(r.c.metric, h.v)}" style="padding:0 5px;margin-right:2px">${h.st === 'ok' ? '✓' : h.st === 'warn' ? '!' : h.st === 'breach' ? '✕' : '·'}</span>`).join('')}</span>` }],
    rows, { empty: 'Belum ada covenant. Tambahkan persyaratan dari perjanjian kredit (mis. DSCR ≥ 1,25× dan DER ≤ 2,5×).' }) +
    `<details class="card"><summary>Rincian perhitungan per ${fmtDate(asOf)}</summary><table class="table"><tbody>${[['Pendapatan 12 bln', M.income], ['Beban 12 bln', M.expense], ['Laba bersih', M.ni], ['+ Beban bunga', M.interest], ['+ Penyusutan', M.dep], ['+ Beban pajak penghasilan', M.tax], ['= EBITDA', M.ebitda], ['Angsuran pokok + bunga terjadwal', M.ds], ['Total aset', M.assets], ['Total liabilitas', M.liab], ['Ekuitas', M.equity], ['Aset lancar', M.curA], ['Liabilitas jangka pendek', M.curL], ['Kas & bank', M.cash], ['Utang berbunga', M.debt]].map(([l, v]) => `<tr><td>${l}</td><td class="num">${money(v)}</td></tr>`).join('')}</tbody></table></details>`;
}
function openCovenant(id) {
  const c = id ? byId('covenants', id) : { metric: 'dscr', threshold: COV_METRIC.dscr.def, warnPct: 10, freq: 'quarterly', loanId: '', lender: '', note: '' };
  const m = openModal({ title: id ? 'Ubah covenant' : 'Covenant baru', body: `<form data-covf class="grid g2" onsubmit="return false">${field('Rasio / syarat', `<select class="input" name="metric">${Object.entries(COV_METRIC).map(([k, x]) => `<option value="${k}" ${c.metric === k ? 'selected' : ''}>${x.l}</option>`).join('')}</select>`, 'span2')}
    ${field('Ambang', `<input class="input num" type="number" step="any" name="threshold" value="${c.threshold}">`)}${field('Batas peringatan (ruang aman %)', `<input class="input num" type="number" step="any" name="warnPct" value="${c.warnPct ?? 10}">`)}
    ${field('Fasilitas pinjaman', `<select class="input" name="loanId"><option value="">— semua / umum —</option>${options(DB.loans || [], c.loanId || '')}</select>`)}${field('Kreditur', `<input class="input" name="lender" value="${esc(c.lender || '')}">`)}
    ${field('Frekuensi uji', `<select class="input" name="freq"><option value="monthly" ${c.freq === 'monthly' ? 'selected' : ''}>Bulanan</option><option value="quarterly" ${c.freq !== 'monthly' ? 'selected' : ''}>Triwulanan</option></select>`)}${field('Catatan (pasal perjanjian)', `<input class="input" name="note" value="${esc(c.note || '')}">`)}</form>`,
    footer: `${id ? '<button class="btn danger" data-del>Hapus</button><div class="grow"></div>' : ''}<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>` });
  const f = $('[data-covf]', m.el);
  f.metric.onchange = () => { f.threshold.value = COV_METRIC[f.metric.value].def; };
  const del = $('[data-del]', m.el); if (del) del.onclick = async () => { if (!await confirmDialog('Hapus covenant ini?')) return; try { await commitBatch([{ coll: 'covenants', id, delete: true }], 'Hapus covenant'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
  $('[data-ok]', m.el).onclick = async () => {
    const d = { ...(id ? c : { id: uid(), created: new Date().toISOString() }), metric: f.metric.value, threshold: num(f.threshold.value), warnPct: num(f.warnPct.value), loanId: f.loanId.value, lender: f.lender.value.trim(), freq: f.freq.value, note: f.note.value.trim(), active: true };
    if (!f.threshold.value) return toast('Isi ambang', 'err');
    try { await commitBatch([{ coll: 'covenants', data: d }], 'Covenant'); m.close(); toast('Covenant disimpan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function covCertificate(asOf) {
  const M = covMetrics(asOf), L = (DB.covenants || []).filter(c => c.active !== false);
  printSheet('Sertifikat Kepatuhan Covenant', `<h2>Sertifikat Kepatuhan Covenant</h2><p>${esc(DB.company.name)} — posisi ${fmtDate(asOf)} (laba rugi ${fmtDate(M.from)} s.d. ${fmtDate(asOf)})</p>
    <table class="table"><thead><tr><th>Covenant</th><th>Kreditur / fasilitas</th><th>Syarat</th><th class="num">Aktual</th><th>Status</th></tr></thead><tbody>${L.map(c => { const E = covEval(c, M); return `<tr><td>${esc(COV_METRIC[c.metric].l)}${c.note ? `<div class="small">${esc(c.note)}</div>` : ''}</td><td>${esc(c.loanId ? byId('loans', c.loanId)?.name || '' : c.lender || '—')}</td><td>${COV_METRIC[c.metric].op === '>=' ? '≥' : '≤'} ${covFmt(c.metric, num(c.threshold))}</td><td class="num">${covFmt(c.metric, E.v)}</td><td>${COV_ST[E.st][0]}</td></tr>`; }).join('')}</tbody></table>
    <p class="small">EBITDA ${money(M.ebitda)} · angsuran terjadwal ${money(M.ds)} · beban bunga ${money(M.interest)} · total liabilitas ${money(M.liab)} · ekuitas ${money(M.equity)} · aset lancar ${money(M.curA)} · liabilitas jangka pendek ${money(M.curL)} · kas ${money(M.cash)} · utang berbunga ${money(M.debt)}</p>
    <p>Kami menyatakan perhitungan di atas disusun dari pembukuan perusahaan dan sesuai dengan definisi dalam perjanjian kredit.</p><div style="display:flex;gap:80px;margin-top:50px"><div>Direktur Keuangan<br><br><br>(____________________)</div><div>Direktur Utama<br><br><br>(____________________)</div></div>`);
}

/* ---------- 2. Metrik langganan ---------- */
/* MRR per bulan per pelanggan dari faktur langganan: nilai sebelum pajak ÷ jumlah bulan siklus, disebar ke bulan yang dicakup */
function saasMrr() {
  const by = {};
  for (const inv of DB.invoices) {
    if (!inv.subscriptionId || inv.void || /^prorata/i.test(inv.memo || '')) continue;
    const s = byId('subscriptions', inv.subscriptionId), n = { yearly: 12, quarterly: 3 }[s?.interval] || 1, v = salesTotals(inv).dpp / n;
    for (let k = 0; k < n; k++) { const m = ymAdd(ym(inv.date), k), c = (by[m] || (by[m] = {})); c[inv.customerId] = round2((c[inv.customerId] || 0) + v); }
  }
  return by;
}
function saasMoves(by, months) {
  const seen = new Set(), out = [];
  const first = Object.keys(by).sort()[0];
  if (first) for (let m = first; m < months[0]; m = ymAdd(m, 1)) for (const c of Object.keys(by[m] || {})) seen.add(c);
  for (const m of months) {
    const prev = by[ymAdd(m, -1)] || {}, cur = by[m] || {}, r = { m, start: round2(sum(Object.values(prev), v => v)), newM: 0, react: 0, exp: 0, contr: 0, churn: 0, nNew: 0, nChurn: 0, custStart: Object.keys(prev).length };
    for (const c of new Set([...Object.keys(prev), ...Object.keys(cur)])) {
      const a = num(prev[c]), b = num(cur[c]);
      if (!a && b) { if (seen.has(c)) r.react += b; else { r.newM += b; r.nNew++; } }
      else if (a && !b) { r.churn += a; r.nChurn++; }
      else if (b > a) r.exp += b - a; else if (b < a) r.contr += a - b;
    }
    for (const c of Object.keys(cur)) seen.add(c);
    Object.assign(r, { end: round2(sum(Object.values(cur), v => v)), cust: Object.keys(cur).length, newM: round2(r.newM), react: round2(r.react), exp: round2(r.exp), contr: round2(r.contr), churn: round2(r.churn) });
    r.logoChurn = r.custStart ? r.nChurn / r.custStart : null; r.grossChurn = r.start ? (r.churn + r.contr) / r.start : null; r.nrr = r.start ? (r.start + r.exp - r.contr - r.churn) / r.start : null;
    out.push(r);
  }
  return out;
}
/* Kohort: pelanggan menurut bulan pertama ber-MRR; retensi pendapatan (NRR) & logo per bulan sejak mulai */
function saasCohorts(by, upto, nCoh = 12, nCol = 12) {
  const firstOf = {};
  for (const m of Object.keys(by).sort()) for (const c of Object.keys(by[m])) if (!firstOf[c]) firstOf[c] = m;
  const cohorts = {}; for (const [c, m] of Object.entries(firstOf)) (cohorts[m] || (cohorts[m] = [])).push(c);
  return Object.keys(cohorts).sort().filter(m => m <= upto).slice(-nCoh).map(m => {
    const cs = cohorts[m], base = sum(cs, c => num(by[m][c]));
    const cols = []; for (let k = 0; k < nCol && ymAdd(m, k) <= upto; k++) { const mm = by[ymAdd(m, k)] || {}; cols.push({ rev: base ? sum(cs, c => num(mm[c])) / base : null, logo: cs.filter(c => num(mm[c]) > 0).length / cs.length }); }
    return { m, n: cs.length, base: round2(base), cols };
  });
}
function saasSummary(upto = ym(todayISO()), opts = {}) {
  const by = saasMrr(), months = []; for (let k = 11; k >= 0; k--) months.push(ymAdd(upto, -k));
  const mv = saasMoves(by, months), last = mv[mv.length - 1], l6 = mv.slice(-6).filter(r => r.logoChurn != null);
  const churn = l6.length ? sum(l6, r => r.logoChurn) / l6.length : null, arpa = last.cust ? last.end / last.cust : 0;
  const fy = addDays(monthEnd(upto + '-01'), 0), P = balancesMap(addDays(addMonthsKeep(fy, -12), 1), fy);
  const inc = sum(DB.accounts.filter(a => ATYPE[a.type]?.cls === 'income' && a.type === 'income'), a => num(P[a.id])), cogs = sum(DB.accounts.filter(a => a.type === 'cogs'), a => num(P[a.id]));
  const gm = opts.gm != null ? opts.gm / 100 : inc > 0 ? Math.max(0, (inc - cogs) / inc) : 1;
  const ltv = churn ? Math.round(arpa * gm / churn) : null, cac = num(opts.cac);
  const newCust = sum(mv.slice(-3), r => r.nNew) / 3;
  return { by, mv, last, mrr: last.end, arr: round2(last.end * 12), cust: last.cust, arpa: round2(arpa), churn, gm, ltv: ltv == null ? null : round2(ltv), cac, payback: cac && arpa * gm ? cac / (arpa * gm) : null, ltvCac: cac && ltv ? ltv / cac : null, newCust,
    quick: (last.contr + last.churn) ? (last.newM + last.react + last.exp) / (last.contr + last.churn) : null, cohorts: saasCohorts(by, upto) };
}
function pageSaasMetrics(params) {
  const upto = params.m || ym(todayISO()), S = saasSummary(upto, { cac: params.cac || DB.company.saasCac, gm: params.gm ? num(params.gm) : null });
  const pct = v => v == null ? '—' : (v * 100).toFixed(1) + '%', heat = v => v == null ? '' : `background:rgba(16,122,87,${Math.min(1, Math.max(0.06, v * 0.7)).toFixed(2)});color:${v > 0.6 ? '#fff' : 'inherit'}`;
  const maxM = Math.max(1, ...S.mv.map(r => r.end));
  return pageHead('Metrik Langganan', '', 'MRR dihitung dari faktur langganan yang benar-benar terbit (nilai sebelum PPN dibagi jumlah bulan siklus), sehingga pembatalan, jeda, dan ubah paket otomatis tercermin sebagai churn, kontraksi, atau ekspansi.') + tabs(SALES_TABS, '#/saas-metrics') +
    `<div class="filters" data-filters><label class="inline-field"><span>Sampai bulan</span><input class="input" type="month" name="m" value="${upto}"></label><label class="inline-field"><span>CAC per pelanggan</span><input class="input num" type="number" name="cac" value="${esc(params.cac || DB.company.saasCac || '')}" placeholder="biaya akuisisi"></label><label class="inline-field"><span>Margin kotor %</span><input class="input num" type="number" name="gm" value="${esc(params.gm || '')}" placeholder="${(S.gm * 100).toFixed(0)} (dari L/R)"></label></div>
    <div class="kpis row"><div class="kpi"><span>MRR</span><b>${money(S.mrr)}</b></div><div class="kpi"><span>ARR</span><b>${money(S.arr)}</b></div><div class="kpi"><span>Pelanggan aktif</span><b>${S.cust}</b></div><div class="kpi"><span>ARPA / bulan</span><b>${money(S.arpa)}</b></div>
      <div class="kpi"><span>Churn logo rata-rata 6 bln</span><b>${pct(S.churn)}</b></div><div class="kpi"><span>NRR bulan ini</span><b>${pct(S.last.nrr)}</b></div><div class="kpi"><span>LTV</span><b>${S.ltv == null ? '—' : money(S.ltv)}</b></div>
      ${S.cac ? `<div class="kpi ${S.ltvCac != null && S.ltvCac < 3 ? 'warn' : ''}"><span>LTV ÷ CAC · payback</span><b>${S.ltvCac == null ? '—' : S.ltvCac.toFixed(1) + '×'} · ${S.payback == null ? '—' : S.payback.toFixed(1) + ' bln'}</b></div>` : ''}<div class="kpi"><span>Quick ratio</span><b>${S.quick == null ? '—' : S.quick.toFixed(2)}</b></div></div>
    <div class="card"><h3>Pergerakan MRR</h3><div style="display:flex;align-items:flex-end;gap:6px;height:120px;margin:8px 0">${S.mv.map(r => `<div title="${r.m}: ${money(r.end)}" style="flex:1;display:flex;flex-direction:column;justify-content:flex-end;height:100%"><div style="height:${Math.max(1, r.end / maxM * 100)}%;background:var(--primary,#107a57);border-radius:4px 4px 0 0"></div><div class="muted small" style="text-align:center">${r.m.slice(5)}</div></div>`).join('')}</div>` +
    dataTable([{ h: 'Bulan', f: r => r.m }, { h: 'MRR awal', cls: 'num', f: r => money(r.start) }, { h: '+ Baru', cls: 'num', f: r => r.newM ? `<span class="pos">${money(r.newM)}</span><div class="muted small">${r.nNew} pelanggan</div>` : '' }, { h: '+ Reaktivasi', cls: 'num', f: r => r.react ? money(r.react) : '' }, { h: '+ Ekspansi', cls: 'num', f: r => r.exp ? money(r.exp) : '' },
      { h: '− Kontraksi', cls: 'num', f: r => r.contr ? `<span class="neg">${money(r.contr)}</span>` : '' }, { h: '− Churn', cls: 'num', f: r => r.churn ? `<span class="neg">${money(r.churn)}</span><div class="muted small">${r.nChurn} pelanggan</div>` : '' }, { h: 'MRR akhir', cls: 'num', f: r => `<b>${money(r.end)}</b>` },
      { h: 'Churn logo', cls: 'num', f: r => pct(r.logoChurn) }, { h: 'Churn pendapatan', cls: 'num', f: r => pct(r.grossChurn) }, { h: 'NRR', cls: 'num', f: r => pct(r.nrr) }], S.mv.slice().reverse()) + '</div>' +
    `<div class="card"><h3>Kohort retensi pendapatan (NRR) per bulan sejak berlangganan</h3>${S.cohorts.length ? `<div class="table-wrap"><table class="table"><thead><tr><th>Kohort</th><th class="num">Pelanggan</th><th class="num">MRR awal</th>${Array.from({ length: 12 }, (_, k) => `<th class="num">B${k}</th>`).join('')}</tr></thead><tbody>${S.cohorts.map(c => `<tr><td>${c.m}</td><td class="num">${c.n}</td><td class="num">${money(c.base)}</td>${Array.from({ length: 12 }, (_, k) => { const x = c.cols[k]; return x ? `<td class="num" style="${heat(x.rev)}" title="logo ${pct(x.logo)}">${pct(x.rev)}</td>` : '<td></td>'; }).join('')}</tr>`).join('')}</tbody></table></div>` : '<p class="muted">Belum ada faktur langganan.</p>'}
    <p class="muted small">NRR &gt; 100% berarti ekspansi pelanggan lama melebihi churn &amp; kontraksi. LTV = ARPA × margin kotor ÷ churn logo bulanan; CAC payback = CAC ÷ (ARPA × margin kotor). Quick ratio = (baru + reaktivasi + ekspansi) ÷ (kontraksi + churn).</p></div>`;
}

/* ---------- 3. Tindak lanjut opname aset ---------- */
const AA_KIND = { writeoff: 'Hapus buku', impair: 'Penurunan nilai', transfer: 'Mutasi lokasi / penanggung jawab', repair: 'Perbaikan' };
const AA_ST = { proposed: ['Diusulkan', 'st-partial'], approved: ['Disetujui', 'st-open'], posted: ['Selesai', 'st-paid'], rejected: ['Ditolak', 'st-void'] };
/* Kandidat dari hasil verifikasi: aset hilang → hapus buku; rusak → hapus buku/penurunan nilai/perbaikan; perlu perbaikan → perbaikan */
function aaCandidates() {
  const open = new Set((DB.assetActions || []).filter(x => ['proposed', 'approved'].includes(x.status)).map(x => x.assetId));
  return DB.assets.filter(a => !a.disposed && a.active !== false && !open.has(a.id) && (a.missing || a.cond === 'broken' || a.cond === 'fair'))
    .map(a => ({ a, reason: a.missing ? `Tidak ditemukan saat verifikasi ${fmtDate(a.missing)}` : a.cond === 'broken' ? 'Kondisi rusak' : 'Kondisi perlu perbaikan', kind: a.missing || a.cond === 'broken' ? 'writeoff' : 'repair' }));
}
function aaPostOps(x, date, alloc = numberAllocator()) {
  const a = byId('assets', x.assetId), ops = [], done = { ...x, status: 'posted', postedDate: date };
  if (x.kind === 'writeoff') {
    const dep = depreciationOps(ym(addMonths(date, -1)), alloc).map(o => ({ coll: o.coll, data: { ...o.data, lines: o.data.lines.filter(l => l.assetId === a.id) } })).filter(o => o.data.lines.length);
    const extra = sum(dep, o => sum(o.data.lines, l => l.credit)), j = disposalJournal(a, date, 0, '', alloc, extra);
    j.memo = `Hapus buku aset ${a.name} (${x.number}): ${x.reason}`;
    ops.push(...dep, { coll: 'journals', data: j }, { coll: 'assets', data: { ...a, disposed: { date, proceeds: 0, acct: '', journalId: j.id, writeoff: x.id }, active: false } }); done.journalId = j.id;
  } else if (x.kind === 'impair') {
    const T = impairTest(a, num(x.recoverable), date);
    if (T.loss) { const j = impairJournal(a, date, T.loss, alloc); ops.push({ coll: 'journals', data: j }); done.journalId = j.id; done.loss = T.loss;
      ops.push({ coll: 'assets', data: { ...a, impairTests: [...(a.impairTests || []), { date, carrying: T.carrying, recoverable: num(x.recoverable), loss: T.loss, reversal: 0, note: x.number + ' ' + x.reason, journalId: j.id }], impairments: [...(a.impairments || []), { date, amount: T.loss, journalId: j.id }] } }); }
  } else if (x.kind === 'transfer') {
    ops.push({ coll: 'assets', data: { ...a, locationId: x.toLoc || a.locationId, custodianId: x.toCust || a.custodianId, transfers: [...(a.transfers || []), { date, fromLoc: a.locationId || '', toLoc: x.toLoc || a.locationId || '', fromCust: a.custodianId || '', toCust: x.toCust || a.custodianId || '', ref: x.number }] } });
    done.fromLoc = a.locationId || ''; done.fromCust = a.custodianId || '';
  } else ops.push({ coll: 'assets', data: { ...a, cond: x.repairedCond || a.cond } });
  ops.push({ coll: 'assetActions', data: done });
  return ops;
}
function pageAssetActions(params) {
  const st = params.st || 'open', w = can('write'), C = aaCandidates(), me = API.user?.id || '';
  const L = (DB.assetActions || []).filter(x => st === 'all' || (st === 'open' ? ['proposed', 'approved'].includes(x.status) : x.status === st)).sort((a, b) => b.date.localeCompare(a.date));
  return pageHead('Tindak Lanjut Opname Aset', '', 'Hasil verifikasi fisik aset (menu Perawatan aset → Verifikasi) menjadi usulan: aset hilang atau rusak berat dihapus buku, aset rusak diuji penurunan nilai atau diperbaiki, dan aset yang berpindah dibuatkan berita acara mutasi. Usulan disetujui oleh pengguna lain sebelum dibukukan.') + tabs(ACCT_TABS, '#/asset-actions') +
    `<div class="kpis row"><div class="kpi ${C.length ? 'warn' : ''}"><span>Temuan belum ditindaklanjuti</span><b>${C.length}</b></div><div class="kpi"><span>Menunggu persetujuan</span><b>${(DB.assetActions || []).filter(x => x.status === 'proposed').length}</b></div><div class="kpi"><span>Nilai buku diusulkan hapus</span><b>${money(sum((DB.assetActions || []).filter(x => x.kind === 'writeoff' && ['proposed', 'approved'].includes(x.status)), x => assetCarrying(byId('assets', x.assetId) || {}).carrying || 0))}</b></div></div>` +
    (C.length ? `<div class="card"><h3>Temuan verifikasi</h3>${dataTable([{ h: 'Aset', f: x => `<b>${esc(x.a.name)}</b><div class="muted small">${esc(x.a.code || '')} · ${esc(locName(x.a.locationId)) || 'tanpa lokasi'}</div>` }, { h: 'Temuan', f: x => esc(x.reason) }, { h: 'Nilai buku', cls: 'num', f: x => money(assetCarrying(x.a).carrying) },
      { h: '', cls: 'right', f: x => w ? Object.keys(AA_KIND).map(k => `<button class="btn sm ${k === x.kind ? 'primary' : ''}" data-aa-new="${x.a.id}|${k}">${AA_KIND[k].split(' ')[0]}</button>`).join(' ') : '' }], C)}</div>` : '') +
    `<nav class="seg">${[['open', 'Berjalan'], ['posted', 'Selesai'], ['rejected', 'Ditolak'], ['all', 'Semua']].map(([k, l]) => `<a href="#/asset-actions?st=${k}" class="${st === k ? 'active' : ''}">${l}</a>`).join('')}${w ? `<div class="grow"></div><button class="btn sm" data-aa-new="|transfer">${icon('plus', 14)} Mutasi aset</button>` : ''}</nav>` +
    dataTable([{ h: 'No.', f: x => `<b>${esc(x.number)}</b><div class="muted small">${fmtDate(x.date)}</div>` }, { h: 'Aset', f: x => esc(byId('assets', x.assetId)?.name || '') }, { h: 'Tindakan', f: x => `${AA_KIND[x.kind]}${x.kind === 'transfer' ? `<div class="muted small">→ ${esc(locName(x.toLoc)) || '(lokasi tetap)'}${x.toCust ? ' · ' + esc(employeeName(x.toCust)) : ''}</div>` : x.kind === 'impair' ? `<div class="muted small">nilai terpulihkan ${money(x.recoverable)}</div>` : ''}` },
      { h: 'Alasan', f: x => esc(x.reason) + `<div class="muted small">diusulkan ${esc(x.byName || '')}${x.approvedByName ? ' · disetujui ' + esc(x.approvedByName) : ''}</div>` }, { h: 'Status', f: x => `<span class="status ${AA_ST[x.status][1]}">${AA_ST[x.status][0]}</span>` },
      { h: '', cls: 'right', f: x => !w ? '' : x.status === 'proposed' ? (x.by === me && me ? '<span class="muted small">menunggu pengguna lain</span>' : `<button class="btn sm primary" data-aa-ok="${x.id}">Setujui</button> <button class="btn sm" data-aa-no="${x.id}">Tolak</button>`) : x.status === 'approved' ? `<button class="btn sm primary" data-aa-post="${x.id}">Bukukan</button>` : x.status === 'posted' && x.kind === 'transfer' ? `<button class="btn sm" data-aa-bast="${x.id}">${icon('print', 14)} BA mutasi</button>` : '' }],
    L, { empty: 'Tidak ada usulan.' });
}
function openAaNew(assetId, kind) {
  const live = DB.assets.filter(a => !a.disposed && a.active !== false), a = assetId ? byId('assets', assetId) : null, cand = assetId ? aaCandidates().find(x => x.a.id === assetId) : null;
  const m = openModal({ title: 'Usulan ' + AA_KIND[kind].toLowerCase(), body: `<form data-aaf class="grid g2" onsubmit="return false">${field('Aset', `<select class="input" name="assetId">${options(live, assetId || '', { blank: 'Pilih aset' })}</select>`, 'span2')}
    ${field('Tindakan', `<select class="input" name="kind">${Object.entries(AA_KIND).map(([k, l]) => `<option value="${k}" ${k === kind ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}${field('Tanggal', `<input class="input" type="date" name="date" value="${todayISO()}">`)}
    <div data-aak="impair" class="span2">${field('Nilai terpulihkan (nilai wajar − biaya pelepasan / nilai pakai)', '<input class="input num" type="number" name="recoverable" value="0">')}</div>
    <div data-aak="transfer" class="span2 grid g2">${field('Lokasi tujuan', `<select class="input" name="toLoc">${options(DB.classes.filter(c => c.kind === 'location'), a?.locationId || '', { blank: '—' })}</select>`)}${field('Penanggung jawab baru', `<select class="input" name="toCust">${options(DB.employees || [], a?.custodianId || '', { blank: '—' })}</select>`)}</div>
    ${field('Alasan / temuan', `<input class="input" name="reason" value="${esc(cand?.reason || '')}">`, 'span2')}<p class="small span2" data-aa-info></p></form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Ajukan</button>' });
  const f = $('[data-aaf]', m.el), sync = () => { $$('[data-aak]', f).forEach(e => { e.style.display = e.dataset.aak === f.kind.value ? '' : 'none'; }); const x = byId('assets', f.assetId.value); $('[data-aa-info]', f).textContent = x ? `Nilai tercatat ${money(assetCarrying(x).carrying)} · lokasi ${locName(x.locationId) || '—'}${f.kind.value === 'writeoff' ? ' — seluruh nilai buku menjadi rugi pelepasan' : ''}` : ''; };
  f.addEventListener('change', sync); sync();
  $('[data-ok]', m.el).onclick = async () => {
    const x = { id: uid(), number: 'TLA-' + String((DB.assetActions || []).length + 1).padStart(4, '0'), date: f.date.value, assetId: f.assetId.value, kind: f.kind.value, reason: f.reason.value.trim(), recoverable: num(f.recoverable.value), toLoc: f.kind.value === 'transfer' ? f.toLoc.value : '', toCust: f.kind.value === 'transfer' ? f.toCust.value : '', status: 'proposed', by: API.user?.id || '', byName: API.user?.name || '', created: new Date().toISOString() };
    if (!x.assetId) return toast('Pilih aset', 'err'); if (!x.reason) return toast('Isi alasan', 'err');
    try { await commitBatch([{ coll: 'assetActions', data: x }], 'Usulan tindak lanjut aset'); m.close(); toast('Usulan diajukan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function aaBast(id) {
  const x = byId('assetActions', id), a = byId('assets', x.assetId);
  printSheet('Berita Acara Mutasi Aset', `<h2>Berita Acara Mutasi Aset Tetap</h2><p>No. ${esc(x.number)} · ${fmtDate(x.postedDate || x.date)}</p><table class="table"><tbody>
    <tr><td>Aset</td><td><b>${esc(a?.name || '')}</b> (${esc(a?.code || '')})</td></tr><tr><td>Dari lokasi</td><td>${esc(locName(x.fromLoc)) || '—'}</td></tr><tr><td>Ke lokasi</td><td>${esc(locName(x.toLoc)) || '—'}</td></tr>
    <tr><td>Penanggung jawab lama</td><td>${esc(employeeName(x.fromCust)) || '—'}</td></tr><tr><td>Penanggung jawab baru</td><td>${esc(employeeName(x.toCust)) || '—'}</td></tr><tr><td>Alasan</td><td>${esc(x.reason)}</td></tr></tbody></table>
    <div style="display:flex;gap:60px;margin-top:50px"><div>Yang menyerahkan<br><br><br>(____________________)</div><div>Yang menerima<br><br><br>(____________________)</div><div>Mengetahui<br><br><br>(____________________)</div></div>`);
}
CLICK_EXT.push(
  ['[data-cov-new]', (x, e, { W }) => W(() => openCovenant(null))],
  ['[data-cov-edit]', (x, e, { W }) => { e.preventDefault(); W(() => openCovenant(x.dataset.covEdit)); }],
  ['[data-cov-cert]', x => covCertificate(x.dataset.covCert)],
  ['[data-aa-new]', (x, e, { W }) => W(() => { const [id, k] = x.dataset.aaNew.split('|'); openAaNew(id, k); })],
  ['[data-aa-bast]', x => aaBast(x.dataset.aaBast)],
  ['[data-aa-ok]', (x, e, { W }) => W(async () => { const a = byId('assetActions', x.dataset.aaOk); if (a.by && a.by === API.user?.id) return toast('Usulan harus disetujui pengguna lain', 'err'); if (API.user?.role !== 'admin') return toast('Hanya admin yang dapat menyetujui', 'err');
    try { await commitBatch([{ coll: 'assetActions', data: { ...a, status: 'approved', approvedBy: API.user?.id || '', approvedByName: API.user?.name || '', approvedAt: new Date().toISOString() } }], 'Setujui tindak lanjut aset'); toast('Disetujui'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-aa-no]', (x, e, { W }) => W(async () => { const a = byId('assetActions', x.dataset.aaNo), why = await promptDialog('Alasan penolakan:', { title: 'Tolak usulan' }); if (why == null) return;
    try { await commitBatch([{ coll: 'assetActions', data: { ...a, status: 'rejected', rejectNote: why, approvedByName: API.user?.name || '' } }], 'Tolak tindak lanjut aset'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-aa-post]', (x, e, { W }) => W(async () => { const a = byId('assetActions', x.dataset.aaPost), d = todayISO(); if (!await closeGuard([d])) return;
    try { await commitBatch(aaPostOps(a, d), 'Tindak lanjut aset ' + a.number); toast('Dibukukan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
);
