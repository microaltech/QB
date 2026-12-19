'use strict';
/* =========================================================
   Logika fitur lanjutan: transaksi berulang, penyusutan aset,
   anggaran, proyek/lokasi, nomor faktur pajak, tutup buku
   ========================================================= */

/* ---------- Penomoran beberapa dokumen sekaligus ---------- */
function numberAllocator() {
  const next = {};
  return type => {
    if (type === 'bill') return '';
    if (next[type] == null) { const n = nextNumber(type); next[type] = +n.slice(TXN_TYPES[type].prefix.length); }
    const out = TXN_TYPES[type].prefix + next[type];
    next[type]++;
    return out;
  };
}

/* =========================================================
   Transaksi berulang
   ========================================================= */
const RECUR_TYPES = { invoice: 'Faktur', salesReceipt: 'Kuitansi penjualan', bill: 'Tagihan', expense: 'Pengeluaran', deposit: 'Setoran', transfer: 'Transfer', journal: 'Jurnal umum' };
const FREQ = { weekly: 'Mingguan', monthly: 'Bulanan', quarterly: 'Triwulanan', yearly: 'Tahunan' };
function freqLabel(r) {
  const n = num(r.every) || 1;
  const base = { weekly: 'minggu', monthly: 'bulan', quarterly: 'triwulan', yearly: 'tahun' }[r.freq] || r.freq;
  return n === 1 ? 'Setiap ' + base : `Setiap ${n} ${base}`;
}
/* Tanggal berikutnya; untuk bulanan/tahunan tetap memakai tanggal di bulan (anchorDay) */
function recurAdvance(iso, freq, every, anchorDay) {
  every = Math.max(1, num(every) || 1);
  if (freq === 'weekly') return addDays(iso, 7 * every);
  const months = freq === 'quarterly' ? 3 * every : freq === 'yearly' ? 12 * every : every;
  const ms = addMonths(iso, months);
  const last = +monthEnd(ms).slice(8);
  return ms.slice(0, 8) + String(Math.min(anchorDay || +iso.slice(8), last)).padStart(2, '0');
}
function recurEnded(r, date, count) {
  if (r.endType === 'date' && r.endDate && date > r.endDate) return true;
  if (r.endType === 'count' && num(r.endCount) && count >= num(r.endCount)) return true;
  return false;
}
/* Tanggal-tanggal yang jatuh tempo s/d `upto` (maks. 36 sekaligus) */
function recurDueDates(r, upto) {
  const out = [];
  if (r.active === false || !r.nextDate) return out;
  let d = r.nextDate, c = num(r.count);
  while (d <= upto && out.length < 36 && !recurEnded(r, d, c)) { out.push(d); c++; d = recurAdvance(d, r.freq, r.every, r.anchorDay); }
  return out;
}
/* Bangun dokumen dari templat untuk satu tanggal */
function recurBuildDoc(r, date, alloc) {
  const doc = structuredClone(r.template || {});
  delete doc.id; delete doc.attachments;
  doc.id = uid(); doc.date = date; doc.created = new Date().toISOString(); doc.recurringId = r.id;
  doc.number = alloc(r.type) || (r.type === 'bill' ? (doc.number || '') : '');
  if (r.type === 'bill') doc.number = '';
  if (r.type === 'invoice' || r.type === 'bill') doc.dueDate = addDays(date, num(doc.terms));
  if (doc.currency && doc.currency !== HOME_CUR) { const c = (DB.company.currencies || []).find(x => x.code === doc.currency); if (c) doc.fxRate = num(c.rate); }
  return doc;
}
/* Operasi untuk membuat semua kemunculan yang jatuh tempo (dipakai otomatis & manual) */
function recurOps(r, dates, alloc) {
  const ops = [], created = [];
  let next = r.nextDate, count = num(r.count);
  for (const d of dates) {
    next = recurAdvance(d, r.freq, r.every, r.anchorDay); count++;
    if (isClosedDate(d)) continue; // periode ditutup: lewati
    const doc = recurBuildDoc(r, d, alloc);
    ops.push({ coll: COLLECTION[r.type], data: doc }); created.push(doc);
  }
  const upd = Object.assign({}, r, { nextDate: next, count, lastRun: new Date().toISOString() });
  if (created.length) upd.lastDocId = created[created.length - 1].id;
  if (recurEnded(upd, next, count)) upd.active = false;
  ops.push({ coll: 'recurring', data: upd });
  return { ops, created };
}
let _recurBusy = false;
async function runRecurring({ silent = false } = {}) {
  if (_recurBusy || !DB || !can('write') || !DB.recurring.length) return 0;
  const T = todayISO();
  const due = DB.recurring.filter(r => r.mode === 'auto' && recurDueDates(r, T).length);
  if (!due.length) return 0;
  _recurBusy = true;
  let n = 0;
  try {
    const alloc = numberAllocator();
    const ops = [];
    for (const r of due) { const x = recurOps(r, recurDueDates(r, T), alloc); ops.push(...x.ops); n += x.created.length; }
    await commitBatch(ops, `Transaksi berulang otomatis: ${n} transaksi dibuat`);
    if (n && !silent) toast(`${n} transaksi berulang dibuat otomatis`);
    if (n) refresh();
  } catch (e) { n = 0; /* pengguna lain mungkin sudah memprosesnya; abaikan */ }
  finally { _recurBusy = false; }
  return n;
}
function recurringDueReminders() {
  const T = todayISO();
  return DB.recurring.filter(r => r.mode === 'reminder' && r.active !== false && r.nextDate && r.nextDate <= addDays(T, num(r.remindDays) || 0) && !recurEnded(r, r.nextDate, num(r.count)));
}
/* Templat dari transaksi yang sudah ada */
function templateFrom(type, doc) {
  const t = structuredClone(doc);
  for (const k of ['id', 'number', 'date', 'dueDate', 'created', 'recurringId', 'attachments', 'fromBank', 'estimateId', 'poId', 'fpNumber', 'soId', 'deliveryId', 'billedInvoiceId', 'approval', 'invoiceId', 'gateway', 'externalId', 'posSale']) delete t[k];
  for (const l of t.lines || []) for (const k of LINE_META) delete l[k];
  return t;
}

/* =========================================================
   Aset tetap & penyusutan
   ========================================================= */
const DEP_METHODS = { sl: 'Garis lurus', ddb: 'Saldo menurun ganda' };
const ym = iso => iso.slice(0, 7);
const ymAdd = (m, n) => addMonths(m + '-01', n).slice(0, 7);
const ymDiff = (a, b) => (+b.slice(0, 4) - +a.slice(0, 4)) * 12 + (+b.slice(5, 7) - +a.slice(5, 7));
/* Jadwal penyusutan bulanan lengkap */
function assetSchedule(a) {
  const out = [];
  const start = a.startMonth || ym(a.acquisitionDate);
  const life = Math.max(1, num(a.lifeMonths));
  const used = Math.max(0, ymDiff(ym(a.acquisitionDate), start));
  let remaining = life - used;
  let book = round2(num(a.cost) - num(a.openingAccum));
  const salvage = num(a.salvage);
  let accum = num(a.openingAccum);
  let slMonthly = remaining > 0 ? (book - salvage) / remaining : 0;
  const stop = a.disposed?.date ? ym(a.disposed.date) : a.hfs?.date && a.hfs.status !== 'cancelled' ? ymAdd(ym(a.hfs.date), 1) : null; /* PSAK 58: penyusutan berhenti saat diklasifikasikan dimiliki untuk dijual */
  /* Penurunan nilai (PSAK 48): nilai tercatat turun/naik mulai bulan berikutnya, penyusutan sisa masa manfaat dihitung ulang */
  const imp = new Map(); for (const x of a.impairments || []) { const k = ymAdd(ym(x.date), 1); imp.set(k, (imp.get(k) || 0) + num(x.amount)); }
  /* Revaluasi (PSAK 16): kebalikan penurunan nilai, nilai tercatat naik/turun mulai bulan berikutnya */
  for (const x of a.revals || []) { const k = ymAdd(ym(x.date), 1); imp.set(k, (imp.get(k) || 0) - num(x.change)); }
  let m = start;
  while (remaining > 0 && (book - salvage > 0.5 || imp.size)) {
    if (stop && m >= stop) break;
    if (imp.has(m)) { book = round2(book - imp.get(m)); imp.delete(m); slMonthly = (book - salvage) / remaining; }
    if (book - salvage <= 0.5) { if (!imp.size) break; m = ymAdd(m, 1); remaining--; continue; }
    let amt = a.method === 'ddb' ? book * 2 / life : slMonthly;
    if (remaining === 1 || book - amt < salvage) amt = book - salvage;
    amt = Math.round(amt);
    if (amt <= 0) break;
    book = round2(book - amt); accum = round2(accum + amt);
    out.push({ month: m, amount: amt, accum, book });
    m = ymAdd(m, 1); remaining--;
  }
  return out;
}
/* Penyusutan yang sudah dijurnal per aset: Map bulan → jumlah */
function depPosted(assetId) {
  const m = new Map();
  for (const j of DB.journals) {
    if (!j.depMonth) continue;
    for (const l of j.lines) if (l.assetId === assetId && num(l.credit)) m.set(j.depMonth, (m.get(j.depMonth) || 0) + num(l.credit));
  }
  return m;
}
const assetImpairTotal = a => round2((a.impairments || []).reduce((s, x) => s + num(x.amount), 0));
function assetStatus(a) {
  const posted = depPosted(a.id);
  const postedTotal = round2([...posted.values()].reduce((s, v) => s + v, 0));
  const accum = round2(num(a.openingAccum) + postedTotal);
  return { posted, postedTotal, accum, book: round2(num(a.cost) - accum) };
}
/* Operasi jurnal penyusutan untuk semua aset s/d bulan `upto` (YYYY-MM) */
function depreciationOps(upto, alloc = numberAllocator()) {
  const byMonth = new Map();
  for (const a of DB.assets) {
    if (a.active === false) continue;
    const posted = depPosted(a.id);
    for (const s of assetSchedule(a)) {
      if (s.month > upto || posted.has(s.month)) continue;
      if (!byMonth.has(s.month)) byMonth.set(s.month, []);
      byMonth.get(s.month).push({ a, amt: s.amount });
    }
  }
  const ops = [];
  for (const month of [...byMonth.keys()].sort()) {
    const date = monthEnd(month + '-01');
    if (isClosedDate(date)) continue;
    const lines = [];
    for (const { a, amt } of byMonth.get(month)) {
      lines.push({ acct: a.expenseAcct, debit: amt, credit: 0, desc: 'Penyusutan ' + a.name, assetId: a.id, partyId: '' });
      lines.push({ acct: a.accumAcct, debit: 0, credit: amt, desc: 'Akumulasi penyusutan ' + a.name, assetId: a.id, partyId: '' });
    }
    ops.push({ coll: 'journals', data: { id: uid(), number: alloc('journal'), date, memo: `Penyusutan aset tetap ${MONTHS_LONG[+month.slice(5) - 1]} ${month.slice(0, 4)}`, depMonth: month, lines, created: new Date().toISOString() } });
  }
  return ops;
}
/* Jurnal pelepasan/penjualan aset */
function disposalJournal(a, date, proceeds, proceedsAcct, alloc = numberAllocator(), extraDep = 0) {
  const st0 = assetStatus(a);
  const impT = assetImpairTotal(a);
  const revT = round2((a.revals || []).reduce((s, x) => s + num(x.change), 0));
  const st = { accum: round2(st0.accum + extraDep), book: round2(st0.book - extraDep - impT + revT) };
  const gain = round2(num(proceeds) - st.book);
  const lines = [
    { acct: a.accumAcct, debit: st.accum, credit: 0, desc: 'Hapus akumulasi ' + a.name, assetId: a.id },
    ...(impT && typeof sysAcct === 'function' && sysAcct('impair_acc') ? [{ acct: sysAcct('impair_acc').id, debit: impT, credit: 0, desc: 'Hapus akumulasi penurunan nilai ' + a.name, assetId: a.id }] : []),
    ...(num(proceeds) ? [{ acct: proceedsAcct, debit: num(proceeds), credit: 0, desc: 'Hasil penjualan ' + a.name, assetId: a.id }] : []),
    { acct: a.assetAcct, debit: 0, credit: num(a.cost), desc: 'Hapus harga perolehan ' + a.name, assetId: a.id },
    ...(typeof revalDisposalLines === 'function' ? revalDisposalLines(a) : []),
  ];
  if (gain) lines.push({ acct: sysAcct('disposal').id, debit: gain < 0 ? -gain : 0, credit: gain > 0 ? gain : 0, desc: (gain > 0 ? 'Laba' : 'Rugi') + ' pelepasan ' + a.name, assetId: a.id });
  return { id: uid(), number: alloc('journal'), date, memo: 'Pelepasan aset ' + a.name, disposalOf: a.id, lines: lines.filter(l => l.debit || l.credit), created: new Date().toISOString() };
}

/* =========================================================
   Anggaran
   ========================================================= */
function budgetMonths(b) { return Array.from({ length: 12 }, (_, i) => addMonths(b.fyStart, i)); }
function budgetAccounts() { return DB.accounts.filter(a => ['income', 'oi', 'cogs', 'expense', 'oe'].includes(a.type) && a.active !== false); }
function budgetTotal(b, acctId) { return sum(b.amounts?.[acctId] || [], v => v); }

/* =========================================================
   Proyek & lokasi
   ========================================================= */
const CLASS_KINDS = { project: 'Proyek', location: 'Lokasi' };
const classesOf = (kind, sel) => DB.classes.filter(c => c.kind === kind && (c.active !== false || c.id === sel)).sort((a, b) => a.name.localeCompare(b.name));
const className = id => byId('classes', id)?.name || '';
function classFields(doc) {
  const p = classesOf('project', doc.projectId), l = classesOf('location', doc.locationId);
  if (!p.length && !l.length) return '';
  return (p.length ? field('Proyek', `<select class="input" name="projectId"><option value="">—</option>${options(p, doc.projectId || '')}</select>`) : '') +
    (l.length ? field('Lokasi', `<select class="input" name="locationId"><option value="">—</option>${options(l, doc.locationId || '')}</select>`) : '');
}
function readClassFields(f, out) {
  if (f.projectId) out.projectId = f.projectId.value; if (f.locationId) out.locationId = f.locationId.value;
  return out;
}

/* =========================================================
   Nomor Seri Faktur Pajak (NSFP)
   ========================================================= */
function nsfpSerial(fp, prefix) { if (!fp || !prefix || !String(fp).startsWith(prefix)) return null; const n = parseInt(String(fp).slice(prefix.length), 10); return isNaN(n) ? null : n; }
function nextNSFP(exceptId) {
  const c = DB.company, prefix = c.nsfpPrefix || '';
  const start = num(c.nsfpStart), end = num(c.nsfpEnd);
  if (!prefix || !start || !end) return null;
  const used = new Set(DB.invoices.filter(i => i.id !== exceptId).map(i => nsfpSerial(i.fpNumber, prefix)).filter(x => x != null));
  for (let n = start; n <= end; n++) if (!used.has(n)) return prefix + String(n).padStart(8, '0');
  return null;
}
function nsfpRemaining() {
  const c = DB.company, prefix = c.nsfpPrefix || '';
  if (!prefix || !num(c.nsfpEnd)) return null;
  const used = DB.invoices.map(i => nsfpSerial(i.fpNumber, prefix)).filter(x => x != null && x >= num(c.nsfpStart) && x <= num(c.nsfpEnd)).length;
  return num(c.nsfpEnd) - num(c.nsfpStart) + 1 - used;
}

/* =========================================================
   Tutup buku: konfirmasi sebelum menyimpan di periode tertutup
   ========================================================= */
async function sha256Hex(s) {
  try { const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)); return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join(''); }
  catch (_) { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) | 0; return 'x' + h; }
}
/* Mengembalikan true jika boleh lanjut (dan menyiapkan API.override), false jika dibatalkan */
async function closeGuard(dates) {
  API.override = null;
  const hit = dates.filter(Boolean).some(isClosedDate);
  if (!hit) return true;
  const cd = fmtDateLong(closeDate());
  if (!can('admin')) { toast(`Buku sudah ditutup per ${cd}. Hanya admin yang dapat mengubah transaksi di periode ini.`, 'err'); return false; }
  const needPass = isRemote() ? !!API.company?.hasClosePass : !!DB.company.closeHash;
  if (!needPass) {
    if (!await confirmDialog(`Buku sudah ditutup per <b>${cd}</b>. Mengubah transaksi di periode tertutup akan mengubah laporan yang sudah final. Lanjutkan?`, { okText: 'Lanjutkan' })) return false;
    API.override = '1'; return true;
  }
  const pw = await promptDialog(`Buku sudah ditutup per <b>${cd}</b>. Masukkan password tutup buku untuk melanjutkan.`, { title: 'Periode tertutup', type: 'password', okText: 'Buka & simpan' });
  if (pw == null) return false;
  if (!isRemote()) { if (await sha256Hex(pw) !== DB.company.closeHash) { toast('Password tutup buku salah', 'err'); return false; } API.override = '1'; return true; }
  API.override = pw; return true;
}
