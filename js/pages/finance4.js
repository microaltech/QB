'use strict';
/* =========================================================
   Batch AS — Pembiayaan & treasury lanjutan
   1. Anjak piutang (factoring) dengan/tanpa regres & SCF sisi pemasok
   2. Supply chain financing sisi pembeli (reverse factoring)
   3. Cash pooling grup: zero/target balancing rekening sendiri & rekening afiliasi + bunga antar-perusahaan
   4. Ruang data investor (tautan rahasia, NDA, log akses — server/dataroom.js)
   ========================================================= */
SYS_ACCOUNTS.push(
  ['a1155', '1-1155', 'Piutang Retensi Anjak Piutang', 'oca', 'factor_due'],
  ['a2170', '2-2170', 'Utang Anjak Piutang (dengan Regres)', 'ocl', 'factor_liab'],
  ['a2175', '2-2175', 'Utang Supply Chain Financing', 'ocl', 'scf_liab'],
  ['a2180', '2-2180', 'Saldo Cash Pooling Afiliasi', 'ocl', 'pool_ic'],
  ['a8050', '8-8050', 'Beban Diskonto & Provisi Anjak Piutang', 'oe', 'factor_exp'],
);
TREAS_TABS.push(['#/factoring', 'Anjak piutang &amp; SCF'], ['#/cash-pool', 'Cash pooling'], ['#/dataroom', 'Ruang data investor']);
const fnS = k => sysAcct(k).id;
const fnPct = v => _nf.format(Math.round(num(v) * 100) / 100) + '%';

/* ---------------------------------------------------------
   1. Anjak piutang
   --------------------------------------------------------- */
const FACT_KIND = { nonrecourse: 'Tanpa regres (jual putus)', recourse: 'Dengan regres (pinjaman berjaminan piutang)', scf: 'SCF pemasok (program pembeli, tanpa regres)' };
const factOf = f => f.kind === 'recourse' ? 'factor_liab' : 'factor_due';
function factorCalc(f) {
  const I = (f.invoiceIds || []).map(id => byId('invoices', id)).filter(Boolean);
  const face = round2(num(f.face) || sum(I, i => invoiceBalance(i))), adv = Math.round(face * num(f.advancePct) / 100);
  const fee = Math.round(face * num(f.feePct) / 100) + Math.round(num(f.adminFee));
  return { I, face, adv, fee, cash: round2(adv - fee), reserve: round2(face - adv) };
}
/* Pencairan: tanpa regres → piutang dihentikan pengakuannya (dilunasi ke akun retensi); dengan regres → piutang tetap, timbul utang */
function factorOps(f, alloc = numberAllocator()) {
  const c = factorCalc(f), ops = [], src = `${FACT_KIND[f.kind].split(' (')[0]} ${f.number} · ${f.factor}`;
  if (f.kind !== 'recourse') for (const i of c.I) { const b = invoiceBalance(i); if (b > 0.5) ops.push({ coll: 'payments', data: { id: uid(), number: alloc('payment'), date: f.date, customerId: i.customerId, depositAcct: fnS('factor_due'), amount: b, method: 'Anjak piutang', currency: HOME_CUR, fxRate: 1, memo: `Dialihkan ke ${f.factor} (${f.number})`, factoringId: f.id, applied: [{ docId: i.id, amount: b }], created: new Date().toISOString() } }); }
  else for (const i of c.I) ops.push({ coll: 'invoices', data: { ...i, factoringId: f.id } });
  const j = { id: uid(), number: alloc('journal'), date: f.date, memo: `Pencairan ${src}`, factoringId: f.id, created: new Date().toISOString(), lines: [
    { acct: f.depositAcct, debit: c.cash, credit: 0, desc: `Uang muka ${fnPct(f.advancePct)}` }, ...(c.fee ? [{ acct: fnS('factor_exp'), debit: c.fee, credit: 0, desc: 'Diskonto & provisi' }] : []),
    { acct: fnS(factOf(f)), debit: 0, credit: c.adv, desc: f.kind === 'recourse' ? 'Utang kepada perusahaan anjak piutang' : 'Pengurangan piutang retensi (uang muka)' }] };
  ops.push({ coll: 'journals', data: j }, { coll: 'factorings', data: { ...f, face: c.face, journalId: j.id, status: 'open' } });
  return ops;
}
/* Pelunasan oleh debitur ke factor: sisa retensi dikembalikan, dikurangi diskonto tambahan bila lewat jatuh tempo */
function factorSettleOps(f, { date, extra = 0, depositAcct }, alloc = numberAllocator()) {
  const c = factorCalc(f), ops = [], A = fnS(factOf(f));
  if (f.kind === 'recourse') for (const i of c.I) { const b = invoiceBalance(i); if (b > 0.5) ops.push({ coll: 'payments', data: { id: uid(), number: alloc('payment'), date, customerId: i.customerId, depositAcct: A, amount: b, method: 'Anjak piutang', currency: HOME_CUR, fxRate: 1, memo: `Dibayar debitur ke ${f.factor} (${f.number})`, factoringId: f.id, applied: [{ docId: i.id, amount: b }], created: new Date().toISOString() } }); }
  const bal = round2(sum(ledger().filter(x => x.acct === A && (x.type === 'journal' ? byId('journals', x.id)?.factoringId === f.id : byId('payments', x.id)?.factoringId === f.id)), x => x.dr - x.cr)) + (f.kind === 'recourse' ? sum(ops, o => o.data.amount) : 0);
  const ex = Math.min(round2(num(extra)), round2(bal));
  ops.push({ coll: 'journals', data: { id: uid(), number: alloc('journal'), date, memo: `Pelunasan ${f.number} · ${f.factor}`, factoringId: f.id, created: new Date().toISOString(), lines: [
    { acct: depositAcct || f.depositAcct, debit: round2(bal - ex), credit: 0, desc: 'Pengembalian retensi' }, ...(ex ? [{ acct: fnS('factor_exp'), debit: ex, credit: 0, desc: 'Diskonto tambahan' }] : []), { acct: A, debit: 0, credit: round2(bal), desc: 'Penutupan saldo anjak piutang' }].filter(l => l.debit || l.credit) } },
  { coll: 'factorings', data: { ...f, status: 'settled', settleDate: date } });
  return ops;
}
/* Biaya efektif tahunan: (diskonto / dana diterima) × 365 / hari */
const factorApr = (f, c = factorCalc(f)) => c.cash > 0 && num(f.days) > 0 ? round2(c.fee / c.cash * 365 / num(f.days) * 100) : 0;

/* ---------------------------------------------------------
   2. SCF sisi pembeli (reverse factoring)
   --------------------------------------------------------- */
function scfCalc(s) { const B = (s.billIds || []).map(id => byId('bills', id)).filter(Boolean); return { B, face: round2(num(s.face) || sum(B, b => billBalance(b))), fee: Math.round(num(s.face || sum(B, b => billBalance(b))) * num(s.feePct) / 100) }; }
function scfFundOps(s, alloc = numberAllocator()) {
  const c = scfCalc(s), ops = c.B.filter(b => billBalance(b) > 0.5).map(b => ({ coll: 'billPayments', data: { id: uid(), number: alloc('billPayment'), date: s.date, vendorId: b.vendorId, payAcct: fnS('scf_liab'), amount: billBalance(b), currency: HOME_CUR, fxRate: 1, memo: `Dibayar ${s.bank} lewat SCF ${s.number}`, scfId: s.id, applied: [{ docId: b.id, amount: billBalance(b) }], created: new Date().toISOString() } }));
  ops.push({ coll: 'scfDeals', data: { ...s, face: c.face, status: 'funded' } });
  return ops;
}
function scfSettleOps(s, { date, payAcct }, alloc = numberAllocator()) {
  const c = scfCalc(s);
  return [{ coll: 'journals', data: { id: uid(), number: alloc('journal'), date, memo: `Pelunasan SCF ${s.number} · ${s.bank}`, scfId: s.id, created: new Date().toISOString(), lines: [{ acct: fnS('scf_liab'), debit: c.face, credit: 0 }, ...(c.fee ? [{ acct: fnS('factor_exp'), debit: c.fee, credit: 0, desc: 'Provisi program SCF' }] : []), { acct: payAcct, debit: 0, credit: round2(c.face + c.fee) }] } },
    { coll: 'scfDeals', data: { ...s, status: 'settled', settleDate: date } }];
}

function pageFactoring(params) {
  const w = can('write'), v = params.v || 'ar', F = DB.factorings.slice().sort((a, b) => (a.status === 'settled') - (b.status === 'settled') || b.date.localeCompare(a.date)), S = DB.scfDeals.slice().sort((a, b) => (a.status === 'settled') - (b.status === 'settled') || a.due.localeCompare(b.due));
  const openF = F.filter(f => f.status !== 'settled'), openS = S.filter(s => s.status !== 'settled');
  const seg = `<nav class="seg">${[['ar', 'Anjak piutang'], ['scf', 'SCF pembeli']].map(([k, l]) => `<a href="#/factoring?v=${k}" class="${v === k ? 'active' : ''}">${l}</a>`).join('')}</nav>`;
  const bal = k => -round2(sum(ledger().filter(x => x.acct === fnS(k)), x => x.dr - x.cr));
  const head = pageHead('Anjak Piutang &amp; Supply Chain Financing', w ? (v === 'scf' ? `<button class="btn primary" data-scf-new>${icon('plus', 16)} Program SCF</button>` : `<button class="btn primary" data-fact-new>${icon('plus', 16)} Anjak piutang</button>`) : '', 'Mempercepat arus kas dari piutang (factoring, SCF pemasok) dan memperpanjang termin pembayaran utang lewat bank (SCF pembeli), lengkap dengan perlakuan akuntansi PSAK 71.') + tabs(TREAS_TABS, '#/factoring') + seg +
    `<div class="kpis row"><div class="kpi"><span>Piutang dialihkan (berjalan)</span><b>${money(sum(openF, f => factorCalc(f).face))}</b></div><div class="kpi"><span>Retensi di factor</span><b>${money(-bal('factor_due'))}</b></div><div class="kpi"><span>Utang anjak piutang (regres)</span><b>${money(bal('factor_liab'))}</b></div><div class="kpi"><span>Utang SCF ke bank</span><b>${money(bal('scf_liab'))}</b></div><div class="kpi"><span>Beban anjak piutang tahun ini</span><b>${money(sum(ledger().filter(x => x.acct === fnS('factor_exp') && x.date.startsWith(todayISO().slice(0, 4))), x => x.dr - x.cr))}</b></div></div>`;
  if (v === 'scf') return head + dataTable([{ h: 'Program', f: s => `<b>${esc(s.number)}</b> · ${esc(s.bank)}<div class="muted small">${scfCalc(s).B.map(b => esc(b.number || partyName('vendor', b.vendorId))).join(', ')}</div>` }, { h: 'Didanai', f: s => fmtDate(s.date) }, { h: 'Jatuh tempo ke bank', f: s => fmtDate(s.due) + (s.status !== 'settled' && s.due < todayISO() ? ' <span class="pill st-overdue">lewat</span>' : '') },
    { h: 'Nilai', cls: 'num', f: s => money(num(s.face)) }, { h: 'Provisi', cls: 'num', f: s => money(scfCalc(s).fee) }, { h: '', f: s => s.status === 'settled' ? `<span class="pill st-paid">Lunas ${fmtDate(s.settleDate)}</span>` : w ? `<button class="btn sm" data-scf-settle="${s.id}">Lunasi ke bank</button>` : '' }], S, { empty: 'Belum ada program SCF.' }) +
    '<p class="muted small">Bank membayar pemasok lebih awal (pemasok menanggung diskonto); perusahaan membayar bank pada tanggal jatuh tempo yang diperpanjang. Utang usaha berpindah ke "Utang Supply Chain Financing" dan diungkapkan terpisah sesuai amendemen PSAK 207/107 tentang pengaturan pembiayaan pemasok.</p>';
  return head + dataTable([{ h: 'Transaksi', f: f => `<b>${esc(f.number)}</b> · ${esc(f.factor)}<div class="muted small">${FACT_KIND[f.kind]} · ${factorCalc(f).I.map(i => esc(i.number)).join(', ')}</div>` }, { h: 'Tanggal', f: f => fmtDate(f.date) },
    { h: 'Nilai piutang', cls: 'num', f: f => money(factorCalc(f).face) }, { h: 'Uang muka', cls: 'num', f: f => `${money(factorCalc(f).adv)}<div class="muted small">${fnPct(f.advancePct)}</div>` }, { h: 'Diskonto', cls: 'num', f: f => `${money(factorCalc(f).fee)}${factorApr(f) ? `<div class="muted small">≈ ${fnPct(factorApr(f))} p.a.</div>` : ''}` }, { h: 'Retensi', cls: 'num', f: f => money(factorCalc(f).reserve) },
    { h: '', f: f => f.status === 'settled' ? `<span class="pill st-paid">Selesai ${fmtDate(f.settleDate)}</span>` : w ? `<button class="btn sm" data-fact-settle="${f.id}">Debitur sudah bayar</button>` : '' }], F, { empty: 'Belum ada transaksi anjak piutang.' }) +
    '<p class="muted small"><b>Tanpa regres</b>: risiko gagal bayar berpindah ke factor, piutang dihentikan pengakuannya, sisa yang ditahan factor menjadi piutang retensi. <b>Dengan regres</b>: risiko tetap pada perusahaan, piutang tetap diakui dan dana yang diterima dicatat sebagai utang berjaminan (PSAK 71 par. 3.2.6). Faktur gagal bayar dalam skema regres dibeli kembali dengan menghapus atau menagih ulang faktur terkait.</p>';
}
function openFactor() {
  const I = DB.invoices.filter(i => invoiceBalance(i) > 0.5 && !i.factoringId && curOf(i) === HOME_CUR).sort((a, b) => a.dueDate?.localeCompare?.(b.dueDate || '') || 0);
  const m = openModal({ title: 'Anjak piutang baru', size: 'lg', body: `<form data-ftf onsubmit="return false"><div class="grid g3">${field('Perusahaan anjak piutang *', '<input class="input" name="factor" placeholder="PT Multifinance / bank">')}${field('Jenis', `<select class="input" name="kind">${Object.entries(FACT_KIND).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>`)}${field('Tanggal cair', `<input class="input" type="date" name="date" value="${todayISO()}">`)}
    ${field('Uang muka (%)', '<input class="input num" type="number" step="any" name="advancePct" value="80">')}${field('Diskonto (% dari nilai)', '<input class="input num" type="number" step="any" name="feePct" value="2">')}${field('Biaya administrasi', '<input class="input num" type="number" name="adminFee" value="0">')}
    ${field('Jangka waktu (hari)', '<input class="input num" type="number" name="days" value="60">')}${field('Masuk ke rekening', acctSel('depositAcct', firstBank(), a => a.type === 'bank'))}</div>
    <h4>Faktur yang dialihkan</h4><div style="max-height:260px;overflow:auto"><table class="table compact"><tbody>${I.map(i => `<tr><td><input type="checkbox" name="i_${i.id}"></td><td>${esc(i.number)}</td><td>${esc(partyName('customer', i.customerId))}</td><td>${fmtDate(i.dueDate || i.date)}</td><td class="num">${money(invoiceBalance(i))}</td></tr>`).join('') || '<tr><td class="muted">Tidak ada faktur terbuka.</td></tr>'}</tbody></table></div><p class="small" data-ft-sum></p></form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Catat pencairan</button>' });
  const f = $('[data-ftf]', m.el), val = () => ({ id: uid(), number: 'AP-' + String(DB.factorings.length + 1).padStart(4, '0'), factor: f.factor.value.trim(), kind: f.kind.value, date: f.date.value, advancePct: num(f.advancePct.value), feePct: num(f.feePct.value), adminFee: num(f.adminFee.value), days: num(f.days.value), depositAcct: f.depositAcct.value, invoiceIds: I.filter(i => f['i_' + i.id].checked).map(i => i.id) });
  const sm = () => { const x = val(), c = factorCalc(x); $('[data-ft-sum]', f).innerHTML = `Nilai ${money(c.face)} · uang muka ${money(c.adv)} · diskonto ${money(c.fee)} · <b>diterima ${money(c.cash)}</b> · retensi ${money(c.reserve)}${factorApr(x) ? ` · biaya efektif ≈ ${fnPct(factorApr(x))} per tahun` : ''}`; };
  f.addEventListener('input', sm); f.addEventListener('change', sm); sm();
  $('[data-ok]', m.el).onclick = async () => {
    const x = val(); if (!x.factor) return toast('Isi nama perusahaan anjak piutang', 'err'); if (!x.invoiceIds.length) return toast('Pilih faktur', 'err'); if (!(x.advancePct > 0 && x.advancePct <= 100)) return toast('Uang muka 1–100%', 'err'); if (factorCalc(x).cash <= 0) return toast('Diskonto melebihi uang muka', 'err'); if (!await closeGuard([x.date])) return;
    try { await commitBatch(factorOps(x), 'Anjak piutang'); m.close(); toast('Anjak piutang ' + x.number + ' dicatat'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function openFactorSettle(id) {
  const x = byId('factorings', id), c = factorCalc(x);
  const m = openModal({ title: 'Pelunasan ' + x.number, body: `<form data-fsf onsubmit="return false"><div class="grid g2">${field('Tanggal', `<input class="input" type="date" name="date" value="${todayISO()}">`)}${field('Diskonto tambahan (lewat jatuh tempo)', '<input class="input num" type="number" name="extra" value="0">')}${field('Retensi masuk ke', acctSel('depositAcct', x.depositAcct, a => a.type === 'bank'))}</div>
    <p class="muted small">Debitur telah membayar ${money(c.face)} kepada ${esc(x.factor)}. Factor mengembalikan retensi ${money(c.reserve)} dikurangi diskonto tambahan.</p></form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Catat</button>' });
  const f = $('[data-fsf]', m.el);
  $('[data-ok]', m.el).onclick = async () => { if (!await closeGuard([f.date.value])) return; try { await commitBatch(factorSettleOps(x, { date: f.date.value, extra: num(f.extra.value), depositAcct: f.depositAcct.value }), 'Pelunasan anjak piutang'); m.close(); toast('Pelunasan dicatat'); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
}
function openScf() {
  const B = DB.bills.filter(b => billBalance(b) > 0.5 && curOf(b) === HOME_CUR && !DB.billPayments.some(p => p.scfId && p.applied?.some(a => a.docId === b.id)));
  const m = openModal({ title: 'Program SCF (bank membayar pemasok)', size: 'lg', body: `<form data-scff onsubmit="return false"><div class="grid g3">${field('Bank / platform *', '<input class="input" name="bank">')}${field('Tanggal bank membayar pemasok', `<input class="input" type="date" name="date" value="${todayISO()}">`)}${field('Jatuh tempo ke bank', `<input class="input" type="date" name="due" value="${addDays(todayISO(), 90)}">`)}${field('Provisi ditanggung pembeli (%)', '<input class="input num" type="number" step="any" name="feePct" value="0">')}</div>
    <h4>Tagihan pemasok</h4><div style="max-height:260px;overflow:auto"><table class="table compact"><tbody>${B.map(b => `<tr><td><input type="checkbox" name="b_${b.id}"></td><td>${esc(b.number || '—')}</td><td>${esc(partyName('vendor', b.vendorId))}</td><td>${fmtDate(b.dueDate || b.date)}</td><td class="num">${money(billBalance(b))}</td></tr>`).join('') || '<tr><td class="muted">Tidak ada tagihan terbuka.</td></tr>'}</tbody></table></div></form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Catat pendanaan</button>' });
  const f = $('[data-scff]', m.el);
  $('[data-ok]', m.el).onclick = async () => {
    const x = { id: uid(), number: 'SCF-' + String(DB.scfDeals.length + 1).padStart(4, '0'), bank: f.bank.value.trim(), date: f.date.value, due: f.due.value, feePct: num(f.feePct.value), billIds: B.filter(b => f['b_' + b.id].checked).map(b => b.id) };
    if (!x.bank) return toast('Isi nama bank', 'err'); if (!x.billIds.length) return toast('Pilih tagihan', 'err'); if (x.due < x.date) return toast('Jatuh tempo sebelum tanggal pendanaan', 'err'); if (!await closeGuard([x.date])) return;
    try { await commitBatch(scfFundOps(x), 'SCF'); m.close(); toast('Program SCF dicatat'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function openScfSettle(id) {
  const s = byId('scfDeals', id), c = scfCalc(s);
  const m = openModal({ title: 'Pelunasan SCF ' + s.number, body: `<form data-ssf onsubmit="return false"><div class="grid g2">${field('Tanggal', `<input class="input" type="date" name="date" value="${s.due <= todayISO() ? s.due : todayISO()}">`)}${field('Dibayar dari', acctSel('payAcct', firstBank(), a => a.type === 'bank'))}</div><p class="muted small">Pembayaran ke ${esc(s.bank)}: ${money(c.face + c.fee)}${c.fee ? ` (termasuk provisi ${money(c.fee)})` : ''}.</p></form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Catat</button>' });
  const f = $('[data-ssf]', m.el);
  $('[data-ok]', m.el).onclick = async () => { if (!await closeGuard([f.date.value])) return; try { await commitBatch(scfSettleOps(s, { date: f.date.value, payAcct: f.payAcct.value }), 'Pelunasan SCF'); m.close(); toast('Pelunasan SCF dicatat'); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
}

/* ---------------------------------------------------------
   3. Cash pooling
   --------------------------------------------------------- */
const POOL_KIND = { zba: 'Zero balancing (saldo anggota disapu ke nol)', target: 'Target balancing (sisakan saldo target)' };
/* Saldo antar-perusahaan per anggota afiliasi: positif = rekening induk berutang ke afiliasi */
function poolIcBal(p, memId, upto = '9999-12-31') {
  return round2(sum(DB.journals.filter(j => j.poolId === p.id && j.date <= upto), j => sum((j.lines || []).filter(l => l.poolMember === memId), l => num(l.credit) - num(l.debit))));
}
function poolSweepPlan(p, date, icAmounts = {}) {
  return (p.members || []).map(mb => {
    if (mb.kind === 'ic') { const amt = round2(num(icAmounts[mb.id])); return { mb, bal: poolIcBal(p, mb.id, date), amt }; }
    const bal = round2(acctBalance(mb.acct, null, date)), tgt = p.kind === 'zba' ? 0 : num(mb.target);
    return { mb, bal, amt: round2(bal - tgt) };
  });
}
function poolSweepOps(p, date, icAmounts = {}, alloc = numberAllocator()) {
  const ops = [], P = poolSweepPlan(p, date, icAmounts), IC = P.filter(r => r.mb.kind === 'ic' && r.amt);
  for (const r of P.filter(r => r.mb.kind !== 'ic' && Math.abs(r.amt) >= 1)) ops.push({ coll: 'transfers', data: { id: uid(), number: alloc('transfer'), date, fromAcct: r.amt > 0 ? r.mb.acct : p.masterAcct, toAcct: r.amt > 0 ? p.masterAcct : r.mb.acct, amount: Math.abs(r.amt), memo: `Sapu kas ${p.name} · ${r.mb.label || acctLabel(getAcct(r.mb.acct))}`, poolId: p.id } });
  if (IC.length) ops.push({ coll: 'journals', data: { id: uid(), number: alloc('journal'), date, memo: `Sapu kas afiliasi ${p.name}`, poolId: p.id, created: new Date().toISOString(),
    lines: IC.flatMap(r => [{ acct: p.masterAcct, debit: Math.max(0, r.amt), credit: Math.max(0, -r.amt), desc: r.mb.label }, { acct: fnS('pool_ic'), debit: Math.max(0, -r.amt), credit: Math.max(0, r.amt), desc: r.mb.label, poolMember: r.mb.id }]) } });
  return ops;
}
/* Bunga antar-perusahaan bulanan atas saldo harian rata-rata */
function poolInterest(p, period) {
  const s = period + '-01', e = monthEnd(s), days = daysBetween(s, e) + 1;
  return (p.members || []).filter(mb => mb.kind === 'ic').map(mb => {
    let acc = 0; for (let d = 0; d < days; d++) acc += poolIcBal(p, mb.id, addDays(s, d));
    const avg = round2(acc / days), rate = avg >= 0 ? num(p.rateDeposit) : num(p.rateLoan);
    return { mb, avg, rate, int: Math.round(avg * rate / 100 * days / 365) };
  });
}
function poolInterestJournal(p, period, alloc = numberAllocator()) {
  const R = poolInterest(p, period).filter(r => r.int), e = monthEnd(period + '-01');
  if (!R.length) return null;
  return { id: uid(), number: alloc('journal'), date: e, memo: `Bunga cash pooling ${p.name} ${periodName(period)}`, poolId: p.id, poolPeriod: period, created: new Date().toISOString(),
    lines: R.flatMap(r => r.int > 0 ? [{ acct: interestExp(), debit: r.int, credit: 0, desc: `Bunga ke ${r.mb.label} (${fnPct(r.rate)})` }, { acct: fnS('pool_ic'), debit: 0, credit: r.int, desc: r.mb.label, poolMember: r.mb.id }]
      : [{ acct: fnS('pool_ic'), debit: -r.int, credit: 0, desc: r.mb.label, poolMember: r.mb.id }, { acct: interestInc(), debit: 0, credit: -r.int, desc: `Bunga dari ${r.mb.label} (${fnPct(r.rate)})` }]) };
}
function pageCashPool() {
  const w = can('write'), P = DB.cashPools, T = todayISO(), prev = addMonthsKeep(T, -1).slice(0, 7);
  return pageHead('Cash Pooling', w ? `<button class="btn primary" data-pool>${icon('plus', 16)} Pool baru</button>` : '', 'Pemusatan saldo kas: rekening anggota (cabang/divisi) disapu ke rekening induk setiap hari, dan saldo afiliasi grup dicatat sebagai pinjaman antar-perusahaan berbunga wajar.') + tabs(TREAS_TABS, '#/cash-pool') +
    (P.length ? P.map(p => {
      const plan = poolSweepPlan(p, T), last = DB.transfers.concat(DB.journals).filter(x => x.poolId === p.id).map(x => x.date).sort().pop(), posted = DB.journals.some(j => j.poolId === p.id && j.poolPeriod === prev);
      return `<div class="card"><div class="row between"><div><h3>${esc(p.name)}</h3><div class="muted small">${POOL_KIND[p.kind]} · rekening induk ${esc(acctLabel(getAcct(p.masterAcct) || {}))} · sapu terakhir ${last ? fmtDate(last) : '—'}</div></div><div class="row">${w ? `<button class="btn sm primary" data-pool-sweep="${p.id}">Sapu kas</button>${(p.members || []).some(m => m.kind === 'ic') && !posted ? `<button class="btn sm" data-pool-int="${p.id}">Bunga ${periodName(prev)}</button>` : ''}<button class="btn sm" data-pool="${p.id}">Ubah</button>` : ''}</div></div>
        <div class="kpis row"><div class="kpi"><span>Saldo rekening induk</span><b>${money(acctBalance(p.masterAcct, null, T))}</b></div><div class="kpi"><span>Posisi bersih ke afiliasi</span><b>${money(sum(plan.filter(r => r.mb.kind === 'ic'), r => r.bal))}</b></div></div>` +
        dataTable([{ h: 'Anggota', f: r => `${esc(r.mb.label || acctLabel(getAcct(r.mb.acct) || {}))}<div class="muted small">${r.mb.kind === 'ic' ? 'Afiliasi (antar-perusahaan)' : 'Rekening sendiri'}</div>` }, { h: 'Saldo / posisi', cls: 'num', f: r => money(r.bal) }, { h: 'Target', cls: 'num', f: r => r.mb.kind === 'ic' ? '—' : money(p.kind === 'zba' ? 0 : num(r.mb.target)) },
          { h: 'Akan disapu', cls: 'num', f: r => r.mb.kind === 'ic' ? '<span class="muted">sesuai rekening koran</span>' : money(r.amt) }], plan) + '</div>';
    }).join('') : '<div class="empty">Belum ada cash pool. Buat pool dengan rekening induk dan rekening anggota.</div>') +
    '<p class="muted small">Saldo afiliasi positif berarti rekening induk berutang kepada afiliasi. Bunga dihitung dari saldo harian rata-rata dengan tarif simpanan/pinjaman yang wajar (dokumentasikan di Transaksi afiliasi untuk TP doc); PPh 23 atas bunga antar-perusahaan dipotong saat pembayaran.</p>';
}
function openPool(id) {
  const p = id ? structuredClone(byId('cashPools', id)) : { name: '', kind: 'zba', masterAcct: firstBank(), members: [], rateDeposit: 4, rateLoan: 7 };
  const banks = DB.accounts.filter(a => a.type === 'bank' && a.active !== false);
  const row = (mb = { id: uid(), kind: 'acct', acct: '', label: '', target: 0 }) => `<tr data-mb="${mb.id}"><td><select class="input" name="k"><option value="acct">Rekening sendiri</option><option value="ic" ${mb.kind === 'ic' ? 'selected' : ''}>Afiliasi</option></select></td><td><select class="input" name="acct"><option value="">—</option>${banks.map(a => `<option value="${a.id}" ${a.id === mb.acct ? 'selected' : ''}>${esc(acctLabel(a))}</option>`).join('')}</select></td><td><input class="input" name="label" value="${esc(mb.label || '')}" placeholder="Nama afiliasi / label"></td><td><input class="input num" type="number" name="target" value="${num(mb.target) || ''}"></td></tr>`;
  const m = openModal({ title: id ? p.name : 'Cash pool baru', size: 'lg', body: `<form data-plf onsubmit="return false"><div class="grid g3">${field('Nama *', `<input class="input" name="name" value="${esc(p.name)}">`)}${field('Metode', `<select class="input" name="kind">${Object.entries(POOL_KIND).map(([k, l]) => `<option value="${k}" ${p.kind === k ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}${field('Rekening induk', acctSel('masterAcct', p.masterAcct, a => a.type === 'bank'))}
    ${field('Bunga simpanan afiliasi (% p.a.)', `<input class="input num" type="number" step="any" name="rateDeposit" value="${p.rateDeposit}">`)}${field('Bunga pinjaman ke afiliasi (% p.a.)', `<input class="input num" type="number" step="any" name="rateLoan" value="${p.rateLoan}">`)}</div>
    <h4>Anggota</h4><table class="table compact"><thead><tr><th>Jenis</th><th>Rekening</th><th>Label</th><th>Saldo target</th></tr></thead><tbody data-mbs>${(p.members.length ? p.members : [undefined]).map(row).join('')}</tbody></table><button type="button" class="btn sm" data-mb-add>${icon('plus', 14)} Anggota</button></form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  const f = $('[data-plf]', m.el); $('[data-mb-add]', f).onclick = () => $('[data-mbs]', f).insertAdjacentHTML('beforeend', row());
  $('[data-ok]', m.el).onclick = async () => {
    const members = [...f.querySelectorAll('[data-mb]')].map(tr => { const q = n => tr.querySelector(`[name=${n}]`).value; return { id: tr.dataset.mb, kind: q('k'), acct: q('k') === 'ic' ? '' : q('acct'), label: q('label').trim(), target: num(q('target')) }; }).filter(mb => mb.kind === 'ic' ? mb.label : mb.acct);
    if (!f.name.value.trim()) return toast('Isi nama', 'err'); if (members.some(mb => mb.acct === f.masterAcct.value)) return toast('Rekening induk tidak boleh menjadi anggota', 'err');
    const x = { ...p, id: id || uid(), name: f.name.value.trim(), kind: f.kind.value, masterAcct: f.masterAcct.value, rateDeposit: num(f.rateDeposit.value), rateLoan: num(f.rateLoan.value), members };
    try { await commitBatch([{ coll: 'cashPools', data: x }], 'Cash pool'); m.close(); toast('Disimpan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function openPoolSweep(id) {
  const p = byId('cashPools', id), T = todayISO(), plan = poolSweepPlan(p, T);
  const m = openModal({ title: 'Sapu kas · ' + p.name, body: `<form data-swf onsubmit="return false">${field('Tanggal', `<input class="input" type="date" name="date" value="${T}">`)}<table class="table compact"><tbody>${plan.map(r => `<tr><td>${esc(r.mb.label || acctLabel(getAcct(r.mb.acct) || {}))}</td><td class="num">${r.mb.kind === 'ic' ? `<input class="input num" type="number" name="ic_${r.mb.id}" placeholder="+ masuk / − keluar">` : money(r.amt)}</td></tr>`).join('')}</tbody></table><p class="muted small">Untuk afiliasi, isi jumlah yang disapu bank ke rekening induk (positif) atau didanai dari rekening induk (negatif) sesuai rekening koran.</p></form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Catat</button>' });
  const f = $('[data-swf]', m.el);
  $('[data-ok]', m.el).onclick = async () => {
    const ic = Object.fromEntries(p.members.filter(mb => mb.kind === 'ic').map(mb => [mb.id, num(f['ic_' + mb.id].value)])), ops = poolSweepOps(p, f.date.value, ic);
    if (!ops.length) return toast('Tidak ada saldo yang perlu disapu', 'err'); if (!await closeGuard([f.date.value])) return;
    try { await commitBatch(ops, 'Sapu kas'); m.close(); toast(`${ops.length} mutasi dicatat`); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}

/* ---------------------------------------------------------
   4. Ruang data investor (pengelola; halaman publik di server)
   --------------------------------------------------------- */
const DR_REPORTS = ['pl', 'pl_month', 'bs', 'cf', 'cf_direct', 'tb', 'ratios', 'ar_aging', 'ap_aging', 'cash_fc', 'asset_reg', 'segment', 'eps', 'sales_cust', 'item_profit', 'cust_profit'];
const drReportList = () => DR_REPORTS.filter(k => REPORT_META[k]);
let _drCache = null;
async function drLoad() { _drCache = { ...(await apiFetch('GET', '/datarooms')), at: Date.now() }; return _drCache; }
function pageDataRoom() {
  const head = pageHead('Ruang Data Investor', can('admin') && isRemote() ? `<button class="btn primary" data-dr>${icon('plus', 16)} Ruang data baru</button>` : '', 'Bagikan laporan keuangan terkini dan dokumen pendukung kepada calon investor, bank, atau pembeli lewat tautan rahasia: persetujuan kerahasiaan, masa berlaku, watermark, pencabutan, dan log akses.') + tabs(TREAS_TABS, '#/dataroom');
  if (!isRemote()) return head + '<div class="empty">Ruang data memerlukan mode server (tautan publik disajikan oleh server BukuKas).</div>';
  if (!can('admin')) return head + '<div class="empty">Hanya admin yang dapat mengelola ruang data.</div>';
  if (!_drCache) { drLoad().then(() => refresh()).catch(e => toast(errMsg(e), 'err')); return head + '<div class="empty">Memuat…</div>'; }
  if (Date.now() - _drCache.at > 5000) drLoad().then(() => location.hash.startsWith('#/dataroom') && refresh()).catch(() => {});
  const R = _drCache.rooms, T = todayISO(), st = r => r.revoked ? '<span class="pill st-overdue">Dicabut</span>' : r.expires && r.expires < T ? '<span class="pill">Kedaluwarsa</span>' : '<span class="pill st-paid">Aktif</span>';
  return head + dataTable([{ h: 'Ruang data', f: r => `<b>${esc(r.name)}</b><div class="muted small">${esc(r.investor || '')}${r.email ? ' · ' + esc(r.email) : ''} · <span class="mono">${esc(r.prefix)}…</span></div>` }, { h: 'Isi', f: r => `${r.reports.length} laporan · ${r.files.length} dokumen` }, { h: 'Berlaku s.d.', f: r => r.expires ? fmtDate(r.expires) : '—' },
    { h: 'NDA', f: r => r.nda ? ((r.ndas || []).length ? esc(r.ndas[r.ndas.length - 1].name) : '<span class="muted">belum</span>') : '—' }, { h: 'Akses', cls: 'num', f: r => `${(r.views || []).length}${r.lastView ? `<div class="muted small">${fmtTime(r.lastView)}</div>` : ''}` }, { h: 'Status', f: st },
    { h: '', f: r => `<button class="btn sm" data-dr="${r.id}">Ubah</button> <button class="btn sm" data-dr-log="${r.id}">Log</button>${r.revoked ? '' : ` <button class="btn sm danger" data-dr-revoke="${r.id}">Cabut</button>`}` }], R, { empty: 'Belum ada ruang data.' }) +
    '<p class="muted small">Laporan dihitung ulang dari buku besar setiap kali dibuka, sesuai periode yang Anda tetapkan. Tautan hanya ditampilkan sekali saat dibuat; buat ruang data baru bila tautan hilang. Setiap pembukaan halaman, laporan, dan dokumen tercatat beserta alamat IP.</p>';
}
function openDataRoom(id) {
  const r = id ? _drCache.rooms.find(x => x.id === id) : { name: '', investor: '', email: '', note: '', expires: addDays(todayISO(), 30), from: todayISO().slice(0, 4) + '-01-01', to: todayISO(), asOf: '', reports: ['pl', 'bs', 'cf'], files: [], nda: true, download: false };
  const docs = DB.archiveDocs.flatMap(d => (d.attachments || []).filter(a => !a.data).map(a => ({ id: a.id, name: `${d.title} — ${a.name}`, folder: d.category || 'Dokumen' })));
  const have = new Set(r.files.map(f => f.id)), extra = r.files.filter(f => !docs.some(d => d.id === f.id)), all = [...docs, ...extra];
  const m = openModal({ title: id ? r.name : 'Ruang data baru', size: 'lg', body: `<form data-drf onsubmit="return false"><div class="grid g3">${field('Nama *', `<input class="input" name="name" value="${esc(r.name)}" placeholder="Due diligence Seri A">`)}${field('Investor / pihak', `<input class="input" name="investor" value="${esc(r.investor)}">`)}${field('Email', `<input class="input" name="email" value="${esc(r.email)}">`)}
    ${field('Periode laporan dari', `<input class="input" type="date" name="from" value="${r.from}">`)}${field('sampai', `<input class="input" type="date" name="to" value="${r.to}">`)}${field('Berlaku s.d.', `<input class="input" type="date" name="expires" value="${r.expires}">`)}</div>
    ${field('Catatan untuk investor', `<textarea class="input" name="note" rows="2">${esc(r.note || '')}</textarea>`)}
    <div class="grid g2"><label class="check"><input type="checkbox" name="nda" ${r.nda ? 'checked' : ''}> Wajib menyetujui kerahasiaan sebelum membuka</label><label class="check"><input type="checkbox" name="download" ${r.download ? 'checked' : ''}> Izinkan unduh dokumen (bukan hanya lihat)</label></div>
    <h4>Laporan</h4><div class="grid g3">${drReportList().map(k => `<label class="check"><input type="checkbox" name="r_${k}" ${r.reports.includes(k) ? 'checked' : ''}> ${esc(REPORT_META[k].title)}</label>`).join('')}</div>
    <h4>Dokumen (dari Arsip dokumen)</h4><div data-dr-files class="grid g2">${all.map(d => `<label class="check"><input type="checkbox" name="f_${d.id}" data-name="${esc(d.name)}" data-folder="${esc(d.folder)}" ${have.has(d.id) ? 'checked' : ''}> ${esc(d.name)} <span class="muted small">${esc(d.folder)}</span></label>`).join('') || '<span class="muted">Belum ada dokumen di Arsip dokumen.</span>'}</div>
    <button type="button" class="btn sm" data-dr-up>${icon('plus', 14)} Unggah dokumen</button></form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  const f = $('[data-drf]', m.el);
  $('[data-dr-up]', f).onclick = async () => { const file = await pickFile('*/*'); if (!file) return; try { const a = await uploadFile(file); $('[data-dr-files]', f).insertAdjacentHTML('beforeend', `<label class="check"><input type="checkbox" name="f_${a.id}" data-name="${esc(a.name)}" data-folder="Unggahan" checked> ${esc(a.name)} <span class="muted small">Unggahan</span></label>`); } catch (e) { toast(errMsg(e), 'err'); } };
  $('[data-ok]', m.el).onclick = async () => {
    if (!f.name.value.trim()) return toast('Isi nama', 'err');
    const body = { name: f.name.value.trim(), investor: f.investor.value.trim(), email: f.email.value.trim(), note: f.note.value, from: f.from.value, to: f.to.value, expires: f.expires.value, nda: f.nda.checked, download: f.download.checked,
      reports: drReportList().filter(k => f['r_' + k].checked), files: [...f.querySelectorAll('[data-dr-files] input:checked')].map(i => ({ id: i.name.slice(2), name: i.dataset.name, folder: i.dataset.folder })) };
    try {
      if (id) { await apiFetch('PUT', '/datarooms/' + id, body); m.close(); toast('Disimpan'); }
      else { const res = await apiFetch('POST', '/datarooms', body), url = (res.base || location.origin) + res.path; m.close();
        openModal({ title: 'Tautan ruang data', body: `<p>Kirim tautan ini kepada ${esc(body.investor || 'investor')}. Tautan hanya ditampilkan sekali.</p><input class="input mono" readonly value="${esc(url)}" onclick="this.select()"><p class="muted small">Gunakan saluran terpisah (mis. telepon) untuk mengonfirmasi penerima.</p>`, footer: '<button class="btn primary" data-close>Selesai</button>' }); }
      await drLoad(); refresh();
    } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function openDataRoomLog(id) {
  const r = _drCache.rooms.find(x => x.id === id), V = (r.views || []).slice().reverse();
  const lab = it => it === 'index' ? 'Membuka ruang data' : it.startsWith('report:') ? 'Laporan: ' + (REPORT_META[it.slice(7)]?.title || it.slice(7)) : it.startsWith('file:') ? 'Dokumen: ' + it.slice(5) : it.startsWith('nda:') ? 'Menyetujui kerahasiaan: ' + it.slice(4) : it;
  openModal({ title: 'Log akses · ' + r.name, size: 'lg', body: dataTable([{ h: 'Waktu', f: v => fmtTime(v.at) }, { h: 'Aktivitas', f: v => esc(lab(v.item)) }, { h: 'IP', f: v => `<span class="mono">${esc(v.ip || '')}</span>` }, { h: 'Perangkat', f: v => `<span class="muted small">${esc((v.ua || '').slice(0, 60))}</span>` }], V, { empty: 'Belum pernah dibuka.' }), footer: '<button class="btn" data-close>Tutup</button>' });
}

CLICK_EXT.push(
  ['[data-fact-new]', (x, e, { W }) => W(openFactor)],
  ['[data-fact-settle]', (x, e, { W }) => W(() => openFactorSettle(x.dataset.factSettle))],
  ['[data-scf-new]', (x, e, { W }) => W(openScf)],
  ['[data-scf-settle]', (x, e, { W }) => W(() => openScfSettle(x.dataset.scfSettle))],
  ['[data-pool-sweep]', (x, e, { W }) => W(() => openPoolSweep(x.dataset.poolSweep))],
  ['[data-pool-int]', (x, e, { W }) => W(async () => {
    const p = byId('cashPools', x.dataset.poolInt), per = addMonthsKeep(todayISO(), -1).slice(0, 7), j = poolInterestJournal(p, per);
    if (!j) return toast('Tidak ada bunga untuk periode ini', 'err'); if (!await closeGuard([j.date])) return;
    try { await commitBatch([{ coll: 'journals', data: j }], 'Bunga cash pool'); toast('Bunga dibukukan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); }
  })],
  ['[data-pool]', (x, e, { W }) => W(() => openPool(x.dataset.pool || null))],
  ['[data-dr-log]', (x, e, { A }) => A(() => openDataRoomLog(x.dataset.drLog))],
  ['[data-dr-revoke]', (x, e, { A }) => A(async () => { if (!confirm('Cabut akses ruang data ini? Tautan langsung tidak berlaku.')) return; try { await apiFetch('PUT', '/datarooms/' + x.dataset.drRevoke, { revoked: true }); await drLoad(); toast('Akses dicabut'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-dr]', (x, e, { A }) => A(() => openDataRoom(x.dataset.dr || null))],
);
