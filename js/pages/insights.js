'use strict';
/* =========================================================
   Wawasan bisnis:
   1) Pembuat laporan kustom (disimpan di company.customReports)
   2) Widget dasbor tambahan (anomali, pajak, pelanggan teratas, laporan kustom)
   3) Deteksi anomali (aturan statistik, dapat dijelaskan AI)
   4) Saran kategori mutasi bank dari AI
   5) Ringkasan bulanan untuk pemilik (email/WhatsApp, dijalankan server)
   ========================================================= */

/* ---------- 1) Laporan kustom ---------- */
const CR_SOURCES = { ledger: 'Buku besar (semua posting akun)', sales: 'Baris penjualan (faktur, kuitansi, nota kredit)', purchases: 'Baris pembelian (tagihan, pengeluaran, kredit pemasok)' };
const CR_DIMS = { none: 'Rincian per transaksi', account: 'Akun', acctType: 'Tipe akun', party: 'Pelanggan / pemasok', type: 'Jenis transaksi', item: 'Produk / layanan', project: 'Proyek', location: 'Lokasi', month: 'Bulan', quarter: 'Kuartal', year: 'Tahun' };
const CR_COLS = { '': 'Tidak ada (satu kolom)', month: 'Per bulan', quarter: 'Per kuartal', year: 'Per tahun' };
const CR_MEASURES = { amount: 'Jumlah (Rp)', qty: 'Kuantitas', count: 'Jumlah transaksi', dr: 'Debit', cr: 'Kredit' };
const CR_GROUP = { group: 'Laporan kustom', items: [] };
REPORTS.push(CR_GROUP);

const crList = () => Array.isArray(DB.company?.customReports) ? DB.company.customReports : [];
/* Daftarkan laporan kustom ke katalog laporan (dipanggil sebelum katalog dibaca, juga di server) */
function syncCustomReports() {
  for (const k of Object.keys(REPORT_META)) if (k.startsWith('cr_') && !crList().some(d => 'cr_' + d.id === k)) delete REPORT_META[k];
  CR_GROUP.items = crList().map(d => ['cr_' + d.id, d.name, d.desc || crDescribe(d)]);
  for (const d of crList()) {
    REPORT_META['cr_' + d.id] = { title: d.name, desc: d.desc || crDescribe(d) };
    REPORT_EXT['cr_' + d.id] = (r, ctx) => { const def = crList().find(x => x.id === d.id); if (def) crRender(r, def, ctx.range, ctx.link); };
  }
}
function crDescribe(d) {
  return `${CR_MEASURES[d.measure] || 'Jumlah'} per ${(CR_DIMS[d.rows] || '').toLowerCase()}${d.cols ? ', ' + CR_COLS[d.cols].toLowerCase() : ''} · ${CR_SOURCES[d.source]?.split(' (')[0] || ''}`;
}
const crClassName = id => (id && byId('classes', id)?.name) || '';
const crQuarter = d => `${d.slice(0, 4)}-K${Math.floor((+d.slice(5, 7) - 1) / 3) + 1}`;

/* Sumber data → baris seragam { date, type, id, num, party, acct, item, proj, loc, memo, amount, qty, dr, cr } */
function crRecords(def, range) {
  const inR = d => d >= range.from && d <= range.to;
  const out = [];
  if (def.source === 'sales' || def.source === 'purchases') {
    const sets = def.source === 'sales'
      ? [['invoice', DB.invoices, 1], ['salesReceipt', DB.salesReceipts, 1], ['creditMemo', DB.creditMemos, -1]]
      : [['bill', DB.bills, 1], ['expense', DB.expenses, 1], ['vendorCredit', DB.vendorCredits, -1]];
    for (const [type, docs, sign] of sets) for (const d of docs || []) {
      if (!inR(d.date)) continue;
      const r = fx(d);
      const party = def.source === 'sales' ? partyName('customer', d.customerId) : type === 'expense' ? (partyName(d.payeeType, d.payeeId) || (d.payeeType === 'employee' ? byId('employees', d.payeeId)?.name || '' : '')) : partyName('vendor', d.vendorId);
      for (const l of d.lines || []) {
        const it = l.itemId ? getItem(l.itemId) : null;
        const amt = def.source === 'sales' ? round2(num(l.qty) * num(l.rate)) : lineAmount(l);
        const acct = def.source === 'sales' ? (l.incAcct || it?.incomeAcct || sysAcct('income')?.id) : purchaseLineAccount(l);
        out.push({ date: d.date, type, id: d.id, num: d.number || '', party, acct, item: it?.name || l.desc || '(tanpa produk)', proj: l.projectId || d.projectId || '', loc: d.locationId || '', memo: l.desc || d.memo || '', amount: round2(sign * amt * r), qty: sign * num(l.qty ?? 1), dr: 0, cr: 0 });
      }
    }
  } else {
    for (const p of ledger()) {
      if (!inR(p.date)) continue;
      const a = getAcct(p.acct); if (!a) continue;
      const amount = isDebitNormal(a.type) ? p.dr - p.cr : p.cr - p.dr;
      out.push({ date: p.date, type: p.type, id: p.id, num: p.num || '', party: p.name || '', acct: p.acct, item: '', proj: p.proj || '', loc: p.loc || '', memo: p.memo || '', amount: round2(amount), qty: 0, dr: p.dr, cr: p.cr });
    }
  }
  const types = new Set(def.acctTypes || []), accts = new Set(def.accts || []), txTypes = new Set(def.txnTypes || []);
  const party = String(def.party || '').toLowerCase(), text = String(def.text || '').toLowerCase();
  return out.filter(x => {
    const a = getAcct(x.acct);
    if (types.size && !types.has(a?.type)) return false;
    if (accts.size && !accts.has(x.acct)) return false;
    if (txTypes.size && !txTypes.has(x.type)) return false;
    if (party && !String(x.party).toLowerCase().includes(party)) return false;
    if (text && ![x.memo, x.num, x.item].some(v => String(v).toLowerCase().includes(text))) return false;
    if (def.minAmount && Math.abs(x.amount) < num(def.minAmount)) return false;
    return true;
  });
}
function crDimValue(x, dim) {
  switch (dim) {
    case 'account': return acctLabel(getAcct(x.acct) || { name: '—' });
    case 'acctType': return ATYPE[getAcct(x.acct)?.type]?.label || '—';
    case 'party': return x.party || '(tanpa nama)';
    case 'type': return TXN_TYPES[x.type]?.label || x.type || '—';
    case 'item': return x.item || '(tanpa produk)';
    case 'project': return crClassName(x.proj) || '(tanpa proyek)';
    case 'location': return crClassName(x.loc) || '(tanpa lokasi)';
    case 'month': return x.date.slice(0, 7);
    case 'quarter': return crQuarter(x.date);
    case 'year': return x.date.slice(0, 4);
    default: return '';
  }
}
const crPeriodLabel = (k, dim) => dim === 'month' ? `${MONTHS[+k.slice(5, 7) - 1]} ${k.slice(0, 4)}` : k;
const crMeasure = (x, m) => m === 'count' ? 1 : m === 'qty' ? x.qty : m === 'dr' ? x.dr : m === 'cr' ? x.cr : x.amount;
const crFmt = (v, m) => m === 'count' || m === 'qty' ? fmtNum(round2(v)) : money(v, false);

/* Hasil: { mode:'detail', rows } atau { mode:'pivot', cols:[key], rows:[{label, v:{col:val}, total}], totals } */
function crCompute(def, range) {
  const recs = crRecords(def, range), m = def.measure || 'amount';
  if (!def.rows || def.rows === 'none') {
    const rows = recs.sort((a, b) => a.date.localeCompare(b.date) || String(a.num).localeCompare(String(b.num)));
    return { mode: 'detail', rows: def.limit ? rows.slice(0, +def.limit) : rows, total: sum(rows, x => crMeasure(x, m)), count: rows.length };
  }
  const colDim = def.cols || '';
  const map = new Map(), colSet = new Set();
  for (const x of recs) {
    const rk = crDimValue(x, def.rows), ck = colDim ? crDimValue(x, colDim) : '_';
    colSet.add(ck);
    let row = map.get(rk); if (!row) { row = { label: rk, v: {}, total: 0, n: 0 }; map.set(rk, row); }
    const val = crMeasure(x, m);
    row.v[ck] = round2((row.v[ck] || 0) + val); row.total = round2(row.total + val); row.n++;
  }
  let cols = [...colSet].sort();
  if (!colDim) cols = ['_'];
  let rows = [...map.values()];
  const timeRows = ['month', 'quarter', 'year'].includes(def.rows);
  if (def.sort === 'label' || (timeRows && def.sort !== 'value')) rows.sort((a, b) => String(a.label).localeCompare(String(b.label)));
  else rows.sort((a, b) => Math.abs(b.total) - Math.abs(a.total));
  if (def.limit && rows.length > +def.limit) {
    const rest = rows.slice(+def.limit);
    const other = { label: 'Lainnya', v: {}, total: round2(sum(rest, r => r.total)), n: sum(rest, r => r.n), other: true };
    for (const c of cols) other.v[c] = round2(sum(rest, r => r.v[c] || 0));
    rows = [...rows.slice(0, +def.limit), other];
  }
  if (timeRows) rows.forEach(r => { r.label = crPeriodLabel(r.label, def.rows); });
  const totals = {}; for (const c of cols) totals[c] = round2(sum(rows, r => r.v[c] || 0));
  return { mode: 'pivot', cols, colDim, rows, totals, total: round2(sum(rows, r => r.total)), count: recs.length };
}
function crRender(r, def, range, link) {
  const res = crCompute(def, range), m = def.measure || 'amount';
  if (res.mode === 'detail') {
    const cols = [
      { h: 'Tanggal', f: x => fmtDate(x.date), csv: x => x.date },
      { h: 'Jenis', f: x => esc(TXN_TYPES[x.type]?.label || x.type) },
      { h: 'No.', f: x => TXN_TYPES[x.type] && x.id ? link(x.type, x.id, x.num || '—') : esc(x.num) },
      { h: 'Nama', f: x => esc(x.party) },
      { h: 'Akun', f: x => esc(acctName(x.acct)) },
      ...(def.source !== 'ledger' ? [{ h: 'Produk', f: x => esc(x.item) }] : []),
      { h: 'Keterangan', f: x => esc(x.memo) },
      { h: CR_MEASURES[m], cls: 'num', f: x => crFmt(crMeasure(x, m), m), csv: x => round2(crMeasure(x, m)) },
    ];
    r.html = gridTable(cols, res.rows, `<tr class="k-grand"><td colspan="${cols.length - 1}">TOTAL (${res.count})</td><td class="num">${crFmt(res.total, m)}</td></tr>`);
    r.csv = gridCSV(cols, res.rows);
    return res;
  }
  const multi = res.cols.length > 1 || res.colDim;
  const cols = [{ h: esc(CR_DIMS[def.rows]), f: x => esc(x.label) },
    ...(multi ? res.cols.map(c => ({ h: esc(crPeriodLabel(c, res.colDim)), cls: 'num', f: x => crFmt(x.v[c] || 0, m), csv: x => round2(x.v[c] || 0) })) : []),
    { h: multi ? 'Total' : esc(CR_MEASURES[m]), cls: 'num', f: x => crFmt(x.total, m), csv: x => round2(x.total) }];
  if (def.showPct && !multi) cols.push({ h: '%', cls: 'num', f: x => res.total ? _nf.format(round2(x.total / res.total * 100)) + '%' : '', csv: x => res.total ? round2(x.total / res.total * 100) : '' });
  const foot = `<tr class="k-grand"><td>TOTAL</td>${multi ? res.cols.map(c => `<td class="num">${crFmt(res.totals[c], m)}</td>`).join('') : ''}<td class="num">${crFmt(res.total, m)}</td>${def.showPct && !multi ? '<td class="num">100%</td>' : ''}</tr>`;
  r.html = gridTable(cols, res.rows, foot);
  r.csv = gridCSV(cols, res.rows);
  return res;
}
function crClean(d) {
  const pick = (v, obj, dflt) => Object.prototype.hasOwnProperty.call(obj, v) ? v : dflt;
  const out = {
    id: d.id || uid(), name: String(d.name || '').replace(/[<>]/g, '').trim().slice(0, 80) || 'Laporan kustom', desc: String(d.desc || '').replace(/[<>]/g, '').trim().slice(0, 200),
    source: pick(d.source, CR_SOURCES, 'ledger'), rows: pick(d.rows, CR_DIMS, 'account'), cols: pick(d.cols || '', CR_COLS, ''),
    measure: pick(d.measure, CR_MEASURES, 'amount'), sort: d.sort === 'label' ? 'label' : 'value', limit: Math.max(0, Math.min(500, Math.round(num(d.limit)))) || 0,
    acctTypes: (d.acctTypes || []).filter(t => ATYPE[t]), accts: (d.accts || []).filter(Boolean), txnTypes: (d.txnTypes || []).filter(t => TXN_TYPES[t]),
    party: String(d.party || '').slice(0, 80), text: String(d.text || '').slice(0, 80), minAmount: num(d.minAmount) || 0, showPct: !!d.showPct, period: d.period || 'this_year',
  };
  if (out.source !== 'ledger' && ['dr', 'cr'].includes(out.measure)) out.measure = 'amount';
  if (out.source === 'ledger' && out.measure === 'qty') out.measure = 'amount';
  if (out.rows === out.cols) out.cols = '';
  return out;
}
const CR_TEMPLATES = [
  { name: 'Beban per pemasok per bulan', source: 'purchases', rows: 'party', cols: 'month', measure: 'amount', limit: 15 },
  { name: 'Penjualan per produk per kuartal', source: 'sales', rows: 'item', cols: 'quarter', measure: 'amount', limit: 20 },
  { name: 'Pendapatan per proyek', source: 'ledger', rows: 'project', measure: 'amount', acctTypes: ['income', 'oi'], showPct: true },
  { name: 'Beban per lokasi per bulan', source: 'ledger', rows: 'location', cols: 'month', measure: 'amount', acctTypes: ['cogs', 'expense', 'oe'] },
  { name: 'Transaksi besar (≥ Rp 10 juta)', source: 'ledger', rows: 'none', measure: 'amount', acctTypes: ['bank'], minAmount: 10000000 },
];
function pageCustomReports() {
  syncCustomReports();
  const list = crList(), a = can('admin') || can('write');
  return pageHead('Laporan Kustom', a ? `<button class="btn primary" data-cr-new>${icon('plus', 16)} Laporan baru</button>` : '', 'Susun laporan sendiri: pilih sumber data, pengelompokan baris & kolom, ukuran, dan filter. Laporan tersimpan muncul di daftar Laporan, dapat diekspor, dijadwalkan lewat email, dan disematkan ke dasbor.') +
    `<div class="card">${dataTable([
      { h: 'Nama', f: d => `<a href="#/report/cr_${d.id}?p=${d.period || 'this_year'}">${esc(d.name)}</a><div class="muted small">${esc(d.desc || crDescribe(d))}</div>` },
      { h: 'Sumber', f: d => esc(CR_SOURCES[d.source].split(' (')[0]) },
      { h: 'Periode', f: d => esc(PERIODS[d.period] || '') },
      { h: '', cls: 'right nowrap', f: d => a ? `<button class="btn sm" data-cr-edit="${d.id}">Ubah</button><button class="btn sm link" data-cr-dup="${d.id}">Duplikat</button><button class="btn sm link danger-text" data-cr-del="${d.id}">Hapus</button>` : '' },
    ], list, { empty: 'Belum ada laporan kustom.' })}</div>
    ${a ? `<h3 class="section-title">Mulai dari contoh</h3><div class="chips">${CR_TEMPLATES.map((t, i) => `<button class="chip" data-cr-tpl="${i}">${esc(t.name)}</button>`).join('')}</div>` : ''}`;
}
function openCustomReportBuilder(init) {
  const st = crClean(init || {});
  const isNew = !crList().some(d => d.id === st.id);
  const typeChecks = () => ACCOUNT_TYPES.map(t => `<label class="check"><input type="checkbox" name="acctTypes" value="${t.key}" ${st.acctTypes.includes(t.key) ? 'checked' : ''}> ${esc(t.label)}</label>`).join('');
  const txnOpts = Object.entries(TXN_TYPES).map(([k, t]) => `<option value="${k}" ${st.txnTypes.includes(k) ? 'selected' : ''}>${esc(t.label)}</option>`).join('');
  const acctOpts = DB.accounts.filter(x => x.active !== false).map(x => `<option value="${x.id}" ${st.accts.includes(x.id) ? 'selected' : ''}>${esc(acctLabel(x))}</option>`).join('');
  const sel = (name, obj, v) => `<select class="input" name="${name}">${Object.entries(obj).map(([k, l]) => `<option value="${k}" ${k === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
  const m = openModal({
    title: isNew ? 'Laporan kustom baru' : 'Ubah laporan kustom', size: 'xl',
    body: `<form data-cr-form class="cr-builder">
      <div class="grid g3">${field('Nama laporan *', `<input class="input" name="name" value="${esc(st.name)}" required>`)}${field('Sumber data', sel('source', CR_SOURCES, st.source))}${field('Periode default', sel('period', Object.fromEntries(Object.entries(PERIODS)), st.period))}</div>
      <div class="grid g4 cr-g4">${field('Baris', sel('rows', CR_DIMS, st.rows))}${field('Kolom', sel('cols', CR_COLS, st.cols))}${field('Ukuran', sel('measure', CR_MEASURES, st.measure))}${field('Urutkan', sel('sort', { value: 'Nilai terbesar', label: 'Abjad / waktu' }, st.sort))}</div>
      <div class="grid g4 cr-g4">${field('Tampilkan maks. baris (0 = semua)', `<input class="input" type="number" min="0" name="limit" value="${st.limit || 0}">`)}${field('Nama pihak memuat', `<input class="input" name="party" value="${esc(st.party)}">`)}${field('Keterangan/no./produk memuat', `<input class="input" name="text" value="${esc(st.text)}">`)}${field('Nilai minimum (absolut)', `<input class="input" type="number" min="0" name="minAmount" value="${st.minAmount || ''}">`)}</div>
      <details ${st.acctTypes.length || st.accts.length || st.txnTypes.length ? 'open' : ''}><summary>Filter akun & jenis transaksi</summary>
        <div class="cr-types">${typeChecks()}</div>
        <div class="grid g2">${field('Akun tertentu (Ctrl/⌘ untuk pilih banyak)', `<select class="input" name="accts" multiple size="6">${acctOpts}</select>`)}${field('Jenis transaksi', `<select class="input" name="txnTypes" multiple size="6">${txnOpts}</select>`)}</div>
      </details>
      <label class="check"><input type="checkbox" name="showPct" ${st.showPct ? 'checked' : ''}> Tampilkan persentase dari total (tanpa kolom periode)</label>
      ${field('Deskripsi (opsional)', `<input class="input" name="desc" value="${esc(st.desc)}">`)}
    </form>
    <h4>Pratinjau <span class="muted small" data-cr-sub></span></h4><div class="cr-preview report-paper" data-cr-prev></div>`,
    footer: `<button class="btn" data-close>Batal</button><button class="btn primary" data-cr-save>Simpan laporan</button>`,
  });
  const form = $('[data-cr-form]', m.el), prev = $('[data-cr-prev]', m.el);
  const read = () => {
    const f = new FormData(form), o = { id: st.id };
    for (const k of ['name', 'desc', 'source', 'period', 'rows', 'cols', 'measure', 'sort', 'limit', 'party', 'text', 'minAmount']) o[k] = f.get(k);
    o.acctTypes = f.getAll('acctTypes'); o.accts = f.getAll('accts'); o.txnTypes = f.getAll('txnTypes'); o.showPct = !!f.get('showPct');
    return crClean(o);
  };
  const draw = () => {
    const def = read(), range = periodRange(def.period), r = {};
    try {
      const res = crRender(r, { ...def, limit: def.limit || (def.rows === 'none' ? 50 : 0) }, range, (t, id, l) => esc(l));
      prev.innerHTML = r.html;
      $('[data-cr-sub]', m.el).textContent = `${PERIODS[def.period]} · ${res.count} baris sumber`;
    } catch (e) { prev.innerHTML = `<div class="empty neg">${esc(errMsg(e))}</div>`; }
  };
  let tmr = null;
  form.oninput = () => { clearTimeout(tmr); tmr = setTimeout(draw, 150); };
  form.onchange = form.oninput;
  draw();
  $('[data-cr-save]', m.el).onclick = async () => {
    const def = read();
    if (!def.name.trim()) return toast('Nama laporan wajib diisi', 'err');
    const list = crList().filter(d => d.id !== def.id);
    const idx = crList().findIndex(d => d.id === def.id);
    if (idx >= 0) list.splice(idx, 0, def); else list.push(def);
    try { await saveCompany({ ...DB.company, customReports: list }); syncCustomReports(); m.close(); toast('Laporan kustom disimpan'); location.hash = `#/report/cr_${def.id}?p=${def.period}`; }
    catch (e) { toast(errMsg(e), 'err'); }
  };
}
async function deleteCustomReport(id) {
  const d = crList().find(x => x.id === id); if (!d) return;
  if (!await confirmDialog(`Hapus laporan kustom <b>${esc(d.name)}</b>? Jadwal email laporan ini juga tidak akan berjalan lagi.`, { okText: 'Hapus', danger: true })) return;
  try { await saveCompany({ ...DB.company, customReports: crList().filter(x => x.id !== id) }); syncCustomReports(); toast('Laporan dihapus'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
}

/* ---------- 2) Deteksi anomali ---------- */
const ANOM_SEV = { high: { label: 'Tinggi', cls: 'st-overdue', w: 3 }, med: { label: 'Sedang', cls: 'st-partial', w: 2 }, low: { label: 'Rendah', cls: 'st-open', w: 1 } };
const ANOM_KINDS = {
  dup_bill: 'Kemungkinan tagihan ganda', dup_expense: 'Kemungkinan pengeluaran ganda', dup_number: 'Nomor dokumen ganda', unusual: 'Nilai tidak biasa',
  spike: 'Lonjakan beban', future: 'Tanggal di masa depan', gap: 'Nomor faktur terlewat', new_vendor: 'Pembayaran besar ke pemasok baru',
  below_cost: 'Dijual di bawah HPP', neg_cash: 'Saldo kas/bank negatif', round_cash: 'Pengeluaran tunai bulat besar', weekend: 'Transaksi besar di hari libur',
};
const anomDismissed = () => DB.company?.anomalyDismissed || {};
const _mean = a => a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0;
const _sd = a => { if (a.length < 2) return 0; const m = _mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const _median = a => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y), h = s.length >> 1; return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2; };

/* opts: { today, days (lihat ke belakang, default 90), all (termasuk yang diabaikan) } */
function detectAnomalies(opts = {}) {
  const T = opts.today || todayISO(), from = addDays(T, -(opts.days || 90));
  const out = [], seen = new Set();
  const push = (a) => { if (seen.has(a.key)) return; seen.add(a.key); out.push(a); };
  const recent = d => d.date >= from && d.date <= addDays(T, 366);
  const pTotal = d => round2(purchaseTotals(d).total * fx(d));
  const sTotal = d => round2(salesTotals(d).total * fx(d));
  const vendorOf = (t, d) => t === 'expense' ? (d.payeeType === 'vendor' ? d.payeeId : '') : d.vendorId;

  // a) Tagihan / pengeluaran ganda: pemasok & jumlah sama dalam 7 hari, atau nomor tagihan pemasok sama
  const byVendor = new Map();
  for (const [t, d] of [...DB.bills.map(d => ['bill', d]), ...DB.expenses.map(d => ['expense', d])]) {
    const v = vendorOf(t, d) || (t === 'expense' ? 'payee:' + (d.payeeId || d.payee || '') : ''); if (!v) continue;
    if (!byVendor.has(v)) byVendor.set(v, []);
    byVendor.get(v).push({ t, d, total: pTotal(d) });
  }
  for (const [v, list] of byVendor) {
    list.sort((a, b) => a.d.date.localeCompare(b.d.date));
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const a = list[i], b = list[j];
      if (daysBetween(a.d.date, b.d.date) > 7) break;
      if (!recent(b.d) || a.total <= 0 || Math.abs(a.total - b.total) > 0.5) continue;
      const kind = a.t === 'bill' && b.t === 'bill' ? 'dup_bill' : 'dup_expense';
      push({ key: `${kind}:${a.d.id}:${b.d.id}`, kind, sev: 'high', date: b.d.date, type: b.t, id: b.d.id, num: b.d.number || '', amount: b.total,
        party: v.startsWith('payee:') ? '' : partyName('vendor', v),
        detail: `Sama dengan ${TXN_TYPES[a.t].label.toLowerCase()} ${a.d.number || ''} tanggal ${fmtDate(a.d.date)} (${money(a.total)}) dari pihak yang sama.`, ref: { type: a.t, id: a.d.id } });
    }
    const nums = new Map();
    for (const x of list) if (x.t === 'bill' && x.d.refNo) { const k = String(x.d.refNo).trim().toLowerCase(); if (nums.has(k) && recent(x.d)) { const y = nums.get(k); push({ key: `dup_bill:ref:${y.d.id}:${x.d.id}`, kind: 'dup_bill', sev: 'high', date: x.d.date, type: 'bill', id: x.d.id, num: x.d.number || '', amount: x.total, party: partyName('vendor', v), detail: `No. referensi pemasok "${x.d.refNo}" sudah dipakai tagihan ${y.d.number || ''}.`, ref: { type: 'bill', id: y.d.id } }); } else nums.set(k, x); }
  }
  // b) Nomor faktur ganda
  const invNums = new Map();
  for (const d of DB.invoices) { const k = String(d.number || '').trim(); if (!k) continue; if (invNums.has(k)) { const y = invNums.get(k); push({ key: `dup_number:${y.id}:${d.id}`, kind: 'dup_number', sev: 'med', date: d.date, type: 'invoice', id: d.id, num: k, amount: sTotal(d), party: partyName('customer', d.customerId), detail: `Nomor ${k} juga dipakai faktur tanggal ${fmtDate(y.date)}.`, ref: { type: 'invoice', id: y.id } }); } else invNums.set(k, d); }
  // c) Nilai tidak biasa dibanding riwayat pemasok (≥ 5 transaksi sebelumnya)
  for (const [v, list] of byVendor) {
    if (v.startsWith('payee:')) continue;
    for (let i = 5; i < list.length; i++) {
      const x = list[i]; if (!recent(x.d)) continue;
      const hist = list.slice(Math.max(0, i - 24), i).map(y => y.total).filter(n => n > 0);
      if (hist.length < 5) continue;
      const mu = _mean(hist), sd = _sd(hist), med = _median(hist);
      if (x.total > mu + 3 * sd && x.total > 2.5 * med && x.total - med > 500000)
        push({ key: `unusual:${x.d.id}`, kind: 'unusual', sev: x.total > 5 * med ? 'high' : 'med', date: x.d.date, type: x.t, id: x.d.id, num: x.d.number || '', amount: x.total, party: partyName('vendor', v), detail: `${_nf.format(round2(x.total / med))}× median ${hist.length} transaksi sebelumnya dari pemasok ini (median ${money(med)}).` });
    }
  }
  // d) Pembayaran besar ke pemasok baru (transaksi pertama ≤ 90 hari & di atas persentil 90 semua pembelian)
  const allP = [...byVendor.values()].flat().map(x => x.total).filter(n => n > 0).sort((a, b) => a - b);
  const p90 = allP.length >= 10 ? allP[Math.floor(allP.length * 0.9)] : Infinity;
  for (const [v, list] of byVendor) {
    if (v.startsWith('payee:') || !list.length) continue;
    const first = list[0];
    if (!recent(first.d) || first.total < Math.max(p90, 5000000)) continue;
    push({ key: `new_vendor:${first.d.id}`, kind: 'new_vendor', sev: 'med', date: first.d.date, type: first.t, id: first.d.id, num: first.d.number || '', amount: first.total, party: partyName('vendor', v), detail: `Transaksi pertama dengan pemasok ini dan termasuk 10% pembelian terbesar. Periksa data rekening & keabsahan pemasok.` });
  }
  // e) Lonjakan beban per akun: bulan berjalan/terakhir vs rata-rata 6 bulan sebelumnya
  const curM = T.slice(0, 7), lastFull = addMonths(T, -1).slice(0, 7);
  const monthSum = new Map();
  for (const p of ledger()) {
    const a = getAcct(p.acct); if (!a || !['cogs', 'expense', 'oe'].includes(a.type)) continue;
    const k = p.acct + '|' + p.date.slice(0, 7); monthSum.set(k, (monthSum.get(k) || 0) + p.dr - p.cr);
  }
  for (const a of DB.accounts.filter(x => ['expense', 'oe'].includes(x.type))) {
    for (const mo of [curM, lastFull]) {
      const v = monthSum.get(a.id + '|' + mo) || 0; if (v <= 0) continue;
      const hist = []; for (let i = 1; i <= 6; i++) hist.push(monthSum.get(a.id + '|' + addMonths(mo + '-01', -i).slice(0, 7)) || 0);
      const nz = hist.filter(x => x > 0); if (nz.length < 3) continue;
      const avg = _mean(hist);
      if (v > 2 * avg && v - avg > 1000000) {
        push({ key: `spike:${a.id}:${mo}`, kind: 'spike', sev: v > 4 * avg ? 'high' : 'med', date: monthEnd(mo + '-01') > T ? T : monthEnd(mo + '-01'), acct: a.id, amount: round2(v), party: '', num: '', href: `#/account/${a.id}?p=custom&from=${mo}-01&to=${monthEnd(mo + '-01')}`,
          detail: `${esc(a.name)} ${periodName(mo)}: ${money(v)} = ${_nf.format(round2(v / avg))}× rata-rata 6 bulan sebelumnya (${money(avg)}).${mo === curM ? ' Bulan berjalan.' : ''}` });
        break;
      }
    }
  }
  // f) Tanggal jauh di masa depan
  const lim = addDays(T, 7);
  for (const t of allTxns()) if (t.date > lim && !['estimate', 'purchaseOrder', 'salesOrder'].includes(t.type))
    push({ key: `future:${t.type}:${t.id}`, kind: 'future', sev: t.date > addDays(T, 60) ? 'high' : 'low', date: t.date, type: t.type, id: t.id, num: t.num || '', amount: t.total, party: t.party || '', detail: `Bertanggal ${fmtDate(t.date)}, ${daysBetween(T, t.date)} hari dari hari ini. Mungkin salah ketik tahun/bulan.` });
  // g) Nomor faktur terlewat (urutan numerik dengan awalan sama, 200 terakhir)
  const seq = new Map();
  for (const d of DB.invoices) { const mm = String(d.number || '').match(/^(.*?)(\d+)$/); if (!mm) continue; const k = mm[1]; if (!seq.has(k)) seq.set(k, []); seq.get(k).push({ n: +mm[2], w: mm[2].length, d }); }
  for (const [pre, list] of seq) {
    if (list.length < 5) continue;
    list.sort((a, b) => a.n - b.n);
    const tail = list.slice(-200);
    for (let i = 1; i < tail.length; i++) {
      const gap = tail[i].n - tail[i - 1].n;
      if (gap > 1 && gap <= 20 && recent(tail[i].d)) {
        const miss = []; for (let n = tail[i - 1].n + 1; n < tail[i].n && miss.length < 5; n++) miss.push(pre + String(n).padStart(tail[i].w, '0'));
        push({ key: `gap:${pre}${tail[i - 1].n}-${tail[i].n}`, kind: 'gap', sev: 'low', date: tail[i].d.date, type: 'invoice', id: tail[i].d.id, num: tail[i].d.number, amount: 0, party: '', detail: `Tidak ada faktur bernomor ${miss.join(', ')}${gap - 1 > miss.length ? ', …' : ''} (${gap - 1} nomor). Faktur dihapus atau penomoran manual?` });
      }
    }
  }
  // h) Penjualan di bawah HPP (produk persediaan)
  for (const d of [...DB.invoices.map(x => ['invoice', x]), ...DB.salesReceipts.map(x => ['salesReceipt', x])]) {
    const [t, doc] = d; if (!recent(doc)) continue;
    const r = fx(doc), bad = [];
    for (const l of doc.lines || []) { const it = l.itemId && getItem(l.itemId); if (!it || it.type !== 'inventory' || !num(it.cost) || !num(l.qty)) continue; const price = num(l.rate) * r * (1 - num(l.discPct || 0) / 100); if (price < num(it.cost) - 0.01) bad.push(`${it.name} (${money(price)} < HPP ${money(it.cost)})`); }
    if (bad.length) push({ key: `below_cost:${doc.id}`, kind: 'below_cost', sev: 'med', date: doc.date, type: t, id: doc.id, num: doc.number || '', amount: sTotal(doc), party: partyName('customer', doc.customerId), detail: bad.slice(0, 3).join('; ') + (bad.length > 3 ? '; …' : '') });
  }
  // i) Saldo kas/bank negatif
  for (const a of DB.accounts.filter(x => x.type === 'bank' && x.active !== false)) {
    const b = acctBalance(a.id, null, T);
    if (b < -0.5) push({ key: `neg_cash:${a.id}:${T.slice(0, 7)}`, kind: 'neg_cash', sev: 'high', date: T, acct: a.id, amount: round2(b), party: '', num: '', href: `#/account/${a.id}`, detail: `${esc(a.name)} bersaldo ${money(b)} di buku. Ada penerimaan yang belum dicatat atau pengeluaran tercatat ganda?` });
  }
  // j) Pengeluaran tunai bulat besar & transaksi besar di hari Minggu/libur
  const holidays = new Set((DB.company.hr?.holidays || DB.company.holidays || []).map(h => h.date || h));
  for (const d of DB.expenses) {
    if (!recent(d)) continue;
    const pa = getAcct(d.payAcct), tot = pTotal(d);
    if (pa && /kas|cash|tunai|petty/i.test(pa.name) && tot >= 5000000 && tot % 1000000 === 0)
      push({ key: `round_cash:${d.id}`, kind: 'round_cash', sev: 'low', date: d.date, type: 'expense', id: d.id, num: d.number || '', amount: tot, party: partyName(d.payeeType, d.payeeId), detail: `Dibayar tunai dari ${esc(pa.name)} dengan jumlah bulat. Pastikan ada bukti/nota.` });
    const dow = parseISO(d.date).getDay();
    if ((dow === 0 || holidays.has(d.date)) && tot >= Math.max(p90 === Infinity ? 10000000 : p90, 5000000))
      push({ key: `weekend:${d.id}`, kind: 'weekend', sev: 'low', date: d.date, type: 'expense', id: d.id, num: d.number || '', amount: tot, party: partyName(d.payeeType, d.payeeId), detail: `Pengeluaran besar pada ${dow === 0 ? 'hari Minggu' : 'hari libur'}.` });
  }
  const dis = anomDismissed();
  return out.filter(a => opts.all || !dis[a.key]).map(a => ({ ...a, title: ANOM_KINDS[a.kind], dismissed: !!dis[a.key] }))
    .sort((a, b) => ANOM_SEV[b.sev].w - ANOM_SEV[a.sev].w || b.date.localeCompare(a.date));
}
const anomLink = a => a.type && a.id && TXN_TYPES[a.type] ? `<a href="#" data-open="${a.type}" data-id="${a.id}">${esc(TXN_TYPES[a.type].label)} ${esc(a.num || '')}</a>` : a.href ? `<a href="${a.href}">${a.acct ? esc(acctName(a.acct)) : 'Lihat'}</a>` : '';
function anomQuestion(a) {
  return `Tolong periksa temuan anomali berikut di pembukuan kami dan jelaskan kemungkinan penyebab serta langkah pemeriksaannya: "${a.title}" — ${String(a.detail).replace(/<[^>]+>/g, '')}${a.num ? ` Dokumen: ${TXN_TYPES[a.type]?.label || ''} ${a.num}` : ''}${a.party ? `, pihak ${a.party}` : ''}, tanggal ${a.date}, jumlah ${money(a.amount)}.`;
}
function pageAnomalies(params) {
  const days = [30, 90, 180, 365].includes(+params.days) ? +params.days : 90;
  const showAll = params.show === 'all';
  const list = detectAnomalies({ days, all: showAll });
  const counts = { high: 0, med: 0, low: 0 }; list.filter(a => !a.dismissed).forEach(a => counts[a.sev]++);
  const w = can('write');
  return pageHead('Deteksi Anomali', `<a class="btn" href="#/report/anomalies">${icon('chart', 16)} Sebagai laporan</a>`, 'Pemeriksaan otomatis atas transaksi yang tidak biasa: kemungkinan ganda, nilai menyimpang dari riwayat, lonjakan beban, nomor terlewat, tanggal keliru, dan lainnya. Temuan bukan berarti kesalahan — tinjau lalu abaikan bila wajar.') +
    `<div class="filters" data-filters>
      <label class="inline-field"><span>Periode tinjauan</span><select class="input" name="days">${[30, 90, 180, 365].map(d => `<option value="${d}" ${d === days ? 'selected' : ''}>${d} hari terakhir</option>`).join('')}</select></label>
      <label class="inline-field"><span>Tampilkan</span><select class="input" name="show"><option value="">Belum ditinjau</option><option value="all" ${showAll ? 'selected' : ''}>Termasuk yang diabaikan</option></select></label>
      <div class="grow"></div>${Object.entries(counts).map(([k, n]) => `<span class="pill ${ANOM_SEV[k].cls}">${ANOM_SEV[k].label}: ${n}</span>`).join(' ')}
    </div>
    <div class="card">${dataTable([
      { h: 'Tingkat', f: a => `<span class="pill ${ANOM_SEV[a.sev].cls}">${ANOM_SEV[a.sev].label}</span>` },
      { h: 'Temuan', f: a => `<b>${esc(a.title)}</b><div class="small">${a.detail}</div>` },
      { h: 'Tanggal', f: a => fmtDate(a.date) },
      { h: 'Dokumen', f: a => anomLink(a) + (a.party ? `<div class="muted small">${esc(a.party)}</div>` : '') },
      { h: 'Jumlah', cls: 'num', f: a => a.amount ? money(a.amount) : '' },
      { h: '', cls: 'right nowrap', f: a => `${isRemote() ? `<button class="btn sm link" data-anom-ai="${esc(a.key)}">Jelaskan (AI)</button>` : ''}${w ? (a.dismissed ? `<button class="btn sm link" data-anom-undo="${esc(a.key)}">Tinjau lagi</button>` : `<button class="btn sm" data-anom-dismiss="${esc(a.key)}">Wajar, abaikan</button>`) : ''}` },
    ], list, { empty: '<b>Tidak ada anomali.</b> Pembukuan periode ini terlihat wajar. 🎉', rowAttr: a => a.dismissed ? 'class="muted"' : '' })}</div>`;
}
async function setAnomDismissed(key, undo) {
  const cur = { ...anomDismissed() };
  if (undo) delete cur[key]; else cur[key] = { at: todayISO(), by: API.user?.name || '' };
  // buang catatan lama (> 400 hari)
  for (const [k, v] of Object.entries(cur)) if (v.at && v.at < addDays(todayISO(), -400)) delete cur[k];
  await saveCompany({ ...DB.company, anomalyDismissed: cur });
  toast(undo ? 'Temuan dikembalikan' : 'Temuan diabaikan'); refresh();
}
REPORTS.find(g => g.group === 'Analisis')?.items.push(['anomalies', 'Deteksi Anomali', 'Transaksi tidak biasa: kemungkinan ganda, nilai menyimpang, lonjakan beban, nomor terlewat.']);
REPORT_META.anomalies = { title: 'Deteksi Anomali', desc: '' };
REPORT_EXT.anomalies = (r, { range, link }) => {
  const days = Math.max(7, Math.min(730, daysBetween(range.from, range.to) + 1));
  const rows = detectAnomalies({ today: range.to > todayISO() ? todayISO() : range.to, days });
  const cols = [{ h: 'Tingkat', f: a => ANOM_SEV[a.sev].label }, { h: 'Temuan', f: a => esc(a.title) }, { h: 'Rincian', f: a => a.detail }, { h: 'Tanggal', f: a => fmtDate(a.date), csv: a => a.date },
    { h: 'Dokumen', f: a => a.type && a.id && TXN_TYPES[a.type] ? link(a.type, a.id, `${TXN_TYPES[a.type].label} ${a.num || ''}`) : '', csv: a => a.num || '' }, { h: 'Pihak', f: a => esc(a.party || '') }, { h: 'Jumlah', cls: 'num', f: a => a.amount ? money(a.amount, false) : '', csv: a => round2(a.amount || 0) }];
  r.html = rows.length ? gridTable(cols, rows) : '<div class="empty">Tidak ada anomali pada periode ini.</div>'; r.csv = gridCSV(cols, rows);
};

/* ---------- 3) Widget dasbor tambahan ---------- */
DASH_WIDGETS.push(
  { key: 'anomalies', title: 'Anomali', render() {
    const list = detectAnomalies({ days: 90 }), top = list.slice(0, 5);
    return `<div class="card-head"><h3>Anomali</h3><a href="#/anomalies" class="muted">${list.length ? list.length + ' temuan →' : 'Detail →'}</a></div>
      ${top.length ? `<ul class="dash-list">${top.map(a => `<li><span class="pill ${ANOM_SEV[a.sev].cls}">${ANOM_SEV[a.sev].label}</span><span><b>${esc(a.title)}</b><small>${anomLink(a) || ''} ${a.amount ? money(a.amount) : ''}</small></span></li>`).join('')}</ul>` : '<div class="empty sm">Tidak ada transaksi tidak biasa dalam 90 hari terakhir.</div>'}`;
  } },
  { key: 'tax', title: 'Tenggat pajak', render() {
    const T = todayISO(), list = typeof taxDeadlines === 'function' ? taxDeadlines(T, addDays(T, 45)).filter(t => taxStatus(t, T).key !== 'paid').slice(0, 6) : [];
    return `<div class="card-head"><h3>Tenggat pajak</h3><a href="#/tax-calendar" class="muted">Kalender →</a></div>
      ${list.length ? `<ul class="dash-list">${list.map(t => { const d = daysBetween(T, t.date); return `<li><span class="pill ${d < 0 ? 'st-overdue' : d <= 3 ? 'st-partial' : 'st-open'}">${d < 0 ? 'Lewat' : d === 0 ? 'Hari ini' : d + ' hari'}</span><span><b>${esc(t.label)}</b><small>${fmtDate(t.date)}${t.amount ? ' · ' + money(t.amount) : ''}</small></span></li>`; }).join('')}</ul>` : '<div class="empty sm">Tidak ada tenggat pajak terbuka 45 hari ke depan.</div>'}`;
  } },
  { key: 'topCustomers', title: 'Pelanggan teratas', render(ctx) {
    const map = new Map();
    for (const d of [...DB.invoices, ...DB.salesReceipts]) if (d.date >= ctx.from && d.date <= ctx.to) map.set(d.customerId, (map.get(d.customerId) || 0) + salesTotals(d).subtotal * fx(d));
    for (const d of DB.creditMemos) if (d.date >= ctx.from && d.date <= ctx.to) map.set(d.customerId, (map.get(d.customerId) || 0) - salesTotals(d).subtotal * fx(d));
    const rows = [...map.entries()].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).slice(0, 6), max = Math.max(1, ...rows.map(r => r[1]));
    return `<div class="card-head"><h3>Pelanggan teratas</h3><span class="muted">${PERIODS[ctx.period]}</span></div>
      <div class="hbars">${rows.length ? rows.map(([id, v]) => hbar(partyName('customer', id) || '—', v, max, 'var(--seq-1)')).join('') : '<div class="empty sm">Belum ada penjualan pada periode ini.</div>'}</div>`;
  } },
  { key: 'cashRunway', title: 'Posisi kas', render() {
    const T = todayISO(), banks = DB.accounts.filter(a => a.type === 'bank' && a.active !== false);
    const cash = sum(banks, a => acctBalance(a.id));
    let burn = 0; for (let i = 1; i <= 3; i++) { const s = addMonths(T.slice(0, 8) + '01', -i), r = plSummary(s, monthEnd(s)); burn += (r.cogs + r.expense + r.oe) - (r.income + r.oi); }
    burn = burn / 3;
    return `<div class="card-head"><h3>Posisi kas</h3><a href="#/report/cf_forecast" class="muted">Proyeksi →</a></div>
      <div class="hero"><span class="muted">Kas & bank</span><strong class="${cash < 0 ? 'neg' : ''}">${money(cash)}</strong></div>
      <p class="muted small">${burn > 0 ? `Rata-rata rugi 3 bulan terakhir ${money(burn)}/bulan — kas cukup ± <b>${cash > 0 ? _nf.format(Math.floor(cash / burn * 10) / 10) : 0} bulan</b>.` : 'Usaha mencetak laba rata-rata 3 bulan terakhir — kas tidak tergerus operasi.'}</p>`;
  } },
);
/* Laporan kustom sebagai widget (ditambahkan dinamis) */
function customReportWidgets() {
  return crList().map(d => ({ key: 'cr:' + d.id, title: d.name, custom: true, render(ctx) {
    const def = crList().find(x => x.id === d.id); if (!def) return '';
    const res = crCompute({ ...def, cols: '', limit: def.rows === 'none' ? 8 : 6 }, periodRange(def.period || ctx.period));
    const m = def.measure;
    const body = res.mode === 'detail'
      ? dataTable([{ h: 'Tanggal', f: x => fmtDate(x.date) }, { h: 'Nama', f: x => esc(x.party || x.memo) }, { h: CR_MEASURES[m], cls: 'num', f: x => crFmt(crMeasure(x, m), m) }], res.rows)
      : `<div class="hbars">${res.rows.length ? res.rows.map(r => `<div class="hbar"><div class="hbar-top"><span>${esc(r.label)}</span><b>${crFmt(r.total, m)}</b></div><div class="hbar-track"><div class="hbar-fill" style="width:${Math.max(0, Math.abs(r.total) / Math.max(1, ...res.rows.map(x => Math.abs(x.total))) * 100)}%;background:var(--seq-1)"></div></div></div>`).join('') : '<div class="empty sm">Tidak ada data.</div>'}</div>`;
    return `<div class="card-head"><h3>${esc(def.name)}</h3><a href="#/report/cr_${def.id}?p=${def.period || ctx.period}" class="muted">${esc(PERIODS[def.period] || '')} →</a></div>${body}`;
  } }));
}

/* ---------- 4) Saran kategori mutasi bank (AI) ---------- */
const AI_BANK_SUGG = {};
async function aiCategorizeBank(acctId) {
  const st = await aiStatus();
  if (!st.enabled) return toast(st.local ? 'Saran AI memerlukan mode server' : 'Asisten AI belum diaktifkan di server', 'err');
  const taken = matchedKeys(acctId);
  const ids = DB.bankLines.filter(l => l.acct === acctId && l.status === 'review' && !AI_BANK_SUGG[l.id] && !suggestFor(l, taken).decision).slice(0, 40).map(l => l.id);
  if (!ids.length) return toast('Semua mutasi sudah punya saran kategori atau kecocokan');
  toast(`Meminta saran AI untuk ${ids.length} mutasi…`);
  const r = await apiFetch('POST', '/ai/categorize', { lineIds: ids });
  let n = 0;
  for (const s of r.results || []) if (s.acct) { AI_BANK_SUGG[s.id] = s; n++; }
  toast(n ? `${n} saran AI ditambahkan — periksa sebelum menerima` : 'AI tidak menemukan kategori yang cukup yakin');
  refresh();
}

/* ---------- 5) Ringkasan bulanan untuk pemilik ---------- */
function ownerSummary(month) {
  const s = month + '-01', e = monthEnd(s), ps = addMonths(s, -1), pe = monthEnd(ps), ys = addMonths(s, -12), ye = monthEnd(ys);
  const cur = plSummary(s, e), prev = plSummary(ps, pe), ly = plSummary(ys, ye);
  const fig = r => ({ income: round2(r.income + r.oi), expense: round2(r.cogs + r.expense + r.oe), gross: round2(r.income - r.cogs), net: round2(r.net) });
  const banks = DB.accounts.filter(a => a.type === 'bank' && a.active !== false);
  const cashEnd = round2(sum(banks, a => acctBalance(a.id, null, e))), cashStart = round2(sum(banks, a => acctBalance(a.id, null, addDays(s, -1))));
  const ar = sysAcct('ar'), ap = sysAcct('ap');
  const invs = DB.invoices.filter(d => d.date <= e).map(d => ({ d, b: docBalAt('invoice', d, e) * fx(d) })).filter(x => x.b > 0.5);
  const overdue = round2(sum(invs.filter(x => (x.d.dueDate || x.d.date) < e), x => x.b));
  const custMap = new Map();
  for (const d of [...DB.invoices, ...DB.salesReceipts]) if (d.date >= s && d.date <= e) custMap.set(d.customerId, (custMap.get(d.customerId) || 0) + salesTotals(d).subtotal * fx(d));
  const topCustomers = [...custMap.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([id, v]) => ({ name: partyName('customer', id) || '—', amount: round2(v) }));
  const bal = balancesMap(s, e);
  const topExpenses = DB.accounts.filter(a => ['cogs', 'expense', 'oe'].includes(a.type)).map(a => ({ name: a.name, amount: round2(bal[a.id] || 0) })).filter(x => x.amount > 0).sort((a, b) => b.amount - a.amount).slice(0, 3);
  const nm = addMonths(s, 1);
  const taxes = typeof taxDeadlines === 'function' ? taxDeadlines(nm, monthEnd(nm)).filter(t => t.action === 'setor' || t.amount).slice(0, 6).map(t => ({ label: t.label, date: t.date, amount: t.amount })) : [];
  const anomalies = detectAnomalies({ today: e < todayISO() ? e : todayISO(), days: 31 });
  const c = fig(cur), p = fig(prev), y = fig(ly);
  const pct = (a, b) => b ? round2((a - b) / Math.abs(b) * 100) : null;
  const highlights = [];
  if (pct(c.income, p.income) != null) highlights.push(`Pendapatan ${c.income >= p.income ? 'naik' : 'turun'} ${_nf.format(Math.abs(pct(c.income, p.income)))}% dibanding bulan lalu.`);
  if (y.income && pct(c.income, y.income) != null) highlights.push(`Dibanding ${periodName(ys.slice(0, 7))}: ${c.income >= y.income ? '+' : ''}${_nf.format(pct(c.income, y.income))}%.`);
  if (c.income) highlights.push(`Margin laba bersih ${_nf.format(round2(c.net / c.income * 100))}%.`);
  if (overdue > 0) highlights.push(`Piutang lewat jatuh tempo ${money(overdue)} — tindak lanjuti penagihan.`);
  if (cashEnd < cashStart) highlights.push(`Kas berkurang ${money(cashStart - cashEnd)} selama bulan ini.`);
  if (anomalies.length) highlights.push(`${anomalies.length} transaksi tidak biasa perlu ditinjau.`);
  return {
    month, label: periodName(month), company: DB.company.name, cur: c, prev: p, lastYear: y,
    cash: { start: cashStart, end: cashEnd, change: round2(cashEnd - cashStart) },
    ar: round2(ar ? acctBalance(ar.id, null, e) : 0), ap: round2(ap ? acctBalance(ap.id, null, e) : 0), overdue,
    topCustomers, topExpenses, taxes, anomalies: anomalies.slice(0, 5).map(a => ({ title: a.title, detail: String(a.detail).replace(/<[^>]+>/g, ''), amount: a.amount, sev: a.sev })), anomalyCount: anomalies.length, highlights,
  };
}
const _rp = n => (n < 0 ? '-' : '') + 'Rp ' + Math.round(Math.abs(n)).toLocaleString('id-ID');
const _chg = (a, b) => b > 0 && a >= 0 ? ` (${a >= b ? '▲' : '▼'} ${Math.abs(Math.round((a - b) / Math.abs(b) * 100))}%)` : '';
function ownerSummaryText(s, narrative) {
  const L = [];
  L.push(`*Ringkasan ${s.label} — ${s.company}*`, '');
  if (narrative) L.push(narrative, '');
  L.push(`Pendapatan: ${_rp(s.cur.income)}${_chg(s.cur.income, s.prev.income)}`, `Beban: ${_rp(s.cur.expense)}${_chg(s.cur.expense, s.prev.expense)}`, `Laba bersih: *${_rp(s.cur.net)}*${_chg(s.cur.net, s.prev.net)}`, '');
  L.push(`Kas & bank akhir bulan: ${_rp(s.cash.end)} (${s.cash.change >= 0 ? '+' : ''}${_rp(s.cash.change)})`, `Piutang: ${_rp(s.ar)}${s.overdue ? ` — lewat jatuh tempo ${_rp(s.overdue)}` : ''}`, `Utang: ${_rp(s.ap)}`);
  if (s.topCustomers.length) L.push('', 'Pelanggan teratas: ' + s.topCustomers.map(x => `${x.name} ${_rp(x.amount)}`).join('; '));
  if (s.topExpenses.length) L.push('Beban terbesar: ' + s.topExpenses.map(x => `${x.name} ${_rp(x.amount)}`).join('; '));
  if (s.taxes.length) L.push('', 'Pajak bulan depan: ' + s.taxes.map(t => `${t.label} ${t.date.split('-').reverse().join('/')}${t.amount ? ' ' + _rp(t.amount) : ''}`).join('; '));
  if (s.highlights.length) L.push('', ...s.highlights.map(h => '• ' + h));
  return L.join('\n');
}
function ownerSummaryHTML(s, narrative) {
  const row = (l, v, prev, strong) => `<tr><td style="padding:6px 10px;border-bottom:1px solid #eee">${l}</td><td style="padding:6px 10px;border-bottom:1px solid #eee;text-align:right">${strong ? '<b>' : ''}${esc(_rp(v))}${strong ? '</b>' : ''}</td><td style="padding:6px 10px;border-bottom:1px solid #eee;text-align:right;color:#666">${prev == null ? '' : esc(_rp(prev))}</td></tr>`;
  const list = (title, rows) => rows.length ? `<h3 style="font-size:15px;margin:18px 0 6px">${title}</h3><ul style="margin:0;padding-left:18px">${rows.join('')}</ul>` : '';
  return `<div style="font-family:Arial,sans-serif;font-size:14px;color:#222;max-width:640px">
    <h2 style="font-size:18px;margin:0 0 4px">Ringkasan ${esc(s.label)}</h2><div style="color:#666;margin-bottom:12px">${esc(s.company)}</div>
    ${narrative ? `<p style="background:#f5f7fb;padding:10px 12px;border-radius:6px">${esc(narrative).replace(/\n/g, '<br>')}</p>` : ''}
    <table style="border-collapse:collapse;width:100%"><thead><tr><th style="text-align:left;padding:6px 10px"></th><th style="text-align:right;padding:6px 10px">${esc(s.label)}</th><th style="text-align:right;padding:6px 10px;color:#666">Bulan lalu</th></tr></thead><tbody>
      ${row('Pendapatan', s.cur.income, s.prev.income)}${row('Beban', s.cur.expense, s.prev.expense)}${row('Laba bersih', s.cur.net, s.prev.net, true)}
      ${row('Kas & bank akhir bulan', s.cash.end, s.cash.start)}${row('Piutang usaha', s.ar)}${row('— lewat jatuh tempo', s.overdue)}${row('Utang usaha', s.ap)}
    </tbody></table>
    ${list('Sorotan', s.highlights.map(h => `<li>${esc(h)}</li>`))}
    ${list('Pelanggan teratas', s.topCustomers.map(x => `<li>${esc(x.name)} — ${esc(_rp(x.amount))}</li>`))}
    ${list('Beban terbesar', s.topExpenses.map(x => `<li>${esc(x.name)} — ${esc(_rp(x.amount))}</li>`))}
    ${list('Tenggat pajak bulan depan', s.taxes.map(t => `<li>${esc(t.label)} — ${esc(t.date.split('-').reverse().join('/'))}${t.amount ? ' — ' + esc(_rp(t.amount)) : ''}</li>`))}
    ${list(`Perlu ditinjau (${s.anomalyCount})`, s.anomalies.map(a => `<li><b>${esc(a.title)}</b>: ${esc(a.detail)}</li>`))}
  </div>`;
}
/* Dipanggil server: paket siap kirim */
function ownerSummaryPack(month, narrative) {
  const s = ownerSummary(month);
  return { summary: s, subject: `Ringkasan bisnis ${s.label} · ${s.company}`, text: ownerSummaryText(s, narrative), html: ownerSummaryHTML(s, narrative) };
}
const OS_DEFAULT = { enabled: false, day: 1, emails: [], admins: true, wa: [], ai: false };
const osCfg = () => ({ ...OS_DEFAULT, ...(DB.company.ownerSummary || {}) });
function drawOwnerSummaryCfg(box) {
  const c = osCfg(), last = addMonths(todayISO().slice(0, 8) + '01', -1).slice(0, 7);
  box.innerHTML = `<div class="card"><h3>Ringkasan bulanan untuk pemilik</h3>
    <p class="muted small">Setiap awal bulan server mengirim ringkasan bulan sebelumnya — pendapatan, beban, laba, kas, piutang/utang, pelanggan & beban terbesar, tenggat pajak, dan temuan anomali — lewat email dan/atau WhatsApp.</p>
    <form data-os-form><label class="check"><input type="checkbox" name="enabled" ${c.enabled ? 'checked' : ''}> Aktifkan pengiriman otomatis</label>
    <div class="grid g3">${field('Kirim pada tanggal', `<input class="input" type="number" min="1" max="28" name="day" value="${c.day}">`)}
      ${field('Email tambahan (pisahkan koma)', `<input class="input" name="emails" value="${esc((c.emails || []).join(', '))}" placeholder="pemilik@contoh.com">`)}
      ${field('Nomor WhatsApp (pisahkan koma)', `<input class="input" name="wa" value="${esc((c.wa || []).join(', '))}" placeholder="0812…">`)}</div>
    <label class="check"><input type="checkbox" name="admins" ${c.admins ? 'checked' : ''}> Kirim juga ke semua admin</label>
    <label class="check"><input type="checkbox" name="ai" ${c.ai ? 'checked' : ''}> Tambahkan paragraf analisis dari asisten AI (bila aktif di server)</label>
    <div class="filters"><button class="btn primary" type="submit">Simpan</button><button class="btn" type="button" data-os-preview="${last}">Pratinjau ${esc(periodName(last))}</button>${isRemote() ? `<button class="btn" type="button" data-os-send="${last}">${icon('mail', 16)} Kirim sekarang</button>` : ''}</div></form></div>`;
  const f = $('[data-os-form]', box);
  f.onsubmit = async e => {
    e.preventDefault();
    const d = new FormData(f), split = v => String(v || '').split(/[,;\s]+/).map(x => x.trim()).filter(Boolean);
    const emails = split(d.get('emails')); const badE = emails.find(x => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x));
    if (badE) return toast('Email tidak valid: ' + badE, 'err');
    const next = { enabled: !!d.get('enabled'), day: Math.max(1, Math.min(28, Math.round(num(d.get('day')) || 1))), emails, wa: split(d.get('wa')), admins: !!d.get('admins'), ai: !!d.get('ai') };
    if (next.enabled && !next.emails.length && !next.admins && !next.wa.length) return toast('Isi minimal satu penerima', 'err');
    try { await saveCompany({ ...DB.company, ownerSummary: next }); toast('Pengaturan ringkasan disimpan'); } catch (err) { toast(errMsg(err), 'err'); }
  };
}
function previewOwnerSummary(month) {
  const p = ownerSummaryPack(month);
  openModal({ title: p.subject, size: 'lg', body: `<nav class="tabs"><a href="#" class="active" data-os-tab="html">Email</a><a href="#" data-os-tab="text">WhatsApp</a></nav><div data-os-body>${p.html}</div><pre class="os-text" data-os-wa hidden>${esc(p.text)}</pre>`, footer: '<button class="btn" data-close>Tutup</button>' });
}
async function sendOwnerSummary(month) {
  if (!await confirmDialog(`Kirim ringkasan <b>${esc(periodName(month))}</b> sekarang ke penerima yang diatur?`, { okText: 'Kirim' })) return;
  const r = await apiFetch('POST', '/owner-summary/send', { month });
  toast(`Ringkasan terkirim: ${r.email || 0} email, ${r.wa || 0} WhatsApp${r.failed ? `, ${r.failed} gagal` : ''}`, r.failed ? 'err' : undefined);
}

/* ---------- Klik ---------- */
CLICK_EXT.push(
  ['[data-cr-new]', (x, e, { W }) => W(() => openCustomReportBuilder(null))],
  ['[data-cr-tpl]', (x, e, { W }) => W(() => openCustomReportBuilder({ ...CR_TEMPLATES[+x.dataset.crTpl], id: uid() }))],
  ['[data-cr-edit]', (x, e, { W }) => W(() => openCustomReportBuilder(crList().find(d => d.id === x.dataset.crEdit)))],
  ['[data-cr-dup]', (x, e, { W }) => W(() => { const d = crList().find(y => y.id === x.dataset.crDup); openCustomReportBuilder({ ...d, id: uid(), name: d.name + ' (salinan)' }); })],
  ['[data-cr-del]', (x, e, { W }) => W(() => deleteCustomReport(x.dataset.crDel))],
  ['[data-cr-edit-key]', (x, e, { W }) => W(() => openCustomReportBuilder(crList().find(d => 'cr_' + d.id === x.dataset.crEditKey)))],
  ['[data-anom-dismiss]', (x, e, { W }) => W(() => setAnomDismissed(x.dataset.anomDismiss, false))],
  ['[data-anom-undo]', (x, e, { W }) => W(() => setAnomDismissed(x.dataset.anomUndo, true))],
  ['[data-anom-ai]', x => { const a = detectAnomalies({ days: 365, all: true }).find(y => y.key === x.dataset.anomAi); if (a) { AI_STATE.pending = anomQuestion(a); location.hash = '#/assistant'; } return true; }],
  ['[data-bank-ai]', (x, e, { W }) => W(() => aiCategorizeBank(x.dataset.bankAi))],
  ['[data-os-preview]', x => { previewOwnerSummary(x.dataset.osPreview); return true; }],
  ['[data-os-send]', (x, e, { A }) => A(() => sendOwnerSummary(x.dataset.osSend))],
  ['[data-os-tab]', (x, e) => { e.preventDefault(); e_osTab(x); return true; }],
  ['[data-dash-custom]', () => { openDashCustomize(); return true; }],
);
function e_osTab(x) {
  const m = x.closest('.modal'); if (!m) return;
  const wa = x.dataset.osTab === 'text';
  $('[data-os-body]', m).hidden = wa; $('[data-os-wa]', m).hidden = !wa;
  $$('[data-os-tab]', m).forEach(t => t.classList.toggle('active', t === x));
}
