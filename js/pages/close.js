'use strict';
/* =========================================================
   Batch Q — akuntansi & pajak:
   1) PPh Final UMKM 0,5% (PP 55/2022)
   2) Amortisasi biaya dibayar di muka & pendapatan diterima di muka
   3) Checklist tutup buku bulanan
   4) Nota retur PPN & pencocokan faktur pajak masukan dari Coretax
   ========================================================= */

/* ---------- 1) PPh Final UMKM ---------- */
const UMKM_RATE = 0.005, UMKM_OP_FREE = 500000000;
const UMKM_KINDS = { op: { label: 'Orang pribadi', years: 7 }, cv: { label: 'CV / firma / koperasi', years: 4 }, pt: { label: 'Perseroan terbatas (PT)', years: 3 } };
const umkmCfg = () => ({ enabled: false, kind: 'op', since: '', ...(DB.company.umkm || {}) });
/* Peredaran bruto bulanan = DPP penjualan (faktur + kuitansi − nota kredit), dalam Rupiah */
function umkmOmzet(period) {
  const s = period + '-01', e = monthEnd(s), inR = d => d.date >= s && d.date <= e;
  const base = d => salesTotals(d).dpp * fx(d);
  return round2(sum([...DB.invoices, ...DB.salesReceipts].filter(inR), base) - sum(DB.creditMemos.filter(inR), base));
}
const umkmPaid = period => round2(sum(DB.journals.filter(j => j.umkmPeriod === period), j => sum(j.lines, l => num(l.debit))));
function umkmYear(year) {
  const c = umkmCfg(), free = c.kind === 'op' ? UMKM_OP_FREE : 0;
  let cum = 0; const rows = [];
  for (let m = 1; m <= 12; m++) {
    const period = `${year}-${String(m).padStart(2, '0')}`;
    const omzet = umkmOmzet(period), prev = cum; cum = round2(cum + omzet);
    const taxable = Math.max(0, round2(Math.max(0, cum - free) - Math.max(0, prev - free)));
    rows.push({ period, omzet, cum, taxable, tax: Math.round(taxable * UMKM_RATE), paid: umkmPaid(period) });
  }
  return rows;
}
const umkmTax = period => (umkmYear(+period.slice(0, 4)).find(r => r.period === period) || {}).tax || 0;
function umkmExpiry() {
  const c = umkmCfg(); if (!c.since) return null;
  const last = +c.since + UMKM_KINDS[c.kind].years - 1;
  return { last, expired: +todayISO().slice(0, 4) > last, lastYear: +todayISO().slice(0, 4) === last };
}
function umkmView(params, head) {
  const c = umkmCfg(), year = +(params.y || todayISO().slice(0, 4)), rows = umkmYear(year), exp = umkmExpiry();
  const yearSel = `<select class="input" name="y">${[2, 1, 0].map(i => +todayISO().slice(0, 4) - i).map(y => `<option ${y === year ? 'selected' : ''}>${y}</option>`).join('')}</select>`;
  const admin = can('admin'), T = todayISO();
  return head + `<div class="card"><form class="filters" data-umkm-cfg>
      <label class="check"><input type="checkbox" name="enabled" ${c.enabled ? 'checked' : ''} ${admin ? '' : 'disabled'}> Memakai PPh Final UMKM 0,5% (PP 55/2022)</label>
      <label class="inline-field"><span>Wajib pajak</span><select class="input" name="kind" ${admin ? '' : 'disabled'}>${Object.entries(UMKM_KINDS).map(([k, v]) => `<option value="${k}" ${k === c.kind ? 'selected' : ''}>${v.label} (${v.years} th)</option>`).join('')}</select></label>
      <label class="inline-field"><span>Tahun mulai</span><input class="input" type="number" name="since" min="2018" max="2100" style="width:90px" value="${esc(c.since)}" ${admin ? '' : 'disabled'}></label>
      ${admin ? '<button class="btn" type="submit">Simpan</button>' : ''}</form>
      <p class="muted small">Tarif 0,5% dari peredaran bruto (omzet) bulanan, disetor paling lambat tanggal 15 bulan berikutnya. ${c.kind === 'op' ? 'Wajib pajak orang pribadi tidak dikenai pajak atas omzet kumulatif sampai Rp 500 juta per tahun.' : 'Badan tidak mendapat batas omzet bebas pajak.'} Fasilitas berlaku selama peredaran bruto setahun ≤ Rp 4,8 miliar. Omzet dihitung dari DPP faktur & kuitansi penjualan dikurangi nota kredit.</p>
      ${exp ? `<div class="alert ${exp.expired ? 'warn' : 'info'}">${exp.expired ? `Jangka waktu PPh Final UMKM berakhir pada tahun pajak ${exp.last}. Mulai tahun berikutnya berlaku tarif umum (PPh 25/29).` : exp.lastYear ? `Tahun ${exp.last} adalah tahun terakhir fasilitas PPh Final UMKM.` : `Fasilitas berlaku s/d tahun pajak ${exp.last}.`}</div>` : ''}
      ${rows.at(-1).cum > 4800000000 ? '<div class="alert warn">Omzet tahun ini melebihi Rp 4,8 miliar — tahun berikutnya tidak lagi memenuhi syarat PPh Final UMKM.</div>' : ''}</div>
    <div class="filters" data-filters>${yearSel}<input type="hidden" name="view" value="umkm"></div>` +
    dataTable([
      { h: 'Masa', f: r => periodName(r.period) },
      { h: 'Omzet', cls: 'num', f: r => money(r.omzet) },
      { h: 'Omzet kumulatif', cls: 'num', f: r => money(r.cum) },
      { h: 'Omzet kena pajak', cls: 'num', f: r => money(r.taxable) },
      { h: 'PPh final 0,5%', cls: 'num', f: r => money(r.tax) },
      { h: 'Disetor', cls: 'num', f: r => r.paid ? money(r.paid) : '' },
      { h: 'Tenggat', f: r => fmtDate(taxShift(dayOfNext(r.period, 15))) },
      { h: '', cls: 'right', f: r => r.tax > 0 && r.paid < r.tax - 0.5 && monthEnd(r.period + '-01') < T && can('write') ? `<button class="btn sm" data-umkm-pay="${r.period}">Catat setoran</button>` : r.tax > 0 && r.paid >= r.tax - 0.5 ? '<span class="pill st-paid">Lunas</span>' : '' },
    ], rows, { foot: `<tr><td><b>Total ${year}</b></td><td class="num"><b>${money(sum(rows, r => r.omzet))}</b></td><td></td><td class="num"><b>${money(sum(rows, r => r.taxable))}</b></td><td class="num"><b>${money(sum(rows, r => r.tax))}</b></td><td class="num"><b>${money(sum(rows, r => r.paid))}</b></td><td colspan="2"></td></tr>` });
}
function umkmExpenseAcct() {
  return DB.accounts.find(a => a.umkmTax) || DB.accounts.find(a => /pph final/i.test(a.name) && ['expense', 'oe'].includes(a.type));
}
async function payUmkm(period) {
  const row = umkmYear(+period.slice(0, 4)).find(r => r.period === period); if (!row) return;
  const due = round2(row.tax - row.paid), banks = DB.accounts.filter(a => a.type === 'bank' && a.active !== false);
  const m = openModal({ title: `Setoran PPh Final UMKM ${periodName(period)}`, body: `<form data-up class="grid g3">
      ${field('Tanggal setor', `<input class="input" type="date" name="date" value="${todayISO()}">`)}
      ${field('Dari akun', `<select class="input" name="acct">${options(banks, banks[0]?.id, { label: acctLabel })}</select>`)}
      ${field('Jumlah', `<input class="input" type="number" name="amount" value="${due}">`)}
      ${field('NTPN / kode billing', `<input class="input" name="ref">`)}</form>
      <p class="muted small">Dicatat sebagai jurnal: debit <b>Beban PPh Final</b> (dibuat otomatis bila belum ada), kredit akun kas/bank.</p>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-up-save>Catat</button>' });
  $('[data-up-save]', m.el).onclick = async () => {
    const f = $('[data-up]', m.el), amt = round2(num(f.amount.value));
    if (!(amt > 0) || !f.acct.value) return toast('Isi jumlah dan akun', 'err');
    if (!await closeGuard([f.date.value])) return;
    const ops = []; let ex = umkmExpenseAcct();
    if (!ex) { ex = { id: uid(), name: 'Beban PPh Final UMKM', type: 'oe', code: '', active: true, umkmTax: true }; ops.push({ coll: 'accounts', data: ex }); }
    const alloc = numberAllocator();
    ops.push({ coll: 'journals', data: { id: uid(), number: alloc('journal'), date: f.date.value, memo: `Setor PPh Final UMKM ${periodName(period)}${f.ref.value ? ' · ' + f.ref.value.trim() : ''}`, umkmPeriod: period,
      lines: [{ acct: ex.id, debit: amt, credit: 0, desc: 'PPh Final 0,5% ' + period, partyId: '' }, { acct: f.acct.value, debit: 0, credit: amt, desc: 'Setor PPh Final UMKM', partyId: '' }], created: new Date().toISOString() } });
    const done = { ...(DB.company.taxDone || {}), [`pph_umkm:setor:${period}`]: { at: f.date.value, by: API.user?.name || '', ref: f.ref.value.trim() } };
    try { await commitBatch(ops, 'Setor PPh Final UMKM'); await saveCompany({ ...DB.company, taxDone: done }); m.close(); toast('Setoran dicatat'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}

/* ---------- 2) Amortisasi dibayar/diterima di muka ---------- */
const AMORT_KIND = { prepaid: { label: 'Biaya dibayar di muka', bal: ['oca', 'oa'], pl: ['expense', 'cogs', 'oe'] }, deferred: { label: 'Pendapatan diterima di muka', bal: ['ocl', 'ltl'], pl: ['income', 'oi'] } };
function amortSchedule(a) {
  const n = Math.max(1, Math.round(num(a.months))), total = round2(num(a.amount)), per = Math.floor(total / n * 100) / 100, out = [];
  for (let i = 0; i < n; i++) out.push({ month: addMonths(a.start + '-01', i).slice(0, 7), amount: i === n - 1 ? round2(total - per * (n - 1)) : per });
  return out;
}
const amortPostedMap = id => { const m = new Map(); for (const j of DB.journals) if (j.amortMonth) for (const l of j.lines) if (l.amortId === id && num(l.debit) > 0) m.set(j.amortMonth, round2((m.get(j.amortMonth) || 0) + num(l.debit))); return m; };
function amortStatus(a) {
  const sch = amortSchedule(a), posted = amortPostedMap(a.id), done = round2(sum([...posted.values()], v => v));
  return { sch, posted, done, left: round2(num(a.amount) - done), next: sch.find(s => !posted.has(s.month)) };
}
function amortOps(upto, alloc = numberAllocator()) {
  const byMonth = new Map();
  for (const a of DB.amortizations) {
    if (a.active === false) continue;
    const st = amortStatus(a);
    for (const s of st.sch) if (s.month <= upto && !st.posted.has(s.month)) { if (!byMonth.has(s.month)) byMonth.set(s.month, []); byMonth.get(s.month).push({ a, amt: s.amount }); }
  }
  const ops = [];
  for (const month of [...byMonth.keys()].sort()) {
    const date = monthEnd(month + '-01'); if (isClosedDate(date)) continue;
    const lines = [];
    for (const { a, amt } of byMonth.get(month)) {
      const [dr, cr] = a.kind === 'deferred' ? [a.balAcct, a.plAcct] : [a.plAcct, a.balAcct];
      lines.push({ acct: dr, debit: amt, credit: 0, desc: (a.kind === 'deferred' ? 'Pengakuan pendapatan ' : 'Amortisasi ') + a.name, amortId: a.id, partyId: a.partyId || '' });
      lines.push({ acct: cr, debit: 0, credit: amt, desc: (a.kind === 'deferred' ? 'Pengakuan pendapatan ' : 'Amortisasi ') + a.name, amortId: a.id, partyId: a.partyId || '' });
    }
    ops.push({ coll: 'journals', data: { id: uid(), number: alloc('journal'), date, memo: `Amortisasi dibayar/diterima di muka ${periodName(month)}`, amortMonth: month, lines, created: new Date().toISOString() } });
  }
  return ops;
}
function pageAmortization() {
  const w = can('write'), cur = todayISO().slice(0, 7), pend = amortOps(cur);
  const rows = DB.amortizations.map(a => ({ a, st: amortStatus(a) })).sort((x, y) => String(y.a.start).localeCompare(String(x.a.start)));
  return pageHead('Amortisasi', w ? `<button class="btn primary" data-amort-new>${icon('plus', 16)} Jadwal baru</button>` : '', 'Biaya dibayar di muka (sewa, asuransi, langganan) dibebankan per bulan; pendapatan diterima di muka (kontrak jasa, uang muka) diakui per bulan.') + tabs(ACCT_TABS, '#/amortization') +
    `${pend.length ? `<div class="alert info">${icon('repeat', 16)} Amortisasi <b>${pend.length} bulan</b> belum dijurnal (s/d ${periodName(cur)}). ${w ? '<button class="btn sm primary" data-amort-run>Catat sekarang</button>' : ''}</div>` : ''}
    <p class="muted small">Catat dulu pembayaran/penerimaannya ke akun neraca (mis. tagihan sewa setahun ke akun <i>Sewa Dibayar di Muka</i>, atau faktur uang muka ke <i>Pendapatan Diterima di Muka</i>), lalu buat jadwal di sini. Jurnal dibuat pada akhir setiap bulan.</p>` +
    dataTable([
      { h: 'Nama', f: x => `<b>${esc(x.a.name)}</b><div class="muted small">${AMORT_KIND[x.a.kind].label}${x.a.partyId ? ' · ' + esc(partyName(null, x.a.partyId)) : ''}</div>` },
      { h: 'Akun', f: x => `<span class="small">${esc(acctName(x.a.balAcct))} → ${esc(acctName(x.a.plAcct))}</span>` },
      { h: 'Mulai', f: x => periodName(x.a.start) },
      { h: 'Bulan', cls: 'num', f: x => `${x.st.posted.size}/${x.st.sch.length}` },
      { h: 'Nilai', cls: 'num', f: x => money(x.a.amount) },
      { h: 'Sudah diakui', cls: 'num', f: x => money(x.st.done) },
      { h: 'Sisa', cls: 'num', f: x => money(x.st.left) },
      { h: 'Berikutnya', f: x => x.st.next ? `${periodName(x.st.next.month)} · ${money(x.st.next.amount)}` : '<span class="pill st-paid">Selesai</span>' },
      { h: '', cls: 'right nowrap', f: x => w ? `<button class="btn sm link" data-amort-edit="${x.a.id}">Ubah</button>` : '' },
    ], rows, { empty: 'Belum ada jadwal amortisasi.' });
}
function openAmortForm(id) {
  const src = DB.amortizations.find(a => a.id === id);
  const a = src ? { ...src } : { kind: 'prepaid', name: '', amount: 0, months: 12, start: todayISO().slice(0, 7), balAcct: '', plAcct: '', partyId: '', active: true };
  const st = src ? amortStatus(src) : null, locked = st && st.posted.size > 0;
  const acctOpts = (types, sel) => options(DB.accounts.filter(x => types.includes(x.type) && x.active !== false), sel, { label: acctLabel, blank: '— Pilih akun —' });
  const m = openModal({ title: src ? 'Ubah jadwal amortisasi' : 'Jadwal amortisasi baru', size: 'lg', body: `<form data-am class="grid g2">
      ${field('Jenis', `<select class="input" name="kind" ${locked ? 'disabled' : ''}>${Object.entries(AMORT_KIND).map(([k, v]) => `<option value="${k}" ${k === a.kind ? 'selected' : ''}>${v.label}</option>`).join('')}</select>`)}
      ${field('Nama *', `<input class="input" name="name" value="${esc(a.name)}" placeholder="mis. Sewa ruko 2027">`)}
      ${field('Akun neraca (di muka)', `<select class="input" name="balAcct" ${locked ? 'disabled' : ''}>${acctOpts(AMORT_KIND[a.kind].bal, a.balAcct)}</select>`)}
      ${field('Akun beban / pendapatan', `<select class="input" name="plAcct" ${locked ? 'disabled' : ''}>${acctOpts(AMORT_KIND[a.kind].pl, a.plAcct)}</select>`)}
      ${field('Nilai total', `<input class="input" type="number" name="amount" value="${a.amount}" ${locked ? 'disabled' : ''}>`)}
      ${field('Jumlah bulan', `<input class="input" type="number" min="1" max="360" name="months" value="${a.months}" ${locked ? 'disabled' : ''}>`)}
      ${field('Bulan mulai', `<input class="input" type="month" name="start" value="${a.start}" ${locked ? 'disabled' : ''}>`)}
      ${field('Pelanggan / pemasok (opsional)', `<select class="input" name="partyId"><option value="">—</option>${[...DB.vendors, ...DB.customers].map(p => `<option value="${p.id}" ${p.id === a.partyId ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>`)}
      <label class="check"><input type="checkbox" name="active" ${a.active !== false ? 'checked' : ''}> Aktif</label></form>
      <div data-am-prev class="muted small"></div>${locked ? '<p class="muted small">Sebagian bulan sudah dijurnal — nilai, akun, dan jadwal dikunci. Nonaktifkan untuk menghentikan sisa jadwal.</p>' : ''}`,
    footer: `${src && !locked ? '<button class="btn danger" data-am-del>Hapus</button>' : ''}<span class="grow"></span><button class="btn" data-close>Batal</button><button class="btn primary" data-am-save>Simpan</button>` });
  const f = $('[data-am]', m.el);
  const prev = () => { const n = Math.max(1, Math.round(num(f.months.value))); $('[data-am-prev]', m.el).textContent = num(f.amount.value) > 0 ? `${money(num(f.amount.value) / n)} per bulan selama ${n} bulan, ${periodName(f.start.value || todayISO().slice(0, 7))} – ${periodName(addMonths((f.start.value || todayISO().slice(0, 7)) + '-01', n - 1).slice(0, 7))}` : ''; };
  f.oninput = prev; prev();
  f.kind.onchange = () => { const k = AMORT_KIND[f.kind.value]; f.balAcct.innerHTML = acctOpts(k.bal, ''); f.plAcct.innerHTML = acctOpts(k.pl, ''); };
  $('[data-am-save]', m.el).onclick = async () => {
    const out = locked ? { ...src, name: f.name.value.trim(), partyId: f.partyId.value, active: f.active.checked }
      : { ...a, id: a.id || uid(), kind: f.kind.value, name: f.name.value.trim(), balAcct: f.balAcct.value, plAcct: f.plAcct.value, amount: round2(num(f.amount.value)), months: Math.round(num(f.months.value)), start: f.start.value, partyId: f.partyId.value, active: f.active.checked };
    if (!out.name || !out.balAcct || !out.plAcct || !(out.amount > 0) || !(out.months >= 1) || !/^\d{4}-\d{2}$/.test(out.start)) return toast('Lengkapi nama, akun, nilai, jumlah bulan, dan bulan mulai', 'err');
    try { await putRecord('amortizations', out); m.close(); toast('Jadwal disimpan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
  const del = $('[data-am-del]', m.el);
  if (del) del.onclick = async () => { try { await commitBatch([{ coll: 'amortizations', id: src.id, delete: true }], 'Menghapus jadwal amortisasi'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
}
async function runAmortization() {
  const ops = amortOps(todayISO().slice(0, 7));
  if (!ops.length) return toast('Tidak ada amortisasi yang perlu dijurnal');
  try { await commitBatch(ops, `Amortisasi ${ops.length} bulan`); toast(`${ops.length} jurnal amortisasi dicatat`); } catch (e) { toast(errMsg(e), 'err'); }
  refresh();
}

/* ---------- 3) Checklist tutup buku ---------- */
const CLOSE_DEFAULT_TASKS = [
  { id: 't-kas', title: 'Hitung fisik kas kecil & cocokkan dengan saldo buku' },
  { id: 't-akrual', title: 'Catat akrual beban (listrik, gaji, bunga) yang belum ditagih' },
  { id: 't-lr', title: 'Tinjau Laba Rugi vs anggaran & bulan lalu' },
  { id: 't-kirim', title: 'Kirim laporan bulanan ke pemilik' },
];
const closeTasks = () => Array.isArray(DB.company.closeTasks) ? DB.company.closeTasks : CLOSE_DEFAULT_TASKS;
const closeState = m => (DB.company.closeState || {})[m] || { done: {} };
/* Pemeriksaan otomatis: { key, title, ok (true/false/null = tidak relevan), detail, href } */
function closeChecks(month) {
  const s = month + '-01', me = monthEnd(s), out = [];
  const push = (key, title, ok, detail, href) => out.push({ key, title, ok, detail, href });
  for (const a of DB.accounts.filter(x => ['bank', 'cc'].includes(x.type) && x.active !== false)) {
    if (!ledger().some(p => p.acct === a.id && p.date <= me)) continue;
    const lr = lastReconciliation(a.id);
    push('rec:' + a.id, `Rekonsiliasi ${a.name}`, !!lr && lr.statementDate >= me, lr ? `Terakhir s/d ${fmtDate(lr.statementDate)}` : 'Belum pernah direkonsiliasi', `#/reconcile?acct=${a.id}`);
  }
  const rev = DB.bankLines.filter(l => l.status === 'review' && l.date <= me);
  push('banklines', 'Mutasi bank sudah dikategorikan', rev.length ? false : DB.bankLines.length ? true : null, rev.length ? `${rev.length} mutasi s/d ${fmtDate(me)} masih "Untuk ditinjau"` : '', '#/banking');
  if (DB.assets.length) { const n = depreciationOps(month).length; push('dep', 'Penyusutan aset tetap dijurnal', n === 0, n ? `${n} bulan belum dijurnal` : '', '#/assets'); }
  if (DB.amortizations.length) { const n = amortOps(month).length; push('amort', 'Amortisasi dibayar/diterima di muka dijurnal', n === 0, n ? `${n} bulan belum dijurnal` : '', '#/amortization'); }
  if ((DB.company.currencies || []).length && typeof fxExposure === 'function') {
    const rates = Object.fromEntries(DB.company.currencies.map(c => [c.code, num(c.rate)]));
    const open = fxExposure(me, rates).length;
    if (open) push('fx', 'Revaluasi kurs akhir bulan', DB.journals.some(j => j.fxReval === me), `${open} dokumen valas terbuka per ${fmtDate(me)}`, `#/fx-reval?at=${me}`);
  }
  if (DB.employees.some(e => e.active !== false)) push('payroll', 'Penggajian diproses', DB.payruns.some(r => r.period === month), '', '#/payroll');
  const rec = typeof recurringDueReminders === 'function' ? recurringDueReminders().filter(r => r.nextDate <= me) : [];
  if (DB.recurring.length) push('recurring', 'Transaksi berulang dibuat', rec.length === 0, rec.length ? rec.map(r => r.name).join(', ') : '', '#/recurring');
  const appr = typeof pendingBillApprovals === 'function' ? pendingBillApprovals().filter(b => b.date <= me) : [];
  if (appr.length) push('approvals', 'Tagihan menunggu persetujuan', false, `${appr.length} tagihan`, '#/approvals');
  const unb = DB.timeEntries.filter(t => t.billable !== false && !t.invoiceId && t.date <= me);
  if (unb.length) push('time', 'Jam kerja ditagihkan', false, `${_nf.format(sum(unb, t => num(t.hours)))} jam belum ditagihkan`, '#/time');
  if (num(DB.company.taxRate) > 0) {
    const noFp = DB.invoices.filter(i => i.date >= s && i.date <= me && salesTotals(i).tax > 0 && !i.fpNumber);
    push('nsfp', 'Faktur kena PPN memiliki NSFP', noFp.length === 0, noFp.length ? `${noFp.length} faktur belum bernomor faktur pajak` : '', '#/tax?view=fp');
  }
  const neg = DB.items.filter(i => i.type === 'inventory' && i.active !== false && qtyOnHand(i) < 0);
  if (neg.length) push('stock', 'Tidak ada stok minus', false, neg.slice(0, 3).map(i => i.name).join(', ') + (neg.length > 3 ? ', …' : ''), '#/stock');
  if (typeof detectAnomalies === 'function') { const an = detectAnomalies({ today: me < todayISO() ? me : todayISO(), days: 31 }); push('anomalies', 'Anomali ditinjau', an.length === 0, an.length ? `${an.length} temuan` : '', '#/anomalies'); }
  if (typeof taxDeadlines === 'function') {
    const t = taxDeadlines(addMonths(s, 1), monthEnd(addMonths(s, 1))).filter(x => x.period === month && x.action === 'setor' && (x.amount || 0) > 0);
    if (t.length) push('tax', 'Pajak masa ini disetor', t.every(x => taxStatus(x).key === 'paid'), t.map(x => `${x.label} ${money(x.amount)}`).join('; '), '#/tax-calendar');
  }
  return out;
}
function closeProgress(month) {
  const st = closeState(month), auto = closeChecks(month).filter(c => c.ok !== null), man = closeTasks();
  const ok = auto.filter(c => c.ok || st.done[c.key]).length + man.filter(t => st.done[t.id]).length;
  return { ok, total: auto.length + man.length, auto, man, st };
}
function pageClose(params) {
  const def = addMonths(todayISO().slice(0, 8) + '01', -1).slice(0, 7);
  const month = /^\d{4}-\d{2}$/.test(params.m || '') ? params.m : def, me = monthEnd(month + '-01');
  const p = closeProgress(month), w = can('write'), admin = can('admin'), closed = isClosedDate(me);
  const months = []; for (let i = 0; i < 12; i++) months.push(addMonths(todayISO().slice(0, 8) + '01', -i).slice(0, 7));
  const item = (key, title, auto, detail, href) => {
    const d = p.st.done[key], ok = auto === true || !!d;
    return `<li class="close-item ${ok ? 'ok' : ''}"><span class="ci-mark">${ok ? '✓' : auto === false ? '!' : '○'}</span>
      <span class="grow"><b>${esc(title)}</b>${detail ? `<div class="muted small">${esc(detail)}</div>` : ''}${d ? `<div class="muted small">Ditandai ${esc(d.by || '')} · ${fmtDate(d.at)}${d.note ? ' — ' + esc(d.note) : ''}</div>` : ''}</span>
      ${href && !ok ? `<a class="btn sm" href="${href}">Buka</a>` : ''}
      ${w && !closed ? (d ? `<button class="btn sm link" data-close-undo="${esc(key)}" data-m="${month}">Batalkan</button>` : auto !== true ? `<button class="btn sm" data-close-tick="${esc(key)}" data-m="${month}">${auto === false ? 'Tandai beres' : 'Selesai'}</button>` : '') : ''}</li>`;
  };
  const pct = p.total ? Math.round(p.ok / p.total * 100) : 100;
  return pageHead('Tutup Buku Bulanan', admin && !closed ? `<button class="btn primary" data-close-lock="${month}">${icon('lock', 16)} Kunci ${esc(periodName(month))}</button>` : '', 'Daftar periksa akhir bulan: pemeriksaan otomatis dari data dan tugas manual. Setelah semua beres, kunci periode agar laporan tidak berubah.') + tabs(ACCT_TABS, '#/close') +
    `<div class="filters" data-filters><label class="inline-field"><span>Bulan</span><select class="input" name="m">${months.map(x => `<option value="${x}" ${x === month ? 'selected' : ''}>${periodName(x)}</option>`).join('')}</select></label>
      <div class="grow"></div>${closed ? `<span class="pill st-paid">${icon('lock', 14)} Terkunci s/d ${fmtDate(closeDate())}</span>` : ''}</div>
    <div class="card"><div class="card-head"><h3>Kemajuan ${esc(periodName(month))}</h3><b>${p.ok}/${p.total}</b></div><div class="hbar-track"><div class="hbar-fill" style="width:${pct}%;background:var(--pos)"></div></div></div>
    <div class="card"><h3>Pemeriksaan otomatis</h3><ul class="close-list">${p.auto.map(c => item(c.key, c.title, c.ok, c.detail, c.href)).join('') || '<li class="muted">Tidak ada pemeriksaan yang relevan.</li>'}</ul></div>
    <div class="card"><div class="card-head"><h3>Tugas manual</h3>${admin ? '<button class="btn sm link" data-close-tasks>Atur tugas</button>' : ''}</div><ul class="close-list">${p.man.map(t => item(t.id, t.title, null, t.owner ? 'Penanggung jawab: ' + t.owner : '', '')).join('')}</ul></div>`;
}
async function setCloseTick(month, key, undo) {
  let note = '';
  if (!undo) { const c = closeChecks(month).find(x => x.key === key); if (c && c.ok === false) { note = await promptDialog('Catatan (mengapa dianggap beres)', ''); if (note === null) return; } }
  const all = { ...(DB.company.closeState || {}) }, st = { done: {}, ...(all[month] || {}) }; st.done = { ...st.done };
  if (undo) delete st.done[key]; else st.done[key] = { at: todayISO(), by: API.user?.name || '', note: String(note || '').slice(0, 200) };
  all[month] = st;
  try { await saveCompany({ ...DB.company, closeState: all }); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
}
async function lockMonth(month) {
  const p = closeProgress(month), me = monthEnd(month + '-01'), open = p.total - p.ok;
  if (!await confirmDialog(`${open ? `<b class="neg">${open} butir belum selesai.</b> ` : 'Semua butir selesai. '}Kunci transaksi s/d <b>${fmtDate(me)}</b>? Pengguna non-admin tidak dapat lagi mengubah transaksi pada periode ini.`, { okText: 'Kunci periode', danger: !!open })) return;
  const all = { ...(DB.company.closeState || {}) }; all[month] = { done: {}, ...(all[month] || {}), closedAt: todayISO(), closedBy: API.user?.name || '' };
  try { await saveCompany({ ...DB.company, closeDate: closeDate() > me ? closeDate() : me, closeState: all }); toast('Periode dikunci'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
}
function openCloseTasks() {
  const list = closeTasks().map(t => ({ ...t }));
  const m = openModal({ title: 'Tugas manual tutup buku', body: '<ul class="dash-cfg" data-ct></ul><button class="btn sm" data-ct-add>+ Tambah tugas</button>', footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ct-save>Simpan</button>' });
  const ul = $('[data-ct]', m.el);
  const draw = () => { ul.innerHTML = list.map((t, i) => `<li data-i="${i}"><input class="input" name="title" value="${esc(t.title)}" style="flex:2"><input class="input" name="owner" value="${esc(t.owner || '')}" placeholder="Penanggung jawab" style="flex:1"><button class="btn sm link danger-text" data-ct-del>Hapus</button></li>`).join(''); };
  ul.oninput = e => { const li = e.target.closest('li'); list[+li.dataset.i][e.target.name] = e.target.value; };
  ul.onclick = e => { if (e.target.closest('[data-ct-del]')) { list.splice(+e.target.closest('li').dataset.i, 1); draw(); } };
  $('[data-ct-add]', m.el).onclick = () => { list.push({ id: uid(), title: '', owner: '' }); draw(); };
  $('[data-ct-save]', m.el).onclick = async () => {
    const clean = list.filter(t => t.title.trim()).map(t => ({ id: t.id, title: t.title.trim().slice(0, 120), owner: String(t.owner || '').trim().slice(0, 60) }));
    try { await saveCompany({ ...DB.company, closeTasks: clean }); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
  draw();
}
/* Butir "Perlu tindakan" di dasbor */
function extraTodos() {
  const items = [];
  const n = DB.amortizations.length ? amortOps(todayISO().slice(0, 7)).length : 0;
  if (n) items.push(`${icon('book', 16)} <span>Amortisasi dibayar/diterima di muka <b>${n} bulan</b> belum dijurnal</span><button class="btn sm" data-amort-run>Catat</button>`);
  const lm = addMonths(todayISO().slice(0, 8) + '01', -1).slice(0, 7);
  if (+todayISO().slice(8) >= 5 && !isClosedDate(monthEnd(lm + '-01')) && (DB.invoices.length || DB.bills.length)) {
    const p = closeProgress(lm);
    if (p.ok < p.total) items.push(`${icon('lock', 16)} <span>Tutup buku <b>${periodName(lm)}</b>: ${p.ok}/${p.total} butir selesai</span><a class="btn sm" href="#/close?m=${lm}">Lanjutkan</a>`);
  }
  if (umkmCfg().enabled) {
    const per = lm, row = umkmYear(+per.slice(0, 4)).find(r => r.period === per);
    if (row && row.tax > 0 && row.paid < row.tax - 0.5 && +todayISO().slice(8) <= 15) items.push(`${icon('tax', 16)} <span>PPh Final UMKM ${periodName(per)} <b>${money(row.tax - row.paid)}</b> — setor paling lambat tanggal 15</span><a class="btn sm" href="#/tax?view=umkm">Lihat</a>`);
  }
  return items;
}

/* ---------- 4a) Nota retur PPN ---------- */
formExt({
  types: ['creditMemo'],
  fields: (type, doc) => num(DB.company.taxRate) > 0 ? field('Faktur yang diretur (nota retur PPN)', `<select class="input" name="returnOf"><option value="">— Bukan retur faktur pajak —</option>${DB.invoices.filter(i => salesTotals(i).tax > 0 && (!doc.customerId || i.customerId === doc.customerId)).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 300).map(i => `<option value="${i.id}" ${i.id === doc.returnOf ? 'selected' : ''}>${esc(i.number)} · ${fmtDate(i.date)}${i.fpNumber ? ' · FP ' + esc(i.fpNumber) : ''}</option>`).join('')}</select>`) : '',
  read: (type, f, out) => { if (f.returnOf) out.returnOf = f.returnOf.value; return true; },
});
function notaReturRows(from, to) {
  return DB.creditMemos.filter(d => d.date >= from && d.date <= to && salesTotals(d).tax > 0).map(d => {
    const t = salesTotals(d), inv = d.returnOf ? getTxn('invoice', d.returnOf) : null, c = getCustomer(d.customerId) || {};
    return { d, inv, c, dpp: round2(t.dpp * fx(d)), ppn: round2(t.tax * fx(d)) };
  }).sort((a, b) => a.d.date.localeCompare(b.d.date));
}
function notaReturView(params, head) {
  const p = params.p || 'this_month', { from, to } = periodRange(p), rows = notaReturRows(from, to);
  const noRef = rows.filter(r => !r.inv).length;
  return head + `<p class="muted small">Retur atas penyerahan kena PPN mengurangi PPN Keluaran pada masa retur terjadi. Pembeli membuat <b>Nota Retur</b>; bila Anda yang menerbitkan pembatalan/retur, pilih faktur asal di nota kredit (kolom "Faktur yang diretur"). Lampirkan nota retur saat melaporkan SPT Masa PPN.</p>
    <div class="filters" data-filters>${periodSelect('p', p, ['this_month', 'last_month', 'this_quarter', 'last_quarter', 'this_year', 'last_year'])}<input type="hidden" name="view" value="nr"><div class="grow"></div>${noRef ? `<span class="pill st-partial">${noRef} tanpa faktur asal</span>` : ''}<button class="btn" data-nr-csv="${p}">${icon('download', 16)} Ekspor CSV</button></div>` +
    dataTable([
      { h: 'Tanggal', f: r => fmtDate(r.d.date) },
      { h: 'No. Nota Kredit', f: r => `<a href="#" data-open="creditMemo" data-id="${r.d.id}">${esc(r.d.number)}</a>` },
      { h: 'Pembeli', f: r => esc(r.c.company || r.c.name || '') + (r.c.npwp ? `<div class="muted small">NPWP ${esc(r.c.npwp)}</div>` : '') },
      { h: 'Faktur asal', f: r => r.inv ? `${esc(r.inv.number)}${r.inv.fpNumber ? `<div class="muted small">FP ${esc(r.inv.fpNumber)}</div>` : ''}` : '<span class="pill st-partial">Belum dipilih</span>' },
      { h: 'DPP diretur', cls: 'num', f: r => money(r.dpp) },
      { h: 'PPN diretur', cls: 'num', f: r => money(r.ppn) },
      { h: '', cls: 'right', f: r => `<button class="btn sm" data-nr-print="${r.d.id}">${icon('print', 14)} Nota retur</button>` },
    ], rows, { empty: 'Tidak ada nota kredit kena PPN pada periode ini.', foot: `<tr><td colspan="4"><b>Total</b></td><td class="num"><b>${money(sum(rows, r => r.dpp))}</b></td><td class="num"><b>${money(sum(rows, r => r.ppn))}</b></td><td></td></tr>` });
}
function printNotaRetur(id) {
  const d = getTxn('creditMemo', id); if (!d) return;
  const co = DB.company, c = getCustomer(d.customerId) || {}, inv = d.returnOf ? getTxn('invoice', d.returnOf) : null, t = salesTotals(d), r = fx(d);
  const lines = (d.lines || []).filter(l => l.taxable !== false);
  const html = `<div class="print-doc"><h2 style="text-align:center;margin:0">NOTA RETUR</h2><div style="text-align:center">Nomor: ${esc(d.number)}</div>
    <p>Atas Faktur Pajak Nomor: <b>${esc(inv?.fpNumber || '..................')}</b> Tanggal: ${inv ? fmtDateLong(inv.date) : '..................'}</p>
    <table style="width:100%"><tr><td style="width:50%;vertical-align:top"><b>PEMBELI</b><br>Nama: ${esc(c.company || c.name || '')}<br>Alamat: ${esc(c.address || '')}<br>NPWP: ${esc(c.npwp || '')}</td>
    <td style="vertical-align:top"><b>KEPADA PENJUAL</b><br>Nama: ${esc(co.legalName || co.name)}<br>Alamat: ${esc(co.address || '')}<br>NPWP: ${esc(co.npwp || '')}</td></tr></table>
    <table class="pd-lines"><thead><tr><th>No.</th><th>Macam dan jenis barang/jasa</th><th class="num">Kuantum</th><th class="num">Harga satuan</th><th class="num">Harga jual (Rp)</th></tr></thead>
    <tbody>${lines.map((l, i) => `<tr><td>${i + 1}</td><td>${esc(l.desc || getItem(l.itemId)?.name || '')}</td><td class="num">${fmtNum(num(l.qty))}</td><td class="num">${money(num(l.rate) * r, false)}</td><td class="num">${money(num(l.qty) * num(l.rate) * r, false)}</td></tr>`).join('')}</tbody>
    <tfoot><tr><td colspan="4">Jumlah harga jual yang dikembalikan (DPP)</td><td class="num">${money(t.dpp * r, false)}</td></tr><tr><td colspan="4">PPN yang diminta kembali</td><td class="num">${money(t.tax * r, false)}</td></tr></tfoot></table>
    <div class="pd-sign">${esc((co.address || '').split('\n').pop() || '')}, ${fmtDateLong(d.date)}<br>Pembeli<br><br><br><br>(..............................)</div></div>`;
  const m = openModal({ title: 'Nota retur ' + d.number, size: 'xl', body: html, footer: `<button class="btn" data-close>Tutup</button><button class="btn primary" data-print>${icon('print', 16)} Cetak / Simpan PDF</button>`, cls: 'printable' });
  $('[data-print]', m.el).onclick = () => window.print();
}
function exportNotaReturCSV(p) {
  const { from, to } = periodRange(p), rows = notaReturRows(from, to);
  download(`nota-retur-${from}-${to}.csv`, toCSV([['Tanggal', 'No. Nota', 'Pembeli', 'NPWP', 'No. Faktur asal', 'NSFP asal', 'Tanggal faktur asal', 'DPP', 'PPN'], ...rows.map(r => [r.d.date, r.d.number, r.c.company || r.c.name || '', r.c.npwp || '', r.inv?.number || '', r.inv?.fpNumber || '', r.inv?.date || '', r.dpp, r.ppn])]), 'text/csv');
}

/* ---------- 4b) Faktur pajak masukan (impor dari Coretax) ---------- */
formExt({
  types: ['bill', 'expense'],
  fields: (type, doc) => num(DB.company.taxRate) > 0 ? field('No. Faktur Pajak masukan', `<input class="input" name="fpIn" value="${esc(doc.fpIn || '')}" placeholder="04002500000000001">`) : '',
  read: (type, f, out) => { if (f.fpIn) out.fpIn = f.fpIn.value.trim(); return true; },
});
/* NPWP 16 digit Coretax = '0' + NPWP 15 digit lama */
const npwpDigits = s => { const d = String(s || '').replace(/\D/g, ''); return d.length === 16 && d[0] === '0' ? d.slice(1) : d; };
const FPIN_COLS = { npwp: /npwp.*penjual|npwp|tin/i, name: /nama.*penjual|penjual|seller/i, number: /nomor.*faktur|no.*faktur|faktur.*nomor|tax invoice number/i, date: /tanggal.*faktur|tgl.*faktur|tanggal/i, dpp: /^dpp|harga jual|dasar pengenaan/i, ppn: /^ppn|pajak pertambahan|vat/i, status: /status/i };
function parseFpIn(rows) {
  const hi = rows.findIndex(r => r.some(c => FPIN_COLS.number.test(String(c))) && r.some(c => /ppn/i.test(String(c))));
  if (hi < 0) throw new Error('Kolom "Nomor Faktur" dan "PPN" tidak ditemukan. Gunakan ekspor daftar Pajak Masukan dari Coretax.');
  const h = rows[hi].map(c => String(c || '').trim()), col = {};
  for (const [k, re] of Object.entries(FPIN_COLS)) { const i = h.findIndex((c, j) => re.test(c) && !Object.values(col).includes(j)); if (i >= 0) col[k] = i; }
  const amt = v => { if (typeof v === 'number') return v; const t = String(v || ''), p = parseAmount(t, /,\d{1,2}$/.test(t) || /\.\d{3}$/.test(t) ? 'id' : 'en'); return p ? p.v * p.sign : 0; };
  return rows.slice(hi + 1).filter(r => r[col.number]).map(r => ({
    npwp: npwpDigits(r[col.npwp]), name: String(r[col.name] ?? '').trim(), number: String(r[col.number]).replace(/\s/g, ''),
    date: typeof r[col.date] === 'number' ? isoDate(new Date(Date.UTC(1899, 11, 30) + r[col.date] * 86400000)) : (parseBankDate(String(r[col.date] || ''), 'dmy') || ''),
    dpp: round2(amt(r[col.dpp])), ppn: round2(amt(r[col.ppn])), status: col.status != null ? String(r[col.status] || '') : '',
  }));
}
/* Cocokkan baris faktur masukan dengan tagihan/pengeluaran ber-PPN */
function matchFpIn(list) {
  const docs = [...DB.bills.map(d => ['bill', d]), ...DB.expenses.map(d => ['expense', d])].filter(([, d]) => purchaseTotals(d).tax > 0);
  const used = new Set();
  return list.map(x => {
    const exact = docs.find(([, d]) => d.fpIn && d.fpIn.replace(/\D/g, '') === x.number.replace(/\D/g, ''));
    if (exact) { used.add(exact[1].id); return { ...x, match: exact, how: 'nomor' }; }
    const cands = docs.filter(([t, d]) => !used.has(d.id) && !d.fpIn && Math.abs(purchaseTotals(d).tax * fx(d) - x.ppn) <= 1 && (!x.date || Math.abs(daysBetween(x.date, d.date)) <= 45))
      .map(([t, d]) => { const v = getVendor(t === 'bill' ? d.vendorId : d.payeeId) || {}; const sc = (x.npwp && npwpDigits(v.npwp) === x.npwp ? 2 : 0) + (x.name && v.name && x.name.toLowerCase().includes(v.name.toLowerCase().split(' ').slice(-1)[0]) ? 1 : 0); return { t, d, sc }; })
      .sort((a, b) => b.sc - a.sc || Math.abs(daysBetween(x.date || a.d.date, a.d.date)) - Math.abs(daysBetween(x.date || b.d.date, b.d.date)));
    const best = cands[0];
    if (best && (best.sc > 0 || cands.length === 1)) { used.add(best.d.id); return { ...x, match: [best.t, best.d], how: best.sc >= 2 ? 'NPWP + PPN' : 'PPN + tanggal' }; }
    return { ...x, match: null, how: '' };
  });
}
let FPIN_STATE = null;
function fpInView(params, head) {
  const p = params.p || 'this_month', { from, to } = periodRange(p);
  const docs = [...DB.bills.map(d => ['bill', d]), ...DB.expenses.map(d => ['expense', d])].filter(([, d]) => d.date >= from && d.date <= to && purchaseTotals(d).tax > 0);
  const noFp = docs.filter(([, d]) => !d.fpIn);
  const st = FPIN_STATE;
  return head + `<p class="muted small">Unduh daftar <b>Pajak Masukan</b> dari Coretax (menu e-Faktur › Pajak Masukan › ekspor Excel/CSV), lalu unggah di sini. BukuKas mencocokkan setiap faktur dengan tagihan/pengeluaran ber-PPN berdasarkan nomor faktur, NPWP penjual, jumlah PPN, dan tanggal, lalu menyimpan nomor faktur pajak ke dokumen. Tagihan tanpa faktur pajak tidak dapat dikreditkan.</p>
    <div class="filters" data-filters>${periodSelect('p', p, ['this_month', 'last_month', 'this_quarter', 'last_quarter', 'this_year'])}<input type="hidden" name="view" value="fpin"><div class="grow"></div>
      ${can('write') ? `<label class="btn primary">${icon('upload', 16)} Unggah daftar Pajak Masukan<input type="file" accept=".xlsx,.csv,.txt" hidden data-fpin-file></label>` : ''}</div>
    ${st ? `<div class="card"><div class="card-head"><h3>Hasil pencocokan: ${esc(st.file)}</h3><span class="muted">${st.rows.filter(r => r.match).length}/${st.rows.length} cocok</span></div>
      ${dataTable([
        { h: 'Nomor faktur', f: r => esc(r.number) }, { h: 'Tanggal', f: r => r.date ? fmtDate(r.date) : '' }, { h: 'Penjual', f: r => esc(r.name) + (r.npwp ? `<div class="muted small">${esc(r.npwp)}</div>` : '') },
        { h: 'DPP', cls: 'num', f: r => money(r.dpp) }, { h: 'PPN', cls: 'num', f: r => money(r.ppn) },
        { h: 'Dokumen', f: r => r.match ? `<a href="#" data-open="${r.match[0]}" data-id="${r.match[1].id}">${esc(TXN_TYPES[r.match[0]].label)} ${esc(r.match[1].number || '')}</a><div class="muted small">${esc(r.how)}${r.match[1].fpIn ? ' · sudah tersimpan' : ''}</div>` : '<span class="pill st-overdue">Tidak ditemukan</span>' },
      ], st.rows)}
      <div class="filters"><span class="grow"></span><button class="btn" data-fpin-clear>Tutup</button>${can('write') && st.rows.some(r => r.match && !r.match[1].fpIn) ? `<button class="btn primary" data-fpin-save>Simpan ${st.rows.filter(r => r.match && !r.match[1].fpIn).length} nomor faktur ke dokumen</button>` : ''}</div></div>` : ''}
    <h3 class="section-title">Tagihan & pengeluaran ber-PPN ${esc(PERIODS[p] || '')}</h3>` +
    dataTable([
      { h: 'Tanggal', f: ([, d]) => fmtDate(d.date) }, { h: 'Dokumen', f: ([t, d]) => `<a href="#" data-open="${t}" data-id="${d.id}">${esc(TXN_TYPES[t].label)} ${esc(d.number || '')}</a>` },
      { h: 'Pemasok', f: ([t, d]) => esc(partyName(t === 'bill' ? 'vendor' : d.payeeType, t === 'bill' ? d.vendorId : d.payeeId)) },
      { h: 'PPN masukan', cls: 'num', f: ([, d]) => money(purchaseTotals(d).tax * fx(d)) },
      { h: 'Faktur pajak', f: ([, d]) => d.fpIn ? esc(d.fpIn) : '<span class="pill st-partial">Belum ada</span>' },
    ], docs, { empty: 'Tidak ada tagihan/pengeluaran ber-PPN pada periode ini.', foot: docs.length ? `<tr><td colspan="3"><b>Total (${noFp.length} tanpa faktur pajak)</b></td><td class="num"><b>${money(sum(docs, ([, d]) => purchaseTotals(d).tax * fx(d)))}</b></td><td></td></tr>` : '' });
}
async function loadFpIn(file) {
  try {
    let data;
    if (/\.xlsx$/i.test(file.name)) data = await readXlsx(file);
    else { const txt = await file.text(), h = txt.split('\n')[0]; data = parseCSV(txt, (h.match(/;/g) || []).length > (h.match(/,/g) || []).length ? ';' : ','); }
    FPIN_STATE = { file: file.name, rows: matchFpIn(parseFpIn(data)) };
  } catch (e) { toast(errMsg(e), 'err'); }
  refresh();
}
async function saveFpIn() {
  const ops = FPIN_STATE.rows.filter(r => r.match && !r.match[1].fpIn).map(r => ({ coll: COLLECTION[r.match[0]], data: { ...r.match[1], fpIn: r.number, fpInDate: r.date || '' } }));
  try { await commitBatch(ops, `Menyimpan ${ops.length} nomor faktur pajak masukan`); toast(`${ops.length} dokumen diperbarui`); FPIN_STATE = { ...FPIN_STATE, rows: matchFpIn(FPIN_STATE.rows) }; } catch (e) { toast(errMsg(e), 'err'); }
  refresh();
}

/* ---------- Pendaftaran ---------- */
TAX_KINDS.pph_umkm = { label: 'PPh Final UMKM 0,5%' };
TAX_VIEWS.splice(3, 0, ['fpin', 'Faktur masukan'], ['nr', 'Nota retur'], ['umkm', 'PPh Final UMKM']);
ACCT_TABS.splice(ACCT_TABS.findIndex(t => t[0] === '#/assets') + 1, 0, ['#/amortization', 'Amortisasi'], ['#/close', 'Tutup buku']);
CLICK_EXT.push(
  ['[data-umkm-pay]', (x, e, { W }) => W(() => payUmkm(x.dataset.umkmPay))],
  ['[data-amort-new]', (x, e, { W }) => W(() => openAmortForm(null))],
  ['[data-amort-edit]', (x, e, { W }) => W(() => openAmortForm(x.dataset.amortEdit))],
  ['[data-amort-run]', (x, e, { W }) => W(runAmortization)],
  ['[data-close-tick]', (x, e, { W }) => W(() => setCloseTick(x.dataset.m, x.dataset.closeTick, false))],
  ['[data-close-undo]', (x, e, { W }) => W(() => setCloseTick(x.dataset.m, x.dataset.closeUndo, true))],
  ['[data-close-lock]', (x, e, { A }) => A(() => lockMonth(x.dataset.closeLock))],
  ['[data-close-tasks]', (x, e, { A }) => A(openCloseTasks)],
  ['[data-nr-print]', x => { printNotaRetur(x.dataset.nrPrint); return true; }],
  ['[data-nr-csv]', x => { exportNotaReturCSV(x.dataset.nrCsv); return true; }],
  ['[data-fpin-save]', (x, e, { W }) => W(saveFpIn)],
  ['[data-fpin-clear]', () => { FPIN_STATE = null; refresh(); return true; }],
);
document.addEventListener('change', e => { const f = e.target.closest?.('[data-fpin-file]'); if (f && f.files[0]) loadFpIn(f.files[0]); });
document.addEventListener('submit', async e => {
  const f = e.target.closest?.('[data-umkm-cfg]'); if (!f) return; e.preventDefault();
  const since = f.since.value ? String(Math.round(num(f.since.value))) : '';
  try { await saveCompany({ ...DB.company, umkm: { enabled: f.enabled.checked, kind: f.kind.value, since } }); toast('Pengaturan PPh Final UMKM disimpan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); }
});
REPORTS.push({ group: 'Pajak UMKM & tutup buku', items: [
  ['umkm_tax', 'PPh Final UMKM', 'Omzet bulanan, omzet kumulatif, omzet kena pajak, dan PPh final 0,5% per masa.'],
  ['amort_sched', 'Jadwal Amortisasi', 'Biaya dibayar di muka & pendapatan diterima di muka: nilai, sudah diakui, dan sisa per tanggal.'],
] });
Object.assign(REPORT_META, { umkm_tax: { title: 'PPh Final UMKM', desc: '' }, amort_sched: { title: 'Jadwal Amortisasi', desc: '' } });
ASOF_REPORTS.push('amort_sched');
Object.assign(REPORT_EXT, {
  umkm_tax(r, { range }) {
    const rows = []; for (let y = +range.from.slice(0, 4); y <= +range.to.slice(0, 4); y++) rows.push(...umkmYear(y).filter(x => x.period >= range.from.slice(0, 7) && x.period <= range.to.slice(0, 7)));
    const cols = [{ h: 'Masa', f: x => periodName(x.period), csv: x => x.period }, ...[['omzet', 'Omzet'], ['cum', 'Kumulatif'], ['taxable', 'Kena pajak'], ['tax', 'PPh final'], ['paid', 'Disetor']].map(([k, h]) => ({ h, cls: 'num', f: x => money(x[k], false), csv: x => x[k] }))];
    r.html = gridTable(cols, rows, `<tr class="k-grand"><td>Total</td><td class="num">${money(sum(rows, x => x.omzet), false)}</td><td></td><td class="num">${money(sum(rows, x => x.taxable), false)}</td><td class="num">${money(sum(rows, x => x.tax), false)}</td><td class="num">${money(sum(rows, x => x.paid), false)}</td></tr>`); r.csv = gridCSV(cols, rows);
  },
  amort_sched(r, { asOf }) {
    const rows = DB.amortizations.map(a => { const st = amortStatus(a), upto = st.sch.filter(s => s.month <= asOf.slice(0, 7)), rec = sum([...st.posted.entries()].filter(([m]) => m <= asOf.slice(0, 7)), ([, v]) => v); return { a, sched: round2(sum(upto, s => s.amount)), rec: round2(rec), left: round2(num(a.amount) - rec) }; });
    const cols = [{ h: 'Nama', f: x => esc(x.a.name) }, { h: 'Jenis', f: x => AMORT_KIND[x.a.kind].label }, { h: 'Nilai', cls: 'num', f: x => money(x.a.amount, false), csv: x => x.a.amount }, { h: 'Seharusnya diakui', cls: 'num', f: x => money(x.sched, false), csv: x => x.sched }, { h: 'Sudah dijurnal', cls: 'num', f: x => money(x.rec, false), csv: x => x.rec }, { h: 'Sisa di neraca', cls: 'num', f: x => money(x.left, false), csv: x => x.left }];
    r.html = gridTable(cols, rows); r.csv = gridCSV(cols, rows);
  },
});
