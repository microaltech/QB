'use strict';
/* =========================================================
   Bahasa antarmuka (Indonesia / English) & dokumen dwibahasa.
   Antarmuka ditulis dalam bahasa Indonesia; bila English dipilih,
   teks yang dikenal diterjemahkan langsung di DOM (MutationObserver).
   Dokumen (faktur, penawaran, dll.) memakai pengaturan bahasa dokumen
   perusahaan: id, en, atau keduanya.
   ========================================================= */
const LANG_KEY = 'bukukas-lang';
let UI_LANG = (() => { try { return localStorage.getItem(LANG_KEY) === 'en' ? 'en' : 'id'; } catch (_) { return 'id'; } })();

const DICT_EN = {
  // navigasi & kerangka
  'Dasbor': 'Dashboard', 'Penjualan': 'Sales', 'Pelanggan': 'Customer', 'Produk & Layanan': 'Products & Services', 'Pengeluaran': 'Expenses', 'Pemasok': 'Vendor', 'Persediaan': 'Inventory',
  'Karyawan & Gaji': 'Employees & Payroll', 'Kasir': 'Point of Sale', 'Perbankan': 'Banking', 'Akuntansi': 'Accounting', 'Laporan': 'Reports', 'Pengaturan': 'Settings', 'Asisten AI': 'AI Assistant',
  '+ Baru': '+ New', 'Data tersimpan di browser ini': 'Data stored in this browser', 'Tersinkron dengan server': 'Synced with server', 'Mode lokal · data di browser ini': 'Local mode · data in this browser',
  'Cari transaksi, pelanggan, pemasok…  ( / )': 'Search transactions, customers, vendors…  ( / )', 'Profil saya': 'My profile', 'Pengguna & peran': 'Users & roles', 'Riwayat aktivitas': 'Activity log', 'Keluar': 'Sign out', 'Masuk': 'Sign in',
  // tindakan umum
  'Simpan': 'Save', 'Batal': 'Cancel', 'Hapus': 'Delete', 'Tutup': 'Close', 'Ubah': 'Edit', 'Lihat': 'View', 'Kirim': 'Send', 'Cetak': 'Print', 'Cetak / PDF': 'Print / PDF', 'Duplikat': 'Duplicate', 'Salin': 'Copy', 'Impor': 'Import', 'Ekspor': 'Export',
  'Tambah': 'Add', 'Tambah baris': 'Add line', 'Hapus semua baris': 'Clear all lines', 'Kembali': 'Back', 'Setujui': 'Approve', 'Tolak': 'Reject', 'Tinjau': 'Review', 'Pulihkan': 'Restore', 'Batalkan': 'Cancel', 'Buang': 'Discard', 'Gabung': 'Join', 'Cabut': 'Revoke',
  'Simpan & tutup': 'Save & close', 'Simpan & baru': 'Save & new', 'Lainnya': 'More', 'Lainnya ▾': 'More ▾', 'Transaksi baru': 'New transaction', 'Riwayat perubahan': 'Change history', 'Jadikan berulang': 'Make recurring', 'Kirim lewat email': 'Send by email',
  'Salin tautan pembayaran': 'Copy payment link', 'Terima pembayaran': 'Receive payment', 'Buat faktur': 'Create invoice', 'Buat tagihan': 'Create bill', 'Bayar tagihan': 'Pay bill', 'Catat pembayaran': 'Record payment', 'Buat sekarang': 'Create now', 'Kirim sekarang': 'Send now',
  'Lihat laporan': 'View report', 'Lihat/Ubah': 'View/Edit', 'Percakapan baru': 'New conversation', 'Isi dari foto struk': 'Fill from receipt photo', 'Selesai': 'Done', 'Muat ulang data': 'Reload data', 'Atur': 'Configure',
  // kolom & label
  'Tanggal': 'Date', 'Total': 'Total', 'TOTAL': 'TOTAL', 'Nama': 'Name', 'Jumlah': 'Amount', 'Memo': 'Memo', 'Status': 'Status', 'Jatuh tempo': 'Due date', 'Produk': 'Product', 'Gudang': 'Warehouse', 'Akun': 'Account', 'Email': 'Email', 'Nilai': 'Value',
  'Tindakan': 'Action', 'Keterangan': 'Description', 'Deskripsi': 'Description', 'Karyawan': 'Employee', 'Alamat': 'Address', 'Saldo': 'Balance', 'Pendapatan': 'Income', 'Debit': 'Debit', 'Kredit': 'Credit', 'Beban': 'Expense', 'Semua': 'All',
  'Saldo awal': 'Opening balance', 'Saldo akhir': 'Closing balance', 'Periode': 'Period', 'Pajak': 'Tax', 'Telepon': 'Phone', 'Subtotal': 'Subtotal', 'Saldo terbuka': 'Open balance', 'Metode': 'Method', 'Dibayar': 'Paid', 'Catatan': 'Notes',
  'Jenis': 'Type', 'Kuantitas': 'Quantity', 'Harga': 'Price', 'Harga jual': 'Sales price', 'Harga beli': 'Purchase cost', 'Keperluan': 'Purpose', 'Penerima': 'Payee', 'Syarat': 'Terms', 'Syarat (hari)': 'Terms (days)', 'Selisih': 'Difference', 'Proyek': 'Project',
  'Perusahaan': 'Company', 'Pengguna': 'Users', 'Peran': 'Role', 'Gaji': 'Salary', 'Stok': 'Stock', 'Sisa': 'Remaining', 'Satuan': 'Unit', 'Unit': 'Unit', 'Kode': 'Code', 'Kategori': 'Category', 'Rincian': 'Details', 'Dari': 'From', 'Sampai': 'To', 'Kepada': 'To', 'Oleh': 'By',
  'Mata uang': 'Currency', 'Diskon': 'Discount', 'Margin': 'Margin', 'Laba': 'Profit', 'Laba kotor': 'Gross profit', 'Laba bersih': 'Net income', 'Total beban': 'Total expenses', 'Aset': 'Assets', 'Ekuitas': 'Equity', 'Liabilitas': 'Liabilities', 'Kas': 'Cash',
  'Nama perusahaan': 'Company name', 'Password': 'Password', 'Pilih produk': 'Select product', 'Pilih pelanggan': 'Select customer', 'Pilih pemasok': 'Select vendor', 'Pilih kategori': 'Select category', 'Pilih akun': 'Select account', 'Pilih karyawan': 'Select employee',
  'Kategori / Produk': 'Category / Product', 'Produk / Layanan': 'Product / Service', 'Produk/Layanan': 'Product/Service', 'Tanggal kirim': 'Ship date', 'Berlaku sampai': 'Valid until', 'Tanggal bayar': 'Payment date', 'Tanggal pembayaran': 'Payment date', 'Metode pembayaran': 'Payment method',
  'Dibayar dari': 'Paid from', 'Setor ke': 'Deposit to', 'Setor ke akun': 'Deposit to account', 'Akun bank': 'Bank account', 'Akun pendapatan': 'Income account', 'Alamat kirim': 'Shipping address', 'No.': 'No.', 'Masa pajak': 'Tax period', 'Lokasi': 'Location', 'Jabatan': 'Job title', 'Departemen': 'Department',
  'Saldo terutang': 'Balance due', 'Sisa kredit': 'Remaining credit', 'Diterapkan': 'Applied', 'Sisa tagihan': 'Remaining due', 'Hari ini': 'Today', 'Bulan': 'Month', 'Dibuat': 'Created', 'Kolom': 'Columns', 'Baris': 'Rows', 'Dokumen': 'Documents', 'Pesan': 'Message', 'Subjek': 'Subject',
  // status
  'Lunas': 'Paid', 'Terbuka': 'Open', 'Belum jatuh tempo': 'Not due yet', 'Terlambat': 'Overdue', 'Ditutup': 'Closed', 'Diterima': 'Accepted', 'Ditolak': 'Rejected', 'Aktif': 'Active', 'Nonaktif': 'Inactive', 'Menunggu': 'Pending', 'Menunggu persetujuan': 'Awaiting approval',
  'Sudah difakturkan': 'Invoiced', 'Belum difakturkan': 'Not invoiced', 'Belum ditagih': 'Unbilled', 'Sudah ditagih': 'Billed', 'Dikirim sebagian': 'Partially shipped', 'Terkirim': 'Sent', 'Cocok': 'Matched', 'Berjalan': 'Active', 'Berakhir': 'Ended', 'Draf': 'Draft', 'Sebagian': 'Partial',
  'Semua status': 'All statuses', 'Semua tanggal': 'All dates', 'Semua jenis': 'All types', 'Semua gudang': 'All warehouses', 'Belum lunas': 'Unpaid', 'Dipesan': 'Ordered', 'Hanya baca': 'Read only', 'Otomatis': 'Automatic',
  // periode
  'Minggu ini': 'This week', 'Bulan ini': 'This month', 'Bulan lalu': 'Last month', '30 hari terakhir': 'Last 30 days', 'Kuartal ini': 'This quarter', 'Kuartal lalu': 'Last quarter', 'Tahun ini': 'This year', 'Tahun lalu': 'Last year', '12 bulan terakhir': 'Last 12 months', 'Kustom': 'Custom',
  // jenis transaksi
  'Faktur': 'Invoice', 'Kuitansi Penjualan': 'Sales Receipt', 'Kuitansi penjualan': 'Sales receipt', 'Penerimaan Pembayaran': 'Payment Received', 'Nota Kredit': 'Credit Memo', 'Nota kredit': 'Credit memo', 'Penawaran': 'Estimate', 'Tagihan': 'Bill', 'Pembayaran Tagihan': 'Bill Payment',
  'Kredit Pemasok': 'Vendor Credit', 'Kredit pemasok': 'Vendor credit', 'Pesanan Pembelian': 'Purchase Order', 'Pesanan pembelian': 'Purchase order', 'Setoran': 'Deposit', 'Setoran bank': 'Bank deposit', 'Transfer': 'Transfer', 'Jurnal Umum': 'Journal Entry', 'Jurnal umum': 'Journal entry',
  'Pesanan Penjualan': 'Sales Order', 'Pesanan penjualan': 'Sales order', 'Surat Jalan': 'Delivery Note', 'Surat jalan': 'Delivery note', 'Transfer Stok': 'Stock Transfer', 'Transfer stok': 'Stock transfer', 'Stok Opname': 'Stock Count', 'Stok opname': 'Stock count', 'Penggajian': 'Payroll Run',
  'Klaim Biaya': 'Expense Claim', 'Klaim biaya karyawan': 'Employee expense claim', 'Penerimaan Barang': 'Goods Receipt', 'Penerimaan barang': 'Goods receipt', 'Produksi': 'Production', 'Biaya Pendaratan': 'Landed Cost', 'Biaya pendaratan': 'Landed cost', 'Kasbon Karyawan': 'Employee Loan', 'Kasbon karyawan': 'Employee loan',
  'Pembayaran': 'Payment', 'Transaksi': 'Transactions', 'Transaksi berulang': 'Recurring transactions', 'Transaksi Berulang': 'Recurring Transactions', 'Aset tetap': 'Fixed asset', 'Aset Tetap': 'Fixed Assets', 'Produk/layanan': 'Product/service', 'Pelanggan baru': 'New customer', 'Pemasok baru': 'New vendor',
  'Karyawan baru': 'New employee', 'Proses gaji': 'Run payroll', 'Catat waktu kerja': 'Log time', 'Pengeluaran dari foto struk (AI)': 'Expense from receipt photo (AI)', 'Dari foto struk (AI)': 'From receipt photo (AI)', 'Persediaan & gaji': 'Inventory & payroll',
  // halaman & tab
  'Pesanan': 'Orders', 'Daftar harga': 'Price lists', 'Rekonsiliasi': 'Reconcile', 'Aturan bank': 'Bank rules', 'Bagan Akun': 'Chart of Accounts', 'Anggaran': 'Budgets', 'Kas kecil': 'Petty cash', 'Kas Kecil': 'Petty Cash', 'Grup & Konsolidasi': 'Group & Consolidation',
  'Grup & konsolidasi': 'Group & consolidation', 'Tampilan dokumen': 'Document layout', 'Tampilan Dokumen': 'Document Layout', 'Impor data': 'Import data', 'Cadangan': 'Backups', 'Integrasi & pembayaran': 'Integrations & payments', 'Riwayat': 'History', 'Klaim karyawan': 'Employee claims', 'Waktu Kerja': 'Time Tracking',
  'Gudang utama': 'Main warehouse', 'Kartu stok': 'Stock card', 'Kartu Stok': 'Stock Card', 'Rasio Keuangan': 'Financial Ratios', 'Laba Rugi': 'Profit and Loss', 'Neraca': 'Balance Sheet', 'Arus Kas': 'Cash Flow', 'Neraca Saldo': 'Trial Balance', 'Buku Besar': 'General Ledger',
  'Umur Piutang': 'A/R Aging', 'Umur Utang': 'A/P Aging', 'Laba per Produk': 'Profit by Product', 'Laba per Pelanggan': 'Profit by Customer', 'Komisi Sales': 'Sales Commission', 'Proyeksi Arus Kas': 'Cash Flow Forecast', 'Rekonsiliasi Fiskal': 'Fiscal Reconciliation', 'Ikhtisar bisnis': 'Business overview',
  'Penjualan per Pelanggan': 'Sales by Customer', 'Penjualan per Produk': 'Sales by Product', 'Beban per Pemasok': 'Expenses by Vendor', 'Nilai Persediaan': 'Inventory Valuation', 'Stok di Bawah Minimum': 'Low Stock', 'Laporan Pajak': 'Tax Reports', 'Anggaran vs realisasi': 'Budget vs actual',
  // dasbor
  'Belum dibayar': 'Unpaid', 'Laba & rugi': 'Profit & loss', 'Rekening bank': 'Bank accounts', 'Uang masuk': 'Money in', 'Uang keluar': 'Money out', 'Arus kas': 'Cash flow', 'Tugas': 'Tasks',
  // formulir masuk
  'Daftar': 'Sign up', 'Buat akun perusahaan': 'Create company account', 'Belum punya akun?': "Don't have an account?", 'Sudah punya akun?': 'Already have an account?', 'Nama Anda': 'Your name', 'Kode 2FA': '2FA code',
  // AI & offline
  'Asisten AI belum aktif': 'AI assistant is not enabled', 'Contoh pertanyaan:': 'Example questions:', 'Sedang menganalisis data…': 'Analysing data…', 'Perubahan offline': 'Offline changes', 'Kirim WhatsApp': 'Send WhatsApp', 'Nomor WhatsApp': 'WhatsApp number', 'Buka WhatsApp': 'Open WhatsApp',
  'Bahasa': 'Language', 'Bahasa dokumen': 'Document language',
  // label formulir
  'Email pelanggan': 'Customer email', 'Alamat penagihan': 'Billing address', 'Tanggal faktur': 'Invoice date', 'No. Faktur': 'Invoice no.', 'No. Faktur Pajak (NSFP)': 'Tax invoice no. (NSFP)', 'Ambil': 'Fetch',
  'Pesan pada faktur': 'Message on invoice', 'Memo internal': 'Internal memo', 'Lampiran': 'Attachments', 'Tambah file': 'Add file', 'PPN': 'VAT', 'PPN Masukan': 'Input VAT', 'No. Referensi': 'Reference no.', 'Nama *': 'Name *',
  'Tanggal akhir': 'End date', 'Frekuensi': 'Frequency', 'Dari gudang': 'From warehouse', 'Warna aksen': 'Accent colour', 'Username': 'Username', 'Tipe akun': 'Account type', 'Tata letak': 'Layout', 'Tanggal tagihan': 'Bill date', 'Tanggal PO': 'PO date',
  'Tanggal terima': 'Receipt date', 'Tanggal jurnal': 'Journal date', 'Transfer ke akun': 'Transfer to account', 'Transfer dari akun': 'Transfer from account', 'Syarat pembayaran': 'Payment terms', 'Stok awal': 'Opening stock', 'SKU / Kode': 'SKU / Code', 'No. rekening': 'Account no.',
  'No. Tagihan': 'Bill no.', 'No. PO': 'PO no.', 'No. Jurnal': 'Journal no.', 'No. Kredit': 'Credit no.', 'No. Surat Jalan': 'Delivery note no.', 'Nama akun *': 'Account name *', 'Kode akun': 'Account code', 'Nama lengkap *': 'Full name *', 'Nama gudang *': 'Warehouse name *',
  'Pemasok *': 'Vendor *', 'Karyawan *': 'Employee *', 'Pelanggan (opsional)': 'Customer (optional)', 'Tanggal pembayaran': 'Payment date', 'Password saat ini': 'Current password', 'Password baru': 'New password', 'Ulangi password baru': 'Repeat new password', 'Ganti password': 'Change password',
  'Tanggal hitung': 'Count date', 'Tahun': 'Year', 'Mulai': 'Start', 'Masuk ke': 'Deposit to', 'Pekerjaan': 'Job', 'Penyedia': 'Provider', 'Kategori / Produk': 'Category / Product', 'Pesan default pada faktur': 'Default invoice message', 'Tarif pajak default (%)': 'Default tax rate (%)',
  'Uang muka': 'Down payment', 'Nilai buku': 'Book value', 'Harga perolehan': 'Acquisition cost', 'Penyusutan': 'Depreciation', 'Paket': 'Bundle', 'Jasa': 'Service', 'Barang': 'Goods', 'Non-persediaan': 'Non-inventory', 'Kode': 'Code', 'Lot / seri': 'Lot / serial', 'Kedaluwarsa': 'Expiry',
  'Tunai': 'Cash', 'Transfer Bank': 'Bank transfer', 'Kartu Kredit': 'Credit card', 'Kartu Debit': 'Debit card', 'Cek / Giro': 'Cheque / Giro', 'Rekening koran': 'Bank statement', 'Gaji pokok': 'Base salary', 'Lembur': 'Overtime', 'Komisi': 'Commission',
  'Perlu ditinjau': 'For review', 'Dikategorikan': 'Categorized', 'Dikecualikan': 'Excluded', 'Tambahkan': 'Add', 'Cocokkan': 'Match', 'Kategorikan': 'Categorize', 'Kecualikan': 'Exclude', 'Hapus lampiran': 'Remove attachment',
  'Belum ada transaksi.': 'No transactions yet.', 'Tidak ada data.': 'No data.', 'Memuat…': 'Loading…',
};
/* Bentuk jamak untuk menu, tab, dan judul halaman */
const DICT_EN_NAV = { 'Pelanggan': 'Customers', 'Pemasok': 'Vendors', 'Karyawan': 'Employees', 'Faktur': 'Invoices', 'Penawaran': 'Estimates', 'Tagihan': 'Bills', 'Produk': 'Products', 'Pesanan penjualan': 'Sales orders', 'Pesanan pembelian': 'Purchase orders', 'Surat jalan': 'Delivery notes', 'Penerimaan barang': 'Goods receipts', 'Gudang': 'Warehouses', 'Transfer stok': 'Stock transfers', 'Stok opname': 'Stock counts', 'Kasbon': 'Employee loans', 'Klaim biaya': 'Expense claims', 'Aset tetap': 'Fixed assets', 'Jurnal umum': 'Journal entries' };
const NAV_CTX = '#nav, .tabs, .page-head h1';

/* Pola dengan bagian dinamis */
const DICT_EN_RE = [
  [/^Belum dibayar (.+)$/, 'Unpaid $1'], [/^Jatuh tempo (\d+) hari lagi$/, 'Due in $1 days'], [/^Terlambat (\d+) hari$/, 'Overdue $1 days'], [/^Lewat jatuh tempo (\d+) hari$/, 'Overdue $1 days'],
  [/^(\d+) perubahan menunggu$/, '$1 changes pending'], [/^Offline · (\d+) perubahan menunggu$/, 'Offline · $1 changes pending'], [/^Per (.+)$/, 'As of $1'], [/^Halaman (\d+)$/, 'Page $1'],
  [/^(.+) ▾$/, m => tr(m[1]) + ' ▾'], [/^([A-Z][a-z][A-Za-z ]+?) ([A-Z]{1,4}-[\w-]+)$/, m => tr(m[1]) === m[1] ? m[0] : tr(m[1]) + ' ' + m[2]], [/^(\d+) transaksi$/, '$1 transactions'],
];
function tr(s) {
  if (UI_LANG !== 'en' || !s) return s;
  if (Object.prototype.hasOwnProperty.call(DICT_EN, s)) return DICT_EN[s];
  for (const [re, to] of DICT_EN_RE) { const m = s.match(re); if (m) return typeof to === 'function' ? to(m) : s.replace(re, to); }
  return s;
}
const I18N_SKIP = 'script,style,textarea,input,code,pre,.print-doc,.ai-msg,[data-no-i18n]';
function i18nNode(root) {
  if (UI_LANG !== 'en' || !root) return;
  if (root.nodeType === 3) { i18nText(root); return; }
  if (root.nodeType !== 1 || root.closest?.(I18N_SKIP)) return;
  for (const a of ['placeholder', 'title', 'aria-label']) if (root.hasAttribute?.(a)) { const v = root.getAttribute(a), t = tr(v.trim()); if (t !== v.trim()) root.setAttribute(a, t); }
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, { acceptNode: n => n.nodeType === 1 && n.matches(I18N_SKIP) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT });
  let n; while ((n = w.nextNode())) {
    if (n.nodeType === 3) i18nText(n);
    else for (const a of ['placeholder', 'title', 'aria-label']) if (n.hasAttribute(a)) { const v = n.getAttribute(a).trim(), t = tr(v); if (t !== v) n.setAttribute(a, t); }
  }
}
function i18nText(n) {
  const v = n.nodeValue; if (!v || !/[A-Za-z]/.test(v)) return;
  const s = v.trim(), pl = DICT_EN_NAV[s] && n.parentElement?.closest(NAV_CTX), t = pl ? DICT_EN_NAV[s] : tr(s);
  if (t !== s) n.nodeValue = v.replace(s, t);
}
let I18N_OBS = null;
function startI18n() {
  document.documentElement.lang = UI_LANG;
  if (UI_LANG !== 'en' || I18N_OBS || typeof MutationObserver === 'undefined') return;
  i18nNode(document.body);
  I18N_OBS = new MutationObserver(list => { for (const m of list) for (const n of m.addedNodes) i18nNode(n); });
  I18N_OBS.observe(document.body, { childList: true, subtree: true });
}
function setUILang(l) { try { localStorage.setItem(LANG_KEY, l); } catch (_) { /* abaikan */ } location.reload(); }
if (typeof document !== 'undefined' && document.readyState) document.addEventListener('DOMContentLoaded', startI18n);
if (typeof document !== 'undefined') document.addEventListener('click', e => { const b = e.target.closest?.('[data-set-lang]'); if (b) setUILang(b.dataset.setLang); });

/* ---------- Dokumen dwibahasa ---------- */
const DOC_EN = {
  'FAKTUR': 'INVOICE', 'KUITANSI PENJUALAN': 'SALES RECEIPT', 'PENAWARAN HARGA': 'QUOTATION', 'NOTA KREDIT': 'CREDIT NOTE', 'PESANAN PEMBELIAN': 'PURCHASE ORDER', 'PESANAN PENJUALAN': 'SALES ORDER', 'SURAT JALAN': 'DELIVERY NOTE',
  'No.': 'No.', 'Tanggal': 'Date', 'Jatuh tempo': 'Due date', 'No. Faktur Pajak': 'Tax invoice no.', 'Berlaku sampai': 'Valid until', 'Metode': 'Method', 'Dikirim paling lambat': 'Deliver by', 'Tanggal kirim': 'Ship date', 'No. Pesanan': 'Order no.', 'Gudang': 'Warehouse', 'Proyek': 'Project',
  'KEPADA PEMASOK': 'TO VENDOR', 'KIRIM KEPADA': 'SHIP TO', 'DITUJUKAN KEPADA': 'PREPARED FOR', 'DITAGIHKAN KEPADA': 'BILL TO', 'Barang': 'Item', 'Kuantitas': 'Qty', 'Satuan': 'Unit', 'Barang / Jasa': 'Goods / Services', 'Produk / Layanan': 'Product / Service', 'Harga': 'Price', 'Jumlah': 'Amount',
  'Subtotal': 'Subtotal', 'Diskon': 'Discount', 'Total': 'Total', 'Dibayar': 'Paid', 'Saldo terutang': 'Balance due', 'Diterapkan': 'Applied', 'Sisa kredit': 'Remaining credit', 'Kurs': 'Exchange rate', 'Cara pembayaran': 'Payment instructions',
  'Penerima': 'Received by', 'Pengirim / sopir': 'Sender / driver', 'Hormat kami': 'Sincerely', 'Hormat kami,': 'Sincerely,', 'PPN': 'VAT',
};
const MONTHS_EN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
function docLangOf() { const l = DB?.company?.invoiceTemplate?.lang; return l === 'en' || l === 'both' ? l : 'id'; }
/* Label dokumen sesuai bahasa dokumen perusahaan; 'both' → "Indonesia / English" */
function dl(s, lang = docLangOf()) {
  const en = DOC_EN[s] || s;
  if (lang === 'en') return en;
  if (lang === 'both' && en !== s) return /^[A-Z ./]+$/.test(s) ? `${s} / ${en}` : `${s} / <i>${en}</i>`;
  return s;
}
function docDate(iso, lang = docLangOf()) {
  if (!iso) return '';
  if (lang === 'id') return fmtDateLong(iso);
  const [y, m, d] = iso.split('-');
  return lang === 'en' ? `${MONTHS_EN[+m - 1]} ${+d}, ${y}` : `${+d} ${MONTHS_LONG[+m - 1]} ${y}`;
}

/* ---------- Tambahan terjemahan: fitur batch L–P ---------- */
Object.assign(DICT_EN, {
  // dasbor
  'Input tagihan': 'Enter bill', 'Tambah pelanggan': 'Add customer', 'belum dijadikan faktur': 'not yet invoiced', 'karyawan menunggu persetujuan': 'from employees awaiting approval',
  'harus dikirim hari ini atau terlambat': 'due to ship today or late', 'belum ditagihkan': 'not yet billed', 'Lihat laporan Laba Rugi →': 'View Profit and Loss report →', 'Dibayar 30 hari terakhir': 'Paid in the last 30 days',
  'Akun Bank': 'Bank accounts', 'Semua penjualan →': 'All sales →', 'Pilih & atur kartu dasbor': 'Choose & arrange dashboard cards', 'Sesuaikan': 'Customize', 'Sesuaikan dasbor': 'Customize dashboard', 'Foto struk': 'Receipt photo',
  'Pendapatan vs Beban': 'Income vs Expenses', 'Laba & Rugi': 'Profit & Loss', 'Piutang usaha': 'Accounts receivable', 'Utang usaha': 'Accounts payable',
  'Tampilkan sebagai tabel': 'Show as table', 'Ke perbankan →': 'Go to banking →', 'Transaksi terbaru': 'Recent transactions', 'Perlu tindakan': 'Needs attention', 'Anomali': 'Anomalies', 'Tenggat pajak': 'Tax deadlines', 'Kalender →': 'Calendar →',
  'Pelanggan teratas': 'Top customers', 'Posisi kas': 'Cash position', 'Kas & bank': 'Cash & bank', 'Proyeksi →': 'Forecast →', 'Detail →': 'Details →', 'Lebar': 'Wide', 'Kembalikan bawaan': 'Reset to default', 'kustom': 'custom',
  'Tidak ada transaksi tidak biasa dalam 90 hari terakhir.': 'No unusual transactions in the last 90 days.', 'Tidak ada tenggat pajak terbuka 45 hari ke depan.': 'No open tax deadlines in the next 45 days.',
  'Usaha mencetak laba rata-rata 3 bulan terakhir — kas tidak tergerus operasi.': 'The business was profitable on average over the last 3 months — operations are not draining cash.',
  'Pilih kartu yang ditampilkan, atur urutan, dan lebar. Pengaturan berlaku untuk akun Anda di peramban ini.': 'Choose which cards to show, their order and width. Applies to your account in this browser.',
  'Belum ada penjualan pada periode ini.': 'No sales in this period.', 'Belum ada beban pada periode ini.': 'No expenses in this period.', 
  // laporan kustom
  'Laporan Kustom': 'Custom Reports', 'Laporan kustom': 'Custom reports', 'Laporan baru': 'New report', 'Belum ada laporan kustom.': 'No custom reports yet.', 'Mulai dari contoh': 'Start from an example',
  'Susun laporan sendiri: pilih sumber data, pengelompokan baris & kolom, ukuran, dan filter. Laporan tersimpan muncul di daftar Laporan, dapat diekspor, dijadwalkan lewat email, dan disematkan ke dasbor.': 'Build your own report: choose a data source, row & column grouping, measure and filters. Saved reports appear in the Reports list and can be exported, emailed on a schedule and pinned to the dashboard.',
  'Laporan kustom baru': 'New custom report', 'Ubah laporan kustom': 'Edit custom report', 'Nama laporan *': 'Report name *', 'Sumber data': 'Data source', 'Periode default': 'Default period', 'Ukuran': 'Measure', 'Urutkan': 'Sort',
  'Tampilkan maks. baris (0 = semua)': 'Max rows (0 = all)', 'Nama pihak memuat': 'Name contains', 'Keterangan/no./produk memuat': 'Description/no./product contains', 'Nilai minimum (absolut)': 'Minimum amount (absolute)',
  'Filter akun & jenis transaksi': 'Account & transaction type filters', 'Akun tertentu (Ctrl/⌘ untuk pilih banyak)': 'Specific accounts (Ctrl/⌘ to multi-select)', 'Jenis transaksi': 'Transaction type',
  'Tampilkan persentase dari total (tanpa kolom periode)': 'Show percentage of total (without period columns)', 'Deskripsi (opsional)': 'Description (optional)', 'Pratinjau': 'Preview', 'Simpan laporan': 'Save report', 'Ubah susunan': 'Edit layout',
  'Buku besar (semua posting akun)': 'General ledger (all postings)', 'Baris penjualan (faktur, kuitansi, nota kredit)': 'Sales lines (invoices, receipts, credit notes)', 'Baris pembelian (tagihan, pengeluaran, kredit pemasok)': 'Purchase lines (bills, expenses, vendor credits)',
  'Rincian per transaksi': 'Detail per transaction', 'Pelanggan / pemasok': 'Customer / vendor', 'Produk / layanan': 'Product / service', 'Kuartal': 'Quarter', 'Tidak ada (satu kolom)': 'None (single column)',
  'Per bulan': 'By month', 'Per kuartal': 'By quarter', 'Per tahun': 'By year', 'Jumlah (Rp)': 'Amount (Rp)', 'Jumlah transaksi': 'Transaction count', 'Nilai terbesar': 'Largest value', 'Abjad / waktu': 'Alphabetical / time',
  'Beban per pemasok per bulan': 'Expenses by vendor by month', 'Penjualan per produk per kuartal': 'Sales by product by quarter', 'Pendapatan per proyek': 'Income by project', 'Beban per lokasi per bulan': 'Expenses by location by month', 'Transaksi besar (≥ Rp 10 juta)': 'Large transactions (≥ Rp 10 million)',
  '+ Buat laporan kustom': '+ Create custom report', 'Pilih sumber data, pengelompokan, ukuran, dan filter sendiri.': 'Choose your own data source, grouping, measure and filters.', 'Sumber': 'Source', '(tanpa nama)': '(no name)', '(tanpa produk)': '(no product)', '(tanpa proyek)': '(no project)', '(tanpa lokasi)': '(no location)',
  // anomali
  'Deteksi Anomali': 'Anomaly Detection', 'Deteksi anomali': 'Anomaly detection', 'Sebagai laporan': 'As a report', 'Periode tinjauan': 'Review period', 'Belum ditinjau': 'Not reviewed', 'Termasuk yang diabaikan': 'Including dismissed',
  'Tidak ada anomali.': 'No anomalies.', 'Pembukuan periode ini terlihat wajar. 🎉': 'The books for this period look normal. 🎉', 'Tingkat': 'Severity', 'Temuan': 'Finding', 'Tinggi': 'High', 'Sedang': 'Medium', 'Rendah': 'Low',
  'Wajar, abaikan': 'Normal, dismiss', 'Tinjau lagi': 'Review again', 'Jelaskan (AI)': 'Explain (AI)', 'Pihak': 'Party', 
  'Pemeriksaan otomatis atas transaksi yang tidak biasa: kemungkinan ganda, nilai menyimpang dari riwayat, lonjakan beban, nomor terlewat, tanggal keliru, dan lainnya. Temuan bukan berarti kesalahan — tinjau lalu abaikan bila wajar.': 'Automatic checks for unusual transactions: possible duplicates, amounts out of line with history, expense spikes, skipped numbers, wrong dates and more. A finding is not necessarily an error — review it and dismiss it if it is normal.',
  'Kemungkinan tagihan ganda': 'Possible duplicate bill', 'Kemungkinan pengeluaran ganda': 'Possible duplicate expense', 'Nomor dokumen ganda': 'Duplicate document number', 'Nilai tidak biasa': 'Unusual amount', 'Lonjakan beban': 'Expense spike',
  'Tanggal di masa depan': 'Future date', 'Nomor faktur terlewat': 'Skipped invoice numbers', 'Pembayaran besar ke pemasok baru': 'Large payment to a new vendor', 'Dijual di bawah HPP': 'Sold below cost', 'Saldo kas/bank negatif': 'Negative cash/bank balance',
  'Pengeluaran tunai bulat besar': 'Large round cash expense', 'Transaksi besar di hari libur': 'Large transaction on a holiday',
  'Transaksi pertama dengan pemasok ini dan termasuk 10% pembelian terbesar. Periksa data rekening & keabsahan pemasok.': 'First transaction with this vendor and among the largest 10% of purchases. Verify the bank details and that the vendor is genuine.',
  'Transaksi tidak biasa: kemungkinan ganda, nilai menyimpang, lonjakan beban, nomor terlewat.': 'Unusual transactions: possible duplicates, outlier amounts, expense spikes, skipped numbers.', 'Tidak ada anomali pada periode ini.': 'No anomalies in this period.',
  // ringkasan bulanan
  'Ringkasan Bulanan': 'Monthly Summary', 'Ringkasan bulanan': 'Monthly summary', 'Ringkasan bulanan untuk pemilik': 'Monthly summary for owners', 'Kirim pada tanggal': 'Send on day', 'Kirim juga ke semua admin': 'Also send to all admins',
  'Tambahkan paragraf analisis dari asisten AI (bila aktif di server)': 'Add an analysis paragraph from the AI assistant (if enabled on the server)', 'Aktifkan pengiriman otomatis': 'Enable automatic sending',
  'Email tambahan (pisahkan koma)': 'Additional emails (comma-separated)', 'Nomor WhatsApp (pisahkan koma)': 'WhatsApp numbers (comma-separated)', 'Migrasi': 'Migration',
  'Setiap awal bulan server mengirim ringkasan bulan sebelumnya — pendapatan, beban, laba, kas, piutang/utang, pelanggan & beban terbesar, tenggat pajak, dan temuan anomali — lewat email dan/atau WhatsApp.': 'At the start of each month the server sends a summary of the previous month — income, expenses, profit, cash, receivables/payables, top customers & expenses, tax deadlines and anomaly findings — by email and/or WhatsApp.',
  'Saran AI': 'AI suggestions', 'Minta asisten AI menebak kategori mutasi yang belum punya saran': 'Ask the AI assistant to suggest categories for lines without a suggestion',
  // kalender pajak & valas
  'Kalender Pajak': 'Tax Calendar', 'Kalender pajak': 'Tax calendar', 'Revaluasi kurs': 'FX revaluation', 'Revaluasi Kurs': 'FX Revaluation', 'Ekspor ke kalender (.ics)': 'Export to calendar (.ics)', '7 hari ke depan': 'Next 7 days',
  'Perkiraan setoran bulan ini': 'Estimated payments this month', 'Kirim pengingat email ke admin 3 hari & 1 hari sebelum tenggat': 'Email admins 3 days & 1 day before each deadline', 'Angsuran PPh 25 / bulan': 'PPh 25 instalment / month',
  'Tenggat setor & lapor pajak bulanan dan tahunan. Tenggat yang jatuh pada akhir pekan/hari libur bergeser ke hari kerja berikutnya.': 'Monthly and annual tax payment & filing deadlines. Deadlines falling on a weekend/holiday move to the next working day.',
  'Perkiraan dihitung dari buku besar: PPh = pemotongan pada masa itu; PPN = keluaran − masukan. Cocokkan dengan e-Bupot/Coretax sebelum setor. Hari libur nasional diambil dari Pengaturan HR.': 'Estimates come from the ledger: PPh = withholding in the period; VAT = output − input. Reconcile with e-Bupot/Coretax before paying. National holidays come from HR settings.',
  'Tenggat': 'Deadline', 'Perkiraan': 'Estimate', 'Kewajiban': 'Obligation', 'Masa': 'Period', 'Tandai disetor': 'Mark paid', 'Tandai selesai': 'Mark done', 'Disetor': 'Paid', 'Batalkan tanda': 'Undo',
  'Batas Bukti potong 1721-A1 ke karyawan': 'Deadline: 1721-A1 withholding slips to employees', 'Lapor SPT Tahunan Badan': 'File annual corporate tax return',
  'Nilai ulang piutang & utang valas dengan kurs akhir periode (PSAK 10). Jurnal dibalik otomatis pada hari berikutnya sehingga selisih kurs saat pelunasan tetap benar.': 'Revalue foreign-currency receivables & payables at the period-end rate (PSAK 10). The journal reverses automatically the next day so the realised gain/loss on settlement stays correct.',
  'Simpan sebagai kurs default': 'Save as default rate', 'Buat jurnal revaluasi': 'Create revaluation journal', 'Sisa (valas)': 'Balance (FX)', 'Kurs dokumen': 'Document rate', 'Kurs akhir': 'Closing rate', 'Nilai tercatat': 'Carrying amount',
  'Nilai wajar': 'Revalued amount', 'Riwayat revaluasi': 'Revaluation history', 'Belum pernah dilakukan revaluasi.': 'No revaluations yet.', 'Simpan kurs ini sebagai kurs default untuk dokumen baru': 'Save these rates as defaults for new documents', 'Kurs': 'Exchange rate',
  'Eksposur Valas': 'FX Exposure', 'Pajak & valas': 'Tax & FX', 'Tenggat setor & lapor pajak 3 bulan ke depan dengan perkiraan jumlah.': 'Tax payment & filing deadlines for the next 3 months with estimated amounts.',
  'Piutang & utang valas terbuka per tanggal akhir periode dengan laba/rugi kurs belum terealisasi pada kurs default.': 'Open foreign-currency receivables & payables at period end with unrealised FX gain/loss at default rates.',
  // SDM
  'Absensi': 'Attendance', 'Impor mesin absen': 'Import from time clock', 'Input absensi harian': 'Enter daily attendance', 'Cuti': 'Leave', 'Belum dicatat': 'Not recorded', 'Lembur (jam)': 'Overtime (hours)', 'Upah lembur': 'Overtime pay',
  'Cuti & Izin': 'Leave & Permits', 'Catat cuti': 'Record leave', 'Tidak ada pengajuan yang menunggu.': 'No pending requests.', 'Belum ada catatan cuti.': 'No leave records yet.', 'Karyawan aktif': 'Active employees',
  'Total gaji pokok + tunjangan tetap / bulan': 'Total base salary + fixed allowances / month', 'BPJS (karyawan + perusahaan)': 'BPJS (employee + employer)', 'Gaji karyawan': 'Employee salaries',
  'Rekap Absensi & Lembur': 'Attendance & Overtime Summary', 'Saldo Cuti Tahunan': 'Annual Leave Balance', 'Perhitungan THR': 'Religious Holiday Allowance (THR)', 'Rekap Gaji per Karyawan': 'Payroll Summary by Employee', 'Rekap Iuran BPJS': 'BPJS Contributions Summary',
  'Klaim Biaya Karyawan': 'Employee Expense Claims', 'Waktu Kerja per Pelanggan': 'Time by Customer',
  // pembelian, persetujuan, penagihan
  'Persetujuan': 'Approvals', 'Atur tingkat persetujuan': 'Set approval levels', 'Bayar massal': 'Bulk pay', 'Bayar Massal': 'Bulk Pay', 'Faktur masuk': 'Vendor inbox', 'Faktur Masuk': 'Vendor Inbox', 'Tidak ada dokumen yang menunggu.': 'No documents waiting.',
  'BCA — KlikBCA Bisnis (transfer massal, CSV)': 'BCA — KlikBCA Bisnis (bulk transfer, CSV)', 'CSV umum (rekening, nama, jumlah, berita)': 'Generic CSV (account, name, amount, remark)', 'Pilih tagihan': 'Select bills', 'Buat file & catat pembayaran': 'Create file & record payments',
  'Faktur yang diunggah pemasok lewat portal. Buat tagihan dari kiriman (file terlampir otomatis), atau tolak dengan alasan yang terlihat oleh pemasok.': 'Invoices uploaded by vendors through the portal. Create a bill from a submission (file attached automatically) or reject it with a reason the vendor can see.',
  'Belum ada faktur dari portal pemasok. Bagikan tautan portal dari halaman pemasok.': 'No invoices from the vendor portal yet. Share the portal link from a vendor page.',
  'Langganan': 'Subscriptions', 'Tagih yang jatuh tempo': 'Bill due subscriptions', 'Langganan baru': 'New subscription', 'Semua penjualan': 'All sales', 'Penagihan': 'Collections', 'Kontrak': 'Contracts', 'Langganan aktif': 'Active subscriptions',
  'Pendapatan berulang / bulan (MRR)': 'Recurring revenue / month (MRR)', 'Belum ada langganan.': 'No subscriptions yet.', 'Langganan (MRR)': 'Subscriptions (MRR)',
  'Faktur langganan dibuat otomatis pada tanggal tagih berikutnya. Ubah paket di tengah periode untuk menagih/mengkredit selisih secara prorata.': 'Subscription invoices are created automatically on the next billing date. Change a plan mid-period to bill/credit the prorated difference.',
  'Jalankan penagihan sekarang': 'Run collections now', 'Jatuh tempo 7 hari ke depan': 'Due in the next 7 days', '1–30 hari lewat': '1–30 days overdue', '31–60 hari': '31–60 days', '> 60 hari': '> 60 days', 'Penagihan bertahap otomatis': 'Automatic dunning',
  'Aktifkan penagihan otomatis': 'Enable automatic dunning', 'Hari': 'Day', 'Tambah tahap': 'Add step', 'Simpan pengaturan': 'Save settings', 'Faktur jatuh tempo & lewat jatuh tempo': 'Due & overdue invoices',
  'Kontrak & Termin': 'Contracts & Progress Billing', 'Kontrak baru': 'New contract', 'Belum ada kontrak.': 'No contracts yet.', 'Konsinyasi': 'Consignment', 'Mitra konsinyasi': 'Consignment partner', 'Penagihan & kontrak': 'Collections & contracts',
  'Status Kontrak & Retensi': 'Contract & Retention Status', 'Stok & Penjualan Konsinyasi': 'Consignment Stock & Sales', 'Riwayat Persetujuan': 'Approval History', 'Kontrol Anggaran (Realisasi + Komitmen)': 'Budget Control (Actual + Commitments)',
  // migrasi & grup
  'Migrasi Data': 'Data Migration', 'Pindahkan pembukuan dari': 'Move your books from', 'tanggal migrasi': 'migration date', 'Periksa hasil migrasi': 'Check the migration', 'Bagan akun': 'Chart of accounts', 'Produk & jasa (dengan stok awal)': 'Products & services (with opening stock)',
  'Neraca saldo per tanggal migrasi': 'Trial balance at the migration date', 'Faktur belum lunas': 'Unpaid invoices', 'Tagihan belum lunas': 'Unpaid bills', 'Saldo Piutang Usaha': 'Accounts receivable balance', 'Saldo Utang Usaha': 'Accounts payable balance', 'Ekuitas Saldo Awal': 'Opening balance equity',
  'bandingkan dengan total Umur Hutang': 'compare with the A/P aging total', 'muncul setelah neraca saldo diimpor': 'appears after the trial balance is imported', 'Seimbang — neraca saldo, piutang & utang cocok': 'Balanced — trial balance, receivables & payables match',
  'Belum ada perusahaan anak.': 'No subsidiaries yet.', 'Buat kode undangan': 'Create invitation code', 'Perusahaan dalam grup': 'Group companies', 'Akun antar-perusahaan': 'Intercompany accounts', 'Kode undangan dari perusahaan induk': 'Invitation code from the parent company',
  'Akun digabungkan berdasarkan kode akun. Semua perusahaan dianggap memakai Rupiah.': 'Accounts are combined by account code. All companies are assumed to use Rupiah.', 'Rekonsiliasi antar-perusahaan': 'Intercompany reconciliation',
  // daftar laporan
  'Pendapatan, beban, dan laba bersih untuk suatu periode.': 'Income, expenses and net income for a period.', 'Aset, liabilitas, dan ekuitas pada tanggal tertentu.': 'Assets, liabilities and equity at a date.', 'Saldo faktur belum dibayar berdasarkan umur.': 'Unpaid invoice balances by age.',
  'Laba Rugi per Bulan': 'Profit and Loss by Month', 'Laba rugi dengan kolom per bulan.': 'Profit and loss with a column per month.', 'Ringkasan arus kas operasi, investasi, dan pendanaan.': 'Summary of operating, investing and financing cash flows.',
  'Perbandingan anggaran dengan laba rugi aktual per akun.': 'Budget compared with actual profit and loss per account.', 'Laba rugi dengan kolom per proyek.': 'Profit and loss with a column per project.', 'Laba rugi dengan kolom per lokasi/cabang.': 'Profit and loss with a column per location/branch.',
  'Siapa yang berutang kepada Anda': 'Who owes you', 'Daftar Faktur Terbuka': 'Open Invoices', 'Semua faktur yang belum lunas.': 'All unpaid invoices.', 'Saldo Pelanggan': 'Customer Balances', 'Saldo terbuka per pelanggan.': 'Open balance per customer.',
  'Total penjualan untuk setiap pelanggan.': 'Total sales for each customer.', 'Kuantitas dan nilai penjualan per item.': 'Quantity and value of sales per item.', 'Jumlah stok dan nilai persediaan.': 'Stock quantities and inventory value.', 'Yang Anda utang': 'What you owe',
  'Saldo tagihan belum dibayar berdasarkan umur.': 'Unpaid bill balances by age.', 'Tagihan Belum Dibayar': 'Unpaid Bills', 'Semua tagihan pemasok yang belum lunas.': 'All unpaid vendor bills.', 'PO yang belum ditagih/ditutup.': 'POs not yet billed/closed.',
  'PPN keluaran, masukan, dan kurang/lebih bayar per masa.': 'Output VAT, input VAT and under/overpayment per period.', 'PPh 21/23/4(2) yang dipotong dan disetor per masa.': 'PPh 21/23/4(2) withheld and paid per period.', 'Daftar Faktur Pajak': 'Tax Invoice List',
  'Faktur kena PPN beserta NSFP, DPP, dan PPN.': 'VAT invoices with NSFP, tax base and VAT.', 'Total pengeluaran dan tagihan per pemasok.': 'Total expenses and bills per vendor.', 'Total beban per akun.': 'Total expenses per account.', 'Saldo debit dan kredit setiap akun.': 'Debit and credit balances for each account.',
  'Semua transaksi per akun dengan saldo berjalan.': 'All transactions per account with running balance.', 'Setiap transaksi dengan rincian debit dan kredit.': 'Every transaction with debit and credit detail.', 'Semua transaksi dalam periode.': 'All transactions in the period.',
  'Harga perolehan, akumulasi penyusutan, dan nilai buku.': 'Cost, accumulated depreciation and book value.', 'Bruto, BPJS, PPh 21, dan gaji bersih per karyawan dalam periode.': 'Gross, BPJS, PPh 21 and net pay per employee in the period.',
  'Iuran BPJS Kesehatan & Ketenagakerjaan per periode gaji.': 'BPJS health & employment contributions per pay period.', 'Klaim biaya per karyawan beserta statusnya.': 'Expense claims per employee with their status.', 'Jam kerja, nilai, dan status penagihan per pelanggan.': 'Hours, value and billing status per customer.',
  'Mutasi masuk/keluar dan saldo per produk.': 'Stock in/out and balance per product.', 'Posisi stok dan nilai per gudang.': 'Stock position and value per warehouse.', 'Produk yang perlu dipesan ulang.': 'Products that need reordering.',
  'Perkiraan saldo kas 30/60/90 hari dari piutang, utang, transaksi berulang, dan gaji.': 'Projected cash balance at 30/60/90 days from receivables, payables, recurring transactions and payroll.', 'Koreksi fiskal dan estimasi PPh Badan (buka di Pajak).': 'Fiscal adjustments and estimated corporate income tax (open in Tax).',
  'Penjualan, pembayaran diterima, dan komisi per sales dalam periode.': 'Sales, payments received and commission per salesperson in the period.', 'Penjualan dengan Harga Khusus': 'Sales at Special Prices', 'Ringkasan pelanggan per daftar harga dan promo aktif.': 'Customers per price list and active promotions.',
  'Pencocokan 3 Arah (PO · Terima · Tagihan)': '3-Way Match (PO · Receipt · Bill)', 'Selisih jumlah dan harga antara pesanan pembelian, penerimaan barang, dan tagihan.': 'Quantity and price differences between purchase orders, goods receipts and bills.',
  'Sisa stok per lot/nomor seri dengan peringatan kedaluwarsa (FEFO).': 'Remaining stock per lot/serial with expiry warnings (FEFO).', 'Penjualan, HPP, dan margin per produk.': 'Sales, COGS and margin per product.', 'Penjualan, HPP, dan margin kotor per pelanggan.': 'Sales, COGS and gross margin per customer.',
  'Likuiditas, solvabilitas, profitabilitas, dan efisiensi dengan penilaian sederhana.': 'Liquidity, solvency, profitability and efficiency with a simple rating.', 'Batas kredit, piutang terbuka, pemakaian, rata-rata hari terlambat per pelanggan.': 'Credit limit, open receivables, utilisation and average days late per customer.',
  'Nilai kontrak, termin ditagih, pembayaran, dan retensi yang masih ditahan.': 'Contract value, progress billed, payments and retention still held.', 'Langganan aktif, nilai per bulan, dan tanggal tagih berikutnya.': 'Active subscriptions, monthly value and next billing date.',
  'Stok di lokasi mitra dan penjualan yang dilaporkan dalam periode.': 'Stock at partner locations and sales reported in the period.', 'Anggaran s/d bulan ini, realisasi, komitmen PO terbuka, dan sisa anggaran per akun.': 'Budget to date, actuals, open PO commitments and remaining budget per account.',
  'Persetujuan dan penolakan tagihan, PO, dan pengeluaran dalam periode.': 'Approvals and rejections of bills, POs and expenses in the period.', 'Kehadiran, sakit, izin, cuti, alpa, jam & upah lembur, potongan absen per karyawan.': 'Attendance, sick, permit, leave, absence, overtime hours & pay and absence deductions per employee.',
  'Jatah, terpakai, dan sisa cuti tahunan per karyawan.': 'Annual leave entitlement, used and remaining per employee.', 'THR keagamaan per karyawan berdasarkan masa kerja s/d tanggal hari raya.': 'Religious holiday allowance per employee based on service up to the holiday date.',
  // perbankan, penjualan, pengaturan
  'Impor mutasi (CSV)': 'Import statement (CSV)', 'Belum direkonsiliasi': 'Not reconciled', 'Akun ini belum pernah direkonsiliasi.': 'This account has never been reconciled.', 'Untuk ditinjau': 'For review', 'Setor kas ke bank': 'Deposit cash to bank', 'Pelanggan Umum': 'Walk-in customer',
  'R = direkonsiliasi, C = cocok dengan mutasi bank': 'R = reconciled, C = matched to a bank line', 'Saldo di buku': 'Book balance', 'Abaikan': 'Exclude', 'Abaikan yang dipilih': 'Exclude selected', 'Terima yang dipilih': 'Accept selected', 'Keterangan bank': 'Bank description',
  'Kategori atau kecocokan': 'Category or match', 'Diabaikan': 'Excluded', 'Register': 'Register', 'Riwayat rekonsiliasi': 'Reconciliation history', 'Dari riwayat': 'From history', 'Saran': 'Suggested',
  'Semua proyek': 'All projects', 'Semua lokasi': 'All locations', 'Tagihan belum dibayar': 'Unpaid bills', 'Jatuh tempo hari ini': 'Due today',
  'Nama resmi (untuk faktur)': 'Legal name (for invoices)', 'Penjualan & pajak': 'Sales & tax', 'Nama pajak': 'Tax name', 'Syarat pembayaran default': 'Default payment terms', 'Masa berlaku penawaran (hari)': 'Estimate validity (days)',
  'Pelanggan melewati batas kredit': 'Customer over credit limit', 'Blokir faktur/pesanan baru': 'Block new invoices/orders', 'Cara pembayaran (dicetak di faktur & halaman bayar online)': 'Payment instructions (printed on invoices & the online payment page)', 'Faktur Pajak (NSFP)': 'Tax invoices (NSFP)',
  'Laba (Rugi) Selisih Kurs': 'FX Gain (Loss)', 'Tambah mata uang': 'Add currency', 'Tutup buku per tanggal': 'Close books as of', 'Simpan tutup buku': 'Save closing date', 'Ekspor cadangan (JSON)': 'Export backup (JSON)', 'Impor cadangan (JSON)': 'Import backup (JSON)',
  'Mulai perusahaan baru (kosong)': 'Start a new company (empty)', 'Data tersimpan di database server dan dapat diakses oleh semua pengguna perusahaan ini.': 'Data is stored in the server database and accessible to all users of this company.',
  'Integrasi & Pembayaran Online': 'Integrations & Online Payments', 'Pembayaran online (QRIS / Virtual Account)': 'Online payments (QRIS / Virtual Account)', 'URL callback/notifikasi untuk dasbor penyedia:': 'Callback/notification URL for the provider dashboard:', 'Buat API key': 'Create API key',
  'Tambah webhook': 'Add webhook', 'Impor pesanan marketplace': 'Import marketplace orders', 'Belum aktif': 'Not active', 'Akun tujuan': 'Target account', 'Perbankan › Untuk ditinjau': 'Banking › For review',
  'Kirim pengingat otomatis untuk faktur yang jatuh tempo': 'Send automatic reminders for overdue invoices', 'Kirim email uji': 'Send test email', 'Belum ada email terkirim.': 'No emails sent yet.', 'Tambah pengguna': 'Add user', 'Hanya lihat': 'View only',
  'Hanya melihat data & laporan': 'Can only view data & reports', 'Akses penuh, termasuk pengguna, pengaturan, impor data': 'Full access, including users, settings and data import',
});
DICT_EN_RE.unshift([/^(.+) · (\d+) hari terakhir$/, m => tr(m[1]) + ` · last ${m[2]} days`], [/^Kurs (\w{3}) → (\w{3})$/, 'Rate $1 → $2']);
Object.assign(DICT_EN, { 'Per tanggal': 'As of date', 'Tagihan dibayar': 'Bills paid', 'Kurs': 'Exchange rate', 'Kode undangan dari perusahaan induk': 'Invitation code from the parent company', 'Kirim pada hari ke- setelah jatuh tempo': 'Send on day … after due date',
  'Ada utang PPh dipotong (PPh 23, PPh 4(2), PPh 21) — setor paling lambat tanggal 15': 'Withheld income tax is payable (PPh 23, PPh 4(2), PPh 21) — pay by the 15th', 'Rekening belum diisi ·': 'Bank account not set ·' });
DICT_EN_RE.push(
  [/^bandingkan dengan total Umur Piutang di (.+)$/, 'compare with the A/R aging total in $1'], [/^dengan neraca di (.+) per tanggal yang sama\.$/, 'with the balance sheet in $1 at the same date.'], [/^belum dibayar \((.+)\)$/, 'not yet paid ($1)'],
  [/^(\d+) hari lagi$/, 'in $1 days'], [/^(\d+) hari terakhir$/, 'Last $1 days'], [/^(\d+) bulan terakhir$/, 'Last $1 months'], [/^Jatuh tempo (\d+) hari$/, 'Overdue $1 days'], [/^Jatuh tempo (\d+) hari lagi$/, 'Due in $1 days'],
  [/^Setor (.+)$/, 'Pay $1'], [/^Lapor SPT Masa (.+)$/, 'File monthly return: $1'], [/^Bergeser dari (.+) karena hari libur$/, 'Moved from $1 due to a holiday'], [/^(\d+) untuk ditinjau$/, '$1 for review'],
  [/^(.+) · (\d+) hari terakhir$/, m => tr(m[1]) + ` · last ${m[2]} days`], [/^Menunggu persetujuan \((\d+)\)$/, 'Awaiting approval ($1)'], [/^Menunggu persetujuan saya \((\d+)\)$/, 'Awaiting my approval ($1)'], [/^Semua yang menunggu \((\d+)\)$/, 'All pending ($1)'],
  [/^Kirim pengingat ke (\d+) faktur jatuh tempo$/, 'Send reminders for $1 overdue invoices'], [/^Sisa cuti tahunan (\d{4})$/, 'Annual leave remaining $1'], [/^Total gaji bruto (\d{4})$/, 'Total gross pay $1'],
  [/^(Januari|Februari|Maret|April|Mei|Juni|Juli|Agustus|September|Oktober|November|Desember) (\d{4})$/, m => `${MONTHS_EN[MONTHS_LONG.indexOf(m[1])]} ${m[2]}`],
  [/^(\d)\. (.+)$/, m => { const t = tr(m[2]); return t === m[2] ? m[0] : `${m[1]}. ${t}`; }], [/^Pratinjau (.+)$/, m => 'Preview ' + tr(m[1])], [/^Ringkasan (\S+ \d{4})$/, m => 'Summary ' + tr(m[1])],
  [/^(\d+) temuan →$/, '$1 findings →'], [/^Tingkat: (\d+)$/, 'Level: $1'], [/^Tinggi: (\d+)$/, 'High: $1'], [/^Sedang: (\d+)$/, 'Medium: $1'], [/^Rendah: (\d+)$/, 'Low: $1'],
  [/^(.+) baris sumber$/, '$1 source rows'], [/^Hari kerja: (\d+) · (.*)$/, m => `Working days: ${m[1]} · overtime is 1/173 × (base salary + fixed allowances) per Kepmenaker 102/2004 · employees can clock in through the employee portal.`],
);
Object.assign(DICT_EN, { 'Selamat pagi! 👋': 'Good morning! 👋', 'Selamat siang! 👋': 'Good afternoon! 👋', 'Selamat sore! 👋': 'Good afternoon! 👋', 'Selamat malam! 👋': 'Good evening! 👋',
  'Catat pengeluaran': 'Record expense', 'Bayar': 'Pay', 'Tagihkan': 'Bill', 'Lewat': 'Overdue', 'Bank & Kas': 'Bank & Cash' });
DICT_EN_RE.push([/^(\d+) hari$/, '$1 days'], [/^(.+) →$/, m => { const t = tr(m[1]); return t === m[1] ? m[0] : t + ' →'; }]);
/* Batch Q: PPh Final UMKM, amortisasi, tutup buku, nota retur, faktur masukan (tidak menimpa kunci yang sudah ada) */
for (const [k, v] of Object.entries({
  'PPh Final UMKM': 'UMKM final income tax', 'Nota retur': 'Return notes', 'Faktur masukan': 'Input tax invoices', 'Amortisasi': 'Amortization', 'Tutup buku': 'Month-end close', 'Tutup Buku Bulanan': 'Month-End Close',
  'Memakai PPh Final UMKM 0,5% (PP 55/2022)': 'Use the 0.5% UMKM final income tax (PP 55/2022)', 'Wajib pajak': 'Taxpayer', 'Tahun mulai': 'Start year',
  'Orang pribadi (7 th)': 'Individual (7 yrs)', 'CV / firma / koperasi (4 th)': 'CV / partnership / cooperative (4 yrs)', 'Perseroan terbatas (PT) (3 th)': 'Limited company (PT) (3 yrs)',
  'Tarif 0,5% dari peredaran bruto (omzet) bulanan, disetor paling lambat tanggal 15 bulan berikutnya. Wajib pajak orang pribadi tidak dikenai pajak atas omzet kumulatif sampai Rp 500 juta per tahun. Fasilitas berlaku selama peredaran bruto setahun ≤ Rp 4,8 miliar. Omzet dihitung dari DPP faktur & kuitansi penjualan dikurangi nota kredit.': 'A 0.5% rate on monthly gross turnover, payable by the 15th of the following month. Individual taxpayers pay no tax on cumulative turnover up to Rp 500 million per year. The facility applies while annual turnover is ≤ Rp 4.8 billion. Turnover is the tax base of invoices & sales receipts minus credit memos.',
  'Tarif 0,5% dari peredaran bruto (omzet) bulanan, disetor paling lambat tanggal 15 bulan berikutnya. Badan tidak mendapat batas omzet bebas pajak. Fasilitas berlaku selama peredaran bruto setahun ≤ Rp 4,8 miliar. Omzet dihitung dari DPP faktur & kuitansi penjualan dikurangi nota kredit.': 'A 0.5% rate on monthly gross turnover, payable by the 15th of the following month. Entities get no tax-free turnover threshold. The facility applies while annual turnover is ≤ Rp 4.8 billion. Turnover is the tax base of invoices & sales receipts minus credit memos.',
  'Masa': 'Period', 'Omzet': 'Turnover', 'Omzet kumulatif': 'Cumulative turnover', 'Omzet kena pajak': 'Taxable turnover', 'PPh final 0,5%': 'Final tax 0.5%', 'Disetor': 'Paid', 'Catat setoran': 'Record payment', 'Kumulatif': 'Cumulative', 'Kena pajak': 'Taxable', 'PPh final': 'Final tax',
  'Omzet tahun ini melebihi Rp 4,8 miliar — tahun berikutnya tidak lagi memenuhi syarat PPh Final UMKM.': 'Turnover this year exceeds Rp 4.8 billion — next year no longer qualifies for UMKM final tax.',
  'Tanggal setor': 'Payment date', 'Dari akun': 'From account', 'NTPN / kode billing': 'NTPN / billing code', 'Catat': 'Record', 'Setoran dicatat': 'Payment recorded', 'Pengaturan PPh Final UMKM disimpan': 'UMKM final tax settings saved', 'Isi jumlah dan akun': 'Enter the amount and account',
  'Biaya dibayar di muka': 'Prepaid expense', 'Pendapatan diterima di muka': 'Deferred revenue', 'Jadwal baru': 'New schedule', 'Belum ada jadwal amortisasi.': 'No amortization schedules yet.',
  'Biaya dibayar di muka (sewa, asuransi, langganan) dibebankan per bulan; pendapatan diterima di muka (kontrak jasa, uang muka) diakui per bulan.': 'Prepaid expenses (rent, insurance, subscriptions) are expensed monthly; deferred revenue (service contracts, advances) is recognized monthly.',
  'Catat dulu pembayaran/penerimaannya ke akun neraca (mis. tagihan sewa setahun ke akun': 'First record the payment/receipt to a balance sheet account (e.g. a one-year rent bill to', ', atau faktur uang muka ke': ', or an advance invoice to', '), lalu buat jadwal di sini. Jurnal dibuat pada akhir setiap bulan.': '), then create a schedule here. Journals are posted at each month end.',
  'Sewa Dibayar di Muka': 'Prepaid Rent', 'Pendapatan Diterima di Muka': 'Deferred Revenue', 'Mulai': 'Start', 'Sudah diakui': 'Recognized', 'Berikutnya': 'Next', 'Selesai': 'Done', 'Catat sekarang': 'Record now',
  'Ubah jadwal amortisasi': 'Edit amortization schedule', 'Jadwal amortisasi baru': 'New amortization schedule', 'Jenis': 'Type', 'Nama *': 'Name *', 'Akun neraca (di muka)': 'Balance sheet account (prepaid/deferred)', 'Akun beban / pendapatan': 'Expense / income account',
  'Nilai total': 'Total amount', 'Jumlah bulan': 'Number of months', 'Bulan mulai': 'Start month', 'Pelanggan / pemasok (opsional)': 'Customer / vendor (optional)', 'Jadwal disimpan': 'Schedule saved',
  'Sebagian bulan sudah dijurnal — nilai, akun, dan jadwal dikunci. Nonaktifkan untuk menghentikan sisa jadwal.': 'Some months are already posted — amount, accounts and schedule are locked. Deactivate to stop the rest of the schedule.',
  'Lengkapi nama, akun, nilai, jumlah bulan, dan bulan mulai': 'Fill in name, accounts, amount, number of months and start month', 'Tidak ada amortisasi yang perlu dijurnal': 'No amortization to post',
  'Seharusnya diakui': 'Scheduled to date', 'Sudah dijurnal': 'Posted', 'Sisa di neraca': 'Remaining on balance sheet', 'Jadwal Amortisasi': 'Amortization Schedule', 'Pajak UMKM & tutup buku': 'UMKM tax & month-end close',
  'Omzet bulanan, omzet kumulatif, omzet kena pajak, dan PPh final 0,5% per masa.': 'Monthly turnover, cumulative turnover, taxable turnover and 0.5% final tax per period.',
  'Biaya dibayar di muka & pendapatan diterima di muka: nilai, sudah diakui, dan sisa per tanggal.': 'Prepaid expenses & deferred revenue: amount, recognized, and remaining as of a date.',
  'Daftar periksa akhir bulan: pemeriksaan otomatis dari data dan tugas manual. Setelah semua beres, kunci periode agar laporan tidak berubah.': 'Month-end checklist: automatic checks from your data plus manual tasks. When everything is done, lock the period so reports no longer change.',
  'Pemeriksaan otomatis': 'Automatic checks', 'Tugas manual': 'Manual tasks', 'Atur tugas': 'Manage tasks', 'Tandai beres': 'Mark resolved', 'Batalkan': 'Undo', 'Tidak ada pemeriksaan yang relevan.': 'No relevant checks.',
  'Belum pernah direkonsiliasi': 'Never reconciled', 'Mutasi bank sudah dikategorikan': 'Bank transactions categorized', 'Penyusutan aset tetap dijurnal': 'Depreciation posted', 'Amortisasi dibayar/diterima di muka dijurnal': 'Prepaid/deferred amortization posted',
  'Revaluasi kurs akhir bulan': 'Month-end FX revaluation', 'Penggajian diproses': 'Payroll processed', 'Transaksi berulang dibuat': 'Recurring transactions created', 'Tagihan menunggu persetujuan': 'Bills awaiting approval',
  'Jam kerja ditagihkan': 'Billable hours invoiced', 'Faktur kena PPN memiliki NSFP': 'VAT invoices have a tax invoice number', 'Tidak ada stok minus': 'No negative stock', 'Anomali ditinjau': 'Anomalies reviewed', 'Pajak masa ini disetor': 'Taxes for this period paid',
  'Hitung fisik kas kecil & cocokkan dengan saldo buku': 'Count petty cash & match to book balance', 'Catat akrual beban (listrik, gaji, bunga) yang belum ditagih': 'Record accrued expenses (utilities, wages, interest) not yet billed',
  'Tinjau Laba Rugi vs anggaran & bulan lalu': 'Review P&L vs budget & last month', 'Kirim laporan bulanan ke pemilik': 'Send the monthly report to the owner', 'Tugas manual tutup buku': 'Month-end manual tasks', '+ Tambah tugas': '+ Add task', 'Penanggung jawab': 'Owner',
  'Catatan (mengapa dianggap beres)': 'Note (why this is considered resolved)', 'Kunci periode': 'Lock period', 'Periode dikunci': 'Period locked',
  'Faktur yang diretur (nota retur PPN)': 'Invoice being returned (VAT return note)', '— Bukan retur faktur pajak —': '— Not a tax invoice return —', 'Faktur asal': 'Original invoice', 'Belum dipilih': 'Not selected',
  'No. Nota Kredit': 'Credit memo no.', 'Pembeli': 'Buyer', 'DPP diretur': 'Returned tax base', 'PPN diretur': 'Returned VAT', 'Tidak ada nota kredit kena PPN pada periode ini.': 'No VAT credit memos in this period.',
  'Retur atas penyerahan kena PPN mengurangi PPN Keluaran pada masa retur terjadi. Pembeli membuat ': 'Returns of VAT-able supplies reduce output VAT in the period of the return. The buyer issues a ',
  '; bila Anda yang menerbitkan pembatalan/retur, pilih faktur asal di nota kredit (kolom "Faktur yang diretur"). Lampirkan nota retur saat melaporkan SPT Masa PPN.': '; if you issue the cancellation/return, choose the original invoice on the credit memo ("Invoice being returned" field). Attach return notes when filing the monthly VAT return.',
  'No. Faktur Pajak masukan': 'Input tax invoice no.', 'Unduh daftar ': 'Download the ', 'Unduh daftar': 'Download the', 'Pajak Masukan': 'Input VAT list', 'Unggah daftar Pajak Masukan': 'Upload input VAT list',
  'dari Coretax (menu e-Faktur › Pajak Masukan › ekspor Excel/CSV), lalu unggah di sini. BukuKas mencocokkan setiap faktur dengan tagihan/pengeluaran ber-PPN berdasarkan nomor faktur, NPWP penjual, jumlah PPN, dan tanggal, lalu menyimpan nomor faktur pajak ke dokumen. Tagihan tanpa faktur pajak tidak dapat dikreditkan.': 'from Coretax (e-Faktur › Input Tax › export Excel/CSV), then upload it here. BukuKas matches each tax invoice to a bill/expense with VAT by invoice number, seller NPWP, VAT amount and date, then saves the tax invoice number to the document. Bills without a tax invoice cannot be credited.',
  'Faktur pajak': 'Tax invoice', 'Belum ada': 'None yet', 'Nomor faktur': 'Invoice number', 'Penjual': 'Seller', 'Dokumen': 'Document', 'Tidak ditemukan': 'Not found', 'PPN masukan': 'Input VAT',
  'Catat setoran pajak': 'Record tax payment', 'Faktur Pajak': 'Tax invoices', 'Ekspor CSV': 'Export CSV',
  'Tidak ada tagihan/pengeluaran ber-PPN pada periode ini.': 'No bills/expenses with VAT in this period.', 'Akhir bulan lalu': 'End of last month', 'Tanggal kustom': 'Custom date',
})) if (!(k in DICT_EN)) DICT_EN[k] = v;
DICT_EN_RE.push(
  [/^Total (\d{4})$/, 'Total $1'], [/^(\d+) tanpa faktur asal$/, '$1 without original invoice'], [/^Total \((\d+) tanpa faktur pajak\)$/, 'Total ($1 without tax invoice)'], [/^Tagihan & pengeluaran ber-PPN (.+)$/, m => 'Bills & expenses with VAT · ' + tr(m[1])],
  [/^(\d+) mutasi s\/d (\S+) masih "Untuk ditinjau"$/, '$1 transactions through $2 still "For review"'], [/^([\d.,]+) jam belum ditagihkan$/, '$1 hours not yet invoiced'], [/^(\d+) temuan$/, '$1 findings'], [/^Terakhir s\/d (\S+)$/, 'Last through $1'],
  [/^Rekonsiliasi (.+)$/, 'Reconcile $1'], [/^(\d+) bulan belum dijurnal$/, '$1 months not posted'], [/^(\d+) dokumen valas terbuka per (\S+)$/, '$1 open foreign-currency documents at $2'], [/^(\d+) faktur belum bernomor faktur pajak$/, '$1 invoices without a tax invoice number'],
  [/^Kemajuan (.+)$/, m => 'Progress ' + tr(m[1])], [/^Kunci (\S+ \d{4})$/, m => 'Lock ' + tr(m[1])], [/^Terkunci s\/d (.+)$/, 'Locked through $1'], [/^Ditandai (.*) · (\S+)(.*)$/, 'Marked by $1 · $2$3'], [/^Penanggung jawab: (.+)$/, 'Owner: $1'],
  [/^Setoran PPh Final UMKM (.+)$/, m => 'UMKM final tax payment ' + tr(m[1])], [/^Fasilitas berlaku s\/d tahun pajak (\d{4})\.$/, 'Facility applies through tax year $1.'], [/^Tahun (\d{4}) adalah tahun terakhir fasilitas PPh Final UMKM\.$/, '$1 is the last year of the UMKM final tax facility.'],
  [/^Jangka waktu PPh Final UMKM berakhir pada tahun pajak (\d{4})\. Mulai tahun berikutnya berlaku tarif umum \(PPh 25\/29\)\.$/, 'The UMKM final tax period ended in tax year $1. From the following year the general rates apply (PPh 25/29).'],
  [/^(.+) per bulan selama (\d+) bulan, (.+)$/, '$1 per month for $2 months, $3'], [/^(\d+) jurnal amortisasi dicatat$/, '$1 amortization journals posted'], [/^Hasil pencocokan: (.+)$/, 'Match results: $1'], [/^(\d+)\/(\d+) cocok$/, '$1/$2 matched'],
  [/^Simpan (\d+) nomor faktur ke dokumen$/, 'Save $1 tax invoice numbers to documents'], [/^(\d+) dokumen diperbarui$/, '$1 documents updated'], [/^Tutup buku (\S+ \d{4}): (\d+)\/(\d+) butir selesai$/, m => `Month-end close ${tr(m[1])}: ${m[2]}/${m[3]} items done`],
);
/* Batch R: multi-satuan, MRP, permintaan pembelian & RFQ, hitung dengan pemindai */
for (const [k, v] of Object.entries({
  'Perencanaan Kebutuhan (MRP)': 'Material Requirements Planning (MRP)', 'MRP': 'MRP', 'Hitung dengan pemindai': 'Count with scanner', 'Permintaan pembelian': 'Purchase requisitions', 'Permintaan Pembelian': 'Purchase Requisitions',
  'Kebutuhan dari pesanan penjualan yang belum dikirim, diuraikan melalui resep produksi (BOM), dibandingkan dengan stok dan PO yang masih berjalan.': 'Demand from undelivered sales orders, exploded through bills of materials (BOM), compared with stock and open purchase orders.',
  'Pesanan dikirim s/d': 'Orders shipping by', 'Stok minimum': 'Minimum stock', 'Ikut dihitung': 'Included', 'Abaikan': 'Ignore', 'Pesanan': 'Orders', 'Bahan produksi': 'Production materials', 'Stok min.': 'Min. stock', 'Dalam PO': 'On order',
  'Kekurangan': 'Shortage', 'Tindakan': 'Action', 'Perkiraan biaya': 'Estimated cost', 'Cukup': 'Sufficient', 'Catat produksi': 'Record production', '— Pilih pemasok —': '— Choose vendor —', 'Perkiraan biaya kekurangan': 'Estimated cost of shortages',
  'Buat permintaan pembelian': 'Create purchase requisition', 'Buat PO per pemasok': 'Create POs per vendor', 'Beli': 'Buy', 'Produksi': 'Produce',
  'Tidak ada kebutuhan: semua pesanan penjualan tercukupi oleh stok dan PO berjalan.': 'No requirements: all sales orders are covered by stock and open purchase orders.',
  'Jumlah dalam satuan dasar. Pemasok bawaan = pemasok utama produk, atau pemasok pada pembelian terakhir. Produk dengan resep produksi diproduksi; bahannya ikut dihitung sebagai kebutuhan.': 'Quantities are in base units. Default vendor = the product\'s main vendor, or the vendor of the last purchase. Products with a bill of materials are produced; their materials count as demand.',
  'Pilih produk yang akan dibeli': 'Select products to buy', 'Permintaan pembelian dibuat': 'Purchase requisition created', 'Rencana Kebutuhan Material (MRP)': 'Material Requirements Plan (MRP)', 'Daftar Permintaan Pembelian': 'Purchase Requisition List',
  'Kebutuhan dari pesanan penjualan & BOM dibandingkan stok dan PO berjalan.': 'Demand from sales orders & BOMs compared with stock and open POs.', 'Status, pemohon, perkiraan nilai, dan PO hasil permintaan.': 'Status, requester, estimated value, and resulting POs.', 'Pengadaan': 'Procurement',
  'Karyawan mengajukan kebutuhan barang/jasa → disetujui → minta penawaran (RFQ) ke beberapa pemasok → bandingkan → jadikan PO.': 'Staff request goods/services → approval → request quotes (RFQ) from several vendors → compare → turn into a PO.',
  'Permintaan baru': 'New requisition', 'Setujui otomatis bila perkiraan nilai ≤': 'Auto-approve when the estimated value is ≤', '0 = selalu perlu persetujuan': '0 = always needs approval', 'Belum ada permintaan pembelian.': 'No purchase requisitions yet.',
  'Draf': 'Draft', 'Menunggu persetujuan': 'Awaiting approval', 'Disetujui': 'Approved', 'Ditolak': 'Rejected', 'Sudah dipesan': 'Ordered', 'Pemohon': 'Requester', 'Dibutuhkan': 'Needed by', 'Dibutuhkan tanggal': 'Needed by', 'Barang': 'Items', 'Penawaran': 'Quotes', 'Perkiraan': 'Estimate',
  'Permintaan pembelian baru': 'New purchase requisition', 'Keperluan / catatan': 'Purpose / notes', 'Barang / jasa': 'Goods / services', '— Barang/jasa —': '— Goods/services —', 'Perkiraan harga': 'Estimated price', 'Perkiraan total': 'Estimated total', 'Tambah baris': 'Add line',
  'Simpan draf': 'Save draft', 'Ajukan': 'Submit', 'Tolak': 'Reject', 'Setujui': 'Approve', 'Catat penawaran': 'Record quote', 'Cetak RFQ': 'Print RFQ', 'Penawaran pemasok (RFQ)': 'Vendor quotes (RFQ)', 'Pilih': 'Select', 'Pilih termurah per baris': 'Choose cheapest per line',
  'Belum ada penawaran. Cetak RFQ dan kirim ke beberapa pemasok, lalu catat harga yang mereka tawarkan.': 'No quotes yet. Print the RFQ and send it to several vendors, then record the prices they offer.', 'tidak lengkap': 'incomplete',
  'Pemasok *': 'Vendor *', 'Tanggal penawaran': 'Quote date', 'Berlaku s/d': 'Valid until', 'Waktu kirim (hari)': 'Lead time (days)', 'Harga satuan': 'Unit price', 'Catatan (termin, garansi, ongkir)': 'Notes (terms, warranty, shipping)',
  'Catatan persetujuan (opsional)': 'Approval note (optional)', 'Alasan penolakan': 'Reason for rejection', 'Disetujui otomatis': 'Auto-approved', 'Isi minimal satu barang': 'Enter at least one item', 'Isi minimal satu harga': 'Enter at least one price', 'Batas persetujuan disimpan': 'Approval limit saved',
  'Hitung Stok dengan Pemindai': 'Stock Count with Scanner', 'Jumlah per pindaian': 'Quantity per scan', 'Kode barcode / SKU (Enter)': 'Barcode / SKU (Enter)', 'Pindai atau ketik kode…': 'Scan or type a code…', 'Pindai dengan kamera': 'Scan with camera', 'Kosongkan': 'Clear',
  'Pindai barcode dengan kamera ponsel atau pemindai USB untuk menghitung stok fisik. Hitungan tersimpan di perangkat ini (tetap aman tanpa internet) sampai dijadikan stok opname.': 'Scan barcodes with a phone camera or USB scanner to count physical stock. Counts are stored on this device (safe without internet) until turned into a stock count.',
  'Belum ada yang dihitung. Pindai barang pertama.': 'Nothing counted yet. Scan the first item.', 'Hitungan': 'Count', 'Stok sistem': 'System stock', 'Cocok': 'Matches', 'Pindai untuk menghitung': 'Scan to count',
  'Barcode satuan alternatif (mis. dus isi 24) otomatis menambah 24. Produk yang tidak dipindai tidak ikut disesuaikan. Kamera memerlukan Chrome/Edge di Android atau desktop; di iPhone gunakan pemindai USB/Bluetooth atau ketik kode.': 'An alternative-unit barcode (e.g. a carton of 24) adds 24 automatically. Products not scanned are not adjusted. The camera needs Chrome/Edge on Android or desktop; on iPhone use a USB/Bluetooth scanner or type the code.',
  'Kosongkan semua hitungan di perangkat ini?': 'Clear all counts on this device?', 'Periksa selisih lalu simpan. Sesi hitung dikosongkan setelah stok opname tersimpan.': 'Review the differences, then save. The count session is cleared once the stock count is saved.',
  'Satuan': 'Unit', 'Satuan dasar (stok dihitung dalam satuan ini)': 'Base unit (stock is counted in this unit)', 'Isi (satuan dasar)': 'Contains (base units)', 'Barcode satuan': 'Unit barcode', 'Harga jual': 'Sales price', 'Harga beli': 'Purchase price', 'Tambah satuan': 'Add unit',
  'otomatis': 'automatic', 'opsional': 'optional', 'Setiap satuan alternatif perlu nama dan isi > 0': 'Each alternative unit needs a name and quantity > 0',
})) if (!(k in DICT_EN)) DICT_EN[k] = v;
DICT_EN_RE.push(
  [/^(\d+) perlu dibeli$/, '$1 to buy'], [/^(\d+) perlu diproduksi$/, '$1 to produce'], [/^(\d+) PO dibuat$/, '$1 POs created'], [/^Buat stok opname \((\d+) produk\)$/, 'Create stock count ($1 products)'], [/^Riwayat pindaian \((\d+)\)$/, 'Scan history ($1)'],
  [/^Hitung dengan pemindai · (\d+) produk$/, 'Counted with scanner · $1 products'], [/^Kode (.+) bukan produk persediaan$/, 'Code $1 is not an inventory product'], [/^Permintaan pembelian (PR-\S+)$/, 'Purchase requisition $1'], [/^Penawaran untuk (\S+)$/, 'Quote for $1'],
  [/^Disetujui oleh (.+)$/, 'Approved by $1'], [/^Ditolak oleh (.+)$/, 'Rejected by $1'], [/^(\d+) hari$/, '$1 days'], [/^Dari permintaan pembelian (\S+)(.*)$/, 'From purchase requisition $1$2'],
  [/^Pilih pemasok untuk (.+)$/, 'Choose a vendor for $1'], [/^Nama satuan "(.+)" ganda$/, 'Duplicate unit name "$1"'], [/^Barcode (.+) sudah dipakai oleh (.+)$/, 'Barcode $1 is already used by $2'],
);
/* Batch S: shift kasir, loyalitas/voucher/kartu hadiah, cicilan & denda, anggaran proyek */
for (const [k, v] of Object.entries({
  'Utang Kartu Hadiah': 'Gift Card Liability', 'Selisih Kas Kasir': 'Cash Over/Short', 'Beban Program Loyalitas': 'Loyalty Program Expense', 'Buka shift kasir': 'Open cashier shift', 'Outlet / lokasi': 'Outlet / location', 'Akun laci kas': 'Cash drawer account',
  'Anda masih punya shift terbuka': 'You still have an open shift', 'Kas masuk / keluar': 'Cash in / out', 'Akun lawan': 'Contra account', 'Isi jumlah': 'Enter an amount', 'Total dihitung': 'Counted total',
  'Setoran tidak boleh melebihi uang di laci': 'Deposit cannot exceed the cash in the drawer', 'Tutup shift': 'Close shift', 'Laporan shift': 'Shift report', 'Shift Kasir': 'Cashier Shifts',
  'Buka shift dengan modal awal, catat kas masuk/keluar, lalu tutup dengan menghitung uang di laci. Selisih kas dan setoran ke bank dijurnal otomatis.': 'Open a shift with an opening float, record cash in/out, then close it by counting the drawer. Cash differences and bank deposits are journaled automatically.',
  'Buka': 'Open', 'Belum ada shift. Buka shift dari halaman Kasir.': 'No shifts yet. Open a shift from the POS page.', 'Kelebihan kas': 'Cash over', 'Kekurangan kas': 'Cash short', 'Setoran kasir': 'Cashier deposit',
  'Voucher tidak aktif': 'Voucher inactive', 'Voucher belum berlaku': 'Voucher not yet valid', 'Voucher sudah kedaluwarsa': 'Voucher expired', 'Kuota voucher habis': 'Voucher quota used up', 'Buka shift terlebih dahulu': 'Open a shift first',
  'Poin': 'Points', 'Kode tidak ditemukan': 'Code not found', 'Kode sudah dipakai di transaksi ini': 'Code already used in this transaction', 'Poin pelanggan': 'Customer points', 'Voucher': 'Vouchers', 'Kartu hadiah': 'Gift cards',
  'Loyalitas & Voucher': 'Loyalty & Vouchers', 'Loyalitas & voucher': 'Loyalty & vouchers', 'Belum ada pelanggan yang mengumpulkan poin.': 'No customers have earned points yet.', 'Aktifkan poin belanja untuk mulai.': 'Enable loyalty points to start.',
  'Potongan': 'Discount', 'Berlaku': 'Valid', 'Belum ada voucher.': 'No vouchers yet.', 'Nilai awal': 'Initial value', 'Belum ada kartu hadiah.': 'No gift cards yet.', 'Ubah voucher': 'Edit voucher', 'Voucher baru': 'New voucher',
  'Minimal belanja': 'Minimum spend', 'Kode 3–24 karakter huruf/angka': 'Code must be 3–24 letters/digits', 'Kode sudah dipakai': 'Code already in use', 'Nilai potongan tidak valid': 'Invalid discount value',
  'Jual kartu hadiah': 'Sell gift card', 'Nilai kartu': 'Card value', 'Isi nilai kartu': 'Enter the card value', 'Kode tidak valid atau sudah dipakai': 'Code invalid or already in use', 'Penjualan kartu hadiah': 'Gift card sale',
  'Sesuaikan poin': 'Adjust points', 'Poin disesuaikan': 'Points adjusted', 'Kasir & loyalitas': 'POS & loyalty', 'Rekap Shift Kasir': 'Cashier Shift Summary',
  'Penjualan per metode, kas seharusnya, dihitung, dan selisih per shift/kasir.': 'Sales by method, expected cash, counted cash, and difference per shift/cashier.',
  'Saldo Kartu Hadiah & Poin': 'Gift Card & Points Balances', 'Kewajiban kartu hadiah yang belum dipakai dan saldo poin pelanggan.': 'Unused gift card liability and customer point balances.',
  'Shift': 'Shift', 'Kode / pelanggan': 'Code / customer', 'Buka shift': 'Open shift', 'Kas masuk/keluar': 'Cash in/out', 'Belum ada penjualan': 'No sales yet', 'Modal awal': 'Opening float',
  '+ Penjualan tunai': '+ Cash sales', '+ Kas masuk': '+ Cash in', '− Kas keluar': '− Cash out', 'Seharusnya di laci': 'Expected in drawer', 'Hitung uang di laci': 'Count the drawer', '— Tidak disetor —': '— Not deposited —',
  'Kas masuk': 'Cash in', 'Kas keluar': 'Cash out', 'Tanda tangan kasir & supervisor': 'Cashier & supervisor signature', 'Buka kasir': 'Open POS', 'Wajib buka shift sebelum berjualan': 'Require an open shift before selling',
  'Akun laci kas bawaan': 'Default cash drawer account', 'Modal awal bawaan': 'Default opening float', 'Poin pelanggan:': 'Customer points:', 'Pakai poin': 'Use points', 'Poin didapat': 'Points earned', 'Saldo poin': 'Points balance',
  'Aktifkan poin belanja': 'Enable loyalty points', '1 poin tiap belanja Rp': '1 point per spend of Rp', 'Nilai 1 poin Rp': 'Value of 1 point Rp', 'Minimal tukar': 'Minimum redemption', 'Berlaku sejak': 'Effective from', 'Jual': 'Sell', 'Tukar poin': 'Redeem points',
  'Setor ke bank': 'Deposit to bank', 'Jumlah setoran': 'Deposit amount', 'Kode voucher / kartu hadiah': 'Voucher / gift card code', 'Pakai': 'Apply', 'Belum ada shift terbuka': 'No open shift',
  'Poin belanja untuk pelanggan terdaftar, voucher diskon, dan kartu hadiah (gift card) yang bisa dipakai di kasir.': 'Loyalty points for registered customers, discount vouchers, and gift cards redeemable at the POS.',
  'Poin didapat dari kuitansi penjualan (termasuk kasir) dan faktur yang sudah lunas, untuk pelanggan terdaftar. Penukaran poin dicatat sebagai potongan ke akun': 'Points are earned on sales receipts (including POS) and paid invoices for registered customers. Redemptions are recorded as a discount to the account',
  'Kartu hadiah yang dijual dicatat sebagai kewajiban (': 'Gift cards sold are recorded as a liability (',
  '), bukan pendapatan; pendapatan diakui saat kartu dipakai berbelanja. Sisa saldo yang kedaluwarsa dapat dipindahkan ke pendapatan lain-lain lewat jurnal.': '), not revenue; revenue is recognized when the card is redeemed. Expired balances can be moved to other income with a journal.',
  'Pendapatan Denda Keterlambatan': 'Late Fee Income', 'Pendapatan Proyek Belum Ditagih': 'Unbilled Project Revenue', 'Tagihan Proyek Melebihi Progres': 'Project Billings in Excess of Progress',
  'Jumlah cicilan minimal 2': 'At least 2 installments', 'Cicilan & Denda': 'Installments & Late Fees', 'Cicilan & denda': 'Installments & late fees', 'Tanggal denda': 'Fee date', 'Denda': 'Fee',
  'Tidak ada denda yang perlu dibuat.': 'No late fees to create.', 'Denda keterlambatan belum diaktifkan.': 'Late fees are not enabled.', 'Belum ada faktur cicilan. Centang "Bayar dengan cicilan" di formulir faktur.': 'No installment invoices yet. Tick "Pay in installments" on the invoice form.',
  'Atas faktur': 'For invoice', 'Belum ada.': 'None yet.', 'Pendapatan proyek belum ditagih': 'Unbilled project revenue', 'Tagihan melebihi progres': 'Billings in excess of progress', 'Anggaran & Progres Proyek': 'Project Budgets & Progress',
  'Nilai kontrak': 'Contract value', 'Anggaran biaya': 'Cost budget', 'Biaya aktual': 'Actual cost', 'Pendapatan diakui': 'Revenue recognized', 'Sudah ditagih': 'Billed', 'Belum ditagih / (lebih tagih)': 'Unbilled / (overbilled)', 'Perkiraan laba': 'Forecast profit',
  'Belum ada proyek. Tambahkan di Akuntansi › Proyek & Lokasi.': 'No projects yet. Add them under Accounting › Projects & Locations.', 'Akun pendapatan proyek': 'Project revenue account', 'Metode % selesai': '% complete method',
  'Isi nilai kontrak untuk pengakuan pendapatan': 'Enter a contract value for revenue recognition', 'Isi anggaran biaya untuk metode biaya': 'Enter a cost budget for the cost method', 'Anggaran proyek disimpan': 'Project budget saved',
  'Tidak ada penyesuaian': 'No adjustment needed', 'Anggaran proyek': 'Project budgets', 'Pengaturan denda disimpan': 'Late fee settings saved', 'Proyek & penagihan': 'Projects & billing', 'Progres & Pendapatan Proyek': 'Project Progress & Revenue',
  'Nilai kontrak, anggaran, biaya aktual, % selesai, pendapatan diakui, dan posisi lebih/kurang tagih.': 'Contract value, budget, actual cost, % complete, revenue recognized, and over/under-billing position.',
  'Anggaran vs Aktual per Proyek': 'Project Budget vs Actual', 'Biaya per akun dibandingkan anggaran proyek.': 'Cost per account compared with the project budget.', 'Jadwal Cicilan Piutang': 'Receivable Installment Schedule',
  'Cicilan faktur per jatuh tempo: jumlah, terbayar, sisa, dan keterlambatan.': 'Invoice installments by due date: amount, paid, remaining, and lateness.', 'Bayar dengan cicilan': 'Pay in installments', 'Jumlah cicilan': 'Number of installments',
  'Cicilan pertama': 'First installment', 'Setiap': 'Every', 'Kenakan denda keterlambatan': 'Charge late fees', '% dari tunggakan per 30 hari': '% of overdue amount per 30 days', 'Nominal tetap per 30 hari': 'Fixed amount per 30 days',
  'Masa tenggang (hari)': 'Grace period (days)', 'Maks. kali': 'Max. times', 'Buat otomatis': 'Create automatically', 'Bebas denda': 'Late fee exempt', 'di data pelanggan.': 'on the customer record.', 'Riwayat faktur denda': 'Late fee invoice history',
  'Biaya aktual ÷ anggaran': 'Actual cost ÷ budget', 'Diisi manual': 'Entered manually', '% selesai (manual)': '% complete (manual)', 'Akui pendapatan berdasarkan % selesai': 'Recognize revenue by % complete', 'Anggaran biaya per akun': 'Cost budget per account',
  'Total anggaran': 'Total budget', 'Bebas denda keterlambatan': 'Exempt from late fees', 'Tambah akun': 'Add account', '— Akun biaya —': '— Expense account —', 'Nilai kontrak (tanpa PPN)': 'Contract value (excl. VAT)',
  'Terlambat': 'Late', 'Tunggakan': 'Overdue', 'Ke-': 'No.', 'Jadwal': 'Schedule', 'Berikutnya': 'Next', 'Lewat jatuh tempo': 'Past due', 'Lunas': 'Paid', 'Belum jatuh tempo': 'Not yet due', 'Terbayar': 'Paid', 'Sisa (lebih)': 'Remaining (over)', '% terpakai': '% used',
  'Faktur dengan jadwal cicilan dan denda keterlambatan yang dibuat sebagai faktur terpisah (tanpa PPN) ke akun Pendapatan Denda Keterlambatan.': 'Invoices with installment schedules, and late fees raised as separate invoices (no VAT) to the Late Fee Income account.',
  'Denda pertama dikenakan setelah masa tenggang lewat, lalu setiap 30 hari berikutnya selama masih menunggak (sampai batas maksimum). Untuk faktur cicilan, dasar denda adalah cicilan yang lewat jatuh tempo. Cantumkan ketentuan denda di syarat & ketentuan faktur Anda; pelanggan bisa dikecualikan lewat kolom': 'The first fee is charged once the grace period ends, then every 30 days while still overdue (up to the maximum). For installment invoices, the fee is based on past-due installments. State your late fee terms on your invoices; customers can be exempted via the field',
  'Nilai kontrak, anggaran biaya, biaya aktual, persentase penyelesaian, dan pengakuan pendapatan (metode persentase penyelesaian / PSAK 72 atas kewajiban pelaksanaan sepanjang waktu).': 'Contract value, cost budget, actual cost, percentage of completion, and revenue recognition (percentage-of-completion / PSAK 72 for performance obligations satisfied over time).',
  'Persentase penyelesaian = biaya aktual ÷ anggaran biaya (metode input/biaya), atau persentase yang diisi manual (survei progres fisik). Pendapatan diakui = % × nilai kontrak. Selisih dengan yang sudah ditagih dicatat ke': 'Percentage of completion = actual cost ÷ cost budget (input/cost method), or a manually entered percentage (physical progress survey). Revenue recognized = % × contract value. The difference from amounts billed is recorded to',
  '(aset) atau': '(asset) or', '(kewajiban). Bila perkiraan biaya melebihi nilai kontrak, segera akui kerugian kontrak.': '(liability). If estimated cost exceeds the contract value, recognize the contract loss immediately.',
  'Pilih produk di sebelah kiri.': 'Pick products on the left.', 'Pelanggan umum': 'Walk-in customer', 'Cari produk atau pindai barcode/SKU lalu Enter': 'Search products or scan a barcode/SKU then Enter', 'Pindai barcode dengan kamera': 'Scan barcode with camera',
})) if (!(k in DICT_EN)) DICT_EN[k] = v;
DICT_EN_RE.push(
  [/^Shift (SH-\S+) dibuka$/, 'Shift $1 opened'], [/^Shift (SH-\S+) ditutup$/, 'Shift $1 closed'], [/^Kartu hadiah (\S+) terjual$/, 'Gift card $1 sold'], [/^Kartu hadiah (\S+)$/, 'Gift card $1'], [/^Tukar (\d+) poin$/, 'Redeem $1 points'],
  [/^Minimal belanja (.+)$/, 'Minimum spend $1'], [/^(\d+) faktur denda dibuat$/, '$1 late fee invoices created'], [/^Buat (\d+) faktur denda$/, 'Create $1 late fee invoices'], [/^Denda menunggu dibuat \((\d+)\)$/, 'Late fees pending ($1)'],
  [/^Faktur dengan cicilan \((\d+)\)$/, 'Installment invoices ($1)'], [/^Denda keterlambatan (\S+) \(ke-(\d+)\)$/, 'Late fee $1 (#$2)'], [/^Denda keterlambatan (\S+)$/, 'Late fee $1'], [/^(\d+) jurnal pengakuan pendapatan dicatat$/, '$1 revenue recognition journals recorded'],
  [/^Catat pengakuan pendapatan \((\d+) proyek\)$/, 'Record revenue recognition ($1 projects)'], [/^Anggaran & kontrak · (.+)$/, 'Budget & contract · $1'], [/^(\d+) bulan$/, '$1 months'], [/^Pengakuan pendapatan ([\d.,]+)% selesai$/, 'Revenue recognition $1% complete'],
  [/^Terlambat (\d+) hari$/, '$1 days late'],
);

// Batch T: portal akuntan, keamanan, kotak masuk, feed, simulasi
for (const [k, v] of Object.entries({
  "Satu login untuk semua klien: ringkasan pekerjaan tiap perusahaan dan perpindahan cepat antarbuku. Akuntan hanya melihat perusahaan yang mengundangnya.": "One login for every client: a work summary per company and quick switching between books. Accountants only see companies that invited them.",
  "Anda belum memiliki akses ke perusahaan klien. Minta admin klien membuat": "You don't have access to any client company yet. Ask the client's admin to create an",
  "kode undangan akuntan": "accountant invite code",
  "di menu Pengaturan › Portal akuntan, lalu masukkan di bawah.": "in Settings › Accountant portal, then enter it below.",
  "Kode diberikan oleh admin perusahaan klien, berlaku 7 hari dan sekali pakai.": "The code is issued by the client company's admin, valid for 7 days and single use.",
  "Akuntan masuk dengan akunnya sendiri (bukan akun karyawan Anda) sehingga setiap perubahan tercatat atas namanya di Riwayat aktivitas. Akses dapat dicabut kapan saja.": "Accountants sign in with their own account (not one of your staff accounts), so every change is logged under their name in the Activity log. Access can be revoked at any time.",
  "Tidak mengenali sebuah perangkat? Keluarkan perangkat itu lalu ganti password Anda dan aktifkan verifikasi dua langkah.": "Don't recognize a device? Sign it out, then change your password and turn on two-step verification.",
  "Pemberitahuan langsung ke perangkat ini, termasuk saat BukuKas tidak sedang dibuka.": "Notifications straight to this device, even when BukuKas isn't open.",
  "Izin notifikasi diblokir di browser — buka pengaturan situs untuk mengizinkan.": "Notification permission is blocked in the browser — open site settings to allow it.",
  "Bila diisi, semua pengguna (termasuk akuntan dan feed data) hanya bisa mengakses perusahaan ini dari alamat berikut. Satu entri per baris: IP tunggal (": "When set, all users (including accountants and data feeds) can only access this company from the following addresses. One entry per line: a single IP (",
  "Teruskan email berisi tagihan, faktur pemasok, atau struk ke alamat khusus perusahaan Anda; lampirannya masuk ke sini untuk dicatat.": "Forward emails containing bills, supplier invoices, or receipts to your company's dedicated address; attachments land here to be recorded.",
  "). Anda tetap dapat memakai URL webhook di bawah dengan layanan email masuk (Postmark, Mailgun Routes, SendGrid Inbound Parse via relay JSON, Cloudflare Email Workers, dll.).": "). You can still use the webhook URL below with an inbound email service (Postmark, Mailgun Routes, SendGrid Inbound Parse via a JSON relay, Cloudflare Email Workers, etc.).",
  "— atau format webhook Postmark. Lampiran PDF, gambar, CSV, dan Excel hingga 10 MB disimpan. Rahasiakan alamat ini; siapa pun yang mengetahuinya bisa mengirim dokumen.": "— or the Postmark webhook format. PDF, image, CSV and Excel attachments up to 10 MB are stored. Keep this address secret; anyone who knows it can send documents.",
  "Hubungkan data BukuKas ke Excel, Google Sheets, atau Power BI dengan URL baca-saja. Data diperbarui setiap kali file/lembar disegarkan.": "Connect BukuKas data to Excel, Google Sheets, or Power BI with a read-only URL. Data updates every time the file/sheet is refreshed.",
  "sesuai kunci di halaman Laporan. Data gaji karyawan tidak pernah disertakan.": "matching the keys on the Reports page. Employee payroll data is never included.",
  "URL feed berisi token rahasia setara kata sandi baca-saja. Jangan dibagikan; cabut bila bocor. Pembatasan IP perusahaan juga berlaku untuk feed.": "Feed URLs contain a secret token equivalent to a read-only password. Don't share them; revoke if leaked. The company IP restriction also applies to feeds.",
  "Uji \"bagaimana jika\": pelanggan membayar lebih lambat, penjualan turun, biaya naik, merekrut karyawan, atau mengambil pinjaman — lihat dampaknya pada saldo kas mingguan.": "Test \"what if\": customers pay later, sales drop, costs rise, you hire staff, or take a loan — see the impact on weekly cash balance.",
  "Lindungi akun dengan kode 6 digit dari aplikasi autentikator (Google Authenticator, Microsoft Authenticator, Authy, 1Password).": "Protect your account with a 6-digit code from an authenticator app (Google Authenticator, Microsoft Authenticator, Authy, 1Password).",
  "Saldo kas & bank": "Cash & bank balance",
  "Belum tutup buku ·": "Books not closed ·",
  "Belum tutup buku · ": "Books not closed · ",
  "belum ada aktivitas": "no activity yet",
  "Masukkan kode undangan": "Enter invite code",
  "Gabung ke klien baru": "Join a new client",
  "Gabung": "Join",
  "Cabut akses akuntan ini? Sesi yang sedang membuka perusahaan ini akan dikembalikan ke perusahaannya sendiri.": "Revoke this accountant's access? Sessions currently in this company will be returned to their own company.",
  "Izin notifikasi tidak diberikan": "Notification permission not granted",
  "Notifikasi push aktif": "Push notifications on",
  "Keluarkan semua perangkat lain? Anda tetap masuk di perangkat ini.": "Sign out all other devices? You'll stay signed in on this device.",
  "Keluarkan semua perangkat lain": "Sign out all other devices",
  "Notifikasi dimatikan di perangkat ini": "Notifications turned off on this device",
  "Kode verifikasi atau kode cadangan": "Verification code or backup code",
  "Sudah dicatat": "Recorded",
  "Dicatat": "Recorded",
  "Alamat baru dibuat": "New address created",
  "Asisten AI belum diaktifkan di server": "The AI assistant is not enabled on the server",
  "Baris penjualan per produk": "Sales lines by product",
  "Cabut feed ini? Lembar kerja yang memakainya tidak akan bisa disegarkan lagi.": "Revoke this feed? Spreadsheets using it won't be able to refresh anymore.",
  "Saldo terendah": "Lowest balance",
  "Di bawah kas minimum": "Below minimum cash",
  "Simulasi Arus Kas": "Cash Flow Simulation",
  "Simulasi arus kas": "Cash flow simulation",
  "Mulai minggu ke-": "Starting from week",
  "Skenario disimpan untuk perusahaan": "Scenario saved for the company",
  "Skenario disimpan di perangkat ini": "Scenario saved on this device",
  "Ringkasan tidak dapat dihitung.": "Summary could not be calculated.",
  "Kode undangan akuntan:": "Accountant invite code:",
  "Perangkat yang sedang masuk": "Signed-in devices",
  "Akun Google tertaut untuk": "Google account linked for",
  "Tidak tersedia.": "Not available.",
  "Simpan pilihan": "Save choices",
  "Matikan di perangkat ini": "Turn off on this device",
  "Aktifkan di perangkat ini": "Turn on on this device",
  "Akun Google terverifikasi. Masukkan kode verifikasi dua langkah untuk melanjutkan.": "Google account verified. Enter your two-step verification code to continue.",
  "Kirim atau teruskan email ke": "Send or forward email to",
  "Baru": "New",
  "Feed data tersedia untuk admin saat aplikasi dijalankan dengan server.": "Data feeds are available to admins when the app runs with a server.",
  "di sel A1. Google menyegarkan otomatis sekitar tiap jam.": "in cell A1. Google refreshes it automatically about every hour.",
  "Kas minimum": "Minimum cash",
  "Penjualan & biaya rutin": "Recurring sales & costs",
  "Pinjaman, rekrutmen, belanja modal, dividen…": "Loans, hiring, capex, dividends…",
  "Simpan sebagai baru": "Save as new",
  "Tagihan jatuh tempo 7 hari": "Bills due in 7 days",
  "Kewajiban pajak 14 hari": "Tax obligations in 14 days",
  "Belum ada akuntan yang diberi akses.": "No accountants have been given access yet.",
  "Aktif terakhir": "Last active",
  "Persetujuan (tagihan, klaim, permintaan pembelian, cuti)": "Approvals (bills, claims, purchase requisitions, leave)",
  "Pembayaran pelanggan diterima": "Customer payments received",
  "Dokumen baru di kotak masuk email": "New documents in the email inbox",
  "Login dengan Google": "Sign in with Google",
  "Masuk dengan Google": "Sign in with Google",
  "Pelanggan membayar lebih lambat (hari)": "Customers pay later (days)",
  "Piutang yang tertagih (%)": "Receivables collected (%)",
  "Tunda pembayaran ke pemasok (hari)": "Delay supplier payments (days)",
  "Sertakan rata-rata 90 hari terakhir": "Include the last 90-day average",
  "Kas minimum yang aman": "Safe minimum cash",
  "Tambah item": "Add item",
  "Simpan skenario": "Save scenario",
  "Saldo kas hari ini": "Today's cash balance",
  "atur batas di kiri": "set the limit on the left",
  "Akun saya": "My account",
  "Tidak aktif": "Inactive",
  "Simpan password": "Save password",
  "Portal akuntan": "Accountant portal",
  "Portal Akuntan": "Accountant Portal",
  "Keamanan & perangkat": "Security & devices",
  "Keamanan": "Security",
  "Feed data": "Data feeds",
  "Feed Data": "Data Feeds",
  "Kotak masuk dokumen": "Document inbox",
  "Kotak Masuk Dokumen": "Document Inbox",
  "Alamat kotak masuk": "Inbox address",
  "Putuskan tautan": "Unlink",
  "Akuntan": "Accountant",
  "Buat kode undangan": "Create invite code",
  "Buka buku": "Open books",
  "Kas keluar": "Cash out",
  "Kas masuk": "Cash in",
  "Sekali": "Once",
  "Bulanan": "Monthly",
  "bln": "mo",
  "Keterangan, mis. gaji 2 staf baru": "Description, e.g. salaries for 2 new staff",
  "Abaikan": "Ignore",
  "Diabaikan": "Ignored",
  "Perangkat ini": "This device",
  "Keluarkan": "Sign out",
  "Pembatasan alamat IP": "IP address restriction",
  "Tambahkan IP saya": "Add my IP",
  "Simpan pembatasan": "Save restriction",
  "Notifikasi push": "Push notifications",
  "Kirim tes": "Send test",
  "Buat feed": "Create feed",
  "Cabut": "Revoke",
  "Belum ada feed.": "No feeds yet.",
  "Kotak masuk kosong.": "Inbox is empty.",
  "Pengirim": "Sender",
  "Lampiran": "Attachments",
  "Dasar": "Baseline",
  "Skenario": "Scenario",
  "Asumsi": "Assumptions",
  "Penjualan berubah (%)": "Sales change (%)",
  "Biaya berubah (%)": "Costs change (%)",
  "Item tambahan": "Extra items",
})) if (!(k in DICT_EN)) DICT_EN[k] = v;
for (const [k, v] of Object.entries({
  "Login Google belum diaktifkan di server. Admin server perlu mengisi": "Google sign-in is not enabled on the server. The server admin needs to set",
  "dan": "and",
  ") atau rentang CIDR (": ") or a CIDR range (",
  "). Kosongkan untuk mengizinkan dari mana saja.": "). Leave empty to allow access from anywhere.",
  "Domain email masuk belum diatur di server (": "The inbound email domain is not configured on the server (",
  "Format yang diterima: JSON dengan": "Accepted format: JSON with",
  "Tidak ada dokumen baru. 🎉": "No new documents. 🎉",
  "Feed aktif": "Active feeds",
  "Tabel yang tersedia": "Available tables",
  "Semua transaksi (jenis, nomor, tanggal, pihak, total, saldo, status)": "All transactions (type, number, date, party, total, balance, status)",
  "Buku besar per baris jurnal (akun, debit, kredit, proyek, lokasi)": "General ledger per journal line (account, debit, credit, project, location)",
  "Baris pembelian per produk/akun": "Purchase lines by product/account",
  "Neraca saldo (?asOf=YYYY-MM-DD)": "Trial balance (?asOf=YYYY-MM-DD)",
  "Faktur (kolom utama)": "Invoices (main columns)",
  "Laporan laba rugi (?p=this_year)": "Profit & loss report (?p=this_year)",
  "untuk format JSON. Filter tanggal:": "for JSON format. Date filter:",
  ". Laporan lain:": ". Other reports:",
  ": Data › Get Data › From Web (Dari Web) › tempel URL": ": Data › Get Data › From Web › paste the URL",
  "› Load. Segarkan dengan Data › Refresh All.": "› Load. Refresh with Data › Refresh All.",
  "(atau .json) › akses Anonim. Atur jadwal refresh di Power BI Service.": "(or .json) › Anonymous access. Set a refresh schedule in Power BI Service.",
  "Tidak": "No",
})) if (!(k in DICT_EN)) DICT_EN[k] = v;
DICT_EN_RE.push(
  [/^Perangkat yang sedang masuk \((\d+)\)$/, 'Signed-in devices ($1)'], [/^Semua \((\d+)\)$/, 'All ($1)'], [/^Baru \((\d+)\)$/, 'New ($1)'],
  [/^Akuntan \/ konsultan pajak yang diberi akses ke (.+)$/, 'Accountants / tax consultants with access to $1'],
  [/^Piutang lewat tempo(?: \((\d+)\))?$/, m => 'Overdue receivables' + (m[1] ? ` (${m[1]})` : '')],
  [/^Buku ditutup s\/d (.+?) · $/, 'Books closed through $1 · '], [/^aktivitas terakhir (.+) oleh (.+)$/, 'last activity $1 by $2'],
  [/^(Belum tutup buku|Buku ditutup s\/d (.+?)) · (?:aktivitas terakhir (.+) oleh (.+)|belum ada aktivitas)$/, m => (m[2] ? `Books closed through ${m[2]}` : 'Books not closed') + ' · ' + (m[3] ? `last activity ${m[3]} by ${m[4]}` : 'no activity yet')],
  [/^Akses ke (.+) ditambahkan$/, 'Access to $1 added'], [/^(\d+) perangkat dikeluarkan$/, '$1 devices signed out'],
  [/^Tes dikirim ke (\d+) dari (\d+) perangkat$/, 'Test sent to $1 of $2 devices'], [/^Akses dibatasi ke (\d+) alamat$/, 'Access restricted to $1 addresses'],
  [/^Selamat datang, (.+)$/, 'Welcome, $1'], [/^minggu ke-(\d+) \(s\/d (.+)\)$/, 'week $1 (through $2)'], [/^Salin manual: (.+)$/, 'Copy manually: $1'],
  [/^Dasar = piutang & utang menurut jatuh tempo, transaksi berulang, dan estimasi gaji, ditambah rata-rata kas masuk (.+?)\/minggu dan keluar (.+?)\/minggu dari 90 hari terakhir mulai minggu ke-(\d+)\. Skenario menerapkan asumsi di kiri\. Ini alat perencanaan, bukan jaminan\.$/,
   'Baseline = receivables & payables by due date, recurring transactions, and estimated payroll, plus average cash in of $1/week and out of $2/week from the last 90 days starting week $3. The scenario applies the assumptions on the left. This is a planning tool, not a guarantee.'],
);
