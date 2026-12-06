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
