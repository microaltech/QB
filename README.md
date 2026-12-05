# BukuKas — Aplikasi Akuntansi Online

Aplikasi pembukuan berbasis web bergaya *QuickBooks Online*: double-entry, Bahasa Indonesia, mata uang Rupiah, PPN. Tanpa server dan tanpa build step: cukup buka `index.html` di browser. Data tersimpan di `localStorage` browser.

## Menjalankan

```bash
# opsi 1: buka langsung
xdg-open index.html        # atau klik dua kali file-nya

# opsi 2: server lokal
python3 -m http.server 8080   # lalu buka http://localhost:8080
```

Saat pertama dibuka, aplikasi memuat **data contoh** 6 bulan (CV Rumah Dekorasi Nusantara). Untuk mulai dari nol: **Pengaturan → Mulai perusahaan baru (kosong)**.

## Fitur

| Modul | Isi |
|---|---|
| **Dasbor** | Laba rugi, faktur & tagihan belum dibayar, saldo bank, grafik pendapatan vs beban 6 bulan, rincian beban, transaksi terbaru |
| **Penjualan** | Faktur (diskon, PPN, syarat pembayaran, cetak/PDF), Kuitansi penjualan, Terima pembayaran (parsial/multi-faktur), status otomatis (lunas, jatuh tempo, sebagian) |
| **Pelanggan / Pemasok** | Daftar, saldo terbuka & jatuh tempo, halaman detail dengan riwayat transaksi |
| **Produk & Layanan** | Persediaan (stok dilacak, HPP otomatis), non-persediaan, jasa; nilai stok & peringatan stok menipis |
| **Pengeluaran** | Pengeluaran langsung, Tagihan pemasok, Pembayaran tagihan, pembelian barang menambah stok |
| **Perbankan** | Kartu saldo tiap akun bank/kartu kredit, register dengan saldo berjalan, setoran, transfer |
| **Akuntansi** | Bagan akun (16 tipe akun), register per akun, Jurnal umum (wajib seimbang), ringkasan PPN per masa |
| **Laporan** | Laba Rugi (total & per bulan), Neraca, Arus Kas, Umur Piutang/Utang, Faktur terbuka, Tagihan belum dibayar, Saldo pelanggan, Penjualan per pelanggan/produk, Nilai persediaan, Beban per pemasok/kategori, Neraca Saldo, Buku Besar, Jurnal, Daftar Transaksi — semua bisa dicetak/PDF dan diekspor CSV |
| **Pengaturan** | Profil perusahaan, NPWP, tarif & nama pajak, syarat default, awal tahun buku, ekspor/impor cadangan JSON |

Lainnya: tombol **+ Baru** global, pencarian global (tekan `/`), `Ctrl+S` untuk menyimpan formulir, tampilan responsif untuk ponsel.

## Struktur kode

```
index.html            kerangka aplikasi
css/app.css           gaya
js/util.js            format uang/tanggal, periode, CSV
js/store.js           model data, perhitungan dokumen, buku besar (posting double-entry)
js/seed.js            bagan akun standar & generator data contoh
js/ui.js              modal, toast, tabel, router hash
js/forms.js           formulir transaksi & master data, cetak faktur
js/pages/*.js         halaman (dasbor, penjualan, pengeluaran, akuntansi, laporan, pengaturan)
js/app.js             navigasi, menu +Baru, pencarian, event global
```

Setiap transaksi disimpan sebagai dokumen; buku besar dibentuk ulang dari dokumen-dokumen tersebut (`ledger()` di `store.js`), sehingga semua laporan selalu konsisten dan neraca selalu seimbang.

> Catatan: karena data disimpan di browser, gunakan **Ekspor cadangan** secara berkala. Untuk penggunaan multi-pengguna diperlukan backend/database.
