'use strict';
/* =========================================================
   Penjualan, Faktur, Pelanggan, Produk & Layanan
   ========================================================= */
const SALES_TABS = [['#/sales', 'Semua penjualan'], ['#/invoices', 'Faktur'], ['#/estimates', 'Penawaran'], ['#/sales-orders', 'Pesanan'], ['#/deliveries', 'Surat jalan'], ['#/customers', 'Pelanggan'], ['#/collections', 'Penagihan'], ['#/contracts', 'Kontrak'], ['#/subscriptions', 'Langganan'], ['#/price-lists', 'Harga &amp; promo'], ['#/products', 'Produk &amp; Layanan']];
const SALES_TYPES = ['invoice', 'salesReceipt', 'payment', 'creditMemo'];
const EST_FILTERS = { '': 'Semua status', 'est-pending': 'Menunggu', expired: 'Kedaluwarsa', 'est-accepted': 'Diterima', 'est-rejected': 'Ditolak', 'est-invoiced': 'Sudah difakturkan' };
const STATUS_FILTERS = { '': 'Semua status', unpaid: 'Belum lunas', overdue: 'Jatuh tempo', open: 'Belum jatuh tempo', paid: 'Lunas' };

function matchStatus(t, st) {
  if (!st) return true;
  const k = t.status.key;
  if (st === 'unpaid') return ['open', 'partial', 'overdue'].includes(k);
  if (st === 'open') return ['open', 'partial'].includes(k);
  if (st === 'paid') return k === 'paid' || k === 'closed';
  return k === st;
}
function listFilters(params, types, { showStatus = true, statusMap = STATUS_FILTERS } = {}) {
  const p = params.p || 'last12';
  const projects = classesOf('project'), locs = classesOf('location');
  return `<div class="filters" data-filters>
    ${types.length > 1 ? `<select class="input" name="type"><option value="">Semua jenis</option>${types.map(t => `<option value="${t}" ${params.type === t ? 'selected' : ''}>${TXN_TYPES[t].label}</option>`).join('')}</select>` : ''}
    ${projects.length ? `<select class="input" name="proj"><option value="">Semua proyek</option>${options(projects, params.proj || '')}</select>` : ''}
    ${locs.length ? `<select class="input" name="loc"><option value="">Semua lokasi</option>${options(locs, params.loc || '')}</select>` : ''}
    ${showStatus ? `<select class="input" name="status">${Object.entries(statusMap).map(([k, v]) => `<option value="${k}" ${(params.status || '') === k ? 'selected' : ''}>${v}</option>`).join('')}</select>` : ''}
    ${periodSelect('p', p, ['all', 'this_month', 'last_month', 'last30', 'this_quarter', 'this_year', 'last_year', 'last12'])}
    <input class="input search" name="q" placeholder="Cari nama / nomor / memo" value="${esc(params.q || '')}">
  </div>`;
}
function filterTxns(params, types) {
  const { from, to } = periodRange(params.p || 'last12');
  const q = (params.q || '').toLowerCase();
  return allTxns().filter(t => types.includes(t.type) && (!params.type || t.type === params.type) && t.date >= from && t.date <= to
    && (!params.proj || t.proj === params.proj) && (!params.loc || t.loc === params.loc)
    && matchStatus(t, params.status) && (!q || [t.party, t.num, t.memo].some(x => String(x || '').toLowerCase().includes(q))));
}
function txnActions(t) {
  if (t.type === 'invoice' && t.balance > 0) return `<button class="btn sm link" data-receive="${t.id}">Terima pembayaran</button>`;
  if (t.type === 'estimate' && !['est-invoiced', 'est-rejected'].includes(t.status.key)) return `<button class="btn sm link" data-est-invoice="${t.id}">Buat faktur</button>`;
  if (t.type === 'salesOrder') return soActions(getTxn('salesOrder', t.id)) || `<button class="btn sm link" data-open="${t.type}" data-id="${t.id}">Lihat/Ubah</button>`;
  if (t.type === 'delivery') return `<button class="btn sm link" data-print="delivery:${t.id}">Cetak</button>`;
  if (t.type === 'bill' && t.balance > 0 && t.approval === 'pending') return can('admin') ? `<button class="btn sm" data-bill-approve="${t.id}">Setujui</button>` : statusPill({ key: 'open', label: 'Menunggu persetujuan' });
  if (t.type === 'purchaseOrder' && t.status.key === 'open') return `${getTxn('purchaseOrder', t.id)?.lines.some(l => getItem(l.itemId)?.type === 'inventory') ? `<button class="btn sm link" data-po-receive="${t.id}">Terima barang</button>` : ''}<button class="btn sm link" data-po-bill="${t.id}">Buat tagihan</button>`;
  if (t.type === 'invoice' || t.type === 'salesReceipt') return `<button class="btn sm link" data-print="${t.type}:${t.id}">Cetak</button>`;
  if (t.type === 'bill' && t.balance > 0) return `<button class="btn sm link" data-paybill="${t.id}">Bayar tagihan</button>`;
  return `<button class="btn sm link" data-open="${t.type}" data-id="${t.id}">Lihat/Ubah</button>`;
}
function txnTable(rows, { party = 'Pelanggan' } = {}) {
  const total = sum(rows, r => r.total), bal = sum(rows, r => r.balance);
  return dataTable([
    { h: 'Tanggal', f: t => fmtDate(t.date) },
    { h: 'Jenis', f: t => txnLink(t) },
    { h: party, f: t => t.partyId ? `<a href="#/${getVendor(t.partyId) ? 'vendor' : 'customer'}/${t.partyId}">${esc(t.party)}</a>` : esc(t.party) },
    { h: 'Jatuh tempo', f: t => fmtDate(t.due) },
    { h: 'Memo', cls: 'muted ellipsis', f: t => esc(t.memo || '') },
    { h: 'Saldo', cls: 'num', f: t => t.balance ? money(t.balance) : '' },
    { h: 'Total', cls: 'num', f: t => t.cur !== HOME_CUR ? `${moneyC(t.totalDoc, t.cur)}<div class="muted small">${money(t.total)}</div>` : money(t.total) },
    { h: 'Status', f: t => statusPill(t.status) },
    { h: 'Tindakan', cls: 'right', f: txnActions },
  ], rows, { empty: 'Tidak ada transaksi yang cocok dengan filter.', foot: `<tr><td colspan="5"><b>${rows.length} transaksi</b></td><td class="num"><b>${money(bal)}</b></td><td class="num"><b>${money(total)}</b></td><td colspan="2"></td></tr>` });
}

function invoiceMoneyBar() {
  const T = todayISO();
  const st = DB.invoices.map(i => docStatus('invoice', i));
  const yr = DB.invoices.filter(i => i.date >= addDays(T, -364));
  const unpaidYr = sum(yr.map(i => docStatus('invoice', i)), s => s.bal * s.rate);
  const overdue = sum(st.filter(s => s.key === 'overdue'), s => s.bal * s.rate);
  const open = sum(st.filter(s => ['open', 'partial'].includes(s.key)), s => s.bal * s.rate);
  const paid30 = sum(DB.payments.filter(p => p.date >= addDays(T, -29)), p => paymentAmount(p) * fx(p));
  return `<div class="card moneystrip">
    <div class="ms-group"><div class="ms-cap"><b>${money(unpaidYr)}</b> Belum dibayar · 365 hari terakhir</div>
      ${moneyBar([{ label: 'Jatuh tempo', v: overdue, c: 'var(--st-overdue)', href: '#/invoices?status=overdue' }, { label: 'Belum jatuh tempo', v: open, c: 'var(--st-open)', href: '#/invoices?status=open' }])}</div>
    <div class="ms-group"><div class="ms-cap"><b>${money(paid30)}</b> Dibayar · 30 hari terakhir</div>
      ${moneyBar([{ label: 'Diterima', v: paid30, c: 'var(--st-paid)', href: '#/sales?type=payment&p=last30' }])}</div>
  </div>`;
}

const SALES_NEW = [['invoice', 'Faktur'], ['payment', 'Terima pembayaran'], ['salesReceipt', 'Kuitansi penjualan'], ['estimate', 'Penawaran'], ['salesOrder', 'Pesanan penjualan'], ['delivery', 'Surat jalan'], ['creditMemo', 'Nota kredit']];
function pageSales(params) {
  const rows = filterTxns(params, SALES_TYPES);
  return pageHead('Penjualan', newMenuButton(SALES_NEW, 'Transaksi baru')) +
    tabs(SALES_TABS, '#/sales') + invoiceMoneyBar() + listFilters(params, SALES_TYPES) + txnTable(rows);
}
function pageInvoices(params) {
  const rows = filterTxns(params, ['invoice']);
  return pageHead('Faktur', `<button class="btn primary" data-new="invoice">${icon('plus', 16)} Buat faktur</button>`) +
    tabs(SALES_TABS, '#/invoices') + invoiceMoneyBar() + listFilters(params, ['invoice']) + txnTable(rows) + overdueReminderBar(rows);
}
function overdueReminderBar(rows) {
  const n = rows.filter(t => t.status.key === 'overdue').length;
  if (!n || !isRemote() || !can('write')) return '';
  return `<div class="right" style="margin-top:10px"><button class="btn" data-remind-overdue>${icon('mail', 16)} Kirim pengingat ke ${n} faktur jatuh tempo</button></div>`;
}
function pageEstimates(params) {
  const rows = filterTxns(Object.assign({ p: 'all' }, params), ['estimate']);
  const all = DB.estimates.map(e => docStatus('estimate', e));
  const pend = all.filter(s => s.key === 'est-pending'), acc = all.filter(s => s.key === 'est-accepted');
  return pageHead('Penawaran', `<button class="btn primary" data-new="estimate">${icon('plus', 16)} Buat penawaran</button>`) +
    tabs(SALES_TABS, '#/estimates') +
    `<div class="stat-row">
      <a class="card stat" href="#/estimates?status=est-pending"><span class="muted">Menunggu jawaban (${pend.length})</span><b>${money(sum(pend, s => s.total * s.rate))}</b></a>
      <a class="card stat" href="#/estimates?status=est-accepted"><span class="muted">Diterima, belum difakturkan (${acc.length})</span><b>${money(sum(acc, s => s.total * s.rate))}</b></a>
      <a class="card stat" href="#/estimates?status=est-invoiced"><span class="muted">Sudah difakturkan</span><b>${all.filter(s => s.key === 'est-invoiced').length}</b></a>
    </div>` +
    listFilters(Object.assign({ p: 'all' }, params), ['estimate'], { statusMap: EST_FILTERS }) + txnTable(rows);
}

/* ---------- Pelanggan & Pemasok (generik) ---------- */
function contactList(kind, params) {
  const isC = kind === 'customer';
  const q = (params.q || '').toLowerCase();
  const showInactive = params.inactive === '1';
  const list = (isC ? DB.customers : DB.vendors).filter(c => (showInactive || c.active !== false) && (!q || [c.name, c.company, c.email, c.phone].some(x => String(x || '').toLowerCase().includes(q))))
    .sort((a, b) => a.name.localeCompare(b.name));
  const T = todayISO();
  const rows = list.map(c => {
    const docs = isC ? DB.invoices.filter(i => i.customerId === c.id) : DB.bills.filter(b => b.vendorId === c.id);
    const bal = partyBalance(kind, c.id);
    const over = sum(docs.filter(d => d.dueDate < T), d => (isC ? invoiceBalance(d) : billBalance(d)) * fx(d));
    return { c, bal, over };
  });
  const totalBal = sum(rows, r => r.bal), totalOver = sum(rows, r => r.over);
  return `<div class="card moneystrip"><div class="ms-group"><div class="ms-cap">${isC ? 'Piutang pelanggan' : 'Utang ke pemasok'}</div>
    ${moneyBar([{ label: 'Jatuh tempo', v: totalOver, c: 'var(--st-overdue)', href: isC ? '#/invoices?status=overdue' : '#/expenses?type=bill&status=overdue' }, { label: 'Belum jatuh tempo', v: totalBal - totalOver, c: 'var(--st-open)', href: isC ? '#/invoices?status=open' : '#/expenses?type=bill&status=open' }])}</div></div>
    <div class="filters" data-filters><input class="input search" name="q" placeholder="Cari nama, email, telepon" value="${esc(params.q || '')}">
    <label class="check"><input type="checkbox" name="inactive" value="1" ${showInactive ? 'checked' : ''}> Tampilkan nonaktif</label></div>` +
    dataTable([
      { h: 'Nama', f: r => `<a href="#/${kind}/${r.c.id}"><b>${esc(r.c.name)}</b></a>${r.c.currency && r.c.currency !== HOME_CUR ? ` <span class="pill">${esc(r.c.currency)}</span>` : ''}${r.c.company && r.c.company !== r.c.name ? `<div class="muted small">${esc(r.c.company)}</div>` : ''}${r.c.active === false ? ' <span class="pill">Nonaktif</span>' : ''}` },
      { h: 'Telepon', f: r => esc(r.c.phone) },
      { h: 'Email', f: r => esc(r.c.email) },
      { h: 'Jatuh tempo', cls: 'num', f: r => r.over ? `<span class="neg">${money(r.over)}</span>` : '' },
      { h: 'Saldo terbuka', cls: 'num', f: r => r.bal < 0 ? `<span class="pos" title="Kredit">${money(r.bal)}</span>` : money(r.bal) },
      { h: 'Tindakan', cls: 'right', f: r => isC ? `<button class="btn sm link" data-new="invoice" data-party="${r.c.id}">Buat faktur</button>${r.bal > 0 ? `<button class="btn sm link" data-new="payment" data-party="${r.c.id}">Terima pembayaran</button>` : ''}`
        : `<button class="btn sm link" data-new="bill" data-party="${r.c.id}">Input tagihan</button>${r.bal > 0 ? `<button class="btn sm link" data-new="billPayment" data-party="${r.c.id}">Bayar</button>` : ''}` },
    ], rows, { empty: isC ? 'Belum ada pelanggan.' : 'Belum ada pemasok.' });
}
function pageCustomers(params) {
  return pageHead('Pelanggan', `${isRemote() && can('write') ? `<button class="btn" data-bulk-statements>${icon('mail', 16)} Kirim laporan rekening</button>` : ''}<button class="btn primary" data-contact="customer">${icon('plus', 16)} Pelanggan baru</button>`) + tabs(SALES_TABS, '#/customers') + contactList('customer', params);
}
function contactDetail(kind, id, params) {
  const isC = kind === 'customer';
  const c = isC ? getCustomer(id) : getVendor(id);
  if (!c) return `<div class="empty">Data tidak ditemukan.</div>`;
  const types = isC ? [...SALES_TYPES, 'estimate', 'salesOrder', 'delivery'] : ['bill', 'billPayment', 'expense', 'vendorCredit', 'purchaseOrder'];
  const rows = allTxns().filter(t => types.includes(t.type) && t.partyId === id && matchStatus(t, params.status));
  const bal = partyBalance(kind, id);
  const over = sum((isC ? DB.invoices.filter(i => i.customerId === id) : DB.bills.filter(b => b.vendorId === id)).filter(d => d.dueDate < todayISO()), d => (isC ? invoiceBalance(d) : billBalance(d)) * fx(d));
  const credits = availableCredits(kind, id);
  const newBtns = isC ? newMenuButton(SALES_NEW, 'Transaksi baru', id)
    : newMenuButton(EXP_NEW, 'Transaksi baru', id);
  return `<div class="crumbs"><a href="#/${kind}s">${isC ? 'Pelanggan' : 'Pemasok'}</a> ›</div>` +
    pageHead(esc(c.name), `${isC ? `<button class="btn" data-portal="${id}">${icon('link', 16)} Portal pelanggan</button><button class="btn" data-statement="${id}">${icon('print', 16)} Laporan rekening</button><button class="btn" data-wa-remind="${id}">WhatsApp</button>` : `<button class="btn" data-vportal="${id}">${icon('link', 16)} Portal pemasok</button>`}<button class="btn" data-contact="${kind}" data-id="${id}">${icon('edit', 16)} Ubah</button>${newBtns}`, esc(c.company || ''))
    + `<div class="detail-grid">
      <div class="card"><dl class="dl">
        <dt>Email</dt><dd>${esc(c.email) || '—'}</dd><dt>Telepon</dt><dd>${esc(c.phone) || '—'}</dd>
        <dt>Alamat</dt><dd class="pre">${esc(c.address) || '—'}</dd><dt>NPWP</dt><dd>${esc(c.npwp) || '—'}</dd>
        <dt>Syarat</dt><dd>${(TERMS.find(t => t[0] === +c.terms) || [0, 'Net ' + c.terms])[1]}</dd>${c.currency && c.currency !== HOME_CUR ? `<dt>Mata uang</dt><dd>${esc(c.currency)}</dd>` : ''}${c.notes ? `<dt>Catatan</dt><dd class="pre">${esc(c.notes)}</dd>` : ''}
      </dl></div>
      <div class="card kpi-card"><div><span class="muted">Saldo terbuka</span><b>${money(bal)}</b></div><div><span class="muted">Jatuh tempo</span><b class="${over ? 'neg' : ''}">${money(over)}</b></div>${credits.length ? `<div><span class="muted">Kredit tersedia</span><b class="pos">${credits.map(x => `<a href="#" data-open="${x.type}" data-id="${x.d.id}">${moneyC(x.amount, curOf(x.d))}</a>`).join(' · ')}</b></div>` : ''}</div>
    </div>
    <h3 class="section-title">Daftar transaksi</h3>
    <div class="filters" data-filters><select class="input" name="status">${Object.entries(STATUS_FILTERS).map(([k, v]) => `<option value="${k}" ${(params.status || '') === k ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
    ${txnTable(rows, { party: isC ? 'Pelanggan' : 'Pemasok' })}`;
}

/* ---------- Produk & Layanan ---------- */
const ITEM_TYPES = { inventory: 'Persediaan', noninventory: 'Non-persediaan', service: 'Jasa', bundle: 'Paket' };
function pageProducts(params) {
  const q = (params.q || '').toLowerCase();
  const list = DB.items.filter(i => (params.inactive === '1' || i.active !== false) && (!params.type || i.type === params.type) && (!q || [i.name, i.sku, i.desc].some(x => String(x || '').toLowerCase().includes(q)))).sort((a, b) => a.name.localeCompare(b.name));
  const inv = DB.items.filter(i => i.type === 'inventory' && i.active !== false);
  const low = inv.filter(i => { const q = qtyOnHand(i); return q > 0 && q <= (num(i.reorder) || 5); }).length;
  const out = inv.filter(i => qtyOnHand(i) <= 0).length;
  const stockVal = sum(inv, i => Math.max(0, qtyOnHand(i)) * num(i.cost));
  return pageHead('Produk &amp; Layanan', `<button class="btn primary" data-item>${icon('plus', 16)} Baru</button>`) + tabs(SALES_TABS, '#/products') +
    `<div class="stat-row">
      <div class="card stat"><span class="muted">Nilai stok (HPP)</span><b>${money(stockVal)}</b></div>
      <a class="card stat" href="#/stock?low=1"><span class="muted">Stok menipis</span><b class="${low ? 'warn' : ''}">${low}</b></a>
      <a class="card stat" href="#/products?type=inventory"><span class="muted">Stok habis</span><b class="${out ? 'neg' : ''}">${out}</b></a>
    </div>
    <div class="filters" data-filters>
      <select class="input" name="type"><option value="">Semua jenis</option>${Object.entries(ITEM_TYPES).map(([k, v]) => `<option value="${k}" ${params.type === k ? 'selected' : ''}>${v}</option>`).join('')}</select>
      <input class="input search" name="q" placeholder="Cari nama atau SKU" value="${esc(params.q || '')}">
      <label class="check"><input type="checkbox" name="inactive" value="1" ${params.inactive === '1' ? 'checked' : ''}> Tampilkan nonaktif</label>
    </div>` +
    dataTable([
      { h: 'Nama', f: i => `<a href="#" data-item="${i.id}"><b>${esc(i.name)}</b></a>${i.desc ? `<div class="muted small">${esc(i.desc)}</div>` : ''}${i.active === false ? ' <span class="pill">Nonaktif</span>' : ''}` },
      { h: 'SKU', f: i => esc(i.sku) },
      { h: 'Jenis', f: i => ITEM_TYPES[i.type] },
      { h: 'Akun pendapatan', cls: 'muted', f: i => esc(acctName(i.incomeAcct)) },
      { h: 'Harga jual', cls: 'num', f: i => money(i.price) },
      { h: 'Harga beli', cls: 'num', f: i => i.cost ? money(i.cost) : '' },
      { h: 'Stok', cls: 'num', f: i => { if (i.type === 'bundle') { const b = bundleAvailable(i); return b == null ? '' : `<span class="muted" title="Dapat dirakit dari komponen">${_nf.format(b)}</span>`; } if (i.type !== 'inventory') return ''; const q = qtyOnHand(i); return `<span class="${q <= 0 ? 'neg' : q <= (num(i.reorder) || 5) ? 'warn' : ''}">${_nf.format(q)}</span>`; } },
      { h: 'Tindakan', cls: 'right', f: i => `<button class="btn sm link" data-item="${i.id}">Ubah</button>` },
    ], list, { empty: 'Belum ada produk atau layanan.' });
}

/* Tombol dropdown "transaksi baru" */
function newMenuButton(items, label, partyId = '') {
  return `<div class="dropdown"><button class="btn primary" data-dd>${icon('plus', 16)} ${label} ▾</button>
    <div class="dd-menu">${items.map(([t, l]) => `<button data-new="${t}" ${partyId ? `data-party="${partyId}"` : ''}>${l}</button>`).join('')}</div></div>`;
}
