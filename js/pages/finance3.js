'use strict';
/* =========================================================
   Revaluasi kurs akhir periode & kalender pajak
   - Revaluasi: piutang/utang valas yang masih terbuka dinilai ulang
     dengan kurs akhir periode → jurnal laba/rugi kurs belum
     terealisasi + jurnal pembalik otomatis pada hari berikutnya.
   - Kalender pajak: tenggat setor/lapor PPh, PPN, BPJS, SPT Tahunan
     dengan perkiraan jumlah dari buku besar.
   ========================================================= */

/* ---------- Revaluasi kurs ---------- */
/* Sisa dokumen (mata uang dokumen) per tanggal tertentu */
function docBalAt(kind, d, at) {
  const inv = kind === 'invoice';
  const pays = inv ? DB.payments : DB.billPayments, credits = inv ? DB.creditMemos : DB.vendorCredits;
  let paid = 0;
  for (const p of pays) if (p.date <= at) for (const a of p.applied || []) if (a.docId === d.id) paid += num(a.amount) + num(a.pph);
  for (const c of credits) if (c.date <= at) for (const a of c.applied || []) if (a.docId === d.id) paid += num(a.amount);
  return round2((inv ? salesTotals(d).total : purchaseTotal(d)) - paid);
}
/* Eksposur valas per tanggal; rates: { USD: 16300, ... } */
function fxExposure(at, rates = {}) {
  const rows = [];
  const scan = (list, kind) => {
    for (const d of list) {
      if (!d.currency || d.currency === HOME_CUR || d.date > at) continue;
      const bal = docBalAt(kind, d, at);
      if (Math.abs(bal) < 0.005) continue;
      const docRate = fx(d), newRate = num(rates[d.currency]) || docRate;
      const delta = round2(bal * (newRate - docRate));
      rows.push({ kind, doc: d, cur: d.currency, bal, docRate, newRate, home: round2(bal * docRate), homeNew: round2(bal * newRate), gain: kind === 'invoice' ? delta : -delta });
    }
  };
  scan(DB.invoices, 'invoice'); scan(DB.bills, 'bill');
  return rows.sort((a, b) => a.cur.localeCompare(b.cur) || a.doc.date.localeCompare(b.doc.date));
}
/* Bangun jurnal revaluasi + pembaliknya (belum disimpan) */
function fxRevalJournals(at, rates, alloc = numberAllocator()) {
  const rows = fxExposure(at, rates).filter(r => Math.abs(r.gain) >= 0.5);
  if (!rows.length) return null;
  const AR = sysAcct('ar').id, AP = sysAcct('ap').id, FX = sysAcct('fx').id;
  const lines = [];
  for (const r of rows) {
    const acct = r.kind === 'invoice' ? AR : AP;
    // piutang naik (laba) → debit piutang; utang naik (rugi) → kredit utang
    const dr = r.kind === 'invoice' ? r.gain > 0 : r.gain > 0;
    const amt = Math.abs(r.gain);
    lines.push({ acct, debit: dr ? amt : 0, credit: dr ? 0 : amt, partyId: r.kind === 'invoice' ? r.doc.customerId : r.doc.vendorId, desc: `${r.doc.number || ''} · ${r.cur} ${fmtNum(r.bal)} @ ${fmtNum(r.newRate)} (dok. ${fmtNum(r.docRate)})` });
  }
  const net = round2(sum(rows, r => r.gain));
  if (net) lines.push({ acct: FX, debit: net < 0 ? -net : 0, credit: net > 0 ? net : 0, desc: net > 0 ? 'Laba selisih kurs belum terealisasi' : 'Rugi selisih kurs belum terealisasi' });
  const now = new Date().toISOString();
  const j = { id: uid(), created: now, number: alloc('journal'), date: at, memo: `Revaluasi kurs per ${fmtDate(at)}`, fxReval: at, rates: { ...rates }, lines };
  const rev = { id: uid(), created: now, number: alloc('journal'), date: addDays(at, 1), memo: `Pembalik revaluasi kurs ${fmtDate(at)}`, fxRevalRev: at, lines: lines.map(l => ({ ...l, debit: l.credit, credit: l.debit })) };
  return { rows, net, journals: [j, rev] };
}
const fmtNum = n => new Intl.NumberFormat('id-ID', { maximumFractionDigits: 4 }).format(num(n));
let FXR = null;
/* Ringkasan + tabel eksposur; digambar ulang saat kurs diketik tanpa me-render seluruh halaman
   (render ulang penuh dapat "menelan" klik tombol yang terjadi tepat setelah input kehilangan fokus) */
function fxRevalBody() {
  const rows = fxExposure(FXR.at, FXR.rates), net = sum(rows, r => r.gain);
  return `<p class="muted small">Kurs tengah BI / JISDOR per tanggal neraca. ${rows.length} dokumen valas terbuka · total ${net >= 0 ? 'laba' : 'rugi'} belum terealisasi <b class="${net < 0 ? 'neg' : 'pos'}">${money(Math.abs(net))}</b></p>` +
    dataTable(FXR_COLS, rows, { empty: 'Tidak ada piutang/utang valas yang terbuka per tanggal ini.', foot: rows.length ? `<tr class="k-total"><td colspan="6">Total</td><td class="num">${money(sum(rows, r => r.home), false)}</td><td class="num">${money(sum(rows, r => r.homeNew), false)}</td><td class="num">${money(net, false)}</td></tr>` : '' });
}
function pageFxReval(params) {
  const curs = DB.company.currencies || [];
  const at = params.at || monthEnd(addMonths(todayISO(), -1));
  if (!FXR || FXR.at !== at) FXR = { at, rates: Object.fromEntries(curs.map(c => [c.code, num(c.rate)])) };
  for (const c of curs) if (!(c.code in FXR.rates)) FXR.rates[c.code] = num(c.rate);
  const done = DB.journals.filter(j => j.fxReval).sort((a, b) => b.date.localeCompare(a.date));
  const revOf = j => DB.journals.find(x => x.fxRevalRev === j.fxReval);
  afterRender(bindFxReval);
  return pageHead('Revaluasi Kurs', '', 'Nilai ulang piutang & utang valas dengan kurs akhir periode (PSAK 10). Jurnal dibalik otomatis pada hari berikutnya sehingga selisih kurs saat pelunasan tetap benar.') + tabs(ACCT_TABS, '#/fx-reval') +
    (curs.length ? '' : '<div class="empty">Belum ada mata uang asing. Tambahkan di Pengaturan › Perusahaan › Mata uang.</div>') +
    `<div class="card" data-fxr><div class="filters">${field('Per tanggal', `<input class="input" type="date" data-fxr-at value="${at}">`)}
      ${curs.map(c => field(`Kurs ${esc(c.code)} → ${HOME_CUR}`, `<input class="input num" type="number" step="any" min="0" data-fxr-rate="${esc(c.code)}" value="${FXR.rates[c.code]}">`)).join('')}
      <div class="grow"></div>${curs.length && can('write') ? `<button class="btn" data-fxr-save-rates title="Simpan kurs ini sebagai kurs default untuk dokumen baru">Simpan sebagai kurs default</button><button class="btn primary" data-fxr-post>Buat jurnal revaluasi</button>` : ''}</div>
      <div data-fxr-body>${fxRevalBody()}</div></div>` +
    `<h3 class="section-title">Riwayat revaluasi</h3>` + dataTable([
      { h: 'Per tanggal', f: j => fmtDate(j.fxReval) },
      { h: 'Jurnal', f: j => `<a href="#" data-open="journal" data-id="${j.id}">${esc(j.number)}</a>` + (revOf(j) ? ` · pembalik <a href="#" data-open="journal" data-id="${revOf(j).id}">${esc(revOf(j).number)}</a>` : '') },
      { h: 'Kurs', f: j => esc(Object.entries(j.rates || {}).map(([k, v]) => `${k} ${fmtNum(v)}`).join(' · ')) },
      { h: 'Laba (rugi)', cls: 'num', f: j => { const l = j.lines.find(x => x.acct === sysAcct('fx')?.id); return l ? money(num(l.credit) - num(l.debit), false) : '—'; } },
    ], done, { empty: 'Belum pernah dilakukan revaluasi.' });
}
const FXR_COLS = [
    { h: 'Dokumen', f: r => `<a href="#" data-open="${r.kind}" data-id="${r.doc.id}">${esc(r.doc.number || '—')}</a> <span class="muted small">${r.kind === 'invoice' ? 'Piutang' : 'Utang'}</span>` },
    { h: 'Pihak', f: r => esc(partyName(r.kind === 'invoice' ? 'customer' : 'vendor', r.kind === 'invoice' ? r.doc.customerId : r.doc.vendorId)) },
    { h: 'Tanggal', f: r => fmtDate(r.doc.date) },
    { h: 'Sisa (valas)', cls: 'num', f: r => moneyC(r.bal, r.cur) },
    { h: 'Kurs dokumen', cls: 'num', f: r => fmtNum(r.docRate) },
    { h: 'Kurs akhir', cls: 'num', f: r => fmtNum(r.newRate) },
    { h: 'Nilai tercatat', cls: 'num', f: r => money(r.home, false) },
    { h: 'Nilai wajar', cls: 'num', f: r => money(r.homeNew, false) },
    { h: 'Laba (rugi)', cls: 'num', f: r => `<span class="${r.gain < 0 ? 'neg' : r.gain > 0 ? 'pos' : ''}">${money(r.gain, false)}</span>` },
];
function bindFxReval(root) {
  const box = $('[data-fxr]', root); if (!box) return;
  $('[data-fxr-at]', box).onchange = e => { location.hash = '#/fx-reval?at=' + e.target.value; };
  for (const i of $$('[data-fxr-rate]', box)) i.oninput = () => { FXR.rates[i.dataset.fxrRate] = num(i.value); $('[data-fxr-body]', box).innerHTML = fxRevalBody(); };
  const save = $('[data-fxr-save-rates]', box);
  if (save) save.onclick = async () => {
    try { await saveCompany(Object.assign({}, DB.company, { currencies: (DB.company.currencies || []).map(c => ({ ...c, rate: num(FXR.rates[c.code]) || c.rate })) })); toast('Kurs default diperbarui'); }
    catch (e) { toast(errMsg(e), 'err'); }
  };
  const post = $('[data-fxr-post]', box);
  if (post) post.onclick = () => postFxReval(FXR.at, FXR.rates);
}
async function postFxReval(at, rates) {
  for (const [k, v] of Object.entries(rates)) if (!(num(v) > 0)) { toast('Isi kurs ' + k, 'err'); return; }
  const r = fxRevalJournals(at, rates);
  if (!r) { toast('Tidak ada selisih kurs untuk dicatat', 'err'); return; }
  const old = DB.journals.filter(j => j.fxReval === at || j.fxRevalRev === at);
  if (!await closeGuard([at, addDays(at, 1), ...old.map(j => j.date)])) return;
  const msg = `${r.net >= 0 ? 'Laba' : 'Rugi'} kurs belum terealisasi ${money(Math.abs(r.net))} dari ${r.rows.length} dokumen akan dicatat per ${fmtDate(at)} dan dibalik ${fmtDate(addDays(at, 1))}.${old.length ? ' Revaluasi sebelumnya untuk tanggal ini akan diganti.' : ''}`;
  if (!await confirmDialog(msg, { okText: 'Catat jurnal' })) return;
  try { await commitBatch([...old.map(j => ({ coll: 'journals', id: j.id, delete: true })), ...r.journals.map(data => ({ coll: 'journals', data }))], `Revaluasi kurs per ${at}`); }
  catch (e) { toast(errMsg(e), 'err'); return; }
  toast('Jurnal revaluasi kurs dicatat'); refresh();
}

/* ---------- Kalender pajak ---------- */
const TAX_HOLIDAY = d => { const h = typeof hrCfg === 'function' ? hrCfg().holidays || [] : []; const w = parseISO(d).getDay(); return w === 0 || w === 6 || h.includes(d); };
/* Tenggat yang jatuh pada hari libur/akhir pekan bergeser ke hari kerja berikutnya (PMK 81/2024) */
function taxShift(d) { let x = d, n = 0; while (TAX_HOLIDAY(x) && n++ < 10) x = addDays(x, 1); return x; }
const ymOf = iso => iso.slice(0, 7);
const dayOfNext = (period, day) => { const m = addMonths(period + '-01', 1); return day === 'end' ? monthEnd(m) : m.slice(0, 8) + String(day).padStart(2, '0'); };
const periodName = p => `${MONTHS_LONG[+p.slice(5, 7) - 1]} ${p.slice(0, 4)}`;
/* Mutasi kredit (atau saldo kredit bersih) akun sistem dalam satu masa */
function taxMovement(sys, period, net = false) {
  const a = sysAcct(sys); if (!a) return 0;
  const from = period + '-01', to = monthEnd(from);
  const L = ledger().filter(p => p.acct === a.id && p.date >= from && p.date <= to && !(p.type === 'journal' && /^(Setor|Bayar)/i.test(p.memo || '')));
  return round2(net ? sum(L, p => p.cr - p.dr) : sum(L, p => p.cr));
}
const TAX_KINDS = {
  pph21: { label: 'PPh 21/26', sys: 'pph21' },
  pph23: { label: 'PPh 23/26', sys: 'pph23' },
  pph42: { label: 'PPh 4(2) final', sys: 'pph42' },
  pph25: { label: 'PPh 25 (angsuran)' },
  ppn: { label: 'PPN' },
  bpjs: { label: 'BPJS', sys: 'bpjs' },
  spt_badan: { label: 'SPT Tahunan PPh Badan' },
  a1: { label: 'Bukti potong 1721-A1 ke karyawan' },
};
/* Modul lain dapat menambah tenggat: fn(from, to) → [{key, kind, action, period, due, date, label, fixed}] */
const TAXCAL_EXT = [];
/* Daftar tenggat dalam rentang [from, to] */
function taxDeadlines(from, to) {
  const out = [];
  const co = DB.company, hasEmp = DB.employees.some(e => e.active !== false) || DB.payruns.length > 0;
  const add = (kind, action, period, due, extra = {}) => { const date = taxShift(due); if (date < from || date > to) return; out.push({ key: `${kind}:${action}:${period}`, kind, action, period, due, date, label: `${action === 'setor' ? 'Setor' : action === 'lapor' ? 'Lapor SPT Masa' : 'Batas'} ${TAX_KINDS[kind].label}`, ...extra }); };
  // masa pajak yang tenggatnya bisa jatuh dalam rentang: dari 2 bulan sebelum `from` s/d bulan `to`
  for (let p = addMonths(from, -2); p <= to; p = addMonths(p, 1)) {
    const per = ymOf(p);
    for (const k of ['pph21', 'pph23', 'pph42', 'pph26', 'ppn_kms'].filter(k => TAX_KINDS[k])) {
      if (k === 'pph21' && !hasEmp && !taxMovement('pph21', per)) continue;
      if (k !== 'pph21' && !taxMovement(TAX_KINDS[k].sys, per) && !(co.taxCalAll && ['pph23', 'pph42'].includes(k))) continue;
      add(k, 'setor', per, dayOfNext(per, 15)); add(k, 'lapor', per, dayOfNext(per, 20));
    }
    if (num(co.pph25) > 0) add('pph25', 'setor', per, dayOfNext(per, 15), { fixed: num(co.pph25) });
    if (co.pkp !== false && (num(co.taxRate) > 0 || co.pkp)) { add('ppn', 'setor', per, dayOfNext(per, 'end')); add('ppn', 'lapor', per, dayOfNext(per, 'end')); }
    if (hasEmp) add('bpjs', 'setor', per, dayOfNext(per, 10));
    if (co.umkm && co.umkm.enabled && TAX_KINDS.pph_umkm) add('pph_umkm', 'setor', per, dayOfNext(per, 15));
    if (co.pbjt && co.pbjt.enabled && TAX_KINDS.pbjt && per >= (co.pbjt.since || '')) { add('pbjt', 'setor', per, dayOfNext(per, num(co.pbjt.dueDay) || 15)); add('pbjt', 'lapor', per, dayOfNext(per, num(co.pbjt.dueDay) || 15)); }
  }
  for (let y = +from.slice(0, 4) - 1; y <= +to.slice(0, 4); y++) {
    add('spt_badan', 'lapor', String(y), `${y + 1}-04-30`);
    if (hasEmp) add('a1', 'batas', String(y), `${y + 1}-01-31`);
  }
  for (const fn of TAXCAL_EXT) for (const x of fn(from, to)) if (x.date >= from && x.date <= to) out.push(x);
  for (const t of out) t.amount = taxAmount(t);
  // masa yang sudah berakhir tanpa pajak terutang: tidak ada setoran (SPT nihil tetap dilaporkan)
  const today = todayISO();
  return out.filter(t => !(t.action === 'setor' && !t.fixed && t.period.length === 7 && t.amount <= 0 && monthEnd(t.period + '-01') < today)).sort((a, b) => a.date.localeCompare(b.date) || a.kind.localeCompare(b.kind));
}
function taxAmount(t) {
  if (t.action !== 'setor') return null;
  if (t.fixed) return t.fixed;
  if (t.kind === 'pph_umkm') return typeof umkmTax === 'function' ? umkmTax(t.period) : 0;
  if (t.kind === 'ppn') return round2(taxMovement('tax', t.period, true) - (-taxMovement('vat_in', t.period, true)));
  return taxMovement(TAX_KINDS[t.kind].sys, t.period);
}
const taxDone = () => DB.company.taxDone || {};
function taxStatus(t, today = todayISO()) {
  const d = taxDone()[t.key];
  if (d) return { key: 'paid', label: t.action === 'setor' ? 'Disetor' : 'Selesai', d };
  const left = daysBetween(today, t.date);
  if (left < 0) return { key: 'overdue', label: `Terlambat ${-left} hari` };
  if (left <= 7) return { key: 'partial', label: left === 0 ? 'Hari ini' : `${left} hari lagi` };
  return { key: 'open', label: `${left} hari lagi` };
}
function pageTaxCalendar(params) {
  const today = todayISO(), from = addMonths(today, -2), to = monthEnd(addMonths(today, 3));
  const list = taxDeadlines(from, to).filter(t => !(taxDone()[t.key] && t.date < addDays(today, -31)));
  const upcoming = list.filter(t => !taxDone()[t.key]);
  const late = upcoming.filter(t => t.date < today);
  afterRender(bindTaxCal);
  const cols = [
    { h: 'Tenggat', f: t => `<b>${fmtDate(t.date)}</b>${t.date !== t.due ? ` <span class="muted small" title="Bergeser dari ${fmtDate(t.due)} karena hari libur">↷</span>` : ''}` },
    { h: 'Kewajiban', f: t => esc(t.label) },
    { h: 'Masa', f: t => t.period.length === 4 ? 'Tahun ' + t.period : periodName(t.period) },
    { h: 'Perkiraan', cls: 'num', f: t => t.amount == null ? '' : t.amount < 0 ? `<span class="muted">Lebih bayar ${money(-t.amount, false)}</span>` : money(t.amount, false) },
    { h: 'Status', f: t => { const s = taxStatus(t, today); return statusPill(s) + (s.d?.ref ? ` <span class="muted small">${esc(s.d.ref)}</span>` : ''); } },
    { h: '', cls: 'right', f: t => can('admin') ? (taxDone()[t.key] ? `<button class="btn sm link" data-tax-undo="${esc(t.key)}">Batalkan</button>` : `<button class="btn sm" data-tax-done="${esc(t.key)}">${t.action === 'setor' ? 'Tandai disetor' : 'Tandai selesai'}</button>`) : '' },
  ];
  return pageHead('Kalender Pajak', `<button class="btn" data-tax-ics>${icon('download', 16)} Ekspor ke kalender (.ics)</button>`, 'Tenggat setor & lapor pajak bulanan dan tahunan. Tenggat yang jatuh pada akhir pekan/hari libur bergeser ke hari kerja berikutnya.') + tabs(ACCT_TABS, '#/tax-calendar') +
    `<div class="grid g3 kpis"><div class="card kpi"><span class="muted">Terlambat</span><b class="${late.length ? 'neg' : ''}">${late.length}</b></div><div class="card kpi"><span class="muted">7 hari ke depan</span><b>${upcoming.filter(t => t.date >= today && t.date <= addDays(today, 7)).length}</b></div><div class="card kpi"><span class="muted">Perkiraan setoran bulan ini</span><b>${money(sum(upcoming.filter(t => t.date.slice(0, 7) === today.slice(0, 7) && t.amount > 0), t => t.amount))}</b></div></div>` +
    `<div class="card filters" data-taxcal>${can('admin') ? `<label class="check"><input type="checkbox" data-tax-remind ${DB.company.taxRemind ? 'checked' : ''}> Kirim pengingat email ke admin 3 hari &amp; 1 hari sebelum tenggat${isRemote() ? '' : ' (mode server)'}</label>
      ${field('Angsuran PPh 25 / bulan', `<input class="input num" type="number" min="0" step="any" data-tax-pph25 value="${num(DB.company.pph25) || ''}" style="max-width:180px">`)}` : ''}
      <p class="muted small" style="flex-basis:100%">Perkiraan dihitung dari buku besar: PPh = pemotongan pada masa itu; PPN = keluaran − masukan. Cocokkan dengan e-Bupot/Coretax sebelum setor. Hari libur nasional diambil dari Pengaturan HR.</p></div>` +
    dataTable(cols, list, { empty: 'Tidak ada tenggat pajak dalam periode ini.', rowAttr: t => taxStatus(t, today).key === 'overdue' ? 'class="row-warn"' : '' });
}
function bindTaxCal(root) {
  const box = $('[data-taxcal]', root); if (!box) return;
  const r = $('[data-tax-remind]', box), p = $('[data-tax-pph25]', box);
  const save = async patch => { try { await saveCompany(Object.assign({}, DB.company, patch)); toast('Pengaturan disimpan'); } catch (e) { toast(errMsg(e), 'err'); } };
  if (r) r.onchange = () => save({ taxRemind: r.checked });
  if (p) p.onchange = () => save({ pph25: num(p.value) }).then(refresh);
}
async function markTax(key, undo) {
  const done = { ...taxDone() };
  if (undo) delete done[key];
  else {
    const ref = await promptDialog('Nomor NTPN / bukti penerimaan elektronik (opsional)', { title: 'Tandai selesai', okText: 'Simpan' });
    if (ref === null) return;
    done[key] = { at: todayISO(), by: API.user?.name || '', ref: String(ref || '').trim().slice(0, 40) };
  }
  // simpan ringkas: buang penanda lebih dari 2 tahun
  const cut = String(+todayISO().slice(0, 4) - 2);
  for (const k of Object.keys(done)) if (k.split(':')[2] < cut) delete done[k];
  try { await saveCompany(Object.assign({}, DB.company, { taxDone: done })); } catch (e) { toast(errMsg(e), 'err'); return; }
  refresh();
}
function taxICS() {
  const today = todayISO(), list = taxDeadlines(today, monthEnd(addMonths(today, 12)));
  const d8 = d => d.replace(/-/g, ''), stamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z';
  const escI = s => String(s).replace(/[\\;,]/g, m => '\\' + m).replace(/\n/g, '\\n');
  const ev = list.map(t => ['BEGIN:VEVENT', `UID:${t.key}@bukukas`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${d8(t.date)}`, `DTEND;VALUE=DATE:${d8(addDays(t.date, 1))}`, `SUMMARY:${escI(t.label + ' · ' + (t.period.length === 4 ? t.period : periodName(t.period)))}`, `DESCRIPTION:${escI(DB.company.name + (t.amount > 0 ? ' · perkiraan ' + money(t.amount) : ''))}`, 'BEGIN:VALARM', 'TRIGGER:-P2D', 'ACTION:DISPLAY', `DESCRIPTION:${escI(t.label)}`, 'END:VALARM', 'END:VEVENT'].join('\r\n'));
  download('kalender-pajak.ics', ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//BukuKas//Kalender Pajak//ID', 'CALSCALE:GREGORIAN', ...ev, 'END:VCALENDAR'].join('\r\n'), 'text/calendar');
}
/* Dipakai server (lewat reportvm) untuk pengingat email */
function taxRemindersDue(today, days = [3, 1, 0]) {
  return taxDeadlines(today, addDays(today, Math.max(...days))).filter(t => !taxDone()[t.key] && days.includes(daysBetween(today, t.date))).map(t => ({ key: t.key + '@' + daysBetween(today, t.date), label: t.label, period: t.period.length === 4 ? 'Tahun ' + t.period : periodName(t.period), date: t.date, amount: t.amount }));
}

REPORTS.push({ group: 'Pajak & valas', items: [
  ['tax_calendar', 'Kalender Pajak', 'Tenggat setor & lapor pajak 3 bulan ke depan dengan perkiraan jumlah.'],
  ['fx_exposure', 'Eksposur Valas', 'Piutang & utang valas terbuka per tanggal akhir periode dengan laba/rugi kurs belum terealisasi pada kurs default.'],
] });
Object.assign(REPORT_META, { tax_calendar: { title: 'Kalender Pajak', desc: '' }, fx_exposure: { title: 'Eksposur Valas', desc: '' } });
Object.assign(REPORT_EXT, {
  tax_calendar(r) {
    const today = todayISO(), rows = taxDeadlines(today, monthEnd(addMonths(today, 3)));
    const cols = [{ h: 'Tenggat', f: t => fmtDate(t.date) }, { h: 'Kewajiban', f: t => esc(t.label) }, { h: 'Masa', f: t => t.period.length === 4 ? t.period : periodName(t.period) }, { h: 'Perkiraan', cls: 'num', f: t => t.amount == null ? '' : money(t.amount, false) }, { h: 'Status', f: t => taxStatus(t, today).label }];
    r.html = gridTable(cols, rows); r.csv = gridCSV(cols, rows); r.sub = `${fmtDateLong(today)} – ${fmtDateLong(monthEnd(addMonths(today, 3)))}`;
  },
  fx_exposure(r, { range }) {
    const rates = Object.fromEntries((DB.company.currencies || []).map(c => [c.code, num(c.rate)]));
    const rows = fxExposure(range.to, rates);
    const cols = [{ h: 'Dokumen', f: x => esc(x.doc.number || '') }, { h: 'Jenis', f: x => x.kind === 'invoice' ? 'Piutang' : 'Utang' }, { h: 'Pihak', f: x => esc(partyName(x.kind === 'invoice' ? 'customer' : 'vendor', x.kind === 'invoice' ? x.doc.customerId : x.doc.vendorId)) }, { h: 'Valas', f: x => x.cur }, { h: 'Sisa', cls: 'num', f: x => fmtNum(x.bal) }, { h: 'Kurs dok.', cls: 'num', f: x => fmtNum(x.docRate) }, { h: 'Kurs kini', cls: 'num', f: x => fmtNum(x.newRate) }, { h: 'Laba (rugi)', cls: 'num', f: x => money(x.gain, false) }];
    r.html = gridTable(cols, rows, rows.length ? `<tr class="k-grand"><td colspan="7">Total</td><td class="num">${money(sum(rows, x => x.gain), false)}</td></tr>` : ''); r.csv = gridCSV(cols, rows);
  },
});
CLICK_EXT.push(
  ['[data-tax-done]', (x, e, { A }) => A(() => markTax(x.dataset.taxDone, false))],
  ['[data-tax-undo]', (x, e, { A }) => A(() => markTax(x.dataset.taxUndo, true))],
  ['[data-tax-ics]', () => { taxICS(); return true; }],
);

/* ---------- Transaksi antar-perusahaan otomatis ----------
   Pelanggan/pemasok bertanda intercoCompanyId = perusahaan grup.
   Server mencerminkan: faktur → tagihan di perusahaan lawan;
   pembayaran tagihan itu → penerimaan pembayaran di perusahaan asal.
   Konsolidasi mengeliminasi dokumen-dokumen ini otomatis. */
let GROUP_PEERS = [];
async function loadGroupPeers() {
  try { GROUP_PEERS = (await apiFetch('GET', '/group/peers')).peers || []; } catch (_) { GROUP_PEERS = []; }
}
/* Penanda posting yang berasal dari dokumen antar-perusahaan (untuk eliminasi) */
function intercoDocTags() {
  const icC = new Set(DB.customers.filter(x => x.intercoCompanyId).map(x => x.id));
  const icV = new Set(DB.vendors.filter(x => x.intercoCompanyId).map(x => x.id));
  if (!icC.size && !icV.size) return null;
  const kind = new Map();
  for (const c of ['invoices', 'creditMemos']) for (const d of DB[c]) if (icC.has(d.customerId)) kind.set(d.id, 'sale');
  for (const d of DB.payments) if (icC.has(d.customerId)) kind.set(d.id, 'pay');
  for (const c of ['bills', 'vendorCredits']) for (const d of DB[c]) if (icV.has(d.vendorId)) kind.set(d.id, 'buy');
  for (const d of DB.billPayments) if (icV.has(d.vendorId)) kind.set(d.id, 'pay');
  const TAXS = new Set(['tax', 'vat_in', 'pph21', 'pph23', 'pph42', 'pph_prepaid', 'fx']);
  return {
    tagged(p, a, cls) {
      const k = kind.get(p.id); if (!k) return false;
      if (a.sys === 'ar' || a.sys === 'ap') return true;
      if (k === 'sale') return cls === 'income';
      if (k === 'buy') return !TAXS.has(a.sys) && !isPayAcct(a);
      return false;
    },
  };
}
/* Saldo piutang/utang antar-perusahaan per pasangan (dari data grup) */
function intercoBalances(companies, at) {
  const saved = DB, out = [];
  try {
    for (const c of companies) {
      DB = normalizeDB(Object.assign({}, c.collections, { company: c.settings })); ensureSysAccounts(DB); _ledger = null; if (typeof _stock !== 'undefined') _stock = null;
      const atBal = (kind, list) => sum(list, d => docBalAt(kind, d, at) * fx(d));
      for (const x of DB.customers.filter(x => x.intercoCompanyId)) out.push({ from: c.id, to: x.intercoCompanyId, side: 'ar', amount: atBal('invoice', DB.invoices.filter(d => d.customerId === x.id && d.date <= at)) });
      for (const x of DB.vendors.filter(x => x.intercoCompanyId)) out.push({ from: c.id, to: x.intercoCompanyId, side: 'ap', amount: atBal('bill', DB.bills.filter(d => d.vendorId === x.id && d.date <= at)) });
    }
  } finally { DB = saved; _ledger = null; if (typeof _stock !== 'undefined') _stock = null; }
  return out;
}
function intercoReconHTML(companies, at) {
  const bal = intercoBalances(companies, at);
  if (!bal.length) return '';
  const name = id => companies.find(c => c.id === id)?.name || '(di luar grup)';
  const pairs = new Map();
  for (const b of bal) {
    const [seller, buyer] = b.side === 'ar' ? [b.from, b.to] : [b.to, b.from];
    const k = seller + '>' + buyer, p = pairs.get(k) || { seller, buyer, ar: 0, ap: 0 };
    p[b.side] += b.amount; pairs.set(k, p);
  }
  const rows = [...pairs.values()];
  return `<div class="card"><h4>Rekonsiliasi saldo antar-perusahaan per ${fmtDate(at)}</h4>${dataTable([
    { h: 'Penjual', f: p => esc(name(p.seller)) }, { h: 'Pembeli', f: p => esc(name(p.buyer)) },
    { h: 'Piutang di penjual', cls: 'num', f: p => money(p.ar, false) }, { h: 'Utang di pembeli', cls: 'num', f: p => money(p.ap, false) },
    { h: 'Selisih', cls: 'num', f: p => Math.abs(p.ar - p.ap) < 1 ? '<span class="pos">Cocok</span>' : `<span class="neg">${money(p.ar - p.ap, false)}</span>` },
  ], rows)}<p class="muted small">Selisih biasanya karena faktur/pembayaran yang belum tercermin (mis. periode lawan sudah ditutup) atau pemotongan PPh. Persediaan hasil pembelian antar-perusahaan yang belum dijual dieliminasi sebesar nilai transfer; sesuaikan laba belum terealisasi dengan jurnal bila material.</p></div>`;
}
async function drawIntercoCfg(box) {
  const cfg = DB.company.interco || {};
  const exp = DB.accounts.filter(a => ['expense', 'cogs', 'oe'].includes(a.type) && a.active !== false);
  const bank = DB.accounts.filter(a => isPayAcct(a) && a.active !== false);
  let log = [];
  try { log = (await apiFetch('GET', '/interco/log')).log || []; } catch (_) { /* abaikan */ }
  box.innerHTML = `<div class="card"><h3>Transaksi antar-perusahaan otomatis</h3>
    <p class="muted small">Faktur ke pelanggan yang terhubung dengan perusahaan grup otomatis dibuat sebagai tagihan di perusahaan tersebut (produk dicocokkan lewat SKU/nama). Pembayaran tagihan itu otomatis tercatat sebagai penerimaan di perusahaan penjual.</p>
    <form class="grid g2" data-ic-form onsubmit="return false">
      ${field('Akun beban default untuk tagihan masuk', `<select class="input" name="expenseAcct">${options(exp.map(a => ({ id: a.id, name: (a.code ? a.code + ' · ' : '') + a.name })), cfg.expenseAcct || '', { blank: 'Otomatis (beban pertama)' })}</select>`)}
      ${field('Rekening penerima untuk pembayaran masuk', `<select class="input" name="depositAcct">${options(bank.map(a => ({ id: a.id, name: (a.code ? a.code + ' · ' : '') + a.name })), cfg.depositAcct || '', { blank: 'Otomatis (rekening bank pertama)' })}</select>`)}
      <label class="check span2"><input type="checkbox" name="off" ${cfg.off ? 'checked' : ''}> Matikan pencerminan otomatis untuk perusahaan ini</label>
    </form><div class="right"><button class="btn primary" data-ic-save>Simpan</button></div>
    ${log.length ? `<h4>Aktivitas terakhir</h4>${dataTable([{ h: 'Waktu', f: l => esc(l.at.slice(0, 16).replace('T', ' ')) }, { h: 'Keterangan', f: l => `<span class="${l.ok ? '' : 'neg'}">${esc(l.msg)}</span>` }], log.slice(0, 15))}` : ''}</div>`;
  $('[data-ic-save]', box).onclick = async () => {
    const d = formData($('[data-ic-form]', box));
    try { await saveCompany(Object.assign({}, DB.company, { interco: { expenseAcct: d.expenseAcct || '', depositAcct: d.depositAcct || '', off: !!d.off } })); toast('Pengaturan antar-perusahaan disimpan'); }
    catch (e) { toast(errMsg(e), 'err'); }
  };
}
