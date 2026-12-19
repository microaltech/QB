'use strict';
/* =========================================================
   Batch S (penagihan & proyek) — cicilan faktur, denda
   keterlambatan otomatis, anggaran proyek & pengakuan
   pendapatan berdasarkan persentase penyelesaian
   ========================================================= */
SYS_ACCOUNTS.push(
  ['a7300', '7-7300', 'Pendapatan Denda Keterlambatan', 'oi', 'late_fee'],
  ['a1170', '1-1170', 'Pendapatan Proyek Belum Ditagih', 'oca', 'poc_asset'],
  ['a2440', '2-2440', 'Tagihan Proyek Melebihi Progres', 'ocl', 'poc_liab'],
);

/* ---------- Cicilan faktur ---------- */
/* Tambah bulan dengan mempertahankan tanggal (31 Jan + 1 bln = 28/29 Feb) */
function addMonthsKeep(iso, n) {
  const [y, m, d] = iso.split('-').map(Number), t = new Date(Date.UTC(y, m - 1 + n, 1)), last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}
function installmentPlan(total, n, first, everyMonths = 1) {
  n = Math.max(2, Math.min(60, Math.round(n))); const per = Math.floor(total / n * 100) / 100, out = [];
  for (let i = 0; i < n; i++) out.push({ due: addMonthsKeep(first, i * everyMonths), amount: i === n - 1 ? round2(total - per * (n - 1)) : per });
  return out;
}
/* Status per cicilan: pembayaran dialokasikan berurutan (FIFO) */
function installmentStatus(inv, asOf = todayISO()) {
  let paid = paidOn('invoice', inv.id);
  return (inv.installments || []).map((x, i) => {
    const p = round2(Math.min(num(x.amount), Math.max(0, paid))); paid = round2(paid - p);
    const left = round2(num(x.amount) - p);
    return { i, due: x.due, amount: num(x.amount), paid: p, left, overdue: left > 0.004 && x.due < asOf };
  });
}
/* Jumlah lewat jatuh tempo per tanggal (cicilan, atau seluruh saldo bila bukan cicilan) */
function overdueAmount(inv, asOf = todayISO()) {
  if ((inv.installments || []).length) return round2(sum(installmentStatus(inv, asOf).filter(x => x.overdue), x => x.left));
  return inv.dueDate && inv.dueDate < asOf ? Math.max(0, invoiceBalance(inv)) : 0;
}
const firstOverdueDate = (inv, asOf = todayISO()) => (inv.installments || []).length ? (installmentStatus(inv, asOf).find(x => x.overdue) || {}).due : inv.dueDate;
formExt({
  types: ['invoice'],
  fields: (type, doc) => {
    const on = (doc.installments || []).length > 1, n = on ? doc.installments.length : 3;
    const first = on ? doc.installments[0].due : (doc.dueDate || addDays(todayISO(), 30));
    const every = on && doc.installments.length > 1 ? Math.max(1, Math.round(daysBetween(doc.installments[0].due, doc.installments[1].due) / 30)) : 1;
    return `<div class="span3 inst-box" data-inst><label class="check"><input type="checkbox" name="instOn" ${on ? 'checked' : ''}> Bayar dengan cicilan</label>
      <span class="inst-fields" ${on ? '' : 'hidden'}><label class="inline-field"><span>Jumlah cicilan</span><input class="input num" type="number" min="2" max="60" name="instN" value="${n}" style="width:80px"></label>
      <label class="inline-field"><span>Cicilan pertama</span><input class="input" type="date" name="instFirst" value="${first}"></label>
      <label class="inline-field"><span>Setiap</span><select class="input" name="instEvery">${[1, 2, 3, 6].map(m => `<option value="${m}" ${m === every ? 'selected' : ''}>${m} bulan</option>`).join('')}</select></label></span>
      <div class="muted small" data-inst-prev></div></div>`;
  },
  bind: ({ f }) => {
    const box = $('[data-inst]', f); if (!box) return;
    const prev = () => {
      const on = f.instOn.checked; $('.inst-fields', box).hidden = !on;
      if (!on) { $('[data-inst-prev]', box).textContent = ''; return; }
      const tot = num(($('[data-t=total]', f)?.textContent || '').replace(/[^\d,-]/g, '').replace(',', '.'));
      const plan = installmentPlan(tot, num(f.instN.value), f.instFirst.value || todayISO(), num(f.instEvery.value) || 1);
      $('[data-inst-prev]', box).textContent = plan.map((x, i) => `${i + 1}) ${fmtDate(x.due)} ${money(x.amount)}`).join(' · ');
    };
    box.addEventListener('input', prev); box.addEventListener('change', prev); f.addEventListener('input', () => setTimeout(prev, 0)); prev();
  },
  read: (type, f, out) => {
    if (!f.instOn) return true;
    if (!f.instOn.checked) { delete out.installments; return true; }
    const n = Math.round(num(f.instN.value)); if (!(n >= 2)) { toast('Jumlah cicilan minimal 2', 'err'); return false; }
    out.installments = installmentPlan(salesTotals(out).total, n, f.instFirst.value || out.dueDate || out.date, num(f.instEvery.value) || 1);
    out.dueDate = out.installments.at(-1).due;
    return true;
  },
});

/* ---------- Denda keterlambatan ---------- */
const lateCfg = () => ({ enabled: false, auto: false, mode: 'pct', rate: 2, flat: 50000, graceDays: 7, maxTimes: 6, minBalance: 0, ...(DB.company.lateFee || {}) });
const feeInvoicesOf = invId => DB.invoices.filter(d => d.lateFeeOf === invId);
/* Denda yang seharusnya sudah dikenakan per hari ini tetapi belum dibuat */
function pendingLateFees(asOf = todayISO()) {
  const c = lateCfg(); if (!c.enabled) return [];
  const out = [];
  for (const inv of DB.invoices) {
    if (inv.lateFeeOf || inv.noLateFee || getCustomer(inv.customerId)?.noLateFee) continue;
    const od = overdueAmount(inv, asOf), from = firstOverdueDate(inv, asOf);
    if (!(od > num(c.minBalance)) || !from) continue;
    const late = daysBetween(from, asOf) - num(c.graceDays); if (late <= 0) continue;
    const due = Math.min(num(c.maxTimes) || 99, Math.floor((late - 1) / 30) + 1), fees = feeInvoicesOf(inv.id), done = Math.max(0, ...fees.map(d => num(d.lateFeeSeq))); let nth = fees.length;
    const amount = c.mode === 'flat' ? round2(num(c.flat)) : Math.round(od * fx(inv) * num(c.rate) / 100);
    if (!(amount > 0)) continue;
    for (let k = done + 1; k <= due; k++) {
      let date = addDays(from, num(c.graceDays) + 1 + (k - 1) * 30);
      /* Sejak denda diaktifkan: periode sebelum tanggal aktif digabung menjadi satu denda pada tanggal aktif */
      if (c.since && date < c.since) { if (k < due && addDays(date, 30) <= c.since) continue; date = c.since; }
      out.push({ inv, seq: k, nth: ++nth, amount, overdue: od, date, days: late + num(c.graceDays) });
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}
function lateFeeOps(list, alloc = numberAllocator()) {
  const acct = sysAcct('late_fee')?.id, T = todayISO();
  return list.map(x => {
    const date = isClosedDate(x.date) ? T : x.date > T ? T : x.date, c = getCustomer(x.inv.customerId) || {};
    return { coll: 'invoices', data: { id: uid(), number: alloc('invoice'), date, dueDate: addDays(date, 7), customerId: x.inv.customerId, email: c.email || x.inv.email || '', billAddr: x.inv.billAddr || c.address || '', terms: 7,
      taxRate: 0, discountPct: 0, currency: HOME_CUR, fxRate: 1, lateFeeOf: x.inv.id, lateFeeSeq: x.seq, memo: `Denda keterlambatan ${x.inv.number}`, note: `Denda keterlambatan pembayaran faktur ${x.inv.number} (ke-${x.nth}) atas tunggakan ${money(x.overdue * fx(x.inv))}.`,
      lines: [{ itemId: '', desc: `Denda keterlambatan ${x.inv.number} (ke-${x.nth})`, qty: 1, rate: x.amount, taxable: false, incAcct: acct }], created: new Date().toISOString() } };
  });
}
let _lateBusy = false;
async function runLateFees({ silent = true } = {}) {
  if (_lateBusy || !DB || !can('write') || !lateCfg().enabled) return 0;
  const list = pendingLateFees(); if (!list.length) return 0;
  _lateBusy = true;
  try { await commitBatch(lateFeeOps(list), `Denda keterlambatan: ${list.length} faktur`); if (!silent) toast(`${list.length} faktur denda dibuat`); refresh(); return list.length; }
  catch (e) { if (!silent) toast(errMsg(e), 'err'); return 0; }
  finally { _lateBusy = false; }
}
function pageLateFees() {
  const c = lateCfg(), admin = can('admin'), list = pendingLateFees(), hist = DB.invoices.filter(d => d.lateFeeOf).sort((a, b) => b.date.localeCompare(a.date));
  const inst = DB.invoices.filter(d => (d.installments || []).length && invoiceBalance(d) > 0.004);
  return pageHead('Cicilan & Denda', '', 'Faktur dengan jadwal cicilan dan denda keterlambatan yang dibuat sebagai faktur terpisah (tanpa PPN) ke akun Pendapatan Denda Keterlambatan.') + tabs(SALES_TABS, '#/late-fees') +
    `<form class="card filters" data-late-cfg><label class="check"><input type="checkbox" name="enabled" ${c.enabled ? 'checked' : ''} ${admin ? '' : 'disabled'}> Kenakan denda keterlambatan</label>
      <label class="inline-field"><span>Cara</span><select class="input" name="mode" ${admin ? '' : 'disabled'}><option value="pct" ${c.mode === 'pct' ? 'selected' : ''}>% dari tunggakan per 30 hari</option><option value="flat" ${c.mode === 'flat' ? 'selected' : ''}>Nominal tetap per 30 hari</option></select></label>
      <label class="inline-field"><span>%</span><input class="input num" type="number" step="any" name="rate" style="width:70px" value="${c.rate}" ${admin ? '' : 'disabled'}></label>
      <label class="inline-field"><span>Rp</span><input class="input num" type="number" name="flat" style="width:110px" value="${c.flat}" ${admin ? '' : 'disabled'}></label>
      <label class="inline-field"><span>Masa tenggang (hari)</span><input class="input num" type="number" name="graceDays" style="width:70px" value="${c.graceDays}" ${admin ? '' : 'disabled'}></label>
      <label class="inline-field"><span>Maks. kali</span><input class="input num" type="number" name="maxTimes" style="width:70px" value="${c.maxTimes}" ${admin ? '' : 'disabled'}></label>
      <label class="check"><input type="checkbox" name="auto" ${c.auto ? 'checked' : ''} ${admin ? '' : 'disabled'}> Buat otomatis</label>${admin ? '<button class="btn sm" type="submit">Simpan</button>' : ''}</form>
    <p class="muted small">Denda pertama dikenakan setelah masa tenggang lewat, lalu setiap 30 hari berikutnya selama masih menunggak (sampai batas maksimum). Untuk faktur cicilan, dasar denda adalah cicilan yang lewat jatuh tempo. Cantumkan ketentuan denda di syarat & ketentuan faktur Anda; pelanggan bisa dikecualikan lewat kolom <i>Bebas denda</i> di data pelanggan.</p>
    <div class="card-head"><h3>Denda menunggu dibuat (${list.length})</h3>${list.length && can('write') ? `<button class="btn primary" data-late-run>Buat ${list.length} faktur denda</button>` : ''}</div>` +
    dataTable([
      { h: 'Faktur', f: x => `<a href="#" data-open="invoice" data-id="${x.inv.id}">${esc(x.inv.number)}</a>` }, { h: 'Pelanggan', f: x => esc(partyName('customer', x.inv.customerId)) },
      { h: 'Terlambat', cls: 'num', f: x => `${x.days} hari` }, { h: 'Tunggakan', cls: 'num', f: x => money(x.overdue * fx(x.inv)) }, { h: 'Ke-', cls: 'num', f: x => x.nth },
      { h: 'Tanggal denda', f: x => fmtDate(x.date) }, { h: 'Denda', cls: 'num', f: x => `<b>${money(x.amount)}</b>` },
    ], list, { empty: c.enabled ? 'Tidak ada denda yang perlu dibuat.' : 'Denda keterlambatan belum diaktifkan.' }) +
    `<h3 class="section-title">Faktur dengan cicilan (${inst.length})</h3>` +
    dataTable([
      { h: 'Faktur', f: d => `<a href="#" data-open="invoice" data-id="${d.id}">${esc(d.number)}</a>` }, { h: 'Pelanggan', f: d => esc(partyName('customer', d.customerId)) },
      { h: 'Jadwal', f: d => installmentStatus(d).map(x => `<span class="pill ${x.left <= 0.004 ? 'st-paid' : x.overdue ? 'st-overdue' : 'st-open'}" title="${esc(fmtDate(x.due) + ' · ' + money(x.amount))}">${x.i + 1}</span>`).join(' ') },
      { h: 'Berikutnya', f: d => { const n = installmentStatus(d).find(x => x.left > 0.004); return n ? `${fmtDate(n.due)} · ${money(n.left)}` : ''; } },
      { h: 'Lewat jatuh tempo', cls: 'num', f: d => { const v = overdueAmount(d); return v ? `<b class="neg">${money(v)}</b>` : ''; } }, { h: 'Saldo', cls: 'num', f: d => money(invoiceBalance(d)) },
    ], inst, { empty: 'Belum ada faktur cicilan. Centang "Bayar dengan cicilan" di formulir faktur.' }) +
    `<h3 class="section-title">Riwayat faktur denda</h3>` +
    dataTable([
      { h: 'Tanggal', f: d => fmtDate(d.date) }, { h: 'No.', f: d => `<a href="#" data-open="invoice" data-id="${d.id}">${esc(d.number)}</a>` }, { h: 'Atas faktur', f: d => esc(getTxn('invoice', d.lateFeeOf)?.number || '') },
      { h: 'Pelanggan', f: d => esc(partyName('customer', d.customerId)) }, { h: 'Jumlah', cls: 'num', f: d => money(salesTotals(d).total) }, { h: 'Status', f: d => statusPill(docStatus('invoice', d)) },
    ], hist.slice(0, 100), { empty: 'Belum ada.' });
}

/* ---------- Anggaran proyek & persentase penyelesaian ---------- */
const projects = () => DB.classes.filter(c => c.kind === 'project');
const pocJournals = projId => DB.journals.filter(j => j.pocProj === projId);
function projectStatus(p, asOf = todayISO()) {
  const pocIds = new Set(DB.journals.filter(j => j.pocProj).map(j => j.id));
  let cost = 0, billed = 0; const byAcct = {};
  for (const x of ledger()) {
    if (x.proj !== p.id || x.date > asOf) continue;
    const t = getAcct(x.acct)?.type;
    if (['cogs', 'expense', 'oe'].includes(t)) { const v = x.dr - x.cr; cost += v; byAcct[x.acct] = (byAcct[x.acct] || 0) + v; }
    if (['income', 'oi'].includes(t) && !(x.type === 'journal' && pocIds.has(x.id))) billed += x.cr - x.dr;
  }
  cost = round2(cost); billed = round2(billed);
  const contract = num(p.contractValue), est = num(p.estCost);
  const pct = p.pocMethod === 'manual' ? Math.min(1, Math.max(0, num(p.pctManual) / 100)) : est > 0 ? Math.min(1, cost / est) : 0;
  const earned = round2(contract * pct), asset = Math.max(0, round2(earned - billed)), liab = Math.max(0, round2(billed - earned));
  const A = sysAcct('poc_asset')?.id, L = sysAcct('poc_liab')?.id;
  let prevA = 0, prevL = 0;
  for (const j of pocJournals(p.id)) if (j.date <= asOf) for (const l of j.lines) { if (l.acct === A) prevA += num(l.debit) - num(l.credit); if (l.acct === L) prevL += num(l.credit) - num(l.debit); }
  return { cost, billed, contract, est, pct, earned, asset, liab, prevA: round2(prevA), prevL: round2(prevL), byAcct, gp: round2(contract - est), forecastGP: round2(contract - Math.max(est, cost)), overBudget: est > 0 && cost > est };
}
function pocOps(asOf, alloc = numberAllocator()) {
  const A = sysAcct('poc_asset')?.id, L = sysAcct('poc_liab')?.id, ops = [];
  if (isClosedDate(asOf)) return ops;
  for (const p of projects().filter(x => x.pocEnabled && num(x.contractValue) > 0)) {
    const s = projectStatus(p, asOf), dA = round2(s.asset - s.prevA), dL = round2(s.liab - s.prevL), dRev = round2(dA - dL);
    if (Math.abs(dA) < 0.01 && Math.abs(dL) < 0.01) continue;
    const rev = p.revAcct || sysAcct('income')?.id, lines = [], L1 = (acct, v, side, desc) => { if (Math.abs(v) < 0.005) return; const pos = v > 0; lines.push({ acct, debit: (side === 'd') === pos ? Math.abs(v) : 0, credit: (side === 'd') === pos ? 0 : Math.abs(v), desc, projectId: p.id, partyId: p.customerId || '' }); };
    L1(A, dA, 'd', 'Pendapatan proyek belum ditagih'); L1(L, dL, 'c', 'Tagihan melebihi progres'); L1(rev, dRev, 'c', `Pengakuan pendapatan ${Math.round(s.pct * 1000) / 10}% selesai`);
    ops.push({ coll: 'journals', data: { id: uid(), number: alloc('journal'), date: asOf, memo: `Pendapatan % penyelesaian ${p.name} per ${fmtDate(asOf)} (${Math.round(s.pct * 1000) / 10}%)`, pocProj: p.id, pocAsOf: asOf, projectId: p.id, lines, created: new Date().toISOString() } });
  }
  return ops;
}
function pageProjectBudgets(params) {
  const asOf = params.at || todayISO(), w = can('write'), list = projects().filter(p => p.active !== false || num(p.contractValue));
  const rows = list.map(p => ({ p, s: projectStatus(p, asOf) }));
  const pend = pocOps(asOf).length;
  return pageHead('Anggaran & Progres Proyek', '', 'Nilai kontrak, anggaran biaya, biaya aktual, persentase penyelesaian, dan pengakuan pendapatan (metode persentase penyelesaian / PSAK 72 atas kewajiban pelaksanaan sepanjang waktu).') + tabs(ACCT_TABS, '#/project-budgets') +
    `<div class="filters" data-filters><label class="inline-field"><span>Per tanggal</span><input class="input" type="date" name="at" value="${asOf}"></label><div class="grow"></div>
      ${pend && w ? `<button class="btn primary" data-poc-run="${asOf}">Catat pengakuan pendapatan (${pend} proyek)</button>` : ''}</div>` +
    dataTable([
      { h: 'Proyek', f: r => `<b>${esc(r.p.name)}</b>${r.p.customerId ? `<div class="muted small">${esc(partyName('customer', r.p.customerId))}</div>` : ''}` },
      { h: 'Nilai kontrak', cls: 'num', f: r => r.s.contract ? money(r.s.contract) : '' },
      { h: 'Anggaran biaya', cls: 'num', f: r => r.s.est ? money(r.s.est) : '' },
      { h: 'Biaya aktual', cls: 'num', f: r => `<span class="${r.s.overBudget ? 'neg' : ''}">${money(r.s.cost)}</span>` },
      { h: '% selesai', f: r => r.s.contract || r.s.est ? `<div class="hbar-track" style="width:90px;display:inline-block;vertical-align:middle"><div class="hbar-fill" style="width:${Math.round(r.s.pct * 100)}%;background:var(--pos)"></div></div> ${_nf.format(Math.round(r.s.pct * 1000) / 10)}%${r.p.pocMethod === 'manual' ? ' <span class="muted small">manual</span>' : ''}` : '' },
      { h: 'Pendapatan diakui', cls: 'num', f: r => r.s.contract ? money(r.s.earned) : '' },
      { h: 'Sudah ditagih', cls: 'num', f: r => money(r.s.billed) },
      { h: 'Belum ditagih / (lebih tagih)', cls: 'num', f: r => r.s.contract ? `<span class="${r.s.liab ? 'neg' : ''}">${money(r.s.asset - r.s.liab)}</span>` : '' },
      { h: 'Perkiraan laba', cls: 'num', f: r => r.s.contract ? `<span class="${r.s.forecastGP < 0 ? 'neg' : ''}">${money(r.s.forecastGP)}</span>` : '' },
      { h: '', cls: 'right', f: r => w ? `<button class="btn sm link" data-pb-edit="${r.p.id}">Atur</button>` : '' },
    ], rows, { empty: 'Belum ada proyek. Tambahkan di Akuntansi › Proyek & Lokasi.' }) +
    '<p class="muted small">Persentase penyelesaian = biaya aktual ÷ anggaran biaya (metode input/biaya), atau persentase yang diisi manual (survei progres fisik). Pendapatan diakui = % × nilai kontrak. Selisih dengan yang sudah ditagih dicatat ke <i>Pendapatan Proyek Belum Ditagih</i> (aset) atau <i>Tagihan Proyek Melebihi Progres</i> (kewajiban). Bila perkiraan biaya melebihi nilai kontrak, segera akui kerugian kontrak.</p>';
}
function openProjectBudget(id) {
  const p = DB.classes.find(c => c.id === id); if (!p) return;
  const s = projectStatus(p), lines = (p.budgetLines || []).length ? p.budgetLines : [{ acct: '', amount: '' }];
  const accts = DB.accounts.filter(a => ['cogs', 'expense', 'oe'].includes(a.type) && a.active !== false);
  const row = l => `<tr><td><select class="input" name="bAcct">${options(accts, l.acct || '', { label: acctLabel, blank: '— Akun biaya —' })}</select></td><td style="width:160px"><input class="input num" type="number" name="bAmt" value="${l.amount ?? ''}"></td><td class="num muted">${l.acct ? money(round2(s.byAcct[l.acct] || 0)) : ''}</td><td><button class="icon-btn" type="button" data-bl-del>${icon('trash', 16)}</button></td></tr>`;
  const m = openModal({ title: 'Anggaran & kontrak · ' + esc(p.name), size: 'lg', body: `<form data-pb class="grid g3">
      ${field('Pelanggan', `<select class="input" name="customerId">${options(DB.customers.filter(c => c.active !== false && !c.posDefault), p.customerId || '', { blank: '—' })}</select>`)}
      ${field('Nilai kontrak (tanpa PPN)', `<input class="input num" type="number" name="contractValue" value="${num(p.contractValue) || ''}">`)}
      ${field('Akun pendapatan proyek', `<select class="input" name="revAcct">${options(DB.accounts.filter(a => a.type === 'income' && a.active !== false), p.revAcct || sysAcct('income')?.id, { label: acctLabel })}</select>`)}
      ${field('Metode % selesai', `<select class="input" name="pocMethod"><option value="cost" ${p.pocMethod !== 'manual' ? 'selected' : ''}>Biaya aktual ÷ anggaran</option><option value="manual" ${p.pocMethod === 'manual' ? 'selected' : ''}>Diisi manual</option></select>`)}
      ${field('% selesai (manual)', `<input class="input num" type="number" min="0" max="100" step="any" name="pctManual" value="${p.pctManual ?? ''}">`)}
      <label class="check"><input type="checkbox" name="pocEnabled" ${p.pocEnabled ? 'checked' : ''}> Akui pendapatan berdasarkan % selesai</label>
      <div class="span3"><h4>Anggaran biaya per akun</h4><table class="table compact"><thead><tr><th>Akun</th><th class="num">Anggaran</th><th class="num">Aktual</th><th></th></tr></thead><tbody data-bl>${lines.map(row).join('')}</tbody>
      <tfoot><tr><td class="right"><b>Total anggaran</b></td><td class="num"><b data-bl-tot></b></td><td class="num"><b>${money(s.cost)}</b></td><td></td></tr></tfoot></table><button class="btn sm" type="button" data-bl-add>${icon('plus', 14)} Tambah akun</button></div></form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-pb-ok>Simpan</button>' });
  const f = $('[data-pb]', m.el), tb = $('[data-bl]', f);
  const tot = () => { $('[data-bl-tot]', f).textContent = money(sum($$('[name=bAmt]', tb), i => num(i.value))); };
  f.addEventListener('input', tot); tot();
  f.addEventListener('click', e => { if (e.target.closest('[data-bl-add]')) tb.insertAdjacentHTML('beforeend', row({})); const d = e.target.closest('[data-bl-del]'); if (d) { d.closest('tr').remove(); tot(); } });
  $('[data-pb-ok]', m.el).onclick = async () => {
    const bl = $$('tr', tb).map(tr => ({ acct: $('[name=bAcct]', tr).value, amount: round2(num($('[name=bAmt]', tr).value)) })).filter(l => l.acct && l.amount);
    const out = { ...p, customerId: f.customerId.value, contractValue: round2(num(f.contractValue.value)), revAcct: f.revAcct.value, pocMethod: f.pocMethod.value, pctManual: f.pctManual.value === '' ? '' : Math.min(100, Math.max(0, num(f.pctManual.value))), pocEnabled: f.pocEnabled.checked, budgetLines: bl, estCost: round2(sum(bl, l => l.amount)) };
    if (out.pocEnabled && !(out.contractValue > 0)) return toast('Isi nilai kontrak untuk pengakuan pendapatan', 'err');
    if (out.pocEnabled && out.pocMethod === 'cost' && !(out.estCost > 0)) return toast('Isi anggaran biaya untuk metode biaya', 'err');
    try { await putRecord('classes', out); m.close(); toast('Anggaran proyek disimpan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
async function runPOC(asOf) {
  const ops = pocOps(asOf); if (!ops.length) return toast('Tidak ada penyesuaian');
  if (!await closeGuard([asOf])) return;
  try { await commitBatch(ops, `Pengakuan pendapatan proyek ${ops.length} jurnal`); toast(`${ops.length} jurnal pengakuan pendapatan dicatat`); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
}

/* ---------- Pendaftaran ---------- */
SALES_TABS.splice(SALES_TABS.findIndex(t => t[0] === '#/collections') + 1, 0, ['#/late-fees', 'Cicilan &amp; denda']);
ACCT_TABS.splice(ACCT_TABS.findIndex(t => t[0] === '#/classes') + 1, 0, ['#/project-budgets', 'Anggaran proyek']);
CLICK_EXT.push(
  ['[data-late-run]', (x, e, { W }) => W(() => runLateFees({ silent: false }))],
  ['[data-pb-edit]', (x, e, { W }) => W(() => openProjectBudget(x.dataset.pbEdit))],
  ['[data-poc-run]', (x, e, { W }) => W(() => runPOC(x.dataset.pocRun))],
);
document.addEventListener('submit', async e => {
  const f = e.target.closest?.('[data-late-cfg]'); if (!f) return; e.preventDefault();
  const lf = { since: lateCfg().since || (f.enabled.checked ? todayISO() : ''), enabled: f.enabled.checked, auto: f.auto.checked, mode: f.mode.value, rate: Math.max(0, num(f.rate.value)), flat: Math.max(0, num(f.flat.value)), graceDays: Math.max(0, Math.round(num(f.graceDays.value))), maxTimes: Math.max(1, Math.round(num(f.maxTimes.value))) };
  try { await saveCompany({ ...DB.company, lateFee: { ...lateCfg(), ...lf } }); toast('Pengaturan denda disimpan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); }
});
/* Pelanggan bebas denda */
CONTACT_EXT.push({
  kinds: ['customer'],
  fields: c => `<label class="check"><input type="checkbox" name="noLateFee" ${c.noLateFee ? 'checked' : ''}> Bebas denda keterlambatan</label>`,
  read: (f, out) => { out.noLateFee = !!f.noLateFee?.checked; },
});
/* Dasbor: denda menunggu */
{ const prev = typeof extraTodos === 'function' ? extraTodos : () => [];
  extraTodos = function () {
    const items = prev();
    const c = lateCfg();
    if (c.enabled && !c.auto) { const n = pendingLateFees().length; if (n) items.push(`${icon('sales', 16)} <span><b>${n} denda keterlambatan</b> siap dibuat</span><a class="btn sm" href="#/late-fees">Lihat</a>`); }
    const over = projects().filter(p => num(p.estCost) > 0 && projectStatus(p).overBudget);
    if (over.length) items.push(`${icon('chart', 16)} <span><b>${over.length} proyek</b> melebihi anggaran biaya</span><a class="btn sm" href="#/project-budgets">Lihat</a>`);
    return items;
  };
}
REPORTS.push({ group: 'Proyek & penagihan', items: [
  ['proj_poc', 'Progres & Pendapatan Proyek', 'Nilai kontrak, anggaran, biaya aktual, % selesai, pendapatan diakui, dan posisi lebih/kurang tagih.'],
  ['proj_budget', 'Anggaran vs Aktual per Proyek', 'Biaya per akun dibandingkan anggaran proyek.'],
  ['installments', 'Jadwal Cicilan Piutang', 'Cicilan faktur per jatuh tempo: jumlah, terbayar, sisa, dan keterlambatan.'],
] });
Object.assign(REPORT_META, { proj_poc: { title: 'Progres & Pendapatan Proyek', desc: '' }, proj_budget: { title: 'Anggaran vs Aktual per Proyek', desc: '' }, installments: { title: 'Jadwal Cicilan Piutang', desc: '' } });
ASOF_REPORTS.push('proj_poc', 'proj_budget', 'installments');
Object.assign(REPORT_EXT, {
  proj_poc(r, { asOf }) {
    const rows = projects().map(p => ({ p, s: projectStatus(p, asOf) })).filter(x => x.s.contract || x.s.cost || x.s.billed);
    const cols = [{ h: 'Proyek', f: x => esc(x.p.name), csv: x => x.p.name }, ...[['contract', 'Nilai kontrak'], ['est', 'Anggaran'], ['cost', 'Biaya aktual']].map(([k, h]) => ({ h, cls: 'num', f: x => money(x.s[k], false), csv: x => x.s[k] })),
      { h: '% selesai', cls: 'num', f: x => _nf.format(Math.round(x.s.pct * 1000) / 10), csv: x => Math.round(x.s.pct * 1000) / 10 },
      ...[['earned', 'Pendapatan diakui'], ['billed', 'Ditagih']].map(([k, h]) => ({ h, cls: 'num', f: x => money(x.s[k], false), csv: x => x.s[k] })),
      { h: 'Kurang (lebih) tagih', cls: 'num', f: x => money(x.s.asset - x.s.liab, false), csv: x => round2(x.s.asset - x.s.liab) }, { h: 'Perkiraan laba', cls: 'num', f: x => money(x.s.forecastGP, false), csv: x => x.s.forecastGP }];
    r.html = gridTable(cols, rows); r.csv = gridCSV(cols, rows);
  },
  proj_budget(r, { asOf }) {
    const rows = [];
    for (const p of projects()) { const s = projectStatus(p, asOf), accts = new Set([...(p.budgetLines || []).map(l => l.acct), ...Object.keys(s.byAcct)]); for (const a of accts) { const b = num((p.budgetLines || []).find(l => l.acct === a)?.amount), act = round2(s.byAcct[a] || 0); if (b || act) rows.push({ p, a, b, act, v: round2(b - act) }); } }
    const cols = [{ h: 'Proyek', f: x => esc(x.p.name), csv: x => x.p.name }, { h: 'Akun', f: x => esc(acctName(x.a)), csv: x => acctName(x.a) }, { h: 'Anggaran', cls: 'num', f: x => money(x.b, false), csv: x => x.b }, { h: 'Aktual', cls: 'num', f: x => money(x.act, false), csv: x => x.act },
      { h: 'Sisa (lebih)', cls: 'num', f: x => `<span class="${x.v < 0 ? 'neg' : ''}">${money(x.v, false)}</span>`, csv: x => x.v }, { h: '% terpakai', cls: 'num', f: x => x.b ? _nf.format(Math.round(x.act / x.b * 100)) + '%' : '', csv: x => x.b ? Math.round(x.act / x.b * 100) : '' }];
    r.html = gridTable(cols, rows); r.csv = gridCSV(cols, rows);
  },
  installments(r, { asOf }) {
    const rows = [];
    for (const d of DB.invoices) if ((d.installments || []).length) for (const x of installmentStatus(d, asOf)) rows.push({ d, x });
    rows.sort((a, b) => a.x.due.localeCompare(b.x.due));
    const cols = [{ h: 'Jatuh tempo', f: y => fmtDate(y.x.due), csv: y => y.x.due }, { h: 'Faktur', f: y => esc(y.d.number), csv: y => y.d.number }, { h: 'Pelanggan', f: y => esc(partyName('customer', y.d.customerId)), csv: y => partyName('customer', y.d.customerId) },
      { h: 'Ke-', cls: 'num', f: y => y.x.i + 1, csv: y => y.x.i + 1 }, { h: 'Jumlah', cls: 'num', f: y => money(y.x.amount, false), csv: y => y.x.amount }, { h: 'Terbayar', cls: 'num', f: y => money(y.x.paid, false), csv: y => y.x.paid },
      { h: 'Sisa', cls: 'num', f: y => money(y.x.left, false), csv: y => y.x.left }, { h: 'Status', f: y => y.x.left <= 0.004 ? 'Lunas' : y.x.overdue ? `Terlambat ${daysBetween(y.x.due, asOf)} hari` : 'Belum jatuh tempo', csv: y => y.x.left <= 0.004 ? 'lunas' : y.x.overdue ? 'terlambat' : 'belum' }];
    r.html = gridTable(cols, rows, `<tr class="k-grand"><td colspan="4">Total</td><td class="num">${money(sum(rows, y => y.x.amount), false)}</td><td class="num">${money(sum(rows, y => y.x.paid), false)}</td><td class="num">${money(sum(rows, y => y.x.left), false)}</td><td></td></tr>`); r.csv = gridCSV(cols, rows);
  },
});
