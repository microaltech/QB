/* =========================================================
   Batch BO — Akuntansi grup & provisi
   1. Investasi pada entitas asosiasi & ventura bersama (PSAK 15/66, metode ekuitas): biaya perolehan vs bagian nilai
      wajar aset neto (goodwill nosional / keuntungan pembelian dengan diskon), bagian laba rugi & PKL per periode,
      eliminasi laba belum terealisasi (upstream/downstream), dividen, rugi melebihi nilai tercatat tidak diakui
      (dicatat terpisah lalu dipulihkan dari laba berikutnya), penurunan nilai & pemulihannya, pelepasan dengan
      reklasifikasi PKL ke laba rugi
   2. Register provisi & kontinjensi (PSAK 57): kemungkinan (kecil/mungkin/besar) menentukan diakui atau diungkapkan,
      estimasi terbaik terdiskonto, reklasifikasi jangka pendek/panjang, akresi diskonto, pengukuran ulang,
      pemakaian & pembalikan, aset kontinjensi, tabel mutasi & draf catatan CALK
   ========================================================= */
SYS_ACCOUNTS.push(
  ['a1720', '1-1720', 'Investasi pada Entitas Asosiasi & Ventura Bersama', 'oa', 'assoc_inv'],
  ['a7430', '7-7430', 'Bagian Laba (Rugi) Entitas Asosiasi & Ventura Bersama', 'oi', 'assoc_share'],
  ['a7440', '7-7440', 'Laba (Rugi) Pelepasan Investasi Asosiasi', 'oi', 'assoc_gain'],
  ['a3640', '3-3640', 'Bagian PKL Entitas Asosiasi', 'equity', 'assoc_oci'],
  ['a6825', '6-6825', 'Rugi Penurunan Nilai Investasi Asosiasi', 'expense', 'assoc_imp'],
  ['a2470', '2-2470', 'Provisi Jangka Pendek', 'ocl', 'prov_st'],
  ['a2890', '2-2890', 'Provisi Jangka Panjang', 'ltl', 'prov_lt'],
  ['a6930', '6-6930', 'Beban Provisi', 'expense', 'prov_exp'],
  ['a8270', '8-8270', 'Beban Akresi Diskonto Provisi', 'oe', 'prov_accr'],
);
ACCT_TABS.push(['#/associates', 'Asosiasi & ventura bersama'], ['#/provisions', 'Provisi & kontinjensi']);
const gaA = k => sysAcct(k)?.id || '';
const gaJ = (date, memo, lines, extra = {}, alloc) => ({ id: uid(), number: (alloc || numberAllocator())('journal'), date, memo, created: new Date().toISOString(), ...extra, lines: lines.map(l => ({ ...l, debit: round2(l.debit || 0), credit: round2(l.credit || 0) })).filter(l => l.debit || l.credit) });
/* Baris debit/kredit dari angka bertanda: positif → debit akun a, kredit akun b */
const gaPair = (a, b, amt, desc = '') => amt > 0 ? [{ acct: a, debit: amt, desc }, { acct: b, credit: amt, desc }] : amt < 0 ? [{ acct: b, debit: -amt, desc }, { acct: a, credit: -amt, desc }] : [];

/* ---------- 1. Metode ekuitas ---------- */
const ASSOC_KIND = { assoc: 'Entitas asosiasi', jv: 'Ventura bersama' };
/* Nilai tercatat per tanggal dari mutasi yang tersimpan */
function assocCarrying(x, asOf = '9999-12-31') {
  const M = (x.moves || []).filter(m => m.date <= asOf);
  return round2(num(x.cost) + num(x.bargain) + sum(M, m => num(m.share) + num(m.oci) - num(m.div) - num(m.imp)));
}
function assocOpenOps(x, payAcct, alloc = numberAllocator()) {
  const share = round2(num(x.pct) / 100 * num(x.fvNet)), gw = round2(num(x.cost) - share), bargain = gw < 0 ? -gw : 0;
  const lines = [{ acct: gaA('assoc_inv'), debit: x.cost }, { acct: payAcct, credit: x.cost }, ...gaPair(gaA('assoc_inv'), gaA('assoc_share'), bargain, 'Keuntungan pembelian dengan diskon')];
  const j = gaJ(x.date, `Perolehan ${num(x.pct)}% ${x.name} (${ASSOC_KIND[x.kind]})`, lines, { assocId: x.id }, alloc);
  return [{ coll: 'journals', data: j }, { coll: 'associates', data: { ...x, goodwill: Math.max(0, gw), bargain, moves: [], unrecognized: 0, upUnreal: 0, status: 'active', journalId: j.id } }];
}
/* Satu periode: laba investee, PKL, dividen diumumkan, laba belum terealisasi dalam persediaan akhir (penuh, bukan bagian) */
function assocPeriodCalc(x, p) {
  const pct = num(x.pct) / 100, unreal = round2(pct * num(p.unrealized)), delta = round2(unreal - num(x.upUnreal));
  let share = round2(pct * num(p.profit) - delta), unrec = num(x.unrecognized);
  const carry = assocCarrying(x);
  /* Laba dipakai dulu menutup rugi yang belum diakui; rugi dibatasi sampai nilai tercatat nol */
  if (share > 0 && unrec > 0) { const use = Math.min(share, unrec); share = round2(share - use); unrec = round2(unrec - use); }
  const oci = round2(pct * num(p.oci)), div = round2(num(p.dividend) * pct);
  if (share < 0 && carry + share + oci - div < 0) { const allowed = Math.max(0, carry + oci - div); unrec = round2(unrec + (-share - allowed)); share = -allowed; }
  return { share, oci, div, unreal, unrec, raw: round2(pct * num(p.profit)), delta };
}
function assocPeriodOps(x, p, divAcct, alloc = numberAllocator()) {
  const C = assocPeriodCalc(x, p), inv = gaA('assoc_inv');
  const lines = [...gaPair(inv, gaA('assoc_share'), C.share, 'Bagian laba (rugi)'), ...gaPair(inv, gaA('assoc_oci'), C.oci, 'Bagian PKL'), ...(C.div ? [{ acct: divAcct, debit: C.div, desc: 'Dividen' }, { acct: inv, credit: C.div, desc: 'Dividen' }] : [])];
  const ops = [];
  let jid = null; if (lines.length) { const j = gaJ(p.date, `Metode ekuitas ${x.name} — ${p.label || p.date}`, lines, { assocId: x.id }, alloc); ops.push({ coll: 'journals', data: j }); jid = j.id; }
  const mv = { id: uid(), date: p.date, label: p.label || '', profit: num(p.profit), ociRaw: num(p.oci), dividend: num(p.dividend), unrealized: num(p.unrealized), share: C.share, oci: C.oci, div: C.div, unrec: C.unrec, journalId: jid };
  return [...ops, { coll: 'associates', data: { ...x, moves: [...(x.moves || []), mv], unrecognized: C.unrec, upUnreal: C.unreal } }];
}
/* Penurunan nilai: nilai tercatat dibandingkan jumlah terpulihkan; pemulihan dibatasi akumulasi rugi penurunan nilai */
function assocImpairOps(x, { date, recoverable }, alloc = numberAllocator()) {
  const carry = assocCarrying(x, date), accum = sum(x.moves || [], m => num(m.imp)), diff = round2(carry - num(recoverable));
  const imp = diff > 0 ? diff : -Math.min(-diff, accum);
  if (!imp) return [];
  const j = gaJ(date, `${imp > 0 ? 'Penurunan nilai' : 'Pemulihan penurunan nilai'} investasi ${x.name}`, gaPair(gaA('assoc_imp'), gaA('assoc_inv'), imp), { assocId: x.id }, alloc);
  return [{ coll: 'journals', data: j }, { coll: 'associates', data: { ...x, moves: [...(x.moves || []), { id: uid(), date, label: 'Penurunan nilai', imp, recoverable: num(recoverable), journalId: j.id }] } }];
}
/* Pelepasan: laba/rugi = hasil − nilai tercatat; PKL terakumulasi direklasifikasi ke laba rugi */
function assocDisposeOps(x, { date, proceeds }, cashAcct, alloc = numberAllocator()) {
  const carry = assocCarrying(x, date), oci = round2(sum(x.moves || [], m => num(m.oci))), gain = round2(num(proceeds) - carry);
  const lines = [{ acct: cashAcct, debit: proceeds }, { acct: gaA('assoc_inv'), credit: carry }, ...gaPair(gaA('assoc_oci'), gaA('assoc_gain'), oci, 'Reklasifikasi PKL')];
  if (gain > 0) lines.push({ acct: gaA('assoc_gain'), credit: gain }); else if (gain < 0) lines.push({ acct: gaA('assoc_gain'), debit: -gain });
  const j = gaJ(date, `Pelepasan investasi ${x.name}`, lines, { assocId: x.id }, alloc);
  return [{ coll: 'journals', data: j }, { coll: 'associates', data: { ...x, status: 'disposed', disposal: { date, proceeds: num(proceeds), carry, gain, oci, journalId: j.id } } }];
}
function pageAssociates(params) {
  const w = can('write'), L = DB.associates.slice().sort((a, b) => a.date.localeCompare(b.date)), A = L.filter(x => x.status !== 'disposed'), y = todayISO().slice(0, 4);
  const shareY = sum(A.flatMap(x => x.moves || []).filter(m => m.date.startsWith(y)), m => num(m.share));
  return pageHead('Investasi pada Entitas Asosiasi & Ventura Bersama', w ? `<button class="btn primary" data-eqm-new>${icon('plus', 16)} Investasi</button>` : '', 'PSAK 15 & 66: investasi dengan pengaruh signifikan (umumnya 20–50%) atau pengendalian bersama dicatat dengan metode ekuitas — biaya perolehan disesuaikan dengan bagian laba rugi dan PKL investee, dikurangi dividen.') + tabs(ACCT_TABS, '#/associates') +
    `<div class="kpis row"><div class="kpi"><span>Nilai tercatat</span><b>${money(sum(A, x => assocCarrying(x)))}</b><small>${A.length} investasi</small></div><div class="kpi"><span>Bagian laba ${y}</span><b class="${shareY < 0 ? 'neg' : ''}">${money(shareY)}</b></div><div class="kpi"><span>Bagian PKL terakumulasi</span><b>${money(acctBalance(gaA('assoc_oci')))}</b></div><div class="kpi ${A.some(x => num(x.unrecognized)) ? 'warn' : ''}"><span>Rugi belum diakui</span><b>${money(sum(A, x => num(x.unrecognized)))}</b></div></div>` +
    dataTable([{ h: 'Investee', f: x => `<b>${esc(x.name)}</b><div class="muted small">${ASSOC_KIND[x.kind]} · ${num(x.pct)}% · sejak ${fmtDate(x.date)}</div>` }, { h: 'Biaya perolehan', cls: 'num', f: x => `${money(x.cost)}<div class="muted small">${x.bargain ? 'pembelian diskon ' + money(x.bargain) : 'goodwill ' + money(x.goodwill)}</div>` },
      { h: 'Bagian laba kumulatif', cls: 'num', f: x => money(sum(x.moves || [], m => num(m.share))) }, { h: 'Bagian PKL', cls: 'num', f: x => money(sum(x.moves || [], m => num(m.oci))) }, { h: 'Dividen', cls: 'num', f: x => money(sum(x.moves || [], m => num(m.div))) }, { h: 'Penurunan nilai', cls: 'num', f: x => money(sum(x.moves || [], m => num(m.imp))) },
      { h: 'Nilai tercatat', cls: 'num', f: x => x.status === 'disposed' ? `<span class="muted">dilepas ${fmtDate(x.disposal.date)}</span><div class="small">${x.disposal.gain >= 0 ? 'laba' : 'rugi'} ${money(Math.abs(x.disposal.gain))}</div>` : `<b>${money(assocCarrying(x))}</b>${num(x.unrecognized) ? `<div class="small neg">rugi tidak diakui ${money(x.unrecognized)}</div>` : ''}` },
      { h: 'Periode terakhir', f: x => { const m = (x.moves || []).filter(m => !m.imp).at(-1); return m ? `${esc(m.label || fmtDate(m.date))}` : '—'; } },
      { h: '', cls: 'right', f: x => w && x.status !== 'disposed' ? `<button class="btn sm" data-eqm-period="${x.id}">Catat periode</button> <button class="btn sm" data-eqm-imp="${x.id}">Uji penurunan nilai</button> <button class="btn sm ghost" data-eqm-sell="${x.id}">Lepas</button>` : '' }], L, { empty: 'Belum ada investasi pada entitas asosiasi atau ventura bersama.' }) +
    (L.some(x => (x.moves || []).length) ? `<h3>Mutasi</h3>` + dataTable([{ h: 'Tanggal', f: m => fmtDate(m.date) }, { h: 'Investee', f: m => esc(m.x.name) }, { h: 'Keterangan', f: m => esc(m.label || '') + (m.unrealized ? `<div class="muted small">laba belum terealisasi ${money(m.unrealized)}</div>` : '') }, { h: 'Laba investee', cls: 'num', f: m => m.imp ? '' : money(m.profit) },
      { h: 'Bagian laba', cls: 'num', f: m => money(m.share || 0) }, { h: 'Bagian PKL', cls: 'num', f: m => money(m.oci || 0) }, { h: 'Dividen', cls: 'num', f: m => money(m.div || 0) }, { h: 'Penurunan nilai', cls: 'num', f: m => money(m.imp || 0) }], L.flatMap(x => (x.moves || []).map(m => ({ ...m, x }))).sort((a, b) => b.date.localeCompare(a.date))) : '') +
    '<p class="muted small">Laba belum terealisasi diisi penuh (laba dalam persediaan akhir dari transaksi dengan investee); bagian entitas dieliminasi dan selisih terhadap periode sebelumnya dibukukan. Bila bagian rugi melebihi nilai tercatat, kelebihannya tidak diakui dan dipulihkan dari bagian laba berikutnya. Dividen dari investee mengurangi nilai investasi, bukan pendapatan.</p>';
}
function openAssocNew() {
  const m = openModal({ title: 'Investasi pada entitas asosiasi / ventura bersama', body: `<form data-eqmf class="grid g2" onsubmit="return false">${field('Nama investee', '<input class="input" name="name">')}${field('Jenis', `<select class="input" name="kind">${Object.entries(ASSOC_KIND).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>`)}
    ${field('Tanggal perolehan', `<input class="input" type="date" name="date" value="${todayISO()}">`)}${field('Persentase kepemilikan (%)', '<input class="input num" type="number" step="0.01" name="pct" value="30">')}${field('Biaya perolehan', '<input class="input num" type="number" name="cost">')}${field('Nilai wajar aset neto investee (100%)', '<input class="input num" type="number" name="fvNet">')}
    ${field('Dibayar dari', `<select class="input" name="acct">${acctOptions(firstBank(), a => a.type === 'bank' || a.type === 'ocl' || a.type === 'ap', null)}</select>`)}</form><p class="small" data-eqm-info></p>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  const f = $('[data-eqmf]', m.el), info = () => { const s = num(f.pct.value) / 100 * num(f.fvNet.value), g = num(f.cost.value) - s; $('[data-eqm-info]', m.el).textContent = num(f.fvNet.value) ? `Bagian nilai wajar ${money(s)} · ${g >= 0 ? 'goodwill nosional (termasuk dalam nilai tercatat) ' + money(g) : 'keuntungan pembelian dengan diskon ' + money(-g) + ' diakui di laba rugi'}` : ''; };
  f.addEventListener('input', info);
  $('[data-ok]', m.el).onclick = async () => { const x = { id: uid(), name: f.name.value.trim(), kind: f.kind.value, date: f.date.value, pct: num(f.pct.value), cost: num(f.cost.value), fvNet: num(f.fvNet.value) };
    if (!x.name || !(x.cost > 0) || !(x.pct > 0 && x.pct <= 100)) return toast('Isi nama, persentase, dan biaya perolehan', 'err'); if (x.pct > 50 && x.kind === 'assoc') return toast('Kepemilikan > 50% umumnya entitas anak — gunakan konsolidasi', 'err');
    if (!await closeGuard([x.date])) return; try { await commitBatch(assocOpenOps(x, f.acct.value), 'Investasi asosiasi'); m.close(); toast('Investasi dicatat'); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
}
function openAssocPeriod(id) {
  const x = byId('associates', id), last = (x.moves || []).filter(m => !m.imp).at(-1);
  const m = openModal({ title: 'Periode metode ekuitas — ' + x.name, body: `<form data-eqmp class="grid g2" onsubmit="return false">${field('Tanggal akhir periode', `<input class="input" type="date" name="date" value="${monthEnd(addMonthsKeep(todayISO(), -1).slice(0, 8) + '01')}">`)}${field('Label', '<input class="input" name="label" placeholder="mis. Laporan keuangan 2026">')}
    ${field('Laba (rugi) bersih investee', '<input class="input num" type="number" name="profit">')}${field('PKL investee', '<input class="input num" type="number" name="oci" value="0">')}${field('Dividen diumumkan investee (100%)', '<input class="input num" type="number" name="dividend" value="0">')}${field('Laba belum terealisasi dalam persediaan akhir (100%)', `<input class="input num" type="number" name="unrealized" value="${last ? last.unrealized : 0}">`)}
    ${field('Dividen diterima di', `<select class="input" name="acct">${acctOptions(firstBank(), a => ['bank', 'ar', 'oca'].includes(a.type), null)}</select>`)}</form><p class="small" data-eqm-calc></p>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Bukukan</button>' });
  const f = $('[data-eqmp]', m.el), rd = () => ({ date: f.date.value, label: f.label.value.trim(), profit: num(f.profit.value), oci: num(f.oci.value), dividend: num(f.dividend.value), unrealized: num(f.unrealized.value) });
  const calc = () => { const C = assocPeriodCalc(x, rd()); $('[data-eqm-calc]', m.el).innerHTML = `Bagian laba ${money(C.share)}${C.delta ? ` (setelah eliminasi ${money(C.delta)})` : ''} · bagian PKL ${money(C.oci)} · dividen ${money(C.div)} · nilai tercatat baru <b>${money(assocCarrying(x) + C.share + C.oci - C.div)}</b>${C.unrec ? ` · rugi tidak diakui ${money(C.unrec)}` : ''}`; };
  f.addEventListener('input', calc);
  $('[data-ok]', m.el).onclick = async () => { const p = rd(); if (!await closeGuard([p.date])) return; try { await commitBatch(assocPeriodOps(x, p, f.acct.value), 'Metode ekuitas'); m.close(); toast('Bagian laba dibukukan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
}

/* ---------- 2. Provisi & kontinjensi ---------- */
const PROV_KIND = { litigation: 'Perkara hukum', warranty: 'Garansi', restructuring: 'Restrukturisasi', environmental: 'Lingkungan / pembongkaran', onerous: 'Kontrak memberatkan', tax: 'Sengketa pajak', other: 'Lainnya' };
const PROV_PROB = { remote: ['Kecil (remote)', 'Tidak diungkapkan'], possible: ['Mungkin (possible)', 'Liabilitas kontinjensi — diungkapkan'], probable: ['Besar (probable)', 'Diakui sebagai provisi'] };
const PROV_ST = { open: ['Terbuka', 'st-open'], settled: ['Diselesaikan', 'st-paid'], closed: ['Ditutup', 'st-void'] };
/* Nilai kini estimasi terbaik bila penyelesaian > 12 bulan */
function provPV(p, asOf) {
  const yrs = Math.max(0, daysBetween(asOf, p.expected || asOf) / 365.25);
  return yrs > 1 && num(p.rate) > 0 ? Math.round(num(p.best) / Math.pow(1 + num(p.rate) / 100, yrs)) : Math.round(num(p.best));
}
const provAcctFor = (p, asOf) => p.expected && daysBetween(asOf, p.expected) > 365 ? gaA('prov_lt') : gaA('prov_st');
const provBal = p => round2(sum(p.moves || [], m => num(m.amount)));
/* Pengukuran ulang ke nilai kini estimasi terbaik (atau 0 bila tidak lagi probable): akresi diskonto ke beban keuangan, sisanya ke beban provisi; reklasifikasi pendek/panjang */
function provMeasureOps(p, asOf, alloc = numberAllocator()) {
  if (p.asset || p.status !== 'open') return [];
  const bal = provBal(p), from = p.acctNow || provAcctFor(p, asOf), to = provAcctFor(p, asOf), target = p.prob === 'probable' ? provPV(p, asOf) : 0;
  const lastD = p.lastMeasured || asOf, accr = bal > 0 && num(p.rate) > 0 && p.prob === 'probable' ? Math.min(Math.max(0, target - bal), Math.round(bal * (Math.pow(1 + num(p.rate) / 100, Math.max(0, daysBetween(lastD, asOf)) / 365.25) - 1))) : 0;
  const rest = round2(target - bal - accr), lines = [];
  if (accr) lines.push({ acct: gaA('prov_accr'), debit: accr, desc: 'Akresi diskonto' }, { acct: from, credit: accr });
  if (rest > 0) lines.push({ acct: gaA('prov_exp'), debit: rest, desc: bal ? 'Kenaikan estimasi' : 'Pengakuan provisi' }, { acct: from, credit: rest });
  if (rest < 0) lines.push({ acct: from, debit: -rest }, { acct: gaA('prov_exp'), credit: -rest, desc: 'Pembalikan provisi' });
  if (from !== to && target > 0) lines.push({ acct: from, debit: target, desc: 'Reklasifikasi' }, { acct: to, credit: target, desc: 'Reklasifikasi' });
  if (!lines.length) return [{ coll: 'provisions', data: { ...p, lastMeasured: asOf, acctNow: to } }];
  const j = gaJ(asOf, `Provisi ${p.number} — ${p.title}`, lines, { provId: p.id }, alloc), mv = [];
  if (accr) mv.push({ date: asOf, kind: 'unwind', amount: accr, journalId: j.id });
  if (rest) mv.push({ date: asOf, kind: rest > 0 ? (bal ? 'increase' : 'recognize') : 'release', amount: rest, journalId: j.id });
  return [{ coll: 'journals', data: j }, { coll: 'provisions', data: { ...p, lastMeasured: asOf, acctNow: target > 0 ? to : from, moves: [...(p.moves || []), ...mv] } }];
}
/* Pemakaian: bayar dari provisi; kekurangan ke beban, sisa provisi dibalik bila diselesaikan */
function provUseOps(p, { date, amount, final }, cashAcct, alloc = numberAllocator()) {
  const bal = provBal(p), from = p.acctNow || provAcctFor(p, date), use = Math.min(num(amount), bal), extra = round2(num(amount) - use), left = round2(bal - use);
  const lines = [{ acct: from, debit: use }, { acct: gaA('prov_exp'), debit: extra, desc: 'Kekurangan provisi' }, { acct: cashAcct, credit: amount }];
  if (final && left > 0) lines.push({ acct: from, debit: left }, { acct: gaA('prov_exp'), credit: left, desc: 'Pembalikan sisa provisi' });
  const j = gaJ(date, `${final ? 'Penyelesaian' : 'Pemakaian'} provisi ${p.number} — ${p.title}`, lines, { provId: p.id }, alloc);
  const mv = [{ date, kind: 'use', amount: -use, journalId: j.id }]; if (final && left > 0) mv.push({ date, kind: 'release', amount: -left, journalId: j.id });
  return [{ coll: 'journals', data: j }, { coll: 'provisions', data: { ...p, status: final ? 'settled' : p.status, settled: final ? { date, paid: num(amount), extra } : p.settled, moves: [...(p.moves || []), ...mv] } }];
}
/* Tabel mutasi per jenis untuk tahun berjalan */
function provRollforward(from, to) {
  const R = {};
  for (const p of DB.provisions.filter(p => !p.asset)) {
    const k = p.kind, r = R[k] = R[k] || { open: 0, add: 0, use: 0, rel: 0, unw: 0, close: 0 };
    for (const m of p.moves || []) { if (m.date < from) r.open += num(m.amount); else if (m.date <= to) { if (m.kind === 'unwind') r.unw += num(m.amount); else if (m.kind === 'use') r.use += num(m.amount); else if (m.kind === 'release') r.rel += num(m.amount); else r.add += num(m.amount); } }
    r.close = round2(r.open + r.add + r.use + r.rel + r.unw);
  }
  return R;
}
function provNote(y) {
  const R = provRollforward(`${y}-01-01`, `${y}-12-31`), C = DB.provisions.filter(p => p.status === 'open' && p.prob === 'possible' && !p.asset), CA = DB.provisions.filter(p => p.status === 'open' && p.asset && p.prob === 'probable');
  return `<h3>Provisi</h3><table class="table"><thead><tr><th>Jenis</th><th class="num">Saldo awal</th><th class="num">Penambahan</th><th class="num">Pemakaian</th><th class="num">Pembalikan</th><th class="num">Akresi diskonto</th><th class="num">Saldo akhir</th></tr></thead><tbody>${Object.entries(R).map(([k, r]) => `<tr><td>${PROV_KIND[k]}</td><td class="num">${money(r.open)}</td><td class="num">${money(r.add)}</td><td class="num">${money(-r.use)}</td><td class="num">${money(-r.rel)}</td><td class="num">${money(r.unw)}</td><td class="num">${money(r.close)}</td></tr>`).join('') || '<tr><td colspan="7">Tidak ada.</td></tr>'}</tbody></table>
    <h3>Liabilitas kontinjensi</h3>${C.length ? `<ul>${C.map(p => `<li>${esc(p.title)} (${PROV_KIND[p.kind]}${p.party ? ', ' + esc(p.party) : ''}): kemungkinan arus keluar tidak besar; estimasi dampak keuangan ${p.low || p.high ? `${money(p.low)} – ${money(p.high)}` : money(p.best)}${p.note ? '. ' + esc(p.note) : ''}.</li>`).join('')}</ul>` : '<p>Tidak ada.</p>'}
    ${CA.length ? `<h3>Aset kontinjensi</h3><ul>${CA.map(p => `<li>${esc(p.title)}: arus masuk manfaat ekonomi kemungkinan besar, estimasi ${money(p.best)}; tidak diakui sampai realisasinya hampir pasti.</li>`).join('')}</ul>` : ''}`;
}
function pageProvisions(params) {
  const w = can('write'), T = todayISO(), y = +(params.y || T.slice(0, 4)), L = DB.provisions.slice().sort((a, b) => (a.status === 'open' ? 0 : 1) - (b.status === 'open' ? 0 : 1) || (b.date || '').localeCompare(a.date || '')), O = L.filter(p => p.status === 'open');
  const stale = O.filter(p => !p.asset && p.prob === 'probable' && Math.abs(provPV(p, T) - provBal(p)) >= 1);
  return pageHead('Provisi & Kontinjensi', w ? `<button class="btn primary" data-pv-new>${icon('plus', 16)} Catat</button><button class="btn" data-pv-note="${y}">Catatan CALK</button>` : `<button class="btn" data-pv-note="${y}">Catatan CALK</button>`, 'PSAK 57: provisi diakui bila ada kewajiban kini akibat peristiwa masa lalu, arus keluar kemungkinan besar, dan jumlahnya dapat diestimasi andal. Bila hanya mungkin terjadi, cukup diungkapkan sebagai liabilitas kontinjensi.') + tabs(ACCT_TABS, '#/provisions') +
    `<div class="kpis row"><div class="kpi"><span>Provisi jangka pendek</span><b>${money(acctBalance(gaA('prov_st')))}</b></div><div class="kpi"><span>Provisi jangka panjang</span><b>${money(acctBalance(gaA('prov_lt')))}</b></div><div class="kpi"><span>Liabilitas kontinjensi</span><b>${O.filter(p => !p.asset && p.prob === 'possible').length}</b><small>${money(sum(O.filter(p => !p.asset && p.prob === 'possible'), p => num(p.best)))}</small></div>
      <div class="kpi ${stale.length ? 'warn' : ''}"><span>Perlu diukur ulang</span><b>${stale.length}</b></div></div>` +
    (w && stale.length ? `<div class="actions"><button class="btn" data-pv-measure>Ukur ulang semua per hari ini (${stale.length})</button></div>` : '') +
    dataTable([{ h: 'Perkara / kewajiban', f: p => `<b>${esc(p.number)}</b> ${esc(p.title)}<div class="muted small">${PROV_KIND[p.kind]}${p.party ? ' · ' + esc(p.party) : ''}${p.asset ? ' · aset kontinjensi' : ''}</div>` },
      { h: 'Kemungkinan', f: p => `${PROV_PROB[p.prob][0]}<div class="muted small">${p.asset ? (p.prob === 'probable' ? 'Diungkapkan' : 'Tidak diungkapkan') : PROV_PROB[p.prob][1]}</div>` }, { h: 'Estimasi terbaik', cls: 'num', f: p => `${money(p.best)}${p.low || p.high ? `<div class="muted small">${money(p.low)} – ${money(p.high)}</div>` : ''}` },
      { h: 'Perkiraan selesai', f: p => p.expected ? `${fmtDate(p.expected)}<div class="muted small">${num(p.rate) ? 'diskonto ' + p.rate + '%' : ''}</div>` : '—' }, { h: 'Saldo provisi', cls: 'num', f: p => p.asset ? '—' : `<b>${money(provBal(p))}</b>${p.status === 'open' && p.prob === 'probable' ? `<div class="muted small">${provAcctFor(p, T) === gaA('prov_lt') ? 'jangka panjang' : 'jangka pendek'}</div>` : ''}` },
      { h: 'Status', f: p => `<span class="status ${PROV_ST[p.status][1]}">${PROV_ST[p.status][0]}</span>` },
      { h: '', cls: 'right', f: p => w && p.status === 'open' ? `<button class="btn sm" data-pv-edit="${p.id}">Perbarui estimasi</button>${!p.asset && provBal(p) > 0 ? ` <button class="btn sm" data-pv-use="${p.id}">Bayar / selesaikan</button>` : ''} <button class="btn sm ghost" data-pv-close="${p.id}">Tutup</button>` : '' }], L, { empty: 'Belum ada provisi atau kontinjensi.' }) +
    `<h3>Mutasi ${y}</h3>` + (() => { const R = provRollforward(`${y}-01-01`, `${y}-12-31`); return dataTable([{ h: 'Jenis', f: ([k]) => PROV_KIND[k] }, { h: 'Saldo awal', cls: 'num', f: ([, r]) => money(r.open) }, { h: 'Penambahan', cls: 'num', f: ([, r]) => money(r.add) }, { h: 'Pemakaian', cls: 'num', f: ([, r]) => money(-r.use) }, { h: 'Pembalikan', cls: 'num', f: ([, r]) => money(-r.rel) }, { h: 'Akresi', cls: 'num', f: ([, r]) => money(r.unw) }, { h: 'Saldo akhir', cls: 'num', f: ([, r]) => `<b>${money(r.close)}</b>` }], Object.entries(R), { empty: 'Tidak ada mutasi.' }); })();
}
function openProvision(id) {
  const src = id ? byId('provisions', id) : null, p = src ? structuredClone(src) : { kind: 'litigation', prob: 'probable', date: todayISO(), rate: 0, asset: false };
  const m = openModal({ title: src ? `${src.number} — perbarui estimasi` : 'Provisi / kontinjensi', size: 'lg', body: `<form data-pvf class="grid g3" onsubmit="return false">${field('Judul', `<input class="input" name="title" value="${esc(p.title || '')}">`, 'span2')}${field('Jenis', `<select class="input" name="kind">${Object.entries(PROV_KIND).map(([k, l]) => `<option value="${k}" ${p.kind === k ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}
    ${field('Pihak lawan', `<input class="input" name="party" value="${esc(p.party || '')}">`)}${field('Tanggal peristiwa', `<input class="input" type="date" name="date" value="${p.date}">`)}${field('Kemungkinan', `<select class="input" name="prob">${Object.entries(PROV_PROB).map(([k, [l]]) => `<option value="${k}" ${p.prob === k ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}
    ${field('Estimasi terbaik', `<input class="input num" type="number" name="best" value="${p.best ?? ''}">`)}${field('Rentang bawah', `<input class="input num" type="number" name="low" value="${p.low ?? ''}">`)}${field('Rentang atas', `<input class="input num" type="number" name="high" value="${p.high ?? ''}">`)}
    ${field('Perkiraan penyelesaian', `<input class="input" type="date" name="expected" value="${p.expected || ''}">`)}${field('Tingkat diskonto (% p.a., bila > 12 bulan)', `<input class="input num" type="number" step="0.01" name="rate" value="${p.rate || 0}">`)}${field('Tanggal pengukuran', `<input class="input" type="date" name="asOf" value="${todayISO()}">`)}
    ${field('Dasar estimasi / pendapat hukum', `<textarea class="input" name="note" rows="2">${esc(p.note || '')}</textarea>`, 'span2')}<label class="check"><input type="checkbox" name="asset" ${p.asset ? 'checked' : ''} ${src ? 'disabled' : ''}> Aset kontinjensi (klaim kita)</label></form><p class="small" data-pv-info></p>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan & ukur</button>' });
  const f = $('[data-pvf]', m.el), rd = () => ({ ...p, title: f.title.value.trim(), kind: f.kind.value, party: f.party.value.trim(), date: f.date.value, prob: f.prob.value, best: num(f.best.value), low: num(f.low.value), high: num(f.high.value), expected: f.expected.value, rate: num(f.rate.value), note: f.note.value.trim(), asset: src ? p.asset : f.asset.checked });
  const info = () => { const x = rd(), d = f.asOf.value; $('[data-pv-info]', m.el).innerHTML = x.asset ? 'Aset kontinjensi tidak diakui; diungkapkan bila arus masuk kemungkinan besar.' : x.prob === 'probable' ? `Diakui sebesar <b>${money(provPV(x, d))}</b>${provPV(x, d) !== Math.round(x.best) ? ' (nilai kini)' : ''} sebagai provisi ${provAcctFor(x, d) === gaA('prov_lt') ? 'jangka panjang' : 'jangka pendek'}; saldo sekarang ${money(provBal(x))}.` : `${PROV_PROB[x.prob][1]}${provBal(x) ? '; saldo provisi ' + money(provBal(x)) + ' akan dibalik' : ''}.`; };
  f.addEventListener('input', info); f.addEventListener('change', info); info();
  $('[data-ok]', m.el).onclick = async () => { const x = rd(), d = f.asOf.value; if (!x.title || !(x.best >= 0)) return toast('Isi judul dan estimasi', 'err');
    if (!src) Object.assign(x, { id: uid(), number: `PV-${d.slice(0, 4)}-${String(DB.provisions.length + 1).padStart(3, '0')}`, status: 'open', moves: [] });
    if (!await closeGuard([d])) return; const ops = provMeasureOps(x, d);
    try { await commitBatch(ops.length ? ops : [{ coll: 'provisions', data: x }], 'Provisi'); m.close(); toast(ops.some(o => o.coll === 'journals') ? 'Provisi dibukukan' : 'Disimpan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
}

CLICK_EXT.push(
  ['[data-eqm-new]', (x, e, { W }) => W(openAssocNew)],
  ['[data-eqm-period]', (x, e, { W }) => W(() => openAssocPeriod(x.dataset.eqmPeriod))],
  ['[data-eqm-imp]', (x, e, { W }) => W(async () => { const a = byId('associates', x.dataset.eqmImp), d = todayISO(), v = await promptDialog(`Jumlah terpulihkan investasi ${a.name} (nilai tercatat ${money(assocCarrying(a, d))}):`, { title: 'Uji penurunan nilai', type: 'number' }); if (v == null || v === '') return;
    const ops = assocImpairOps(a, { date: d, recoverable: num(v) }); if (!ops.length) return toast('Tidak ada penurunan nilai'); if (!await closeGuard([d])) return;
    try { await commitBatch(ops, 'Penurunan nilai asosiasi'); toast('Dibukukan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-eqm-sell]', (x, e, { W }) => W(async () => { const a = byId('associates', x.dataset.eqmSell), d = todayISO(), v = await promptDialog(`Hasil pelepasan ${a.name} (nilai tercatat ${money(assocCarrying(a, d))}):`, { title: 'Pelepasan investasi', type: 'number' }); if (v == null || !(num(v) >= 0) || v === '') return; if (!await closeGuard([d])) return;
    try { await commitBatch(assocDisposeOps(a, { date: d, proceeds: num(v) }, firstBank()), 'Pelepasan asosiasi'); toast('Pelepasan dicatat'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-pv-new]', (x, e, { W }) => W(() => openProvision(null))],
  ['[data-pv-edit]', (x, e, { W }) => W(() => openProvision(x.dataset.pvEdit))],
  ['[data-pv-note]', x => { const y = x.dataset.pvNote; printSheet('Catatan Provisi & Kontinjensi ' + y, `<h2>Provisi, Liabilitas & Aset Kontinjensi — ${y}</h2><p>${esc(DB.company.name)}</p>` + provNote(y)); }],
  ['[data-pv-measure]', (x, e, { W }) => W(async () => { const d = todayISO(), alloc = numberAllocator(), ops = DB.provisions.filter(p => p.status === 'open').flatMap(p => provMeasureOps(p, d, alloc)); if (!ops.some(o => o.coll === 'journals')) return toast('Tidak ada perubahan'); if (!await closeGuard([d])) return;
    try { await commitBatch(ops, 'Pengukuran ulang provisi'); toast('Provisi diukur ulang'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-pv-use]', (x, e, { W }) => W(async () => { const p = byId('provisions', x.dataset.pvUse), v = await promptDialog(`Jumlah dibayar untuk ${p.title} (saldo provisi ${money(provBal(p))}):`, { title: 'Pemakaian provisi', type: 'number', value: String(provBal(p)) }); if (v == null || !(num(v) > 0)) return;
    const fin = await confirmDialog('Apakah kewajiban ini selesai seluruhnya? Sisa provisi akan dibalik.'); const d = todayISO(); if (!await closeGuard([d])) return;
    try { await commitBatch(provUseOps(p, { date: d, amount: num(v), final: fin }, firstBank()), 'Pemakaian provisi'); toast('Pembayaran dicatat'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-pv-close]', (x, e, { W }) => W(async () => { const p = byId('provisions', x.dataset.pvClose), d = todayISO(); if (!await confirmDialog(`Tutup ${p.number}${provBal(p) ? `? Saldo provisi ${money(provBal(p))} akan dibalik ke laba rugi` : '?'}`)) return; if (!await closeGuard([d])) return;
    const ops = provBal(p) ? provMeasureOps({ ...p, prob: 'remote' }, d) : []; const last = ops.find(o => o.coll === 'provisions')?.data || p;
    try { await commitBatch([...ops.filter(o => o.coll === 'journals'), { coll: 'provisions', data: { ...last, prob: p.prob, status: 'closed', closedDate: d } }], 'Tutup provisi'); toast('Ditutup'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
);
