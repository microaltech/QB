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
| `PUBLIC_URL` | — | Alamat publik aplikasi (mis. `https://buku.perusahaan.co.id`) untuk tautan di email dan alamat kembali/callback pembayaran online (Xendit/Midtrans harus dapat menjangkau `https://…/api/pay/callback/<penyedia>`); bila kosong diambil dari alamat yang dipakai pengguna |

Untuk produksi, jalankan di balik reverse proxy HTTPS (mis. Nginx/Caddy). Server membuat **cadangan otomatis harian** (14 terakhir disimpan) di dalam database; tetap salin `data/bukukas.db` ke tempat lain secara berkala.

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
- **Integritas**: faktur/tagihan yang sudah punya pembayaran atau nota kredit tidak bisa dihapus; akun sistem tidak bisa dihapus.
- **Tutup buku**: transaksi bertanggal sampai tanggal tutup buku dikunci di server; hanya admin yang bisa mengubahnya, dengan password tutup buku bila diatur.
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
| **Penawaran** | Estimasi harga dengan masa berlaku & status (menunggu, diterima, ditolak), diubah menjadi faktur dengan satu klik |
| **Nota kredit & uang muka** | Retur/potongan penjualan (stok kembali), diterapkan ke faktur; pembayaran lebih atau uang muka pelanggan tersimpan sebagai kredit; nota kredit pemasok untuk retur pembelian |
| **Pesanan pembelian** | PO ke pemasok (cetak/email), status terbuka/ditutup, diubah menjadi tagihan; laporan PO terbuka |
| **Transaksi berulang** | Templat faktur, kuitansi, tagihan, pengeluaran, setoran, transfer, jurnal: harian/mingguan/bulanan/tahunan, otomatis dibuat atau sebagai pengingat, tanggal berakhir / jumlah kali |
| **Anggaran** | Anggaran 12 bulan per akun pendapatan/beban, laporan Anggaran vs Realisasi |
| **Lampiran** | Foto struk, PDF faktur pemasok, dll. pada setiap transaksi (seret & lepas; maks. 10 MB di server) |
| **Proyek & lokasi** | Tandai transaksi per proyek dan/atau cabang; Laba Rugi per proyek dan per lokasi |
| **Pajak Indonesia** | PPN Keluaran vs Masukan per masa (kurang/lebih bayar), PPh 23 / 4(2) / 21 yang dipotong atas pembelian (utang PPh) maupun dipotong pelanggan (PPh dibayar di muka), rentang NSFP & nomor faktur pajak otomatis, ekspor CSV faktur pajak |
| **Multi mata uang** | Mata uang & kurs di pengaturan, faktur/tagihan dalam USD, SGD, dll.; posting dalam Rupiah dengan laba/rugi selisih kurs terealisasi |
| **Aset tetap** | Daftar aset, metode garis lurus atau saldo menurun ganda, jadwal penyusutan, jurnal penyusutan bulanan otomatis, pelepasan/penjualan aset dengan laba/rugi |
| **Tutup buku** | Kunci periode sampai tanggal tertentu, password opsional untuk perubahan oleh admin |
| **Email & tautan pembayaran** | Kirim faktur, penawaran, nota kredit, PO lewat SMTP sendiri; email berisi tombol ke halaman faktur online beserta cara pembayaran; pengingat jatuh tempo manual atau otomatis (hari ke-N setelah jatuh tempo); riwayat pengiriman |
| **Cadangan** | Cadangan otomatis harian & manual di server, unduh, pulihkan (dengan cadangan otomatis sebelum memulihkan/impor); ekspor/impor JSON |
| **Pesanan penjualan & surat jalan** | Sales order dari penawaran atau langsung, pengiriman sebagian dengan surat jalan (cetak tanpa harga, 3 kolom tanda tangan), progres dikirim/difakturkan per baris, faktur dari pesanan atau surat jalan tanpa mengurangi stok dua kali |
| **Persediaan multi-gudang** | Gudang, stok per gudang, transfer antar-gudang, stok opname dengan lembar hitung & jurnal selisih, titik pesan ulang → buat PO, kartu stok, laporan stok per gudang & stok menipis |
| **Paket / rakitan** | Produk paket berisi beberapa komponen; penjualan paket mengurangi stok komponen, ketersediaan paket dihitung otomatis |
| **Kasir (POS)** | Layar kasir dengan pencarian/scan SKU, keranjang, uang diterima & kembalian, struk 58 mm; tersimpan sebagai kuitansi penjualan |
| **Penggajian** | Data karyawan (PTKP, BPJS, rekening), proses gaji bulanan: BPJS Kesehatan, JHT, JKK, JKM, JP (tarif & batas upah dapat diubah), PPh 21 TER PP 58/2023 Januari–November dan perhitungan setahun Pasal 17 di Desember (termasuk saldo awal penghasilan sebelum memakai BukuKas), slip gaji cetak/email, jurnal otomatis, laporan rekap gaji & BPJS |
| **Klaim biaya karyawan** | Draf → diajukan → disetujui/ditolak (admin) → dibayar, lampiran struk, utang reimbursement |
| **Persetujuan tagihan** | Tagihan di atas batas nominal harus disetujui admin sebelum dibayar |
| **Waktu kerja & biaya ditagihkan ulang** | Catat jam kerja per pelanggan/proyek, tandai pengeluaran/tagihan sebagai dapat ditagihkan (dengan markup), lalu tambahkan ke faktur dengan satu klik |
| **Laporan rekening pelanggan** | Statement per periode dengan saldo berjalan & umur piutang; cetak, email satu per satu atau massal |
| **Tampilan dokumen** | Tata letak klasik/modern/ringkas, warna aksen, logo, tanda tangan/stempel, catatan kaki |
| **Coretax e-Faktur** | Ekspor XML impor Faktur Pajak Keluaran untuk Coretax DJP (DPP nilai lain 11/12 untuk PPN 12%) |
| **Koreksi fiskal & PPh Badan** | Aturan koreksi per akun, koreksi manual, kompensasi kerugian, Pasal 31E / tarif umum / PP 55 (0,5%), kredit pajak, PPh 29 & estimasi PPh 25 |
| **Proyeksi arus kas** | 30/60/90 hari dari piutang & utang jatuh tempo serta transaksi berulang, grafik saldo mingguan |
| **Laporan pembanding & Excel** | Laba Rugi dan Neraca dibandingkan periode sebelumnya / tahun lalu (selisih & %), ekspor .xlsx, laporan terjadwal dikirim via email (harian/mingguan/bulanan) |
| **Impor data** | Pelanggan, pemasok, produk, saldo awal akun, faktur & tagihan belum lunas dari .xlsx/.csv dengan pencocokan kolom otomatis dan templat |
| **Keamanan & jejak** | Verifikasi dua langkah (TOTP, aplikasi autentikator), riwayat perubahan per dokumen dengan perbandingan sebelum/sesudah |
| **Pembayaran online** | Tombol *Bayar sekarang* di tautan faktur lewat Xendit (Invoice) atau Midtrans (Snap) — QRIS, virtual account, e-wallet; callback terverifikasi otomatis mencatat pembayaran |
| **Integrasi** | API key (Bearer), webhook keluar bertanda tangan HMAC-SHA256, endpoint impor pesanan marketplace (idempoten per `externalId`, cocok SKU, potongan marketplace sebagai beban) |
| **Aplikasi (PWA)** | Dapat dipasang di ponsel/desktop, tombol *Foto struk* langsung dari kamera membuat pengeluaran dengan lampiran |
| **Pengaturan** | Profil perusahaan, NPWP, tarif & nama pajak, syarat default, awal tahun buku, mata uang, rentang NSFP, instruksi pembayaran, tutup buku, pengguna & peran, riwayat aktivitas, profil & ganti password |

Lainnya: tombol **+ Baru** global, pencarian global (tekan `/`), `Ctrl+S` untuk menyimpan formulir, tampilan responsif untuk ponsel.

## Struktur kode

```
server/server.js      server HTTP: API REST + file statis
server/db.js          skema SQLite (companies, users, sessions, records, audit)
server/auth.js        hash password, sesi, pembatas login
server/mail.js        klien SMTP tanpa dependensi (STARTTLS/SSL, AUTH, MIME UTF-8)
server/render.js      HTML email & halaman faktur publik
server/reportvm.js    menjalankan mesin laporan klien di server (laporan terjadwal)
test/*.test.js        tes API (node:test), termasuk server SMTP palsu
index.html            kerangka aplikasi
css/app.css           gaya
js/util.js            format uang/tanggal, periode, CSV
js/store.js           model data, perhitungan dokumen, buku besar (posting double-entry)
js/biz.js             gaji (BPJS, PPh 21), stok per gudang & paket, registri ekstensi formulir/laporan
js/seed.js            bagan akun standar & generator data contoh
js/api.js             klien API, sinkronisasi, layar login, mode lokal/server
js/bank.js            parser CSV mutasi, pencocokan, aturan, status rekonsiliasi
js/ui.js              modal, toast, tabel, router hash
js/engine.js          transaksi berulang, penyusutan aset, anggaran, kelas, NSFP, tutup buku
js/forms.js           formulir transaksi & master data, cetak dokumen
js/comms.js           kirim email, tautan pembayaran, pengingat
js/pages/*.js         halaman (dasbor, penjualan, pengeluaran, akuntansi, laporan, pengaturan,
                      payroll, inventory, orders [SO, surat jalan, POS, statement], tools [Coretax,
                      fiskal, proyeksi kas, impor, integrasi, 2FA, riwayat])
manifest.webmanifest, sw.js, icon.svg   PWA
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
| PUT | `/company/closing` (tanggal & password tutup buku) | admin |
| POST · GET | `/files` · `/files/:id` (lampiran) | admin, standar · semua |
| POST | `/share` → tautan publik `/p/:token` (tanpa login) | semua |
| GET / PUT · POST | `/email/settings` · `/email/test` | admin |
| POST · GET | `/email/send`, `/email/reminders` · `/email/log` | admin, standar |
| GET / POST · GET · POST · DELETE | `/backups` · `/backups/:id/download` · `/backups/:id/restore` · `/backups/:id` | admin |
| POST | `/me/2fa/setup`, `/me/2fa/enable`, `/me/2fa/disable` | semua |
| GET | `/history/:koleksi/:id` (riwayat perubahan dokumen) | semua |
| POST | `/email/html` (laporan rekening; slip gaji hanya admin) | admin, standar |
| GET / POST / DELETE | `/integrations/keys`, `/integrations/webhooks` (+ `/:id/test`), GET / PUT `/integrations/gateway` | admin |
| POST | `/integrations/sales` (pesanan marketplace; dapat dengan `Authorization: Bearer bk_…`) | admin, standar, API key |
| POST | `/p/:token/pay` (buat tagihan Xendit/Midtrans) · `/pay/callback/xendit`, `/pay/callback/midtrans` | publik (diverifikasi) |
| GET / POST / DELETE | `/reports/schedules` | admin |

Aturan yang ditegakkan server: penggajian & data karyawan hanya admin; persetujuan tagihan dan persetujuan/penolakan klaim hanya admin; klaim harus disetujui sebelum dibayar dan tidak dapat diubah setelah disetujui. API key tidak dapat mengakses pengguna, audit, cadangan, pengaturan perusahaan, atau pengaturan email.

Webhook dikirim sebagai `POST` JSON `{ event: "invoices.create", coll, id, data, at }` dengan header `X-BukuKas-Event` dan `X-BukuKas-Signature: sha256=<HMAC-SHA256(body, secret)>`.

Perubahan transaksi di periode tertutup mengirim header `X-Close-Override` (password tutup buku, URL-encoded); tanpa itu server menjawab `423`.

Data akuntansi disimpan per catatan (`records`: faktur, pembayaran, akun, pelanggan, dll. sebagai JSON) dengan nomor revisi per perusahaan. Perhitungan buku besar & laporan tetap dilakukan di browser dari catatan tersebut.
