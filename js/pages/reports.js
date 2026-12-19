'use strict';
/* =========================================================
   Laporan
   ========================================================= */
const REPORTS = [
  { group: 'Ikhtisar bisnis', items: [
    ['pl', 'Laba Rugi', 'Pendapatan, beban, dan laba bersih untuk suatu periode.'],
    ['pl_month', 'Laba Rugi per Bulan', 'Laba rugi dengan kolom per bulan.'],
    ['bs', 'Neraca', 'Aset, liabilitas, dan ekuitas pada tanggal tertentu.'],
    ['cf', 'Arus Kas', 'Ringkasan arus kas operasi, investasi, dan pendanaan.'],
    ['budget', 'Anggaran vs Realisasi', 'Perbandingan anggaran dengan laba rugi aktual per akun.'],
    ['pl_proj', 'Laba Rugi per Proyek', 'Laba rugi dengan kolom per proyek.'],
    ['pl_loc', 'Laba Rugi per Lokasi', 'Laba rugi dengan kolom per lokasi/cabang.'],
  ] },
  { group: 'Siapa yang berutang kepada Anda', items: [
    ['ar_aging', 'Umur Piutang', 'Saldo faktur belum dibayar berdasarkan umur.'],
    ['open_inv', 'Daftar Faktur Terbuka', 'Semua faktur yang belum lunas.'],
    ['cust_bal', 'Saldo Pelanggan', 'Saldo terbuka per pelanggan.'],
  ] },
  { group: 'Penjualan', items: [
    ['sales_cust', 'Penjualan per Pelanggan', 'Total penjualan untuk setiap pelanggan.'],
    ['sales_item', 'Penjualan per Produk/Layanan', 'Kuantitas dan nilai penjualan per item.'],
    ['inv_val', 'Nilai Persediaan', 'Jumlah stok dan nilai persediaan.'],
    ['est_list', 'Daftar Penawaran', 'Penawaran beserta statusnya.'],
  ] },
  { group: 'Yang Anda utang', items: [
    ['ap_aging', 'Umur Utang', 'Saldo tagihan belum dibayar berdasarkan umur.'],
    ['unpaid_bills', 'Tagihan Belum Dibayar', 'Semua tagihan pemasok yang belum lunas.'],
    ['open_po', 'Pesanan Pembelian Terbuka', 'PO yang belum ditagih/ditutup.'],
  ] },
  { group: 'Pajak', items: [
    ['tax_ppn', 'Rekap PPN', 'PPN keluaran, masukan, dan kurang/lebih bayar per masa.'],
    ['tax_pph', 'Rekap PPh Dipotong', 'PPh 21/23/4(2) yang dipotong dan disetor per masa.'],
    ['fp_list', 'Daftar Faktur Pajak', 'Faktur kena PPN beserta NSFP, DPP, dan PPN.'],
  ] },
  { group: 'Beban', items: [
    ['exp_vendor', 'Beban per Pemasok', 'Total pengeluaran dan tagihan per pemasok.'],
    ['exp_acct', 'Beban per Kategori', 'Total beban per akun.'],
  ] },
  { group: 'Akuntan', items: [
    ['tb', 'Neraca Saldo', 'Saldo debit dan kredit setiap akun.'],
    ['gl', 'Buku Besar', 'Semua transaksi per akun dengan saldo berjalan.'],
    ['journal', 'Jurnal', 'Setiap transaksi dengan rincian debit dan kredit.'],
    ['txn_list', 'Daftar Transaksi', 'Semua transaksi dalam periode.'],
    ['asset_reg', 'Daftar Aset Tetap', 'Harga perolehan, akumulasi penyusutan, dan nilai buku.'],
  ] },
];
const REPORT_META = Object.fromEntries(REPORTS.flatMap(g => g.items.map(([k, t, d]) => [k, { title: t, desc: d }])));
const REPORT_EXT = {};
const ASOF_REPORTS = ['bs', 'ar_aging', 'ap_aging', 'open_inv', 'unpaid_bills', 'cust_bal', 'inv_val', 'tb', 'open_po', 'asset_reg'];

function pageReports() {
  const fav = lsGet('bukukas.fav', ['pl', 'bs', 'ar_aging']);
  if (typeof syncCustomReports === 'function') syncCustomReports();
  return pageHead('Laporan', `<a class="btn" href="#/sustainability">Keberlanjutan (POJK 51)</a><a class="btn" href="#/anomalies">Deteksi anomali</a><a class="btn primary" href="#/custom-reports">${icon('plus', 16)} Laporan kustom</a>`) + `
    <h3 class="section-title">Favorit</h3>
    <div class="report-favs">${fav.filter(k => REPORT_META[k]).map(k => `<a class="card report-fav" href="#/report/${k}"><b>${REPORT_META[k].title}</b><span class="muted small">${REPORT_META[k].desc}</span></a>`).join('')}</div>
    ${REPORTS.map(g => `<h3 class="section-title">${g.group}</h3><div class="card report-list">${g === (typeof CR_GROUP !== 'undefined' && CR_GROUP) && !g.items.length ? '<div class="report-item"><a href="#/custom-reports">+ Buat laporan kustom</a><span class="muted small">Pilih sumber data, pengelompokan, ukuran, dan filter sendiri.</span></div>' : ''}${g.items.map(([k, t, d]) => `<div class="report-item"><button class="star ${fav.includes(k) ? 'on' : ''}" data-fav="${k}" title="Favorit">★</button><a href="#/report/${k}">${t}</a><span class="muted small">${d}</span></div>`).join('')}</div>`).join('')}`;
}

/* Baris laporan: {label, v:[..], kind:'section'|'item'|'sub'|'total'|'grand', indent, href} */
function rptTable(cols, rows) {
  return `<table class="rpt"><thead><tr><th></th>${cols.map(c => `<th class="num">${c}</th>`).join('')}</tr></thead><tbody>
    ${rows.map(r => `<tr class="k-${r.kind || 'item'}"><td style="padding-left:${12 + (r.indent || 0) * 18}px">${r.href ? `<a href="${r.href}">${esc(r.label)}</a>` : esc(r.label)}</td>${(r.v || []).map(v => `<td class="num">${v === null || v === undefined ? '' : typeof v === 'number' ? money(v, false) : v}</td>`).join('')}</tr>`).join('')}
  </tbody></table>`;
}
function rptCSV(cols, rows) { return toCSV([['', ...cols], ...rows.map(r => [' '.repeat((r.indent || 0) * 2) + r.label, ...(r.v || []).map(v => typeof v === 'number' ? round2(v) : String(v ?? '').replace(/<[^>]+>/g, ''))])]); }
function gridTable(cols, rows, foot) {
  return `<table class="rpt rgrid"><thead><tr>${cols.map(c => `<th class="${c.cls || ''}">${c.h}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr class="${r._cls || ''}">${cols.map(c => `<td class="${c.cls || ''}">${c.f(r)}</td>`).join('')}</tr>`).join('')}</tbody>${foot ? `<tfoot>${foot}</tfoot>` : ''}</table>`;
}
function gridCSV(cols, rows) { return toCSV([cols.map(c => c.h), ...rows.map(r => cols.map(c => (c.csv ? c.csv(r) : String(c.f(r)).replace(/<[^>]+>/g, '').replace(/&amp;/g, '&'))))]); }

function plRows(ranges) {
  const maps = ranges.map(r => balancesMap(r.from, r.to, r.pred));
  const rows = [];
  const tot = (types) => maps.map(m => DB.accounts.filter(a => types.includes(a.type)).reduce((s, a) => s + m[a.id], 0));
  const section = (title, types, totalLabel) => {
    const accts = DB.accounts.filter(a => types.includes(a.type) && maps.some(m => Math.abs(m[a.id]) > 0.004));
    rows.push({ label: title, kind: 'section' });
    for (const a of accts) rows.push({ label: a.name, v: maps.map(m => m[a.id]), indent: 1, href: `#/account/${a.id}?p=custom&from=${ranges[0].from}&to=${ranges[ranges.length - 1].to}` });
    const t = tot(types);
    rows.push({ label: totalLabel, v: t, kind: 'sub' });
    return t;
  };
  const inc = section('Pendapatan', ['income'], 'Total Pendapatan');
  const cogs = section('Harga Pokok Penjualan', ['cogs'], 'Total Harga Pokok Penjualan');
  const gross = inc.map((v, i) => v - cogs[i]);
  rows.push({ label: 'LABA KOTOR', v: gross, kind: 'total' });
  const exp = section('Beban Operasional', ['expense'], 'Total Beban Operasional');
  const noi = gross.map((v, i) => v - exp[i]);
  rows.push({ label: 'LABA OPERASIONAL', v: noi, kind: 'total' });
  const oi = section('Pendapatan Lain-lain', ['oi'], 'Total Pendapatan Lain-lain');
  const oe = section('Beban Lain-lain', ['oe'], 'Total Beban Lain-lain');
  rows.push({ label: 'LABA BERSIH', v: noi.map((v, i) => v + oi[i] - oe[i]), kind: 'grand' });
  return rows;
}
function bsRows(asOf) {
  const m = balancesMap(null, asOf);
  const fy = fiscalYearStart(asOf);
  const curNI = plSummary(fy, asOf).net;
  const priorNI = plSummary(null, addDays(fy, -1)).net;
  const rows = [];
  const group = (cls, title) => {
    rows.push({ label: title, kind: 'section' });
    let total = 0;
    for (const t of ACCOUNT_TYPES.filter(t => t.cls === cls)) {
      const accts = DB.accounts.filter(a => a.type === t.key && Math.abs(m[a.id]) > 0.004);
      if (!accts.length) continue;
      rows.push({ label: t.label, kind: 'item', indent: 1 });
      let st = 0;
      for (const a of accts) { rows.push({ label: a.name, v: [m[a.id]], indent: 2, href: `#/account/${a.id}` }); st += m[a.id]; }
      rows.push({ label: 'Total ' + t.label, v: [st], kind: 'sub', indent: 1 });
      total += st;
    }
    return total;
  };
  const assets = group('asset', 'ASET');
  rows.push({ label: 'TOTAL ASET', v: [assets], kind: 'grand' });
  const liab = group('liability', 'LIABILITAS');
  rows.push({ label: 'Total Liabilitas', v: [liab], kind: 'total' });
  rows.push({ label: 'EKUITAS', kind: 'section' });
  let eq = 0;
  const ret = sysAcct('retained');
  for (const a of DB.accounts.filter(a => a.type === 'equity')) {
    let v = m[a.id];
    if (a === ret) v += priorNI;
    if (Math.abs(v) > 0.004 || a === ret) { rows.push({ label: a.name, v: [v], indent: 1, href: `#/account/${a.id}` }); eq += v; }
  }
  rows.push({ label: 'Laba Bersih Tahun Berjalan', v: [curNI], indent: 1 }); eq += curNI;
  rows.push({ label: 'Total Ekuitas', v: [eq], kind: 'total' });
  rows.push({ label: 'TOTAL LIABILITAS DAN EKUITAS', v: [liab + eq], kind: 'grand' });
  return { rows, check: round2(assets - liab - eq) };
}
function cfRows(from, to) {
  const before = balancesMap(null, addDays(from, -1)), after = balancesMap(null, to);
  const ch = a => round2(after[a.id] - before[a.id]);
  const ni = plSummary(from, to).net;
  const rows = [{ label: 'AKTIVITAS OPERASI', kind: 'section' }, { label: 'Laba bersih', v: [ni], indent: 1 }];
  let op = ni, inv = 0, fin = 0;
  const contra = a => ['fa', 'oa'].includes(a.type) && /akumulasi/i.test(a.name);
  for (const a of DB.accounts) {
    const c = ch(a); if (!c) continue;
    const cls = ATYPE[a.type].cls;
    if (['ar', 'oca', 'inventory'].includes(a.type) || contra(a)) { const v = cls === 'asset' && !contra(a) ? -c : (contra(a) ? -c : c); rows.push({ label: 'Perubahan ' + a.name, v: [v], indent: 1 }); op += v; }
    else if (['ap', 'cc', 'ocl'].includes(a.type)) { rows.push({ label: 'Perubahan ' + a.name, v: [c], indent: 1 }); op += c; }
  }
  rows.push({ label: 'Kas bersih dari aktivitas operasi', v: [op], kind: 'sub' });
  rows.push({ label: 'AKTIVITAS INVESTASI', kind: 'section' });
  for (const a of DB.accounts.filter(a => ['fa', 'oa'].includes(a.type) && !contra(a))) { const c = ch(a); if (c) { rows.push({ label: a.name, v: [-c], indent: 1 }); inv -= c; } }
  rows.push({ label: 'Kas bersih dari aktivitas investasi', v: [inv], kind: 'sub' });
  rows.push({ label: 'AKTIVITAS PENDANAAN', kind: 'section' });
  for (const a of DB.accounts.filter(a => ['ltl', 'equity'].includes(a.type))) { const c = ch(a); if (c) { rows.push({ label: a.name, v: [c], indent: 1 }); fin += c; } }
  rows.push({ label: 'Kas bersih dari aktivitas pendanaan', v: [fin], kind: 'sub' });
  const banks = DB.accounts.filter(a => a.type === 'bank');
  const start = sum(banks, a => before[a.id]), end = sum(banks, a => after[a.id]);
  rows.push({ label: 'KENAIKAN (PENURUNAN) KAS BERSIH', v: [op + inv + fin], kind: 'total' });
  rows.push({ label: 'Kas awal periode', v: [start] });
  rows.push({ label: 'KAS AKHIR PERIODE', v: [end], kind: 'grand' });
  return rows;
}
function agingData(kind, asOf) {
  const isAR = kind === 'ar';
  const docs = isAR ? DB.invoices : DB.bills;
  const by = {};
  for (const d of docs) {
    if (d.date > asOf) continue;
    const bal = round2((isAR ? invoiceBalance(d) : billBalance(d)) * fx(d));
    if (bal <= 0.004) continue;
    const pid = isAR ? d.customerId : d.vendorId;
    const r = by[pid] || (by[pid] = { id: pid, name: partyName(isAR ? 'customer' : 'vendor', pid), b: [0, 0, 0, 0, 0], total: 0 });
    const late = daysBetween(d.dueDate || d.date, asOf);
    const i = late <= 0 ? 0 : late <= 30 ? 1 : late <= 60 ? 2 : late <= 90 ? 3 : 4;
    r.b[i] += bal; r.total += bal;
  }
  return Object.values(by).sort((a, b) => b.total - a.total);
}

function buildReport(key, params) {
  const pDefault = ASOF_REPORTS.includes(key) ? 'today' : key === 'pl_month' ? 'this_year' : 'this_year';
  const p = params.p || pDefault;
  const range = p === 'custom' ? { from: params.from || todayISO(), to: params.to || todayISO() } : periodRange(p);
  if (p === 'all') range.from = '1900-01-01';
  const asOf = p === 'today' ? todayISO() : range.to;
  const T = todayISO();
  const r = { sub: ASOF_REPORTS.includes(key) ? `Per ${fmtDateLong(asOf)}` : p === 'all' ? 'Semua tanggal' : `${fmtDateLong(range.from)} – ${fmtDateLong(range.to)}`, html: '', csv: '' };
  const link = (t, id, label) => `<a href="#" data-open="${t}" data-id="${id}">${esc(label)}</a>`;
  switch (key) {
    case 'pl': {
      if (params.cmp) {
        const pr = cmpRange(range, params.cmp);
        const rows = plRows([range, pr]);
        rows.forEach(row => { if (row.v) row.v.push(...cmpDiff(row.v[0], row.v[1])); });
        const cols = [rangeLabel(range), rangeLabel(pr), 'Selisih', '%'];
        r.html = rptTable(cols, rows); r.csv = rptCSV(cols, rows); break;
      }
      const rows = plRows([range]); r.html = rptTable(['Total'], rows); r.csv = rptCSV(['Total'], rows); break;
    }
    case 'pl_month': {
      const ranges = []; let s = monthStart(range.from);
      while (s <= range.to && ranges.length < 24) { ranges.push({ from: s < range.from ? range.from : s, to: monthEnd(s) > range.to ? range.to : monthEnd(s), label: MONTHS[+s.slice(5, 7) - 1] + ' ' + s.slice(0, 4) }); s = addMonths(s, 1); }
      const rows = plRows(ranges);
      const totals = plRows([range]);
      rows.forEach((row, i) => row.v && row.v.push(totals[i]?.v?.[0]));
      const cols = [...ranges.map(x => x.label), 'Total'];
      r.html = `<div class="rpt-scroll">${rptTable(cols, rows)}</div>`; r.csv = rptCSV(cols, rows); break;
    }
    case 'bs': {
      if (params.cmp) {
        const d2 = params.cmp === 'py' ? shiftMonths(asOf, -12) : addDays(monthStart(asOf), -1);
        const rows = mergeCmpRows(bsRows(asOf).rows, bsRows(d2).rows);
        rows.forEach(row => { if (row.v) row.v.push(...cmpDiff(row.v[0], row.v[1])); });
        const cols = [fmtDate(asOf), fmtDate(d2), 'Selisih', '%'];
        r.html = rptTable(cols, rows); r.csv = rptCSV(cols, rows); break;
      }
      const { rows, check } = bsRows(asOf); r.html = rptTable(['Total'], rows) + (Math.abs(check) > 0.01 ? `<p class="neg">Peringatan: neraca tidak seimbang (${money(check)})</p>` : ''); r.csv = rptCSV(['Total'], rows); break; }
    case 'cf': { const rows = cfRows(range.from, range.to); r.html = rptTable(['Total'], rows); r.csv = rptCSV(['Total'], rows); break; }
    case 'ar_aging': case 'ap_aging': {
      const data = agingData(key === 'ar_aging' ? 'ar' : 'ap', asOf);
      const B = ['Belum jatuh tempo', '1–30', '31–60', '61–90', '> 90'];
      const kind = key === 'ar_aging' ? 'customer' : 'vendor';
      const cols = [{ h: key === 'ar_aging' ? 'Pelanggan' : 'Pemasok', f: x => `<a href="#/${kind}/${x.id}">${esc(x.name)}</a>`, csv: x => x.name }, ...B.map((h, i) => ({ h, cls: 'num', f: x => x.b[i] ? money(x.b[i], false) : '', csv: x => round2(x.b[i]) })), { h: 'Total', cls: 'num', f: x => `<b>${money(x.total, false)}</b>`, csv: x => round2(x.total) }];
      const tot = [0, 1, 2, 3, 4].map(i => sum(data, x => x.b[i]));
      r.html = gridTable(cols, data, `<tr><td>TOTAL</td>${tot.map(v => `<td class="num">${money(v, false)}</td>`).join('')}<td class="num">${money(sum(data, x => x.total), false)}</td></tr>`);
      r.csv = gridCSV(cols, data); break;
    }
    case 'open_inv': case 'unpaid_bills': {
      const isAR = key === 'open_inv';
      const docs = (isAR ? DB.invoices : DB.bills).filter(d => d.date <= asOf).map(d => { const st = docStatus(isAR ? 'invoice' : 'bill', d); return { d, s: Object.assign({}, st, { total: st.total * st.rate, bal: st.bal * st.rate }) }; }).filter(x => x.s.bal > 0).sort((a, b) => a.d.dueDate.localeCompare(b.d.dueDate));
      const cols = [{ h: 'Tanggal', f: x => fmtDate(x.d.date) }, { h: 'No.', f: x => link(isAR ? 'invoice' : 'bill', x.d.id, x.d.number || '—') }, { h: isAR ? 'Pelanggan' : 'Pemasok', f: x => esc(partyName(isAR ? 'customer' : 'vendor', isAR ? x.d.customerId : x.d.vendorId)) },
        { h: 'Jatuh tempo', f: x => fmtDate(x.d.dueDate) }, { h: 'Hari terlambat', cls: 'num', f: x => Math.max(0, daysBetween(x.d.dueDate, asOf)) || '' }, { h: 'Jumlah', cls: 'num', f: x => money(x.s.total, false) }, { h: 'Saldo terbuka', cls: 'num', f: x => money(x.s.bal, false) }];
      r.html = gridTable(cols, docs, `<tr><td colspan="5">TOTAL (${docs.length})</td><td class="num">${money(sum(docs, x => x.s.total), false)}</td><td class="num">${money(sum(docs, x => x.s.bal), false)}</td></tr>`);
      r.csv = gridCSV(cols, docs); break;
    }
    case 'cust_bal': {
      const data = DB.customers.map(c => ({ c, b: partyBalance('customer', c.id) })).filter(x => x.b > 0).sort((a, b) => b.b - a.b);
      const cols = [{ h: 'Pelanggan', f: x => `<a href="#/customer/${x.c.id}">${esc(x.c.name)}</a>` }, { h: 'Saldo terbuka', cls: 'num', f: x => money(x.b, false) }];
      r.html = gridTable(cols, data, `<tr><td>TOTAL</td><td class="num">${money(sum(data, x => x.b), false)}</td></tr>`); r.csv = gridCSV(cols, data); break;
    }
    case 'sales_cust': {
      const by = {};
      for (const d of [...DB.invoices, ...DB.salesReceipts]) {
        if (d.date < range.from || d.date > range.to) continue;
        const t = salesTotals(d), r = fx(d); const x = by[d.customerId] || (by[d.customerId] = { id: d.customerId, n: 0, net: 0, tax: 0 });
        x.n++; x.net += t.dpp * r; x.tax += t.tax * r;
      }
      for (const d of DB.creditMemos) {
        if (d.date < range.from || d.date > range.to) continue;
        const t = salesTotals(d), r = fx(d); const x = by[d.customerId] || (by[d.customerId] = { id: d.customerId, n: 0, net: 0, tax: 0 });
        x.net -= t.dpp * r; x.tax -= t.tax * r;
      }
      const data = Object.values(by).sort((a, b) => b.net - a.net);
      const cols = [{ h: 'Pelanggan', f: x => `<a href="#/customer/${x.id}">${esc(partyName('customer', x.id))}</a>` }, { h: 'Jml transaksi', cls: 'num', f: x => x.n }, { h: 'Penjualan neto', cls: 'num', f: x => money(x.net, false) }, { h: 'Pajak', cls: 'num', f: x => money(x.tax, false) }, { h: 'Total', cls: 'num', f: x => money(x.net + x.tax, false) }];
      r.html = gridTable(cols, data, `<tr><td>TOTAL</td><td class="num">${sum(data, x => x.n)}</td><td class="num">${money(sum(data, x => x.net), false)}</td><td class="num">${money(sum(data, x => x.tax), false)}</td><td class="num">${money(sum(data, x => x.net + x.tax), false)}</td></tr>`);
      r.csv = gridCSV(cols, data); break;
    }
    case 'sales_item': {
      const by = {};
      for (const d of [...DB.invoices, ...DB.salesReceipts]) {
        if (d.date < range.from || d.date > range.to) continue;
        for (const l of d.lines) { const k = l.itemId || '_'; const x = by[k] || (by[k] = { id: k, qty: 0, amt: 0 }); x.qty += num(l.qty); x.amt += num(l.qty) * num(l.rate) * fx(d); }
      }
      for (const d of DB.creditMemos) {
        if (d.date < range.from || d.date > range.to) continue;
        for (const l of d.lines) { const k = l.itemId || '_'; const x = by[k] || (by[k] = { id: k, qty: 0, amt: 0 }); x.qty -= num(l.qty); x.amt -= num(l.qty) * num(l.rate) * fx(d); }
      }
      const data = Object.values(by).sort((a, b) => b.amt - a.amt);
      const totAmt = sum(data, x => x.amt);
      const cols = [{ h: 'Produk/Layanan', f: x => esc(getItem(x.id)?.name || '(Tanpa item)') }, { h: 'Kuantitas', cls: 'num', f: x => _nf.format(x.qty) }, { h: 'Jumlah', cls: 'num', f: x => money(x.amt, false) }, { h: '% Penjualan', cls: 'num', f: x => totAmt ? (x.amt / totAmt * 100).toFixed(1) + '%' : '' }, { h: 'Harga rata-rata', cls: 'num', f: x => x.qty ? money(x.amt / x.qty, false) : '' }];
      r.html = gridTable(cols, data, `<tr><td>TOTAL</td><td></td><td class="num">${money(totAmt, false)}</td><td class="num">100%</td><td></td></tr>`); r.csv = gridCSV(cols, data); break;
    }
    case 'inv_val': {
      const data = DB.items.filter(i => i.type === 'inventory').map(i => ({ i, q: qtyOnHand(i) }));
      const cols = [{ h: 'Produk', f: x => esc(x.i.name) }, { h: 'SKU', f: x => esc(x.i.sku) }, { h: 'Stok', cls: 'num', f: x => _nf.format(x.q) }, { h: 'HPP / unit', cls: 'num', f: x => money(x.i.cost, false) }, { h: 'Nilai aset', cls: 'num', f: x => money(x.q * x.i.cost, false) }, { h: 'Harga jual', cls: 'num', f: x => money(x.i.price, false) }, { h: 'Nilai jual', cls: 'num', f: x => money(x.q * x.i.price, false) }];
      r.html = gridTable(cols, data, `<tr><td colspan="4">TOTAL</td><td class="num">${money(sum(data, x => x.q * x.i.cost), false)}</td><td></td><td class="num">${money(sum(data, x => x.q * x.i.price), false)}</td></tr>`);
      r.sub = 'Per hari ini'; r.csv = gridCSV(cols, data); break;
    }
    case 'exp_vendor': {
      const by = {};
      for (const d of [...DB.bills.map(b => ({ ...b, payeeId: b.vendorId })), ...DB.expenses]) {
        if (d.date < range.from || d.date > range.to) continue;
        const k = d.payeeId || '_'; by[k] = (by[k] || 0) + purchaseTotals(d).subtotal * fx(d);
      }
      const data = Object.entries(by).map(([id, v]) => ({ id, v })).sort((a, b) => b.v - a.v);
      const cols = [{ h: 'Pemasok / Penerima', f: x => x.id === '_' ? '(Tanpa nama)' : esc(partyName(null, x.id)) }, { h: 'Total', cls: 'num', f: x => money(x.v, false) }];
      r.html = gridTable(cols, data, `<tr><td>TOTAL</td><td class="num">${money(sum(data, x => x.v), false)}</td></tr>`); r.csv = gridCSV(cols, data); break;
    }
    case 'exp_acct': {
      const m = balancesMap(range.from, range.to);
      const data = DB.accounts.filter(a => ['cogs', 'expense', 'oe'].includes(a.type) && Math.abs(m[a.id]) > 0.004).map(a => ({ a, v: m[a.id] })).sort((x, y) => y.v - x.v);
      const tot = sum(data, x => x.v);
      const cols = [{ h: 'Akun', f: x => `<a href="#/account/${x.a.id}">${esc(x.a.name)}</a>` }, { h: 'Total', cls: 'num', f: x => money(x.v, false) }, { h: '%', cls: 'num', f: x => tot ? (x.v / tot * 100).toFixed(1) + '%' : '' }];
      r.html = gridTable(cols, data, `<tr><td>TOTAL</td><td class="num">${money(tot, false)}</td><td class="num">100%</td></tr>`); r.csv = gridCSV(cols, data); break;
    }
    case 'tb': {
      const m = {};
      for (const p of ledger()) { if (p.date > asOf) continue; m[p.acct] = (m[p.acct] || 0) + p.dr - p.cr; }
      const data = DB.accounts.filter(a => Math.abs(m[a.id] || 0) > 0.004).map(a => ({ a, d: m[a.id] > 0 ? m[a.id] : 0, c: m[a.id] < 0 ? -m[a.id] : 0 }));
      const cols = [{ h: 'Akun', f: x => `<a href="#/account/${x.a.id}">${esc(acctLabel(x.a))}</a>`, csv: x => acctLabel(x.a) }, { h: 'Debit', cls: 'num', f: x => x.d ? money(x.d, false) : '', csv: x => round2(x.d) }, { h: 'Kredit', cls: 'num', f: x => x.c ? money(x.c, false) : '', csv: x => round2(x.c) }];
      r.html = gridTable(cols, data, `<tr><td>TOTAL</td><td class="num">${money(sum(data, x => x.d), false)}</td><td class="num">${money(sum(data, x => x.c), false)}</td></tr>`); r.csv = gridCSV(cols, data); break;
    }
    case 'gl': {
      let html = '', csvRows = [['Akun', 'Tanggal', 'Jenis', 'No.', 'Nama', 'Memo', 'Debit', 'Kredit', 'Saldo']];
      for (const a of DB.accounts) {
        const { opening, rows } = registerRows(a.id, range.from, range.to);
        if (!rows.length && !opening) continue;
        rows.reverse();
        html += `<tr class="k-section"><td colspan="8">${esc(acctLabel(a))}</td></tr><tr><td colspan="7" class="muted">Saldo awal</td><td class="num">${money(opening, false)}</td></tr>`;
        html += rows.map(x => `<tr><td>${fmtDate(x.date)}</td><td>${link(x.type, x.id, TXN_TYPES[x.type].label)}</td><td>${esc(x.num || '')}</td><td>${esc(x.name)}</td><td class="muted">${esc(x.memo)}</td><td class="num">${x.dr ? money(x.dr, false) : ''}</td><td class="num">${x.cr ? money(x.cr, false) : ''}</td><td class="num">${money(x.bal, false)}</td></tr>`).join('');
        html += `<tr class="k-sub"><td colspan="5">Total ${esc(a.name)}</td><td class="num">${money(sum(rows, x => x.dr), false)}</td><td class="num">${money(sum(rows, x => x.cr), false)}</td><td class="num">${money(rows.length ? rows[rows.length - 1].bal : opening, false)}</td></tr>`;
        rows.forEach(x => csvRows.push([acctLabel(a), x.date, TXN_TYPES[x.type].label, x.num, x.name, x.memo, x.dr, x.cr, x.bal]));
      }
      r.html = `<table class="rpt rgrid"><thead><tr><th>Tanggal</th><th>Jenis</th><th>No.</th><th>Nama</th><th>Memo</th><th class="num">Debit</th><th class="num">Kredit</th><th class="num">Saldo</th></tr></thead><tbody>${html}</tbody></table>`;
      r.csv = toCSV(csvRows); break;
    }
    case 'journal': {
      const P = ledger().filter(p => p.date >= range.from && p.date <= range.to);
      const groups = {}; const order = [];
      for (const p of P) { const k = p.type + ':' + p.id; if (!groups[k]) { groups[k] = []; order.push(k); } groups[k].push(p); }
      let html = ''; const csvRows = [['Tanggal', 'Jenis', 'No.', 'Nama', 'Akun', 'Memo', 'Debit', 'Kredit']];
      for (const k of order) {
        const g = groups[k], f = g[0];
        html += g.map((p, i) => `<tr class="${i === 0 ? 'grp-start' : ''}"><td>${i === 0 ? fmtDate(p.date) : ''}</td><td>${i === 0 ? link(p.type, p.id, TXN_TYPES[p.type].label) : ''}</td><td>${i === 0 ? esc(p.num || '') : ''}</td><td>${esc(p.name)}</td><td>${esc(acctName(p.acct))}</td><td class="muted">${esc(p.memo)}</td><td class="num">${p.dr ? money(p.dr, false) : ''}</td><td class="num">${p.cr ? money(p.cr, false) : ''}</td></tr>`).join('');
        html += `<tr class="k-sub"><td colspan="6"></td><td class="num">${money(sum(g, p => p.dr), false)}</td><td class="num">${money(sum(g, p => p.cr), false)}</td></tr>`;
        g.forEach(p => csvRows.push([p.date, TXN_TYPES[p.type].label, p.num, p.name, acctName(p.acct), p.memo, p.dr, p.cr]));
      }
      r.html = `<table class="rpt rgrid"><thead><tr><th>Tanggal</th><th>Jenis</th><th>No.</th><th>Nama</th><th>Akun</th><th>Memo</th><th class="num">Debit</th><th class="num">Kredit</th></tr></thead><tbody>${html}</tbody><tfoot><tr><td colspan="6">TOTAL</td><td class="num">${money(sum(P, p => p.dr), false)}</td><td class="num">${money(sum(P, p => p.cr), false)}</td></tr></tfoot></table>`;
      r.csv = toCSV(csvRows); break;
    }
    case 'txn_list': {
      const data = allTxns().filter(t => t.date >= range.from && t.date <= range.to);
      const cols = [{ h: 'Tanggal', f: t => fmtDate(t.date) }, { h: 'Jenis', f: t => link(t.type, t.id, TXN_TYPES[t.type].label) }, { h: 'No.', f: t => esc(t.num || '') }, { h: 'Nama', f: t => esc(t.party) }, { h: 'Memo', f: t => esc(t.memo || '') }, { h: 'Jumlah', cls: 'num', f: t => money(t.total, false) }];
      r.html = gridTable(cols, data); r.csv = gridCSV(cols, data); break;
    }
    case 'pl_proj': case 'pl_loc': {
      const kind = key === 'pl_proj' ? 'project' : 'location', fld = kind === 'project' ? 'proj' : 'loc';
      const cls = DB.classes.filter(c => c.kind === kind);
      const cols = [...cls.map(c => ({ label: c.name, pred: p => p[fld] === c.id })), { label: 'Tanpa ' + CLASS_KINDS[kind].toLowerCase(), pred: p => !p[fld] }];
      const rows = plRows(cols.map(c => ({ from: range.from, to: range.to, pred: c.pred })));
      const totals = plRows([range]);
      rows.forEach((row, i) => row.v && row.v.push(totals[i]?.v?.[0]));
      const heads = [...cols.map(c => esc(c.label)), 'Total'];
      r.html = (cls.length ? '' : `<p class="muted">Belum ada ${CLASS_KINDS[kind].toLowerCase()}. <a href="#/classes">Tambahkan</a> lalu tandai transaksi.</p>`) + `<div class="rpt-scroll">${rptTable(heads, rows)}</div>`; r.csv = rptCSV(heads, rows); break;
    }
    case 'budget': {
      const b = byId('budgets', params.b) || DB.budgets.slice().sort((x, y) => y.fyStart.localeCompare(x.fyStart))[0];
      if (!b) { r.html = `<div class="empty">Belum ada anggaran. <a href="#/budgets">Buat anggaran</a></div>`; break; }
      if (!params.p) { range.from = b.fyStart; range.to = monthEnd(addMonths(b.fyStart, 11)); r.sub = `${fmtDateLong(range.from)} – ${fmtDateLong(range.to)}`; }
      const act = balancesMap(range.from, range.to);
      const months = budgetMonths(b);
      const bud = a => sum((b.amounts?.[a.id] || []).filter((_, i) => months[i] >= monthStart(range.from) && months[i] <= range.to), v => v);
      const rows = []; const tot = { inc: [0, 0], exp: [0, 0] };
      for (const [lbl, types, k] of [['Pendapatan', ['income', 'oi'], 'inc'], ['Beban', ['cogs', 'expense', 'oe'], 'exp']]) {
        rows.push({ label: lbl, kind: 'section' });
        for (const a of DB.accounts.filter(a => types.includes(a.type))) {
          const bv = bud(a), av = act[a.id];
          if (!bv && Math.abs(av) < 0.005) continue;
          tot[k][0] += bv; tot[k][1] += av;
          const diff = k === 'inc' ? av - bv : bv - av;
          rows.push({ label: a.name, indent: 1, href: `#/account/${a.id}?p=custom&from=${range.from}&to=${range.to}`, v: [bv, av, `<span class="${diff < 0 ? 'neg' : 'pos'}">${money(diff, false)}</span>`, bv ? Math.round(av / bv * 100) + '%' : '—'] });
        }
        const d = k === 'inc' ? tot[k][1] - tot[k][0] : tot[k][0] - tot[k][1];
        rows.push({ label: 'Total ' + lbl.toLowerCase(), kind: 'sub', v: [tot[k][0], tot[k][1], `<span class="${d < 0 ? 'neg' : 'pos'}">${money(d, false)}</span>`, tot[k][0] ? Math.round(tot[k][1] / tot[k][0] * 100) + '%' : '—'] });
      }
      const nb = tot.inc[0] - tot.exp[0], na = tot.inc[1] - tot.exp[1];
      rows.push({ label: 'LABA BERSIH', kind: 'grand', v: [nb, na, `<span class="${na - nb < 0 ? 'neg' : 'pos'}">${money(na - nb, false)}</span>`, nb ? Math.round(na / nb * 100) + '%' : '—'] });
      const sel = DB.budgets.length > 1 ? `<div class="no-print filters"><select class="input" onchange="setQuery({ b: this.value })">${DB.budgets.map(x => `<option value="${x.id}" ${x.id === b.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></div>` : '';
      const cols = ['Anggaran', 'Realisasi', 'Selisih (+ = baik)', '% anggaran'];
      r.html = sel + `<p class="muted small">${esc(b.name)}</p>` + rptTable(cols, rows); r.csv = rptCSV(cols, rows); break;
    }
    case 'open_po': {
      const docs = DB.purchaseOrders.filter(d => d.status !== 'closed' && d.date <= asOf).sort((a, b) => String(a.dueDate).localeCompare(String(b.dueDate)));
      const cols = [{ h: 'Tanggal', f: d => fmtDate(d.date) }, { h: 'No. PO', f: d => link('purchaseOrder', d.id, d.number) }, { h: 'Pemasok', f: d => esc(partyName('vendor', d.vendorId)) }, { h: 'Kirim paling lambat', f: d => `${fmtDate(d.dueDate)}${d.dueDate < T ? ' <span class="neg">(terlambat)</span>' : ''}` }, { h: 'Total', cls: 'num', f: d => money(purchaseTotals(d).total * fx(d), false) }];
      r.html = gridTable(cols, docs, `<tr><td colspan="4">TOTAL (${docs.length})</td><td class="num">${money(sum(docs, d => purchaseTotals(d).total * fx(d)), false)}</td></tr>`); r.csv = gridCSV(cols, docs); break;
    }
    case 'est_list': {
      const docs = DB.estimates.filter(d => d.date >= range.from && d.date <= range.to).map(d => ({ d, s: docStatus('estimate', d) })).sort((a, b) => b.d.date.localeCompare(a.d.date));
      const cols = [{ h: 'Tanggal', f: x => fmtDate(x.d.date) }, { h: 'No.', f: x => link('estimate', x.d.id, x.d.number) }, { h: 'Pelanggan', f: x => esc(partyName('customer', x.d.customerId)) }, { h: 'Berlaku sampai', f: x => fmtDate(x.d.expiryDate) }, { h: 'Status', f: x => x.s.label, csv: x => x.s.label }, { h: 'Total', cls: 'num', f: x => money(x.s.total * x.s.rate, false) }];
      const won = docs.filter(x => ['est-accepted', 'est-invoiced'].includes(x.s.key));
      r.html = gridTable(cols, docs, `<tr><td colspan="5">TOTAL (${docs.length}) · tingkat diterima ${docs.length ? Math.round(won.length / docs.length * 100) : 0}%</td><td class="num">${money(sum(docs, x => x.s.total * x.s.rate), false)}</td></tr>`); r.csv = gridCSV(cols, docs); break;
    }
    case 'tax_ppn': {
      const year = +range.to.slice(0, 4);
      const data = ppnByMonth(year).filter(x => x.e >= range.from && x.s <= range.to);
      const cols = [{ h: 'Masa', f: x => x.label }, ...[['dppOut', 'DPP keluaran'], ['out', 'PPN keluaran'], ['dppIn', 'DPP masukan'], ['inp', 'PPN masukan'], ['net', 'Kurang (lebih) bayar'], ['paid', 'Disetor/kompensasi']].map(([k, h]) => ({ h, cls: 'num', f: x => money(x[k], false), csv: x => round2(x[k]) }))];
      r.html = gridTable(cols, data, `<tr><td>TOTAL</td>${['dppOut', 'out', 'dppIn', 'inp', 'net', 'paid'].map(k => `<td class="num">${money(sum(data, x => x[k]), false)}</td>`).join('')}</tr>`); r.csv = gridCSV(cols, data); break;
    }
    case 'tax_pph': {
      const year = +range.to.slice(0, 4);
      const data = pphByMonth(year).filter(x => x.e >= range.from && x.s <= range.to);
      const keys = Object.keys(PPH_TYPES);
      const cols = [{ h: 'Masa', f: x => x.label }, ...keys.flatMap(k => [{ h: PPH_TYPES[k].label + ' dipotong', cls: 'num', f: x => money(x[k], false), csv: x => round2(x[k]) }, { h: PPH_TYPES[k].label + ' disetor', cls: 'num', f: x => money(x[k + '_paid'], false), csv: x => round2(x[k + '_paid']) }]), { h: 'Dipotong pelanggan', cls: 'num', f: x => money(x.prepaid, false), csv: x => round2(x.prepaid) }];
      r.html = gridTable(cols, data); r.csv = gridCSV(cols, data); break;
    }
    case 'fp_list': {
      const data = fakturPajakRows(range.from, range.to);
      const cols = [{ h: 'Tanggal', f: x => fmtDate(x.i.date) }, { h: 'No. Faktur', f: x => link('invoice', x.i.id, x.i.number) }, { h: 'NSFP', f: x => esc(x.i.fpNumber || '—') }, { h: 'Pembeli', f: x => esc(x.c.company || x.c.name || '') }, { h: 'NPWP', f: x => esc(x.c.npwp || '') }, { h: 'DPP', cls: 'num', f: x => money(x.dpp, false), csv: x => x.dpp }, { h: 'PPN', cls: 'num', f: x => money(x.ppn, false), csv: x => x.ppn }];
      r.html = gridTable(cols, data, `<tr><td colspan="5">TOTAL (${data.length})</td><td class="num">${money(sum(data, x => x.dpp), false)}</td><td class="num">${money(sum(data, x => x.ppn), false)}</td></tr>`); r.csv = gridCSV(cols, data); break;
    }
    case 'asset_reg': {
      const data = DB.assets.map(a => { const sch = assetSchedule(a); const st = assetStatus(a); const pend = sum(sch.filter(x => x.month <= ym(asOf) && !st.posted.has(x.month)), x => x.amount); return { a, st, pend }; });
      const cols = [{ h: 'Aset', f: x => esc(x.a.name) + (x.a.disposed ? ' (dilepas)' : '') }, { h: 'Perolehan', f: x => fmtDate(x.a.acquisitionDate) }, { h: 'Metode', f: x => DEP_METHODS[x.a.method] }, { h: 'Umur (bln)', cls: 'num', f: x => x.a.lifeMonths }, { h: 'Harga perolehan', cls: 'num', f: x => money(x.a.cost, false), csv: x => x.a.cost }, { h: 'Akumulasi (dijurnal)', cls: 'num', f: x => money(x.st.accum, false), csv: x => x.st.accum }, { h: 'Nilai buku', cls: 'num', f: x => money(x.a.disposed ? 0 : x.st.book, false), csv: x => x.a.disposed ? 0 : x.st.book }, { h: 'Belum dijurnal', cls: 'num', f: x => x.pend ? `<span class="warn">${money(x.pend, false)}</span>` : '', csv: x => x.pend }];
      const live = data.filter(x => !x.a.disposed);
      r.html = gridTable(cols, data, `<tr><td colspan="4">TOTAL (aktif)</td><td class="num">${money(sum(live, x => x.a.cost), false)}</td><td class="num">${money(sum(live, x => x.st.accum), false)}</td><td class="num">${money(sum(live, x => x.st.book), false)}</td><td class="num">${money(sum(live, x => x.pend), false)}</td></tr>`); r.csv = gridCSV(cols, data); break;
    }
    default: if (REPORT_EXT[key]) REPORT_EXT[key](r, { range, asOf, params, link }); else r.html = '<div class="empty">Laporan tidak dikenal.</div>';
  }
  return { ...r, p };
}

let _lastReport = null;
function pageReport(key, params) {
  if (typeof syncCustomReports === 'function') syncCustomReports();
  const meta = REPORT_META[key];
  if (!meta) return `<div class="empty">Laporan tidak ditemukan. <a href="#/reports">Kembali</a></div>`;
  const rep = buildReport(key, params);
  _lastReport = { key, ...rep };
  const asOf = ASOF_REPORTS.includes(key);
  const pkeys = asOf ? ['today', 'last_month', 'last_quarter', 'last_year', 'custom'] : ['this_month', 'last_month', 'last30', 'this_quarter', 'last_quarter', 'this_year', 'last_year', 'last12', 'all', 'custom'];
  const periodLabel = asOf ? { today: 'Hari ini', last_month: 'Akhir bulan lalu', last_quarter: 'Akhir kuartal lalu', last_year: 'Akhir tahun lalu', custom: 'Tanggal kustom' } : PERIODS;
  return `<div class="crumbs no-print"><a href="#/reports">Laporan</a> ›</div>
    <div class="report-bar no-print" data-filters>
      <label class="inline-field"><span>${asOf ? 'Per tanggal' : 'Periode'}</span><select class="input" name="p">${pkeys.map(k => `<option value="${k}" ${k === rep.p ? 'selected' : ''}>${periodLabel[k]}</option>`).join('')}</select></label>
      ${rep.p === 'custom' ? (asOf ? `<input class="input" type="date" name="to" value="${params.to || todayISO()}">` : `<input class="input" type="date" name="from" value="${params.from || todayISO()}"><span>s/d</span><input class="input" type="date" name="to" value="${params.to || todayISO()}">`) : ''}
      <div class="grow"></div>
      ${['pl', 'bs'].includes(key) ? `<label class="inline-field"><span>Bandingkan</span><select class="input" name="cmp"><option value="">—</option><option value="prev" ${params.cmp === 'prev' ? 'selected' : ''}>${key === 'bs' ? 'Akhir bulan lalu' : 'Periode sebelumnya'}</option><option value="py" ${params.cmp === 'py' ? 'selected' : ''}>Tahun lalu</option></select></label>` : ''}
      ${key.startsWith('cr_') && can('write') ? `<button class="btn" data-cr-edit-key="${key}">${icon('edit', 16)} Ubah susunan</button>` : ''}
      <button class="btn" data-rpt-csv>${icon('download', 16)} CSV</button>
      <button class="btn" data-rpt-xlsx>${icon('download', 16)} Excel</button>
      ${isRemote() && can('admin') ? `<button class="btn" data-rpt-sched="${key}">${icon('mail', 16)} Jadwalkan email</button>` : ''}
      <button class="btn" onclick="window.print()">${icon('print', 16)} Cetak / PDF</button>
    </div>
    <div class="card report-paper">
      <div class="rpt-head"><div class="muted">${esc(DB.company.name)}</div><h2>${meta.title}</h2><div class="muted">${rep.sub}</div></div>
      ${rep.html}
      <div class="rpt-foot muted small">Dibuat ${new Date().toLocaleString('id-ID')} · Basis akrual</div>
    </div>`;
}

/* ---------- Perbandingan & ekspor Excel ---------- */
const shiftMonths = (iso, n) => { const m = addMonths(iso, n), e = monthEnd(m); const d = m.slice(0, 8) + iso.slice(8); return iso === monthEnd(iso) || d > e ? e : d; };
function cmpRange(range, mode) {
  if (mode === 'py') return { from: shiftMonths(range.from, -12), to: shiftMonths(range.to, -12) };
  const days = Math.round((parseISO(range.to) - parseISO(range.from)) / 86400000);
  // periode bulanan/kuartalan/tahunan penuh → geser per bulan agar akhir bulan tetap akhir bulan
  if (range.from.slice(8) === '01' && range.to === monthEnd(range.to)) {
    const months = (+range.to.slice(0, 4) - +range.from.slice(0, 4)) * 12 + (+range.to.slice(5, 7) - +range.from.slice(5, 7)) + 1;
    const from = addMonths(range.from, -months); return { from, to: monthEnd(addMonths(from, months - 1)) };
  }
  const to = addDays(range.from, -1); return { from: addDays(to, -days), to };
}
const rangeLabel = r => r.from.slice(8) === '01' && r.to === monthEnd(r.to) && r.from.slice(0, 7) === r.to.slice(0, 7) ? `${MONTHS[+r.from.slice(5, 7) - 1]} ${r.from.slice(0, 4)}` : `${fmtDate(r.from)}–${fmtDate(r.to)}`;
function cmpDiff(a, b) {
  if (typeof a !== 'number' && typeof b !== 'number') return [null, null];
  const d = num(a) - num(b);
  return [d, num(b) ? `${_nf.format(round2(d / Math.abs(num(b)) * 100))}%` : ''];
}
function mergeCmpRows(cur, prev) {
  const key = r => `${r.kind || 'item'}|${r.indent || 0}|${r.label}`;
  const out = cur.map(r => ({ ...r, v: r.v ? [r.v[0], 0] : r.v }));
  const idx = new Map(out.map((r, i) => [key(r), r]));
  let lastPos = -1;
  for (const r of prev) {
    const k = key(r), hit = idx.get(k);
    if (hit) { if (hit.v) hit.v[1] = r.v?.[0] ?? 0; lastPos = out.indexOf(hit); continue; }
    const row = { ...r, v: r.v ? [0, r.v[0]] : r.v };
    out.splice(lastPos + 1, 0, row); idx.set(k, row); lastPos++;
  }
  return out;
}
function exportReportXlsx() {
  const t = $('.report-paper table'); if (!t || !_lastReport) return;
  const meta = REPORT_META[_lastReport.key];
  const rows = tableRows(t);
  const head = [[DB.company.name], [meta.title], [_lastReport.sub.replace(/<[^>]+>/g, '')], []];
  downloadBlob(`${_lastReport.key}-${todayISO()}.xlsx`, xlsxBlob([{ name: meta.title.slice(0, 31), rows: [...head, ...rows], bold: [0, 1, head.length], widths: [42, ...Array(Math.max(0, (rows[0] || []).length - 1)).fill(18)] }]));
}
