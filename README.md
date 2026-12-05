# BukuKas — Aplikasi Akuntansi Online

Aplikasi pembukuan berbasis web bergaya *QuickBooks Online*: double-entry, Bahasa Indonesia, mata uang Rupiah, PPN, dengan **backend database dan login multi-pengguna**.

## Menjalankan (mode server, multi-pengguna)

Butuh **Node.js 22.5+**. Tidak ada dependensi npm: server memakai `node:http` dan SQLite bawaan Node (`node:sqlite`).

```bash
npm start                 # http://localhost:3000
npm test                  # tes API
```

Buka `http://localhost:3000`, klik **Daftarkan perusahaan**. Akun pertama menjadi **Admin**, dan Anda bisa memilih untuk mengisi data contoh. Admin menambah anggota tim di **Pengaturan → Pengguna & peran**.

| Variabel lingkungan | Default | Keterangan |
|---|---|---|
| `PORT` | `3000` | Port HTTP |
| `DB_FILE` | `data/bukukas.db` | Lokasi file database SQLite (cadangkan file ini) |
| `COOKIE_SECURE` | — | Set `1` bila dijalankan di balik HTTPS (cookie sesi `Secure`) |

Untuk produksi, jalankan di balik reverse proxy HTTPS (mis. Nginx/Caddy) dan cadangkan `data/bukukas.db` secara berkala.

### Mode lokal (tanpa server)

Membuka `index.html` langsung (atau lewat server statis biasa) tetap berfungsi seperti versi satu pengguna: data disimpan di `localStorage` browser dan langsung memuat data contoh.

## Multi-pengguna

- **Login** dengan email & password (hash *scrypt*), sesi cookie `HttpOnly` + `SameSite=Lax` berlaku 30 hari, pembatasan percobaan login (10 kali gagal / 15 menit).
- **Peran**:
  - *Admin*: akses penuh, kelola pengguna, pengaturan perusahaan, impor/reset data, riwayat aktivitas.
  - *Standar*: membuat & mengubah transaksi, pelanggan, pemasok, produk, akun.
  - *Hanya lihat*: membaca data & laporan. Tombol ubah disembunyikan, dan server menolak penulisan.
- **Banyak perusahaan** dalam satu server; data tiap perusahaan terisolasi.
- **Sinkronisasi otomatis**: perubahan dari pengguna lain muncul dalam ±10 detik (dan saat tab kembali aktif).
- **Deteksi konflik**: bila dua orang mengubah data yang sama, penyimpanan kedua ditolak dengan pesan siapa yang mengubah, lalu data terbaru dimuat.
- **Penomoran aman**: bila dua orang membuat faktur dengan nomor sama bersamaan, server memberi nomor berikutnya yang kosong.
- **Integritas**: faktur/tagihan yang sudah punya pembayaran tidak bisa dihapus; akun sistem tidak bisa dihapus.
- **Riwayat aktivitas (audit log)**: siapa membuat/mengubah/menghapus apa dan kapan, termasuk login & perubahan pengguna.
- Admin dapat menonaktifkan pengguna (sesinya langsung dicabut) atau mereset password; selalu harus ada minimal satu admin aktif.

## Fitur

| Modul | Isi |
|---|---|
| **Dasbor** | Laba rugi, faktur & tagihan belum dibayar, saldo bank, grafik pendapatan vs beban 6 bulan, rincian beban, transaksi terbaru |
| **Penjualan** | Faktur (diskon, PPN, syarat pembayaran, cetak/PDF), Kuitansi penjualan, Terima pembayaran (parsial/multi-faktur), status otomatis (lunas, jatuh tempo, sebagian) |
| **Pelanggan / Pemasok** | Daftar, saldo terbuka & jatuh tempo, halaman detail dengan riwayat transaksi |
| **Produk & Layanan** | Persediaan (stok dilacak, HPP otomatis), non-persediaan, jasa; nilai stok & peringatan stok menipis |
| **Pengeluaran** | Pengeluaran langsung, Tagihan pemasok, Pembayaran tagihan, pembelian barang menambah stok |
| **Perbankan** | Kartu saldo tiap akun bank/kartu kredit, register dengan saldo berjalan & status rekonsiliasi (R/C), setoran, transfer |
| **Impor mutasi CSV** | Ekspor CSV dari bank mana pun (KlikBCA, Livin', BRImo, BNI, dll.): pemisah, baris header, kolom, format tanggal & angka ditebak otomatis dan bisa diubah; mendukung kolom Debet/Kredit terpisah, satu kolom bertanda, atau penanda DB/CR; mutasi duplikat otomatis dilewati |
| **Untuk ditinjau** | Tiap mutasi diberi saran: cocok dengan transaksi yang sudah ada (jumlah sama, ±10 hari), pelunasan faktur/tagihan terbuka, aturan bank, atau kategori dari riwayat. Terima satu per satu atau massal, abaikan, atau batalkan kembali |
| **Aturan bank** | "Jika keterangan mengandung … → kategori/penerima", per arah (masuk/keluar) dan per akun |
| **Rekonsiliasi** | Isi saldo & tanggal rekening koran, centang transaksi (yang sudah cocok dengan mutasi otomatis tercentang), selisih dihitung langsung; simpan untuk nanti, selesai dengan/ tanpa jurnal penyesuaian, laporan rekonsiliasi siap cetak, riwayat & batalkan rekonsiliasi terakhir, peringatan bila transaksi yang sudah direkonsiliasi diubah/dihapus |
| **Akuntansi** | Bagan akun (16 tipe akun), register per akun, Jurnal umum (wajib seimbang), ringkasan PPN per masa |
| **Laporan** | Laba Rugi (total & per bulan), Neraca, Arus Kas, Umur Piutang/Utang, Faktur terbuka, Tagihan belum dibayar, Saldo pelanggan, Penjualan per pelanggan/produk, Nilai persediaan, Beban per pemasok/kategori, Neraca Saldo, Buku Besar, Jurnal, Daftar Transaksi — semua bisa dicetak/PDF dan diekspor CSV |
| **Pengaturan** | Profil perusahaan, NPWP, tarif & nama pajak, syarat default, awal tahun buku, ekspor/impor cadangan JSON, pengguna & peran, riwayat aktivitas, profil & ganti password |

Lainnya: tombol **+ Baru** global, pencarian global (tekan `/`), `Ctrl+S` untuk menyimpan formulir, tampilan responsif untuk ponsel.

## Struktur kode

```
server/server.js      server HTTP: API REST + file statis
server/db.js          skema SQLite (companies, users, sessions, records, audit)
server/auth.js        hash password, sesi, pembatas login
test/api.test.js      tes API (node:test)
index.html            kerangka aplikasi
css/app.css           gaya
js/util.js            format uang/tanggal, periode, CSV
js/store.js           model data, perhitungan dokumen, buku besar (posting double-entry)
js/seed.js            bagan akun standar & generator data contoh
js/api.js             klien API, sinkronisasi, layar login, mode lokal/server
js/bank.js            parser CSV mutasi, pencocokan, aturan, status rekonsiliasi
js/ui.js              modal, toast, tabel, router hash
js/forms.js           formulir transaksi & master data, cetak faktur
js/pages/*.js         halaman (dasbor, penjualan, pengeluaran, akuntansi, laporan, pengaturan)
js/app.js             navigasi, menu +Baru, pencarian, event global
```

Setiap transaksi disimpan sebagai dokumen; buku besar dibentuk ulang dari dokumen-dokumen tersebut (`ledger()` di `store.js`), sehingga semua laporan selalu konsisten dan neraca selalu seimbang.

## API

Semua endpoint di bawah `/api`, JSON, memakai cookie sesi.

| Metode | Path | Akses |
|---|---|---|
| POST | `/auth/register`, `/auth/login`, `/auth/logout` | publik |
| GET | `/me` · POST `/me/password` | semua |
| GET | `/data` (muat penuh), `/sync?since=rev` (perubahan) | semua |
| PUT / DELETE | `/records/:koleksi/:id` (dengan `baseRev` untuk deteksi konflik) | admin, standar |
| POST | `/records/bulk` (banyak simpan/hapus dalam satu transaksi atomik) | admin, standar |
| PUT | `/company` · POST `/company/import` | admin |
| GET / POST / PATCH | `/users`, `/users/:id` · GET `/audit` | admin |

Data akuntansi disimpan per catatan (`records`: faktur, pembayaran, akun, pelanggan, dll. sebagai JSON) dengan nomor revisi per perusahaan. Perhitungan buku besar & laporan tetap dilakukan di browser dari catatan tersebut.
