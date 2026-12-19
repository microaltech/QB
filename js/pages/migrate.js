'use strict';
/* =========================================================
   Panduan migrasi dari Accurate, Jurnal.id, QuickBooks Online
   Memakai alat impor (Pengaturan › Impor data) dengan preset
   format tanggal/angka & pencocokan judul kolom per aplikasi asal.
   ========================================================= */
const MIGRATE_STEPS = [
  { kind: 'accounts', title: 'Bagan akun', count: () => DB.accounts.length },
  { kind: 'customers', title: 'Pelanggan', count: () => DB.customers.length },
  { kind: 'vendors', title: 'Pemasok', count: () => DB.vendors.length },
  { kind: 'items', title: 'Produk & jasa (dengan stok awal)', count: () => DB.items.length },
  { kind: 'opening', title: 'Neraca saldo per tanggal migrasi', count: () => DB.journals.filter(j => /Saldo awal \(impor\)/.test(j.memo || '')).length },
  { kind: 'openInvoices', title: 'Faktur belum lunas', count: () => DB.invoices.filter(d => /Saldo awal \(impor\)/.test(d.memo || '')).length },
  { kind: 'openBills', title: 'Tagihan belum lunas', count: () => DB.bills.filter(d => /Saldo awal \(impor\)/.test(d.memo || '')).length },
];
/* Letak menu ekspor di tiap aplikasi (nama menu bisa sedikit berbeda antarversi) */
const MIGRATE_HELP = {
  accurate: {
    name: 'Accurate Online',
    note: 'Ekspor tiap daftar ke Excel (.xlsx). Format tanggal Accurate: hari/bulan/tahun; angka memakai titik ribuan.',
    accounts: 'Daftar › Akun Perkiraan › tombol Ekspor. Kolom "Tipe Akun" dipetakan otomatis (Kas & Bank, Piutang Usaha, Persediaan, Aset Tetap, Akumulasi Penyusutan, Utang Usaha, Ekuitas, Pendapatan, Beban Pokok Penjualan, Beban, Pendapatan/Beban Lain-lain).',
    customers: 'Penjualan › Pelanggan › Ekspor.',
    vendors: 'Pembelian › Pemasok › Ekspor.',
    items: 'Persediaan › Barang & Jasa › Ekspor. Sertakan kolom kuantitas bila ingin memasukkan stok awal.',
    opening: 'Laporan › Buku Besar › Neraca Saldo per tanggal migrasi › Ekspor Excel.',
    openInvoices: 'Laporan › Piutang › Rincian Umur Piutang (per faktur) per tanggal migrasi.',
    openBills: 'Laporan › Hutang › Rincian Umur Hutang (per tagihan) per tanggal migrasi.',
  },
  jurnal: {
    name: 'Jurnal.id (Mekari)',
    note: 'Ekspor ke Excel/CSV. Kategori akun Jurnal (Kas & Bank, Akun Piutang, Aktiva Lancar Lainnya, Aktiva Tetap, Depresiasi & Amortisasi, Akun Hutang, Kewajiban Lancar Lainnya, Ekuitas, Pendapatan, Harga Pokok Penjualan, Beban, Pendapatan/Beban Lainnya) dipetakan otomatis.',
    accounts: 'Daftar Akun › Ekspor.',
    customers: 'Kontak › tab Pelanggan › Ekspor.',
    vendors: 'Kontak › tab Supplier › Ekspor.',
    items: 'Produk › Ekspor.',
    opening: 'Laporan › Neraca Saldo (Trial Balance) per tanggal migrasi › Ekspor.',
    openInvoices: 'Laporan › Umur Piutang (detail) atau Penjualan › filter "Belum dibayar" › Ekspor.',
    openBills: 'Laporan › Umur Hutang (detail) atau Pembelian › filter "Belum dibayar" › Ekspor.',
  },
  qbo: {
    name: 'QuickBooks Online',
    note: 'Ekspor ke Excel. Tanggal QuickBooks dibaca sebagai bulan/hari/tahun dan angka 1,234.56 (format AS). Kolom bahasa Inggris (Customer, Display Name, Open Balance, Due Date, Account Type, …) dicocokkan otomatis.',
    accounts: 'Accounting › Chart of Accounts › Run report › Export to Excel. Account Type (Bank, Accounts receivable, Other Current Assets, Fixed Assets, Accounts payable, Credit Card, Other Current Liabilities, Long Term Liabilities, Equity, Income, Cost of Goods Sold, Expenses, Other Income/Expense) dipetakan otomatis.',
    customers: 'Sales › Customers › ikon ekspor (Export to Excel).',
    vendors: 'Expenses › Vendors › Export to Excel.',
    items: 'Sales › Products and services › More › Export to Excel.',
    opening: 'Reports › Trial Balance › tanggal = tanggal migrasi › Export to Excel. Hapus baris judul di atas tabel bila ada.',
    openInvoices: 'Reports › Open Invoices per tanggal migrasi › Export to Excel.',
    openBills: 'Reports › Unpaid Bills per tanggal migrasi › Export to Excel.',
  },
};
function pageMigrate(params) {
  const src = MIGRATE_HELP[params.src] ? params.src : 'accurate', H = MIGRATE_HELP[src];
  const open = sysAcct('opening'), openBal = open ? round2(acctBalance(open.id)) : 0;
  const ar = sysAcct('ar'), ap = sysAcct('ap');
  const opening = DB.journals.find(j => /Saldo awal \(impor\)/.test(j.memo || ''));
  return pageHead('Migrasi Data') + settingsTabs('#/migrate') + `
    ${tabs(Object.entries(MIGRATE_HELP).map(([k, v]) => ['#/migrate?src=' + k, esc(v.name)]), '#/migrate?src=' + src)}
    <div class="card"><p>Pindahkan pembukuan dari <b>${esc(H.name)}</b> dalam ${MIGRATE_STEPS.length} langkah. Pilih <b>tanggal migrasi</b> (biasanya akhir bulan/tahun buku), lalu ekspor setiap daftar per tanggal itu dan impor berurutan. Kolom dicocokkan otomatis dan dapat Anda koreksi sebelum menyimpan; baris yang sudah ada dilewati sehingga impor dapat diulang.</p><p class="muted small">${esc(H.note)}</p></div>
    <ol class="steps">${MIGRATE_STEPS.map((s, i) => { const n = s.count(); return `<li class="card step"><div class="filters"><b>${i + 1}. ${esc(s.title)}</b><span class="grow"></span>${n ? `<span class="pill">${n} tercatat</span>` : ''}<a class="btn ${n ? '' : 'primary'} sm" href="#/import?kind=${s.kind}&src=${src}">${icon('upload', 14)} Impor</a></div><p class="muted small">${esc(H[s.kind])}</p></li>`; }).join('')}</ol>
    <div class="card"><h3>Periksa hasil migrasi</h3>
      <table class="table compact"><tbody>
        <tr><td>Saldo Piutang Usaha</td><td class="num">${money(ar ? acctBalance(ar.id) : 0)}</td><td class="muted small">bandingkan dengan total Umur Piutang di ${esc(H.name)}</td></tr>
        <tr><td>Saldo Utang Usaha</td><td class="num">${money(ap ? acctBalance(ap.id) : 0)}</td><td class="muted small">bandingkan dengan total Umur Hutang</td></tr>
        <tr><td>Ekuitas Saldo Awal</td><td class="num ${Math.abs(openBal) >= 1 && opening ? 'neg' : ''}">${money(openBal)}</td><td class="muted small">${!opening ? 'muncul setelah neraca saldo diimpor' : Math.abs(openBal) < 1 ? '<span class="pos">Seimbang — neraca saldo, piutang & utang cocok</span>' : 'harus 0 bila neraca saldo, faktur & tagihan terbuka lengkap. Selisih = piutang/utang yang belum diimpor atau berbeda.'}</td></tr>
      </tbody></table>
      <p class="muted small">Setelah cocok, kunci periode sebelum tanggal migrasi lewat <a href="#/settings">Pengaturan › Tutup buku</a> agar saldo awal tidak berubah. Bandingkan juga <a href="#/report/bs">Neraca</a> dengan neraca di ${esc(H.name)} per tanggal yang sama.</p></div>`;
}
