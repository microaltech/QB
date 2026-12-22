# BukuKas — Aplikasi Akuntansi Online

Aplikasi pembukuan berbasis web bergaya *QuickBooks Online*: double-entry, Bahasa Indonesia, mata uang Rupiah, PPN, dengan **backend database dan login multi-pengguna**.

## Menjalankan (mode server, multi-pengguna)

Butuh **Node.js 22.5+**. Server memakai `node:http` dan SQLite bawaan Node (`node:sqlite`). Satu-satunya paket npm, `@anthropic-ai/sdk`, bersifat opsional dan hanya dipakai Asisten AI (`npm install` untuk memasangnya).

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
| `ANTHROPIC_API_KEY` | — | Kunci Claude API untuk Asisten AI (tanya-jawab keuangan & baca struk). Tanpa ini fitur AI nonaktif; kunci hanya dipakai server |
| `AI_MODEL` | `claude-opus-5-5` | Model Claude yang dipakai Asisten AI |
| `AI_PER_HOUR` | `120` | Batas permintaan AI per perusahaan per jam |
| `PUBLIC_URL` | — | Alamat publik aplikasi (mis. `https://buku.perusahaan.co.id`) untuk tautan di email dan alamat kembali/callback pembayaran online (Xendit/Midtrans harus dapat menjangkau `https://…/api/pay/callback/<penyedia>`); bila kosong diambil dari alamat yang dipakai pengguna |
| `TRUST_PROXY` | — | Set `1` bila di balik reverse proxy, agar IP klien dibaca dari `X-Forwarded-For` (dipakai pembatasan IP & daftar sesi). Jangan diaktifkan tanpa proxy |
| `GOOGLE_CLIENT_ID` · `GOOGLE_CLIENT_SECRET` | — | Aktifkan "Masuk dengan Google" (OAuth client tipe *Web application*, redirect URI `https://…/auth/google/callback`). Hanya akun yang emailnya sudah terdaftar di BukuKas yang bisa masuk. Client yang sama dipakai untuk **cadangan ke Google Drive**: tambahkan juga redirect URI `https://…/cloud/gdrive/callback` dan aktifkan Google Drive API (cakupan `drive.file`) |
| `INBOUND_EMAIL_DOMAIN` | — | Domain email masuk untuk kotak masuk dokumen (mis. `masuk.perusahaan.co.id`); layanan email masuk meneruskan email ke `POST /inbound/email/<token>` |
| `PUSH_SUBJECT` | `PUBLIC_URL` |  Kontak VAPID untuk Web Push (`mailto:` atau URL). Kunci VAPID dibuat otomatis dan disimpan di database |

Untuk produksi, jalankan di balik reverse proxy HTTPS (mis. Nginx/Caddy). Server membuat **cadangan otomatis harian** (14 terakhir disimpan) di dalam database; aktifkan juga **Cadangan cloud** (Pengaturan › Cadangan cloud) agar salinan terenkripsi tersimpan di luar server, atau salin `data/bukukas.db` ke tempat lain secara berkala.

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
| **Hak akses per modul** | Peran siap pakai (kasir, sales, pembelian, HR, staf akuntansi) atau kustom: tidak ada / lihat / ubah untuk tiap modul; ditegakkan di server dan menu |
| **Keamanan login** | 2FA dengan kode QR dan 10 kode cadangan sekali pakai |
| **Pajak karyawan** | e-Bupot PPh 21 (XML), rekap iuran BPJS, bukti potong 1721-A1 |
| **Barcode** | Label barcode/QR produk siap cetak, pindai dengan kamera di kasir dan stok opname |
| **Portal pelanggan** | Tautan pribadi per pelanggan: daftar faktur, bayar online, setujui penawaran; dapat dikirim lewat WhatsApp/email |
| **Harga & promo** | Daftar harga per pelanggan, harga bertingkat per kuantitas, promo diskon berjangka |
| **Komisi sales** | Sales per pelanggan/faktur, persentase komisi, laporan komisi, isi otomatis ke penggajian |
| **Uang muka (DP)** | Faktur DP dari pesanan penjualan dicatat ke Uang Muka Pelanggan dan dipotong otomatis di faktur pelunasan |
| **Penerimaan barang & 3-way match** | Penerimaan barang dari PO (akun Barang Diterima Belum Ditagih), tagihan dari penerimaan, laporan PO–penerimaan–tagihan |
| **Lot, seri & kedaluwarsa** | Pelacakan lot/seri per produk, saldo per lot (FEFO), laporan mendekati kedaluwarsa |
| **Produksi (BOM)** | Resep bahan per produk jadi + biaya overhead, perintah produksi mengurangi bahan dan menambah stok jadi |
| **Biaya pendaratan** | Ongkir, bea masuk, dll. dialokasikan ke penerimaan barang (nilai/kuantitas) dan menaikkan HPP |
| **Profitabilitas & rasio** | Laba per produk & per pelanggan, rasio likuiditas, profitabilitas, aktivitas, solvabilitas |
| **Kas kecil & kasbon** | Kas kecil sistem imprest (plafon, isi ulang), kasbon karyawan dengan potongan cicilan otomatis dari gaji |
| **Bank feed** | `POST /api/bank-feed/:akun` untuk agregator mutasi (API key), tanpa duplikat per `externalId` |
| **Multi-perusahaan** | Perusahaan induk mengundang anak perusahaan; laporan konsolidasi Laba Rugi & Neraca dengan eliminasi akun antar-perusahaan |
| **Antar-perusahaan otomatis** | Pelanggan/pemasok ditautkan ke perusahaan grup: faktur otomatis menjadi tagihan di perusahaan lawan, pembayarannya menjadi penerimaan di perusahaan asal; dieliminasi otomatis saat konsolidasi, dengan rekonsiliasi saldo antar-perusahaan |
| **Revaluasi kurs** | Piutang & utang valas terbuka dinilai ulang dengan kurs akhir periode; jurnal laba/rugi kurs belum terealisasi dibalik otomatis hari berikutnya; laporan Eksposur Valas |
| **Kalender pajak** | Tenggat setor & lapor PPh 21/23/4(2)/25, PPN, BPJS, SPT Tahunan, 1721-A1 (bergeser dari akhir pekan/libur), perkiraan jumlah dari buku besar, tandai selesai, ekspor .ics, pengingat email ke admin |
| **Migrasi data** | Panduan langkah demi langkah dari Accurate, Jurnal.id, dan QuickBooks Online: pemetaan kolom & tipe akun otomatis, format tanggal/angka per aplikasi, pemeriksaan saldo hasil migrasi |
| **Dasbor yang dapat diatur** | Pilih, urutkan, dan atur lebar kartu (per pengguna): laba rugi, faktur, tagihan, grafik, bank, beban, transaksi terbaru, anomali, tenggat pajak, pelanggan teratas, posisi kas, dan laporan kustom |
| **Laporan kustom** | Sumber data buku besar / baris penjualan / baris pembelian; baris per akun, tipe akun, pihak, jenis transaksi, produk, proyek, lokasi, atau waktu; kolom per bulan/kuartal/tahun; ukuran jumlah, kuantitas, hitungan, debit/kredit; filter akun, jenis, teks, nilai minimum. Tersimpan di katalog laporan, dapat diekspor, dijadwalkan, dan disematkan ke dasbor |
| **Deteksi anomali** | Kemungkinan tagihan/pengeluaran ganda, nomor dokumen ganda atau terlewat, nilai menyimpang dari riwayat pemasok, lonjakan beban per akun, pembayaran besar ke pemasok baru, penjualan di bawah HPP, tanggal di masa depan, saldo kas negatif; tandai wajar, laporan, dan "Jelaskan dengan AI" |
| **Saran kategori AI** | Tombol *Saran AI* di Perbankan › Untuk ditinjau: asisten AI menebak akun & pihak untuk mutasi yang belum punya saran, belajar dari mutasi yang sudah dikategorikan; hasil tetap ditinjau sebelum diterima |
| **Ringkasan bulanan pemilik** | Setiap awal bulan (tanggal dapat diatur) server mengirim ringkasan bulan lalu lewat email dan/atau WhatsApp: pendapatan, beban, laba vs bulan lalu, kas, piutang/utang, pelanggan & beban terbesar, tenggat pajak, anomali, plus paragraf analisis AI opsional |
| **Asisten AI** | Tanya-jawab tentang pembukuan dalam bahasa sehari-hari (Claude memakai alat baca-saja: laporan, saldo akun, transaksi, piutang/utang, stok) dan *Isi dari foto struk* yang membaca struk/nota menjadi draf pengeluaran; hormati hak akses pengguna |
| **WhatsApp** | Kirim faktur, penawaran, kuitansi, dan pengingat piutang lewat WhatsApp Business Cloud API (teks atau template), atau lewat wa.me bila belum diatur |
| **Offline penuh** | Mode server tetap bisa dibuka tanpa koneksi dari salinan data di perangkat; perubahan masuk antrean dan dikirim otomatis saat tersambung, konflik disimpan untuk ditinjau |
| **English & dokumen dwibahasa** | Antarmuka bahasa Inggris (tombol ID/EN di sidebar) dan dokumen Indonesia, English, atau dwibahasa (Pengaturan › Tampilan dokumen) |
| **PPh Final UMKM** | PP 55/2022: tarif 0,5% dari omzet bruto bulanan, batas omzet tidak kena pajak Rp 500 juta (orang pribadi), batas waktu pemakaian tarif, kertas kerja, jurnal, dan pencatatan setoran (NTPN) |
| **Amortisasi** | Biaya dibayar di muka & pendapatan diterima di muka diamortisasi otomatis per bulan dengan jadwal dan jurnal |
| **Checklist tutup buku** | Daftar periksa akhir bulan (rekonsiliasi, penyusutan, amortisasi, revaluasi, pajak, tinjauan anomali) dengan status otomatis dan kunci periode |
| **Nota retur & faktur masukan** | Nota retur/pembatalan penjualan & pembelian, impor faktur pajak masukan dari Coretax dan pencocokan dengan tagihan |
| **Multi-satuan** | Satuan dasar + satuan beli/jual dengan faktor konversi (mis. dus = 24 pcs) di semua dokumen dan stok |
| **MRP** | Kebutuhan bahan dari pesanan & rencana produksi berdasarkan BOM, stok, dan pesanan terbuka; buat permintaan pembelian dari kekurangan |
| **Permintaan pembelian & RFQ** | Permintaan pembelian → persetujuan → permintaan penawaran ke beberapa pemasok → bandingkan → PO |
| **Hitung stok dengan pemindai** | Stok opname memakai kamera ponsel atau pemindai barcode |
| **Shift kasir POS** | Buka/tutup shift dengan modal awal, setoran & penarikan kas, rekap per metode bayar, selisih kas |
| **Poin, voucher & kartu hadiah** | Poin loyalitas per pelanggan, voucher diskon dengan syarat, kartu hadiah dengan saldo (kewajiban) |
| **Cicilan & denda** | Jadwal cicilan per faktur dan denda keterlambatan otomatis (sejak tanggal aktivasi, tanpa menagih ulang periode yang sudah didenda) |
| **Anggaran proyek & % selesai** | Anggaran biaya per proyek, nilai kontrak, pengakuan pendapatan metode persentase penyelesaian dengan jurnal |
| **Portal akuntan** | Admin membuat kode undangan sekali pakai (berlaku 7 hari); akuntan memakai akunnya sendiri untuk membuka buku semua klien dari satu login, dengan ringkasan per klien (kas, piutang lewat tempo, tagihan jatuh tempo, mutasi belum ditinjau, tenggat pajak, status tutup buku). Perubahan tercatat atas nama akuntan dan akses dapat dicabut |
| **Keamanan & perangkat** | Masuk dengan Google (OIDC, tetap meminta 2FA bila aktif), daftar perangkat yang sedang masuk & keluarkan dari jarak jauh, pembatasan alamat IP/CIDR per perusahaan (dengan pengaman agar admin tidak mengunci dirinya sendiri) |
| **Notifikasi push** | Web Push ke ponsel/desktop untuk persetujuan yang menunggu, pembayaran pelanggan, dan dokumen baru di kotak masuk; dipilih per topik per perangkat |
| **Kotak masuk dokumen** | Alamat email khusus per perusahaan; lampiran email (PDF, gambar, CSV, Excel) masuk ke daftar untuk dijadikan tagihan/pengeluaran (terlampir otomatis) atau dibaca AI |
| **Feed data** | URL baca-saja CSV/JSON (transaksi, buku besar, baris penjualan/pembelian, neraca saldo, master data, laporan) untuk Excel Power Query, Google Sheets `IMPORTDATA`, dan Power BI; tanpa data gaji |
| **Simulasi arus kas** | "Bagaimana jika": pelanggan bayar lebih lambat, % piutang tertagih, tunda bayar pemasok, perubahan penjualan/biaya, item sekali/bulanan (pinjaman, rekrutmen); grafik dasar vs skenario, saldo terendah, minggu di bawah kas minimum, skenario tersimpan |
| **Pipeline penjualan (CRM)** | Peluang per tahap dengan nilai, peluang menang, pemilik, dan tindak lanjut; perkiraan tertimbang & rasio menang; ubah menjadi penawaran/faktur |
| **Tanda tangan elektronik** | Tautan tanda tangan untuk penawaran, pesanan, dan kontrak dari ponsel; sertifikat berisi waktu, IP, perangkat, gambar tanda tangan, dan sidik jari SHA-256 dokumen |
| **Impor pesanan marketplace** | File ekspor Shopee, Tokopedia, TikTok Shop, Lazada → kuitansi penjualan ke akun saldo marketplace, stok berkurang, biaya admin dijurnal; pesanan batal dilewati dan tidak diimpor ganda |
| **Perintah kerja servis** | Penerimaan unit servis, keluhan, teknisi, suku cadang & jam kerja, lalu ditagihkan menjadi faktur |
| **Pinjaman bank & leasing** | Jadwal angsuran anuitas/flat/pokok tetap/bunga saja, jurnal pencairan & angsuran otomatis, reklasifikasi bagian lancar yang dibalik otomatis |
| **Sewa PSAK 73** | Aset hak guna & liabilitas sewa sebesar nilai kini, penyusutan dan bunga bulanan otomatis |
| **Deposito & giro mundur** | Penempatan deposito, bunga bersih PPh final, ARO; giro masuk/keluar sebagai pelunasan, cair, atau ditolak (faktur/tagihan terbuka kembali) |
| **Alokasi biaya** | Biaya bersama dibagi ke proyek/lokasi dengan persentase tetap atau proporsional pendapatan/biaya langsung |
| **SPT Masa PPN & SPT 1771 (draf)** | Ringkasan PPN per masa dengan kompensasi lebih bayar, lampiran A2/B2, ekspor CSV; draf SPT Tahunan PPh Badan dari pembukuan & koreksi fiskal, daftar pemegang saham, lampiran penyusutan |
| **e-Meterai** | Menandai dokumen yang terutang bea meterai (> Rp 5 juta), mencatat nomor seri e-Meterai yang dibubuhkan di portal distributor beserta jurnal biayanya, dan menampilkannya pada cetakan |
| **SAK EMKM, ISAK 35 & zakat** | Laporan posisi keuangan, laba rugi, dan CaLK SAK EMKM; laporan yayasan ISAK 35 (aset neto dengan/tanpa pembatasan); kalkulator zakat perusahaan metode aset lancar neto dan pencatatan pembayarannya |
| **Paket audit** | Daftar dokumen PBC dengan PIC & tenggat, kertas kerja saldo (lead schedule) dengan uji kecocokan dan paraf disiapkan/direviu, sampling acak/MUS/nilai terbesar yang dapat diulang (seed), ekspor Excel |
| **Aturan otomatisasi** | Jika–maka saat data disimpan atau harian: kondisi pada kolom/total/sisa/hari lewat tempo → notifikasi, email, tandai dokumen, ubah kolom, atau webhook HTTPS; uji aturan dan log |
| **Kepatuhan UU PDP** | Permintaan subjek data (akses, koreksi, hapus, cabut persetujuan) dengan tenggat, catatan persetujuan, anonimisasi + pembersihan riwayat di server, ekspor data subjek, retensi, catatan insiden, dan catatan pemrosesan (ROPA) |
| **Cadangan cloud terenkripsi** | Cadangan harian/mingguan ke Google Drive atau S3-kompatibel (AWS S3, Cloudflare R2, Wasabi, MinIO, dll.), dienkripsi AES-256-GCM dengan frasa sandi (scrypt) sebelum dikirim, retensi N salinan, periksa & pulihkan (cuplikan otomatis dibuat sebelum pemulihan) |
| **Sewa aset** | Aset tetap ditandai sebagai unit sewa dengan tarif harian/mingguan/bulanan; jadwal pemesanan tanpa bentrok (kalender), serah terima dengan uang jaminan (liabilitas), pengembalian dengan denda keterlambatan & biaya kerusakan menjadi faktur, jaminan dipotong atau dikembalikan, utilisasi & imbal per unit |
| **Rolling forecast** | Proyeksi laba rugi 12 bulan yang selalu bergulir dari aktual: metode per akun (rata-rata 3/6 bulan, tren linear, bulan sama tahun lalu, nol), pertumbuhan %, ubah sel manual, simpan versi dan bandingkan dengan aktual (MAPE), ekspor Excel |
| **Usaha khusus: koperasi simpan pinjam** | Anggota, simpanan pokok/wajib/sukarela, pinjaman anggota dengan jadwal angsuran & jasa, pembagian SHU per anggota sesuai persentase AD/ART; akun khusus dibuat saat modul diaktifkan |
| **Tagihan properti** | Kos, apartemen, ruko, kantor: unit, penyewa, tagihan bulanan otomatis (sewa + service charge + listrik & air dari catatan meteran), deposit, okupansi |
| **Donatur & kampanye** | Untuk yayasan: donatur, kampanye penggalangan dana dengan target, donasi terikat/tidak terikat (terhubung ke ISAK 35), tanda terima donasi dengan terbilang, retensi donatur |
| **Biaya standar & pusat kerja** | Pusat kerja (kapasitas jam, mesin, efisiensi, tarif tenaga kerja & overhead), routing per produk, harga pokok standar (bahan + tenaga kerja + overhead), perintah produksi dengan penjadwalan kapasitas terbatas & beban mingguan, analisis selisih harga/kuantitas/tarif/efisiensi/overhead |
| **Analisis persediaan** | ABC (Pareto nilai pemakaian), umur stok FIFO, barang lambat/mati/berlebih, lead time terukur dari PO → penerimaan, titik pesan ulang & stok pengaman per tingkat layanan, buat PO per pemasok sekaligus, ekspor Excel |
| **RMA & garansi** | Lacak nomor seri ke penjualan & pembelian, cek masa garansi, retur/servis/tukar unit dengan biaya ke cadangan garansi (PSAK 57) atau beban, klaim ke pemasok, statistik klaim & pembentukan cadangan |
| **Pesangon (PP 35/2021)** | Uang pesangon, UPMK, UPH dengan pengali per alasan PHK, PPh 21 final pesangon bertingkat, jurnal memakai liabilitas imbalan kerja lebih dulu, karyawan dinonaktifkan, estimasi liabilitas seluruh karyawan |
| **Rekonsiliasi PPh 21 tahunan** | Per karyawan: PPh 21 setahun Pasal 17 vs yang dipotong (TER), status masa terakhir/berhenti, proyeksi tahun berjalan, jurnal koreksi (ditanggung perusahaan/dipotong/dikembalikan), ekualisasi utang PPh 21 vs penggajian |
| **Perawatan & verifikasi aset** | Jadwal perawatan berbasis waktu atau meteran (km/jam), catat perawatan + jurnal biaya, label QR aset, verifikasi fisik per lokasi dengan pemindai kamera (ditemukan, pindah lokasi, hilang, kondisi) |
| **Pengiriman (ongkir & resi)** | Cek ongkir beberapa kurir dan lacak resi lewat Biteship atau RajaOngkir (Komerce), atau mode uji tanpa layanan luar; kurir & resi di surat jalan, status kiriman diperbarui otomatis tiap jam |
| **Mutasi bank SNAP BI** | Koneksi API bank berstandar SNAP Bank Indonesia: token B2B (SHA256withRSA), tanda tangan HMAC-SHA512, riwayat transaksi ke antrean pencocokan bank tanpa duplikat, cek saldo, tarik otomatis tiap 6 jam |
| **Developer API** | Spesifikasi OpenAPI 3 (`/api/openapi.json`) dihasilkan dari rute server, halaman developer dengan contoh cURL/JavaScript/Python/PHP dan verifikasi webhook |
| **SSO & SCIM** | Masuk dengan akun kantor lewat OpenID Connect (PKCE, verifikasi JWKS) atau SAML 2.0 (tanda tangan XML-DSig exc-c14n, anti signature-wrapping), pemetaan domain email, akun dibuat otomatis (JIT), opsi wajib SSO untuk non-admin, provisioning SCIM 2.0 |
| **Persiapan pemeriksaan pajak** | Ekualisasi omzet vs SPT Masa PPN, PPh potput (termasuk potensi belum dipotong) dan PPh 21, uji arus uang, ekuitas fiskal, sinyal risiko koreksi dengan skor kesiapan, kertas kerja Excel |
| **Laporan keberlanjutan (POJK 51)** | Emisi Scope 1 (BBM, LPG) & Scope 2 (listrik) dari belanja di buku besar dengan asumsi harga & faktor emisi yang dapat diubah, intensitas emisi, kinerja ekonomi, indikator ketenagakerjaan |
| **Skor risiko kredit** | Skor 0–100 & nilai A–E per pelanggan dari rata-rata keterlambatan, tunggakan, lama berlangganan, tren, dan retur; rincian skor; batas kredit yang disarankan dan diterapkan sekaligus |
| **Gabung data ganda** | Deteksi pelanggan/pemasok/produk ganda (NPWP, email, telepon, SKU/barcode, nama mirip) lalu gabungkan: semua transaksi dipindah ke data utama, kolom kosong dilengkapi |
| **Pajak tangguhan (PSAK 46)** | Beda temporer penyusutan komersial vs fiskal per kelompok harta PMK 72/2023, provisi yang belum dapat dibiayakan, aset pajak atas rugi fiskal, jurnal penyesuaian aset/liabilitas pajak tangguhan & beban pajak kini, rekonsiliasi tarif efektif |
| **PBJT (pajak daerah)** | Pajak barang & jasa tertentu (restoran, hotel, parkir, hiburan) per wilayah/NPWPD: pilihan PBJT di faktur & kasir, rekap per masa, setoran & SPTPD, masuk kalender pajak; tidak tercampur dengan PPN |
| **Transaksi afiliasi** | Tandai pihak berelasi (hubungan, negara, yurisdiksi bertarif rendah), ringkasan transaksi per pihak & jenis, uji ambang dokumentasi TP (PMK 172/2023), perbandingan harga CUP afiliasi vs independen, ekspor xlsx |
| **Ekspor-impor** | PIB: CIF × kurs KMK, bea masuk, PPN & PPh 22 impor (pembulatan ribuan), PPN impor jadi PPN masukan, bea masuk dialokasikan ke HPP lewat landed cost. PEB: FOB, pemantauan DHE & penempatan DHE SDA. Kurs pajak mingguan (KMK) |
| **Bank garansi & L/C** | Daftar jaminan penawaran/pelaksanaan/uang muka/pemeliharaan & L/C impor: margin tunai & provisi dijurnal, pemakaian L/C dari tagihan pemasok, pengingat jatuh tempo, pengembalian atau klaim |
| **Pemisahan tugas (SoD)** | Matriks hak akses per pengguna dengan aturan konflik (pembelian+bank, penjualan+bank, gaji+bank, dll.) dan konflik nyata dari riwayat server: bayar tagihan sendiri, pemasok baru dibayar sendiri, menyetujui dokumen sendiri, karyawan fiktif |
| **Kinerja pemasok** | Skor A–E dari ketepatan kirim terhadap PO, kelengkapan, mutu (retur & klaim), dan kepatuhan harga tagihan vs PO, plus lead time |
| **Perjanjian kerangka** | Kontrak payung pembelian/penjualan: nilai maksimum, harga sepakat & kuota per produk, pemakaian dari dokumen yang ditautkan, peringatan saat nilai terlampaui/harga berbeda, pengingat & perpanjangan |
| **Polis asuransi** | Polis per jenis, objek & aset yang diasuransikan, kecukupan nilai pertanggungan vs harga perolehan (underinsured), premi dibayar di muka + amortisasi otomatis, klaim & penggantian |
| **Restoran & kafe** | Denah meja, pesanan per meja dengan catatan dapur, layar dapur (KDS) dengan penanda terlambat, pindah meja, pisah tagihan per menu atau bagi rata, service charge + PBJT/PPN, riwayat pesanan |
| **Sekolah & kursus** | Siswa per kelas dengan wali sebagai pelanggan, jenis biaya bulanan/tahunan/sekali, beasiswa persen/nominal, tagihan bulanan otomatis (bebas PPN), tunggakan per kelas, naik kelas & kelulusan |
| **Waralaba (franchisor)** | Outlet terwaralaba, laporan penjualan bulanan, tagihan royalti (dengan royalti minimum) & dana pemasaran otomatis, outlet yang belum melapor, peringkat & pertumbuhan outlet |
| **Cadangan kerugian kredit (PSAK 71)** | Matriks provisi per umur piutang dengan penyesuaian ke depan, penilaian individual, jurnal penyesuaian cadangan, penghapusan piutang |
| **Penurunan nilai aset (PSAK 48)** | Indikasi penurunan nilai, uji nilai wajar − biaya pelepasan vs nilai pakai (DCF), rugi & pemulihan, penyusutan dihitung ulang |
| **Kontrak multi-elemen (PSAK 72)** | Alokasi harga ke kewajiban pelaksanaan berdasarkan harga jual berdiri sendiri, pengakuan sekaligus/sepanjang waktu, aset & liabilitas kontrak |
| **Generator CALK** | Draf catatan atas laporan keuangan dari data buku (kebijakan, rincian akun, aset tetap, umur piutang, pinjaman, pihak berelasi), unduh .doc |
| **Ekuitas & pemegang saham** | Daftar pemegang saham, setoran modal dengan agio, pengalihan saham, laporan perubahan ekuitas |
| **Dividen** | Alokasi per kepemilikan, PPh final 10% OP (atau 0% bila diinvestasikan kembali), badan dalam negeri dikecualikan, PPh 26 dengan tarif P3B; pembayaran & daftar bukti potong |
| **Thin capitalization** | DER rata-rata bulanan (PMK 169/2015), biaya bunga yang tidak dapat dikurangkan ke koreksi fiskal |
| **Portofolio investasi** | Saham, obligasi, reksa dana: biaya rata-rata, harga pasar, nilai wajar FVPL/FVOCI, reklasifikasi OCI saat jual, dividen & kupon |
| **PPh 26 & P3B** | Data SKD/DGT lawan transaksi luar negeri, tarif P3B otomatis di tagihan, peringatan SKD kedaluwarsa, draf e-Bupot 26 |
| **Natura (PMK 66/2023)** | Batas pengecualian per jenis, bagian kena pajak masuk bruto PPh 21 di proses gaji, natura bukan pegawai ke koreksi fiskal |
| **PPN KMS** | Kegiatan membangun sendiri ≥200 m²: PPN per bulan dari biaya proyek, jurnal kapitalisasi, tenggat di kalender pajak |
| **PBB & pajak kendaraan** | Objek PBB/PKB/STNK, jatuh tempo tahunan, pembayaran & jurnal beban, impor kendaraan dari aset tetap, tampil di kalender pajak |
| **Rekrutmen** | Lowongan, pipeline pelamar per tahap, rekrut menjadi karyawan dengan checklist onboarding, corong seleksi & sumber pelamar |
| **KPI & bonus** | Indikator berbobot (naik/turun), skor dibatasi, peringkat A–E, simulasi bonus dari anggaran, bonus terisi otomatis di proses gaji |
| **Hotel & penginapan** | Kamar & status kebersihan, reservasi tanpa bentrok, kalender 14 hari, night audit, folio, check-out ke faktur PBJT, okupansi/ADR/RevPAR |
| **Klinik & apotek** | Pasien & kunjungan (diagnosis ICD-10), resep dengan stok per lot FEFO, peringatan alergi, tagihan jasa medis bebas PPN, obat hampir kedaluwarsa |
| **Pertanian & peternakan (PSAK 69)** | Siklus tanam/ternak, biaya dikapitalisasi ke aset biologis, mutasi populasi, nilai wajar − biaya menjual, panen ke persediaan, biaya per unit |
| **Kontraktor** | RAB (nilai kontrak) & RAP (anggaran biaya) per item, opname progres, tagihan uang muka/termin dengan potongan uang muka & retensi, pelepasan retensi, PPh 4(2) final PP 9/2022 per kualifikasi, realisasi biaya vs RAP |
| **Developer properti** | Unit/kavling per blok, pemesanan dengan jadwal tanda jadi–uang muka–KPR/angsuran, uang muka penjualan, akad & serah terima (pendapatan & HPP), PPh final pengalihan 2,5%/1% per bulan, simulasi BPHTB |
| **Armada** | Kendaraan & pengemudi, perjalanan dengan uang jalan & pertanggungjawaban (BBM, tol, lainnya), servis & BBM, biaya per km/perjalanan, pengingat KIR, STNK, pajak, asuransi & servis berkala |
| **Sales kanvas** | Muat stok ke gudang mobil, penjualan tunai/kredit & tagih piutang di jalan, tutup rute: hitung sisa stok, retur ke gudang, selisih stok & kas, setoran harian |
| **Rak & picking** | Lokasi rak/bin per gudang dengan urutan jalur, penempatan barang, daftar ambil gabungan beberapa pesanan diurutkan menurut jalur, cetak & tandai diambil |
| **Konsolidasi lanjutan** | Goodwill / pembelian dengan diskon, kepentingan nonpengendali (proporsional), eliminasi laba belum terealisasi dalam persediaan (ke bawah & ke atas), penurunan nilai goodwill, jurnal eliminasi |
| **Forward & swap valas** | Kontrak beli/jual, kaki dekat swap, nilai wajar & jurnal mark-to-market, lindung nilai arus kas via OCI dengan reklasifikasi, penyelesaian neto |
| **Restitusi PPN** | Masa lebih bayar dari SPT Masa PPN, jalur normal/pengembalian pendahuluan, batas waktu DJP, kelengkapan dokumen, SKP (koreksi dibebankan) & pencairan |
| **Draf SPT OP (1770/1770 S/SS)** | Penghasilan usaha via norma (NPPN), pembukuan, atau PP 55 final; gaji (1721-A1), zakat, PTKP, tarif Pasal 17, kredit pajak, PPh 29 & PPh 25 berikutnya, harta & utang, ekspor Excel |
| **Helpdesk** | Tiket per saluran & kategori, SLA tanggapan/penyelesaian per prioritas, jeda menunggu pelanggan, eskalasi 2 tingkat, tautan faktur/perintah kerja, buat perintah kerja dari tiket, statistik |
| **Kontrol kualitas** | Barang wajib QC, inspeksi penerimaan & produksi dengan kode cacat, terima sebagian, karantina di gudang QC, retur ke pemasok (kredit pemasok) atau pemusnahan, tingkat cacat/PPM per pemasok |
| **Arsip dokumen** | Indeks semua lampiran transaksi + dokumen legal/perizinan, pencarian & filter, masa simpan 10 tahun (UU KUP), dokumen permanen, transaksi tanpa bukti, izin yang akan berakhir |
| **Travel, umrah & haji** | Paket dengan kuota, harga per tipe kamar & anggaran biaya, jamaah & dokumen/paspor, cicilan s.d. H-30, uang muka peserta, pengakuan pendapatan saat pulang, manifest Excel, PPN besaran tertentu paket wisata |
| **PSAK 24 imbalan kerja** | Kewajiban imbalan pasti metode *projected unit credit* (pensiun UU Cipta Kerja), asumsi diskonto/kenaikan gaji/turnover, penilaian pertama ke saldo laba, berikutnya biaya jasa kini & bunga ke laba rugi, pengukuran kembali ke OCI |
| **Revaluasi aset (PSAK 16)** | Nilai wajar penilai (KJPP), surplus revaluasi ke OCI atau pemulihan rugi ke laba rugi, penyusutan dari nilai revaluasian, transfer surplus ke saldo laba, pelepasan |
| **Aset takberwujud & kapitalisasi bunga** | Proyek pengembangan (PSAK 19) dari biaya bertanda proyek, kapitalisasi biaya pinjaman spesifik & umum (PSAK 26) dengan batas, penyelesaian menjadi aset takberwujud/aset tetap |
| **Laporan SAK** | Laporan segmen (uji 10% & 75%, per lokasi/proyek), laba per saham dasar dengan rata-rata tertimbang saham, arus kas metode langsung |
| **Proyek pemerintah & WAPU** | Kontrak LPSE/e-katalog/pengadaan langsung, tagihan termin, pencairan SP2D dengan PPN dipungut & PPh 22/23/4(2) dipotong bendahara, faktur kode 02/03 di Coretax, PPN dipungut dikurangkan di SPT Masa PPN |
| **PPh Pasal 15** | Pelayaran dalam negeri 1,2%, pelayaran/penerbangan luar negeri 2,64%, penerbangan dalam negeri 1,8% dari peredaran bruto, kredit potongan pencarter, jurnal per masa |
| **Insentif pajak** | Super deduction vokasi (s.d. 200%) & litbang (s.d. 300%), tax allowance 5%/tahun × 6 tahun, langsung menjadi koreksi fiskal negatif SPT 1771 |
| **LKPM** | Realisasi investasi triwulan per kategori (tanah, bangunan, mesin, lain-lain, modal kerja) vs rencana, sumber pembiayaan, TKI/TKA, penjualan & ekspor, batas lapor |
| **Anjak piutang & SCF** | Factoring tanpa regres (piutang dihentikan, retensi) & dengan regres (utang berjaminan), biaya efektif tahunan, SCF pemasok; SCF pembeli: bank melunasi tagihan, utang SCF dilunasi saat jatuh tempo |
| **Cash pooling** | Zero/target balancing rekening anggota ke rekening induk, saldo afiliasi grup sebagai pinjaman antar-perusahaan, bunga dari saldo harian rata-rata |
| **Ruang data investor** | Tautan rahasia `/dr/…` dengan persetujuan kerahasiaan (NDA), laporan dihitung langsung dari buku besar untuk periode terpilih, dokumen dari arsip, watermark, log akses per IP, masa berlaku & pencabutan |
| **Konveksi & garmen** | Pesanan matriks warna × ukuran (tambahan harga ukuran besar), mode FOB/CMT/maklon, kebutuhan bahan, estimasi HPP per potong, tahapan potong–jahit–finishing–QC–packing, HPP aktual |
| **Laundry, salon & spa** | Katalog layanan, booking per terapis/kapster, papan status cucian kiloan, paket member per sesi (pendapatan diterima di muka), komisi terapis bulanan |
| **SPBU** | Tangki & nozzle, laporan shift dari totalisator, setoran tunai & non-tunai, selisih operator, penerimaan BBM, dipping vs stok buku dengan toleransi susut, HPP rata-rata, jurnal otomatis |
| **Percetakan** | Kalkulator offset (up per lembar, inschiet, plano, plat, ongkos cetak per 1.000, finishing) & banner per m², penawaran → produksi, DP & pelunasan, HPP aktual vs estimasi |
| **Tukar faktur** | Jadwal tukar faktur per pelanggan (hari tertentu), tanda terima faktur tercetak, jatuh tempo dihitung ulang dari tanggal diterima pelanggan, tanda terima ditolak |
| **Kolektor lapangan** | Daftar tagih per kolektor dari faktur jatuh tempo, cetak, hasil kunjungan (tunai/transfer/giro, janji bayar), selisih setoran ke piutang kolektor, komisi penagihan, kinerja kolektor |
| **Rebate volume** | Program rebate pelanggan & pemasok bertingkat (retroaktif) per kuantitas/nilai, cadangan bulanan (imbalan variabel PSAK 72), penyelesaian dengan nota kredit atau kredit pemasok |
| **Klaim principal** | Klaim program principal (% nilai, Rp per unit, nilai tetap) dari penjualan produk program, piutang klaim, pencairan transfer atau potong tagihan, sisa ditolak dibebankan, umur klaim |
| **Kawasan berikat & KITE** | IT Inventory: dokumen BC 2.3/4.0/2.5/2.6.1/2.6.2/2.7/3.0/2.0 KITE, laporan pemasukan & pengeluaran, mutasi per kategori dengan selisih dokumen, realisasi KITE konversi BOM & batas waktu, CSV |
| **Freight forwarder** | Job per pengiriman (B/L, AWB, kontainer), biaya jasa vs dana talangan, PPN besaran tertentu 1,1% atas jasa, talangan tanpa PPN & bukan pendapatan, margin per job |
| **Toko emas** | Stok per keping (kadar, berat), harga dari harga emas harian, PPN 1,1% atau normal, HPP per keping, buyback pelanggan, barang masuk pemasok, laba kotor per gram |
| **Penyedia tenaga kerja** | Kontrak & penempatan karyawan, tagihan bulanan dari penggajian (gaji + BPJS perusahaan) ditambah management fee, PPN & PPh 23 hanya atas fee, laba per kontrak |
| **Event & katering** | Penawaran per acara dengan anggaran biaya, DP & pelunasan per pax aktual, PBJT 10% katering / PPN jasa EO, biaya vendor bertanda proyek, anggaran vs realisasi |
| **Belanja modal** | Usulan capex dengan arus kas setelah pajak (penghematan pajak penyusutan, nilai sisa, pertumbuhan atau isian manual), NPV, IRR, payback biasa & terdiskonto, PI; persetujuan dua penyetuju di atas batas, proyek otomatis & realisasi vs anggaran |
| **Titik impas** | Klasifikasi biaya variabel/tetap, margin kontribusi & rasio, titik impas penjualan, margin keamanan, leverage operasi, per lokasi & per produk, simulasi harga/volume/biaya |
| **Kas opname** | Berita acara hitung fisik per pecahan uang kertas/logam plus bon sementara, dibandingkan saldo buku; selisih dijurnal ke akun Selisih Kas, cetak berita acara bertanda tangan |
| **Perencanaan pajak** | Proyeksi PPh badan tahun berjalan dari laba s.d. hari ini (disetahunkan), koreksi fiskal & fasilitas Pasal 31E, kredit PPh 22/23/25, kekurangan bayar & saran angsuran PPh 25; simulasi biaya, penyusutan, donasi, dan pendapatan tambahan |
| **Saluran pelaporan (whistleblowing)** | Formulir publik anonim di `/wb/:token` dengan nomor tiket & PIN untuk memantau status dan berbalas pesan, kategori & status investigasi, penanganan oleh petugas terpilih, catatan internal dan log akses; IP pelapor tidak disimpan |
| **Jadwal shift & roster** | Kode shift (pagi/siang/malam/libur), isi pola bergulir per bulan, tukar shift dengan alasan, pembandingan jadwal vs absensi (terlambat di luar toleransi, pulang cepat, lembur per 30 menit, shift malam lintas tengah malam), isi jam lembur ke absensi |
| **Kontrak PKWT** | Kontrak waktu tertentu, perpanjangan & batas 5 tahun, kompensasi PP 35/2021 (masa kerja/12 × upah) saat berakhir, pengakhiran dini (ganti rugi sisa kontrak), pengangkatan menjadi PKWTT; kompensasi ikut slip gaji |
| **DPLK & bonus** | Iuran DPLK pemberi kerja & karyawan di penggajian (PPh 21 & slip), setoran ke DPLK; cadangan bonus kinerja tahunan dibentuk bulanan dan dipakai saat bonus dibayar |
| **Lembaga amil zakat** | PSAK 109: dana zakat, infak/sedekah, amil, dan nonhalal terpisah; bukti setor zakat (PP 60/2010), penyaluran per asnaf & program, hak amil maks. 1/8 zakat, laporan perubahan dana, rasio penyaluran (ACR) |
| **BUMDes** | Unit usaha per kelas lokasi dengan laba rugi masing-masing, penyertaan modal desa & masyarakat, pembagian hasil usaha (PADes, cadangan, insentif, sosial) sesuai persentase AD/ART, setor PADes, cetak LPJ |
| **Emisi karbon** | Lingkup 1 & 2 dari liter BBM armada, catatan aktivitas (kWh, liter, kg LPG), atau estimasi dari belanja akun yang dipetakan; faktor emisi & harga satuan dapat diubah, intensitas per Rp1 miliar pendapatan, tren & CSV |
| **Kanal & reseller** | Margin kotor per kanal (langsung, reseller, dropship, marketplace, online), tingkat reseller dari omzet 3 bulan yang terhubung ke daftar harga, saran naik/turun tingkat, pesanan dropship dengan label kirim atas nama reseller |
| **Tender pemasok** | Penawaran tertutup sampai amplop dibuka admin (dengan saksi & log), kriteria berbobot (harga otomatis, mutu & layanan dinilai panitia), gugur dengan alasan, berita acara, pemenang langsung menjadi PO |
| **HET** | Harga eceran tertinggi per produk; faktur/nota/pesanan di atas HET diberi peringatan atau ditolak, dibandingkan per satuan dasar setelah diskon termasuk PPN; laporan kepatuhan & CSV pelanggaran |
| **Perjalanan dinas (SPPD)** | Tarif uang harian & penginapan per golongan dan kelas kota, anggaran otomatis, persetujuan, uang muka, pertanggungjawaban dengan selisih kurang/lebih ke kas, cetak SPPD, peringatan bentrok tanggal & uang muka lewat 7 hari |
| **Pelatihan & ikatan dinas** | Biaya per peserta, sertifikat & masa berlaku (pengingat ≤ 60 hari), ikatan dinas; karyawan keluar sebelum masa ikatan → pengembalian proporsional dicatat sebagai piutang karyawan |
| **Opsi saham karyawan (ESOP)** | PSAK 53: nilai wajar Black-Scholes, beban diakui selama vesting dengan estimasi hangus, jurnal ke cadangan pembayaran berbasis saham, hangus & eksekusi (modal + agio) |
| **APU-PPT & KYC** | Profil pelanggan, pemilik manfaat, skor risiko (PEP, pekerjaan, negara, padat tunai), tinjauan berkala per tingkat risiko, skrining daftar terduga (toleran variasi ejaan), deteksi LTKT ≥ Rp500 juta & indikasi pemecahan transaksi, tandai dilaporkan ke goAML |
| **Gratifikasi & benturan kepentingan** | Register hadiah diterima/diberikan dengan batas nilai & tenggat lapor, keputusan (dikembalikan, diserahkan ke UPG/KPK, disumbangkan); deklarasi tahunan dicocokkan otomatis dengan pemasok/pelanggan yang bertransaksi |
| **Register risiko** | Kemungkinan × dampak inheren dan residual, peta risiko, pemilik, rencana tindakan bertenggat, jadwal tinjauan menurut tingkat risiko, riwayat tinjauan, CSV |
| **Biaya produk bersama** | Bahan & biaya konversi proses bersama dialokasikan ke produk utama per unit fisik, nilai jual di titik pisah, atau NRV; produk sampingan dinilai NRV; stok & jurnal otomatis, analisis jual di titik pisah vs proses lanjut, profitabilitas per produk |
| **Recording kandang & kolam** | Catatan harian pakan (opsional langsung dari gudang ke biaya siklus), kematian, bobot sampel; FCR, deplesi/SR, ADG, Indeks Performa, HPP per kg, target per siklus — melengkapi siklus PSAK 69 |
| **OEE mesin** | Ketersediaan × kinerja × kualitas per mesin/pusat kerja per shift, six big losses, penyebab henti terbesar, tren per periode |
| **Buku paralel** | Jurnal penyesuaian per buku (IFRS, fiskal, atau buku lain) tanpa mengubah buku lokal, pembalik otomatis, neraca saldo lokal/penyesuaian/buku, laba & ekuitas per buku, CSV |
| **Konfirmasi saldo** | Permintaan konfirmasi piutang, utang, dan saldo bank lewat tautan publik `/konf/:token` (positif/negatif, masa berlaku), jawaban setuju/berbeda dengan penanda tangan, tingkat jawaban, catatan penelusuran, cabut & tautan baru |
| **Dokumen TP (Dokumen Lokal)** | Analisis fungsi-aset-risiko, pembanding TNMM tiga tahun, rentang interkuartil, uji PLI (OM/NCP/GM/Berry) pihak yang diuji, potensi koreksi ke median, cetak Dokumen Lokal |
| **Akad syariah** | Murabahah (margin ditangguhkan diakui seiring angsuran, urbun, potongan pelunasan, ta'zir ke dana kebajikan), ijarah & IMBT (tagihan ujrah, pemindahan kepemilikan), mudharabah/musyarakah (dana syirkah temporer, bagi laba atau bagi pendapatan dengan nisbah, kerugian ditanggung pemilik dana, pengembalian modal), kolektibilitas & jadwal angsuran |
| **Covenant pinjaman** | DSCR, interest coverage, DER, rasio lancar, utang neto/EBITDA, kas & ekuitas minimum dihitung dari buku besar (TTM), ruang aman & peringatan dini, proyeksi tren, riwayat 12 periode, cetak sertifikat kepatuhan |
| **Metrik langganan** | MRR/ARR dari faktur langganan, pergerakan MRR (baru, ekspansi, kontraksi, churn), churn logo & pendapatan, NRR, ARPA, LTV/CAC & payback, quick ratio, kohort retensi |
| **Tindak lanjut opname aset** | Temuan verifikasi fisik menjadi usulan hapus buku, uji penurunan nilai, perbaikan, atau mutasi lokasi/penanggung jawab; disetujui admin lain sebelum dibukukan; berita acara mutasi |
| **Perencanaan persediaan** | Peramalan permintaan per produk (rata-rata bergerak, penghalusan eksponensial, Holt, Holt-Winters, naif musiman — dipilih otomatis dengan WAPE holdout), stok pengaman, EOQ & titik pesan ulang disimpan ke produk, draf PO, cuci gudang berdasar umur stok, cadangan penurunan nilai ke NRV (PSAK 14) |
| **Pertambangan** | Royalti/PNBP berjenjang menurut kalori & metode tambang (PP 26/2022) atau tarif tetap, nisbah kupas aktual vs rata-rata umur tambang dengan kapitalisasi/amortisasi aset pengupasan, provisi reklamasi & pascatambang terdiskonto (akresi bulanan, penyusutan aset, ukur ulang, realisasi), pembayaran royalti |
| **Klaim BPJS Kesehatan** | Klaim INA-CBG dari kunjungan klinik: faktur ke BPJS sebesar tarif paket dengan selisih tarif klinik ke akun tersendiri, pengajuan berkas, verifikasi (layak, pending, ditolak, koreksi lewat nota kredit), pembayaran massal, umur piutang, batas pengajuan 6 bulan, untung/rugi per kode INA-CBG, rekap CSV |
| **Rencana biaya SDM** | Skenario tahun anggaran: kenaikan gaji umum/per departemen, rekrutmen, karyawan keluar, THR prorata, bonus; gaji, BPJS perusahaan & PPh 21 dihitung per karyawan per bulan, dibandingkan realisasi tahun lalu, dikirim ke anggaran |
| **Hibah pemerintah** | PSAK 61: hibah terkait aset atau penghasilan sebagai pendapatan tangguhan (aset nonmoneter pada nilai wajar), pengakuan bulanan sepanjang umur aset/periode, syarat & tenggat, pengembalian hibah sebagai perubahan estimasi |
| **Dimiliki untuk dijual** | PSAK 58: klasifikasi aset tetap (penyusutan berhenti, penurunan ke nilai wajar dikurangi biaya menjual), pengukuran ulang dengan pemulihan terbatas, penjualan, pembatalan, operasi dihentikan disajikan terpisah dari proyek/lokasi yang ditandai |
| **Properti investasi** | PSAK 13 model biaya atau nilai wajar: perolehan (porsi tanah), penyusutan bangunan, penilaian KJPP ke laba rugi, transfer dari aset tetap (surplus revaluasi), penjualan, sewa 12 bulan & imbal hasil per properti |
| **Pajak minimum global (Pilar 2)** | PMK 136/2024: cakupan grup ≥ EUR 750 jt, ETR GloBE per yurisdiksi (Indonesia dari buku besar), SBIE transisi, safe harbour CbCR & de minimis, pajak tambahan QDMTT/IIR, akrual beban & utang pajak |
| **Ekspor XBRL** | Pemetaan akun ke elemen taksonomi idx-cor (bawaan per jenis akun, dapat diubah), validasi neraca, instance XBRL tahun berjalan & pembanding dengan identitas & ruang nama yang dapat diatur |
| **Uji cut-off** | Surat jalan belum difakturkan, faktur sebelum kirim, tagihan beban sesudah tanggal tutup, GRN belum ditagih; usulan jurnal akrual/penangguhan pada tanggal tutup dengan pembalik otomatis |
| **Audit internal** | Rencana berbasis register risiko (residual tinggi tiap tahun, sedang tiap dua tahun), penugasan & kertas kerja dengan telaah oleh orang berbeda, temuan (kondisi/kriteria/sebab/akibat/rekomendasi), tanggapan manajemen, tenggat per peringkat, tindak lanjut, verifikasi penutupan, laporan komite audit |
| **Kartu kredit korporat** | Kartu per pemegang dengan batas & kategori terlarang, impor tagihan CSV (dedup), peta kategori → akun, struk, cek kebijakan (batas, akhir pekan, pemecahan transaksi, struk terlambat), deteksi klaim biaya ganda, jurnal ke utang kartu, transaksi pribadi ke piutang karyawan, pembayaran tagihan |
| **Usaha pergadaian** | Surat Bukti Gadai, taksiran emas per kadar & berat (harga pedoman) atau manual, batas LTV, administrasi di muka, sewa modal per 15 hari, tebus, perpanjangan dengan cicilan pokok, lelang (kelebihan untuk nasabah, kerugian), pembayaran kelebihan lelang |
| **Perusahaan pembiayaan** | Pembiayaan konsumen: OTR, DP, bunga flat → angsuran, EIR dengan biaya transaksi & administrasi, tabel amortisasi, akru bunga efektif (berhenti saat tunggakan > 90 hari), denda, kolektibilitas OJK & cadangan, pelunasan dipercepat, register BPKB, tarik unit & penjualan agunan |
| **Metode ekuitas (PSAK 15/66)** | Investasi pada entitas asosiasi/ventura bersama: goodwill implisit atau keuntungan pembelian murah saat perolehan, bagian laba & OCI per periode, eliminasi laba belum direalisasi (upstream/downstream), dividen mengurangi nilai tercatat, kerugian dibatasi sampai nol (kerugian tak diakui dicatat), penurunan nilai & pemulihan, pelepasan dengan reklasifikasi OCI |
| **Provisi & kontinjensi (PSAK 57)** | Register provisi (perkara hukum, garansi, restrukturisasi, lingkungan/pembongkaran, kontrak memberatkan, sengketa pajak, lainnya) dengan probabilitas; nilai kini dan akresi diskonto, pengukuran ulang, pemakaian, penyelesaian, reklasifikasi jangka pendek/panjang; liabilitas & aset kontinjensi hanya diungkapkan; tabel mutasi & draf catatan CALK |
| **Rumah sakit rawat inap** | Denah tempat tidur per kelas & ruangan, penerimaan pasien (umum/asuransi/BPJS), deposit, pindah kamar, biaya kamar per segmen, tindakan & obat, tagihan rinci atau INA-CBG + selisih naik kelas, honor dokter dengan PPh 21, akrual pendapatan pasien dirawat, BOR/ALOS/BTO/TOI |
| **P2P lending (LPBBTI)** | Pemberi dana dalam/luar negeri dengan saldo escrow (top-up, tarik), pinjaman dengan batas manfaat ekonomi harian, pendanaan oleh beberapa pemberi dana, pencairan dengan biaya platform, jadwal anuitas, angsuran dibagi pro rata setelah biaya layanan & PPh 23/26 atas bunga, denda, gagal bayar, TKB90/TWP90, pemindahan pendapatan dari escrow |
| **Uang elektronik** | Impor ringkasan transaksi harian (top-up, tarik tunai, pembayaran merchant, transfer, penyelesaian) ke liabilitas dana float, utang merchant, pendapatan MDR & biaya; penempatan dana float (porsi giro KBMI 4), rekonsiliasi saldo pengguna dengan buku besar |
| **Aset kripto** | Transaksi beli/jual per koin (biaya rata-rata), impor riwayat exchange, model nilai wajar atau biaya-dikurangi-penurunan-nilai, PPh 22 final dipungut exchange dalam negeri atau disetor sendiri (luar negeri/dompet pribadi), PPN pembelian bila berlaku, setoran PPh final, rekap SPT (penjualan, koreksi fiskal, daftar harta) |
| **Asuransi umum** | Polis per lini usaha dengan premi, komisi agen ditangguhkan & PPh 21 agen, reasuransi proporsional dengan komisi reasuransi, premi diperoleh pro rata harian, klaim (cadangan, penyesuaian, pembayaran, porsi reasuradur), IBNR, rasio klaim/biaya/gabungan, per lini usaha, mutasi liabilitas, laba rugi jasa asuransi |
| **Perkebunan sawit & PKS** | Blok inti & plasma, kapitalisasi TBM, reklasifikasi TBM → TM dan penyusutan garis lurus, tutup bulan kebun (biaya panen & pemeliharaan diserap ke TBS), penerimaan TBS panen sendiri/plasma/petani dengan sortasi, PPh 22 dan potongan kredit plasma, olah PKS dengan rendemen CPO/PK dan alokasi biaya bersama per nilai jual acuan, penjualan CPO/PK, biaya per ton |
| **Manajer investasi** | Reksa dana kelolaan: peluncuran, NAB harian dengan akru imbalan pengelolaan & kustodian per hari kalender, NAB/UP, pembelian & penjualan kembali unit, penagihan imbalan dengan PPN, trailer fee agen penjual dengan PPh 23, kinerja periode |
| **Perusahaan efek (broker)** | Transaksi saham nasabah per lot: komisi beli/jual, PPN, pungutan bursa, PPh final 0,1% penjualan, piutang/utang nasabah & lembaga kliring, penyelesaian T+2 hari bursa, setoran pungutan & PPh, portofolio nasabah dengan harga rata-rata |
| **BPR** | Tabungan & deposito dengan bunga dari saldo harian, PPh final 20% di atas batas saldo, peringatan bunga di atas tingkat penjaminan LPS, premi LPS per semester; kredit anuitas dengan provisi ditangguhkan & diamortisasi, alokasi angsuran bunga lalu pokok, hari tunggakan → kolektibilitas, PPAP umum & khusus dengan pengurang agunan, hapus buku & penerimaan kembali; LDR, NPL bruto/neto, KPMM |
| **PPh 22 pedagang online** | Rekonsiliasi pungutan PPh 22 0,5% oleh marketplace (PMK 37/2025) per toko per bulan terhadap omzet hasil impor marketplace, bukti pungut, surat pernyataan omzet ≤ Rp 500 juta, kredit pungutan ke PPh final UMKM atau sebagai kredit pajak SPT Tahunan |
| **Agensi iklan** | Kampanye per klien dengan peran agen atau prinsipal (PSAK 72): biaya media sebagai talangan yang ditagihkan kembali atau sebagai HPP, fee agensi % media + fee tetap, PPN, PPh 23 atas fee saja, anggaran media, profitabilitas per kampanye & klien |
| **Apotek** | Penjualan obat dengan resep: obat keras/psikotropika/narkotika wajib nomor resep & dokter, cek HET (termasuk PPN), tuslah per R/ & embalase sebagai pendapatan jasa resep; register bulanan psikotropika/narkotika/prekursor (saldo awal, masuk, keluar, lain-lain, saldo akhir); peringatan lot kedaluwarsa; berita acara pemusnahan obat |
| **PBF (distributor farmasi)** | Izin sarana pelanggan (apotek, RS, klinik, toko obat) dengan masa berlaku & APJ, audit penyaluran (obat keras ke toko obat, sarana tanpa izin aktif, harga di atas HET), retur obat kedaluwarsa ke principal sebagai piutang klaim, penyelesaian dengan nota kredit atau tunai dan kerugian klaim ditolak |
| **Ekspedisi / kurir** | Resi dengan berat volumetrik & toleransi, tarif per zona, asuransi, pembayar tunai atau langganan bulanan, PPN besaran tertentu; COD: piutang COD pada kurir, setoran & kekurangan setor (dibayar kurir atau dihapuskan), pembayaran COD ke pengirim dikurangi fee & PPN; komisi agen dengan PPh 23; klaim kiriman hilang/rusak dengan batas ganti rugi |
| **Gudang 3PL** | Stok titipan klien per SKU dalam palet, mutasi masuk/keluar, tarif sewa palet-hari & handling per klien, tagihan bulanan dengan tagihan minimum, bulan yang sudah ditagih dikunci |
| **Notaris / PPAT** | Repertorium akta per bulan dengan nomor unik per tahun, perkiraan PPh final penjual & BPHTB pembeli (setelah NPOPTKP), batas honorarium (UUJN Pasal 36 / PPAT 1%), titipan dana klien di rekening titipan terpisah per akta, setoran pajak/PNBP dibatasi saldo titipan akta, pengembalian sisa titipan, rekonsiliasi rekening titipan |
| **Kantor hukum** | Perkara per klien (litigasi/non-litigasi/retainer), uang muka sebagai liabilitas yang diterapkan sebagai pembayaran faktur, jam kerja advokat, biaya perkara ditalangi lalu ditagihkan tanpa PPN, tagihan per jam / retainer / fee tetap / success fee, perkiraan PPh 23, profitabilitas & tarif efektif per perkara |
| **Migas (KKKS)** | Blok PSC cost recovery atau gross split: pendapatan kotor (lifting × ICP × kurs), FTP, cost recovery dibatasi pendapatan setelah FTP dengan unrecovered cost dibawa ke bulan berikutnya, equity to be split, DMO & DMO fee, pajak migas; pendapatan diakui sebesar entitlement dengan overlift (liabilitas) / underlift (piutang); setoran pajak migas |
| **Pembangkit listrik (IPP)** | PPA dengan PLN: komponen A (kapasitas) & B (O&M tetap) per kW dibayar sesuai faktor ketersediaan terhadap AF kontrak, komponen C (bahan bakar) & energi per kWh, take-or-pay (deemed energy), batas kemampuan pembangkit; kapitalisasi pembangkit dengan nilai kini biaya pembongkaran, penyusutan garis lurus selama masa PPA dan akresi provisi bulanan |
| **Dealer kendaraan** | Penerimaan unit per nomor rangka/mesin dari ATPM (PPnBM masuk harga perolehan), tanda jadi, penjualan on-the-road dengan BBN/STNK/BPKB sebagai titipan pembeli, pembiayaan leasing (piutang pencairan, refund/potongan leasing), biaya BBN aktual & selisihnya, status pengurusan STNK/BPKB |
| **Bengkel resmi (klaim ATPM)** | Klaim garansi, kampanye/recall, PDI & kupon servis gratis: jasa FRT × tarif dan suku cadang (keluar stok), validasi masa garansi bulan/km dari tanggal penyerahan, keputusan ATPM (bagian ditolak dibebankan), penyelesaian via nota kredit atau transfer, kartu servis per kendaraan |
| **Pelayaran** | Voyage charter (freight per satuan/lumpsum) & time charter (hire per hari dikurangi off-hire), biaya voyage per jenis (bunker, pelabuhan, charter-in, awak), laytime → demurrage/despatch, PPh 15 final 1,2% (dipotong pencharter atau disetor sendiri), laba & TCE per voyage |
| **Bongkar muat (PBM)** | Pekerjaan per kapal dengan rencana muatan & tarif per ton/box, realisasi per shift (gang, jam alat) dengan batas toleransi rencana, upah TKBM & sewa alat terutang, tagihan atas realisasi dengan PPh 23, produktivitas & margin |
| **Penjualan langsung (MLM)** | Jaringan distributor dengan sponsor, PV pribadi & grup dari faktur, tutup poin, bonus sponsor, bonus level per generasi & peringkat, akrual bonus bulanan, PPh 21 bukan pegawai (50% bruto kumulatif, tarif Pasal 17), pembayaran bonus neto, biaya pendaftaran/starter kit |
| **Penerbit buku** | Judul & royalti penulis (dari harga katalog atau penjualan neto), oplah cetak dengan biaya rata-rata, uang muka royalti (PPh 23), titip jual ke toko buku (kirim/laku/retur), laporan royalti yang mengompensasi uang muka, pembayaran royalti, cadangan retur penjualan putus |
| **ISP** | Langganan per paket dengan biaya instalasi, tagihan bulanan massal dengan prorata bulan pertama, tunggakan & usulan isolir, reaktivasi setelah lunas, churn, MRR/ARPU, BHP telekomunikasi 0,5% & kontribusi USO 1,25% dari pendapatan kotor dikurangi interkoneksi, setoran BHP/USO |
| **Perguruan tinggi** | Mahasiswa & UKT per semester, beasiswa internal atau ditagihkan ke sponsor, cicilan, cuti akademik, tagihan semester sebagai pendapatan diterima di muka yang diakui merata per bulan, hibah penelitian terikat (penerimaan, belanja, pendapatan hibah sebesar belanja + overhead institusi) |
| **Pabrik rokok (cukai hasil tembakau)** | Merek per jenis (SKM/SPM/SKT/…) dengan HJE & tarif cukai per batang, pemesanan pita cukai CK-1 tunai atau penundaan (utang cukai jatuh tempo, pelunasan FIFO), pajak rokok 10% dari cukai & PPN hasil tembakau atas HJE sebagai persediaan pita, pembebanan ke HPP saat pelekatan (rata-rata per keping), pita rusak, pemantauan HTP terhadap HJE |
| **Distributor minuman beralkohol (MMEA)** | Produk per golongan A/B/C (otomatis dari kadar), pelunasan cukai per liter (tunai/penundaan), izin pembeli (SKPL-A, hotel/restoran/bar, distributor) dengan golongan & masa berlaku, penjualan ditolak bila izin tidak sah/tidak mencakup golongan, laporan distribusi per pembeli & golongan |
| **Pusat kebugaran (gym)** | Kontrak member dengan biaya pendaftaran & iuran dibayar di muka (PBJT), pengakuan per bulan aktif, cuti/freeze yang memperpanjang masa aktif (batas per kontrak), check-in hanya saat aktif, paket personal trainer per sesi dengan komisi trainer & sisa sesi hangus saat kedaluwarsa, setoran PBJT |
| **Bioskop / taman rekreasi** | Judul film (bagi hasil bertingkat per minggu tayang) atau wahana, jadwal per studio dengan kapasitas, rekap penjualan harian tiket & F&B (harga termasuk PBJT), okupansi per judul, tagihan bagi hasil film ke distributor |
| **PO bus / angkutan penumpang** | Trayek (jarak, tarif, komisi agen), perjalanan per armada dengan uang jalan kru, tiket loket/agen dibatasi kursi, penutupan perjalanan (piutang setoran agen neto komisi, BBM/tol/retribusi/makan kru & premi kru dari uang jalan, sisa/kurang diselesaikan tunai), load factor, pendapatan per km & laba per armada dan trayek |
| **Perikanan tangkap** | Trip kapal dengan daftar ABK berbobot, perbekalan melaut (tunai/pemasok), lelang TPI per jenis ikan dengan retribusi, penutupan trip dengan bagi hasil bersih pemilik–ABK, pembagian per ABK menurut bobot, trip rugi tanpa bagian ABK, pembayaran bagi hasil |
| **Laboratorium klinik / radiologi** | Katalog pemeriksaan (kategori, tarif, nilai rujukan, reagen per tes), order per pasien dengan penjamin & diskon kontrak serta dokter perujuk, faktur tanpa PPN, hasil dengan tanda H/L, reagen keluar stok ke HPP, TAT, jasa perujuk bulanan & pembayarannya dengan PPh 21 bukan pegawai |
| **Optik** | Pesanan kacamata dengan resep (SPH/CYL/AXIS/ADD, PD), frame dari persediaan, lensa dipesan ke lab lensa (persediaan dalam proses), uang muka, penyerahan dengan bagian BPJS per kelas (plafon, sekali per 2 tahun, ukuran minimal) ditagihkan ke BPJS, HPP lensa, masa garansi |
| **Penggilingan padi (RMU)** | Pembelian gabah dengan refraksi kadar air & hampa/kotoran terhadap standar, HPP rata-rata gabah, proses giling (gabah keluar, beras + dedak/menir/sekam masuk) dengan biaya konversi dikapitalisasi, produk sampingan pada harga jual dan sisa biaya bersama ke HPP beras, rendemen, susut proses, jasa giling (maklon) |
| **Sistem resi gudang** | Penerimaan komoditas titipan dengan nomor resi & kapasitas gudang, biaya bongkar masuk/keluar, sewa simpan per kg per bulan (bulan berjalan penuh) ditagih bulanan, resi dijaminkan dengan plafon % nilai, pembebasan jaminan, pengeluaran sebagian/seluruh dengan pelunasan sewa |
| **Operator marketplace** | Dana pembeli (barang + ongkir) di escrow, biaya layanan pembeli termasuk PPN, pengiriman dengan resi, refund sebagian/penuh sebelum penyelesaian, penyelesaian dengan komisi + PPN dan pungutan PPh 22 0,5% (penjual ber-SP omzet ≤ Rp 500 juta dikecualikan), saldo & penarikan penjual dengan biaya tarik, take rate |
| **Agen properti** | Listing jual/sewa dengan % komisi & eksklusivitas, closing: faktur komisi + PPN ke prinsipal, bagi komisi co-broke (tagihan), komisi agen dari bagian kantor dibayar setelah komisi diterima dengan PPh 21 bukan pegawai kumulatif |
| **Penyedia air bersih (SPAM)** | Sambungan per golongan dengan biaya sambungan, baca meter bulanan untuk semua sambungan aktif, tarif blok progresif + beban tetap, jatuh tempo, denda per rekening menunggak, pemutusan setelah N rekening & sambung kembali setelah lunas, air tak berekening (NRW) dari produksi |
| **Pengelola parkir** | Lokasi dengan kapasitas & pemilik lahan, rekap karcis harian mobil/motor dengan PBJT parkir termasuk tarif, langganan bulanan (faktur PBJT), bagi hasil lahan dari pendapatan bersih, perputaran per petak, setoran PBJT |
| **Pengelolaan limbah B3** | Kode limbah dengan kategori, tipping fee, izin & masa berlaku, batas simpan TPS; manifes per pengangkutan hanya untuk kode berizin, faktur tipping fee, stok TPS per lot (FIFO) dengan peringatan lewat batas simpan, pemusnahan ke pihak ketiga, cadangan pemulihan per kg dan penggunaannya |
| **Biro tiket perjalanan** | Deposit per maskapai/KAI (top-up), penerbitan tiket dari deposit sebesar NTA dengan markup sebagai pendapatan agen + PPN, reschedule (selisih tarif & biaya maskapai dari deposit), refund dengan penalti & biaya refund, utang & pembayaran refund, rekonsiliasi deposit terhadap laporan maskapai |
| **Money changer (KUPVA)** | Kurs beli/jual per valas, pembelian & penjualan valas tunai dengan harga pokok rata-rata tertimbang, laba selisih kurs per transaksi, identitas pelanggan wajib di atas ambang KYC, opname kas valas dengan selisih sebagai beban |
| **Pengiriman uang (remitansi)** | Saldo float per mitra pembayar (top-up), kiriman keluar dengan biaya dan margin kurs, pembayaran ke penerima dari float, pembatalan (biaya tetap menjadi pendapatan), kiriman masuk, rekap kiriman per bulan |
| **Koperasi susu / sapi perah** | Setoran susu harian per sesi dengan uji mutu, harga per liter menurut lemak/TS dan potongan atau penolakan TPC, stok susu terkumpul, penjualan ke IPS, pakan dan kredit sapi sebagai piutang peternak, tutup periode dengan potongan simpanan wajib, angsuran dan pakan, pembayaran bersih |
| **Kemitraan ayam broiler** | Siklus per plasma dengan harga kontrak, pengiriman sapronak (DOC, pakan, OVK) sebagai piutang plasma, panen yang dibeli inti masuk persediaan, deplesi, FCR, bobot rata-rata, umur, Indeks Performa, bonus per tingkat IP, hasil bersih plasma atau rugi ditanggung inti/plasma |
| **Pengelola pasar tradisional** | Kios/los/lapak dengan skema sewa bulanan atau hak pakai (pendapatan diterima di muka diamortisasi bulanan), tagihan bulanan berisi iuran kebersihan & keamanan dan sub-meter listrik/air, penyegelan & buka segel, pengosongan, retribusi harian PKL per zona dengan kurang setor, tingkat hunian |
| **Bank sampah** | Jenis sampah dengan harga beli & jual, setoran nasabah per kg menjadi tabungan dan persediaan (rata-rata tertimbang), penarikan tabungan, penjualan ke pengepul dengan selisih harga sebagai pendapatan, opname timbangan dengan susut |
| **Rumah produksi film** | Anggaran vs realisasi per judul, biaya produksi dikapitalisasi sebagai aset film (P&A dibebankan), dana investor/co-producer, rilis dengan estimasi pendapatan total, pendapatan bioskop/OTT/TV, amortisasi metode perkiraan pendapatan, bagi hasil investor (kembali modal lalu laba) |
| **Label musik** | Kontrak artis dengan persentase royalti, uang muka dengan PPh yang di-recoup dari royalti, biaya rekaman/video yang dapat di-recoup, katalog ISRC, laporan royalti agregator per platform streaming, porsi pencipta/publisher dengan PPh 23/PPh 21, pembayaran royalti |
| **Agen LPG** | Tabung milik agen (aset) dan stok isi, restok dari Pertamina dengan kuota per bulan, peminjaman tabung ke pangkalan/pelanggan dengan uang jaminan (titipan per pelanggan), pengembalian, tabung hilang/rusak (jaminan hangus, aset dihapus pada biaya rata-rata), penjualan isi ulang dengan batas HET |
| **Depot air minum** | Mesin yang sama untuk galon: galon beredar & jaminan galon per pelanggan, restok, penjualan isi ulang dengan HET, galon hilang/rusak |
| **TPI lelang ikan** | Lot lelang dengan penawaran (pemenang tertinggi), faktur pembeli bruto + retribusi pembeli, potongan retribusi & tabungan nelayan dari hasil lelang, pembayaran ke nelayan, penarikan tabungan nelayan |
| **Rumah potong hewan** | Jasa potong per ekor & pemeriksaan ante/post-mortem, penjualan hasil sampingan (kulit, jeroan), kurban titipan per kelompok (patungan 7 orang untuk sapi), pembelian hewan dari titipan, penyelesaian dengan jasa per anggota dan pengembalian sisa |
| **Apartemen (P3SRS)** | Unit per m² dengan IPL & sinking fund, sub-meter listrik/air, denda % atas tunggakan (berbunga bulanan), blokir & buka blokir akses, pemakaian sinking fund dengan nomor keputusan RUA dan batas saldo, tingkat tertagih |
| **SPKLU** | Lokasi charger dengan kapasitas (charger × kW × 24 jam), rekap harian sesi/kWh/idle fee dengan PPN, tagihan PLN & susut, bagi hasil pemilik lahan, utilisasi & rata-rata kWh per sesi |
| **Rumah duka & pemakaman** | Paket layanan duka + ruang semayam per hari + mobil jenazah per km + tambahan, pengembangan blok makam sebagai persediaan kavling (biaya dibagi rata), penjualan kavling dengan HPP, dana perawatan makam sebagai pendapatan diterima di muka yang diakui bulanan, pencatatan pemakaman |
| **Penempatan pekerja migran (P3MI)** | Calon PMI per negara & pemberi kerja dengan tahapan daftar → pelatihan → medis → visa → berangkat, biaya penempatan sebagai dana talangan per calon, larangan pembebanan untuk jabatan bebas biaya dan plafon biaya calon PMI, faktur pemberi kerja (sisa talangan + jasa penempatan) saat berangkat, pembatalan (talangan dihapus, pembayaran calon dikembalikan) |
| **Lembaga kursus/bimbel** | Paket sesi prabayar sebagai pendapatan diterima di muka, pengakuan per sesi (siswa tidak hadir tanpa izin tetap memakai sesi), sisa paket kedaluwarsa diakui, kelas dengan kehadiran, honor pengajar per jam sebagai utang dan PPh 21 bukan pegawai saat dibayar |
| **Daycare** | Uang pangkal diakui bertahap, iuran bulanan per program, denda jemput terlambat per menit setelah toleransi, biaya makan & popok ditagih bulan berikutnya, anak keluar (sisa uang pangkal diakui + tagihan akhir) |
| **Peternakan ayam petelur** | Flok per kandang sebagai aset biologis dengan deplesi garis lurus ke nilai afkir, kematian dihapus pada nilai buku per ekor, pakan rata-rata, produksi harian dengan alokasi biaya pakan ke telur utuh/retak menurut nilai jual relatif, HD% & FCR, penjualan telur dan ayam afkir |
| **Roastery kopi** | Lot green bean per asal & proses, batch sangrai dengan susut berat (biaya per kg naik), skor cupping & grade, penjualan per kemasan 100 g–1 kg dengan HPP per kg batch |
| **Klinik hewan & pet hotel** | Hewan per pemilik, rekam medis kunjungan, obat & vaksin dari persediaan rata-rata dengan HPP, pengingat vaksin berikutnya, penitipan per malam dengan deposit yang dipotong saat check-out |
| **Galeri seni & balai lelang** | Karya titipan dengan harga cadangan & komisi, penjualan galeri, lelang per lot (di bawah cadangan tidak laku), buyer's premium, utang hasil penjualan ke penitip yang dibayar setelah faktur pembeli lunas dengan PPh, pengembalian karya |
| **Pialang asuransi** | Penempatan polis dengan faktur premi sebagai utang ke penanggung, rekening premi terpisah, setoran neto komisi + PPN komisi, batas setor & keterlambatan, klaim diajukan → diterima → diteruskan ke tertanggung |
| **Biro jasa kendaraan** | Berkas perpanjangan STNK, BBN, mutasi, BPKB dengan dana titipan pajak/PNBP, pembayaran Samsat dari titipan, tahapan berkas, penyerahan dengan jasa dipotong dari titipan, sisa dikembalikan atau kekurangan ditagih |
| **Dapur SPPG (MBG)** | Dana bantuan per periode sebagai titipan, persediaan bahan, porsi harian per lokasi penerima (≤ jumlah penerima) dengan batas biaya bahan per porsi, biaya operasional & insentif mitra dari dana, laporan pertanggungjawaban dibekukan saat periode ditutup, sisa dana disetor kembali |
| **Coworking space** | Keanggotaan hot desk/dedicated desk/virtual office dengan deposit kartu akses, booking ruang rapat per 30 menit tanpa bentrok, kuota jam gratis, layanan surat VO, tagihan bulanan (paket + kelebihan jam + surat), non-anggota ditagih saat booking, deposit dikembalikan/hangus |
| **Penggemukan sapi (feedlot)** | Batch bakalan per eartag dibeli per kg bobot hidup, pakan/obat/vaksin dikapitalisasi dan dibagi rata ke sapi hidup, penimbangan berkala → ADG & biaya per kg pertambahan bobot, kematian dibebankan sebesar nilai buku, penjualan per ekor dengan HPP |
| **Sarang burung walet** | Gedung walet sebagai aset tetap, penyusutan & biaya operasional ditampung per gedung lalu dipindah ke sarang kotor saat panen, pembersihan & grading (mangkok/sudut/patahan) dengan susut berat dan alokasi biaya menurut nilai jual, penjualan lokal/ekspor dengan HPP FIFO |
| **Pengepul hasil bumi** | Uang muka panen per petani, penimbangan dengan potongan kadar air (setara kadar standar) & kotoran, pelunasan otomatis dipotong uang muka, stok harga rata-rata per komoditas, susut simpan dari opname, penjualan ke pabrik |
| **Rental alat berat** | Unit dengan hour meter, kontrak per jam dengan minimum jam/bulan (prorata hari sewa, dikurangi breakdown), skema wet/dry untuk operator & BBM, mobilisasi & demobilisasi, tagihan bulanan, utilisasi, ketersediaan & laba kotor per unit |
| **Asosiasi profesi** | Iuran tahunan per kelas anggota diterima di muka & diakui bulanan (iuran susulan langsung mengejar), status aktif/masa tenggang/lewat, seminar tarif anggota/umum dengan kuota, SKP hanya untuk peserta hadir, uji kompetensi → sertifikat bermasa berlaku, perpanjangan bersyarat SKP |
| **Yayasan beasiswa** | Dana terikat per program & donatur setelah hak pengelola, penerima per program, pencairan per semester bersyarat IPK minimal (dihentikan tanpa pencairan bila tidak memenuhi), batas sisa dana program, laporan penggunaan dana per donatur |
| **Pabrik tahu & tempe** | Pembelian kedelai dengan harga rata-rata, produksi per masakan (kedelai + bahan bakar/cuka/ragi/tenaga) dengan rendemen dibanding standar, ampas sebagai produk sampingan tanpa alokasi biaya, afkir, penjualan per papan |
| **Bakery titip jual** | Produksi roti per jenis dengan biaya rata-rata, titipan ke toko/warung sebagai persediaan titipan, rekap laku/sisa dengan faktur hanya atas yang laku, roti basi sebagai BS, tingkat retur per toko & titipan yang lewat umur simpan |
| **Kebun karet** | Hasil sadap harian per blok & penyadap dengan KKK → kg kering, upah bagi hasil (kg kering × harga acuan × persen) sebagai biaya persediaan, kasbon dipotong saat pembayaran upah, penjualan ke pabrik berdasarkan berat kering hasil uji pabrik, produktivitas per blok & penyadap |
| **Pembibitan tanaman** | Batch bibit per jenis dengan biaya benih, media, polybag & perawatan dikapitalisasi, kematian menaikkan biaya per bibit hidup, batch yang mati seluruhnya dihapus, penjualan eceran/proyek dengan HPP proporsional, kartu stok per kelompok umur |
| **Game center / warnet** | Stasiun PC/VIP/konsol dengan tarif siang & malam per menit dibulatkan Rp 500, saldo member diterima di muka, makanan & minuman pada tagihan sesi, sesi tunai, utilisasi per stasiun per hari |
| **Studio foto** | Booking paket dengan DP sebagai uang muka, faktur paket + cetak/album dengan DP diterapkan, honor fotografer lepas dengan PPh 21, batal → DP hangus, sewa kamera/lensa dengan deposit, denda terlambat & klaim kerusakan |
| **Klinik ortodonti** | Paket behel sebagai piutang paket & pendapatan diterima di muka, DP + cicilan bulanan dengan tunggakan, pendapatan diakui per kunjungan kontrol, bracket & retainer, pasien berhenti: piutang dibatalkan, kelebihan bayar dikembalikan sesuai persen kebijakan, sisanya hangus |
| **Kos-kosan** | Kamar per tipe, sewa bulanan (bulan pertama prorata) atau tahunan (diakui 1/12 per bulan), deposit, meteran listrik per kamar ditagihkan ulang, denda terlambat per hari dengan batas, check-out dengan sisa sewa tahunan hangus & deposit untuk kerusakan/tagihan terbuka, tingkat hunian |
| **Tambak udang** | Kolam & siklus tebar benur, stok pakan & benur, pakan harian per kolam, biaya langsung dikapitalisasi ke aset biologis, sampling ABW/SR untuk biomassa, panen parsial/total dengan harga per size, HPP proporsional biomassa, FCR/SR/DOC saat tutup siklus, gagal panen ke rugi |
| **Hidroponik** | Rak dengan lubang tanam, siklus tanam per rak dengan benih, rockwool & nutrisi dikapitalisasi, panen per kg ke persediaan (rata-rata), penjualan B2B, langganan sayur mingguan dibayar di muka & dihentikan dengan refund sisa, afkir dibebankan |
| **Penggergajian kayu** | Pembelian log per dokumen angkutan (nomor unik), proses gergaji dengan alokasi biaya bersama per m³ × harga grade, penjualan papan/balok, penjualan limbah (serbuk/sebetan), jasa gergaji |
| **Mebel custom** | Pesanan dengan DP, tahapan produksi berurutan, pemakaian kayu dari stok sawmill ke barang dalam proses, serah terima memotong DP & membentuk provisi garansi 2%/12 bulan, klaim garansi memakai provisi, pelepasan provisi kedaluwarsa |
| **Pesantren** | Data santri, tagihan bulanan syahriah & makan, uang pangkal diakui bertahap selama masa studi, tabungan santri, saldo kantin dengan batas belanja harian, keluar dengan sisa uang pangkal diakui & tabungan/kantin dikembalikan |
| **Keuangan masjid** | Dana bebas & dana pembangunan terpisah, infaq Jumat/kotak dengan dua saksi berbeda, belanja operasional & honor, aset pembangunan, laporan mingguan 7 hari, progres target pembangunan, saldo dana tidak boleh negatif termasuk untuk transaksi mundur |
| **Desa wisata** | Tiket harian dewasa/anak, retribusi daerah dari bruto, bagi hasil ke pemilik lahan/kas desa/Pokdarwis dari neto, homestay milik warga dengan komisi & utang ke pemilik, paket wisata dengan biaya, laporan kunjungan bulanan |
| **Cold storage & pabrik es** | Sewa per pallet per hari dengan kapasitas, denda pallet lewat rencana ambil, tagihan bulanan setelah akhir bulan, produksi es balok dengan biaya listrik per kWh, HPP rata-rata, susut leleh, penjualan es |
| **Jamur tiram** | Batch baglog dengan serbuk, bekatul, bibit & sterilisasi dikapitalisasi, baglog kontaminasi dibebankan pada biaya rata-rata, panen bertahap dengan biaya menurut sisa taksiran hasil, afkir baglog, penjualan & jamur busuk dengan HPP rata-rata |
| **Lebah madu** | Lokasi angon, mutasi koloni (beli, pecah koloni, pindah, mati) dengan cek jumlah untuk transaksi mundur, sewa lahan & pakan gula ditampung per lokasi lalu ke madu saat panen, kadar air dengan batas SNI, propolis & bee pollen, pembotolan per ukuran, penjualan madu botol |
| **Penyulingan minyak atsiri** | Pembelian daun per kg kering (rata-rata), suling per batch dengan bahan bakar & tenaga, rendemen & kadar PA per lot, jual langsung, titip eksportir dengan harga dasar ± selisih per poin PA hasil uji lab, pengembalian di bawah PA minimum |
| **Batik tulis** | Persediaan kain mori, malam & pewarna, tahap berurutan pola–canting–pewarnaan–pelorodan dengan upah borongan pembatik & utang upah, grade A pada biaya dan grade B pada nilai realisasi bersih, jual langsung, titip galeri dengan komisi |
| **Batako & paving** | Semen, pasir & abu batu (rata-rata, cek stok mundur), produksi per cetakan ke produk dalam masa curing, lepas curing dengan susut pecah, penjualan per biji/m² dengan ongkos kirim per rit |
| **Galian C** | Tiket rit per truk & material (volume = rit × kapasitas bak), Pajak MBLB per m³ dari nilai pasar disetor setelah akhir bulan, provisi reklamasi per m³ & pemakaiannya, biaya alat berat dialokasikan ke HPP per m³ saat tutup bulan |
| **Dive center** | Booking trip dengan DP diterapkan ke faktur, BBM kapal & honor dive guide, batal cuaca (jadwal ulang/refund) atau DP hangus bila dibatalkan tamu, kursus dengan biaya & nomor sertifikat, alat selam dengan inspeksi visual & uji hidrostatik tabung yang membatasi penyewaan |
| **Sekolah mengemudi** | Paket jam dibayar di muka diakui per sesi, honor instruktur per jam ke utang honor, biaya per mobil latih (per jam), titipan biaya ujian SIM dengan sisa dikembalikan, paket mengulang untuk yang tidak lulus, berhenti dengan sisa paket hangus |
| **Garam rakyat** | Petak tambak milik sendiri atau sewa bagi hasil, musim per petak dengan biaya geomembran & tenaga, panen per kualitas K1/K2/K3, tutup musim membentuk utang bagi hasil (% × nilai panen pada harga acuan) dan mengalokasikan biaya menurut nilai jual relatif, opname susut gudang, jual ke pabrik atau simpan |
| **Ikan asin & kerupuk** | Bahan basah (ikan, adonan tapioka) rata-rata dengan cek stok mundur, batch jemur dengan garam/bumbu & upah jemur, rendemen & susut kadar air, kadar air di atas batas tidak dapat diselesaikan (jemur ulang atau tolak & bebankan), penjualan per kg |
| **Aqiqah & qurban** | Hewan per eartag (kambing/domba utuh, sapi 7 bagian), paket aqiqah dengan DP & jumlah ekor menurut jenis kelamin anak, kirim dengan HPP per ekor & biaya masak/antar, tabungan qurban sebagai titipan sampai Iduladha, alokasi hewan/patungan dengan pelunasan kekurangan atau pengembalian kelebihan, biaya potong & distribusi, batal tabungan |
| **Penetasan telur** | Telur tetas rata-rata, setting ke mesin dengan biaya listrik, candling pada hari ke-n dengan telur infertil dijual konsumsi, menetas dengan daya tetas (DOC ÷ telur fertil), DOC afkir dibebankan, HPP per DOC, jasa tetas telur milik peternak ditagih per butir |
| **Maggot BSF & kompos** | Penerimaan sampah organik dengan tipping fee per kg, stok sampah dengan cek mundur, siklus biopond (bibit larva, tenaga, pakan tambahan), panen dialokasikan ke maggot segar, maggot dikeringkan & kasgot menurut nilai jual, biaya pengeringan, rasio biokonversi |
| **Daur ulang plastik** | Plastik bekas per jenis PET/HDPE/PP (rata-rata), proses sortir-cuci-cacah ke flakes atau pelet grade A/B dengan susut, listrik per kWh & upah dialokasikan menurut harga acuan grade, persediaan per jenis/bentuk/grade, penjualan ke pabrik |
| **Instalasi panel surya** | Persediaan panel/inverter/baterai/BOS, penawaran per kWp dengan biaya survei serta estimasi produksi, penghematan & masa balik modal, DP, komponen & upah ke proyek dalam pengerjaan, serah terima dengan provisi garansi & jadwal cicilan, klaim garansi melebihi provisi dibebankan |
| **Sumur bor** | Kontrak per meter dengan jaminan debit dan ketentuan titik kering (ditanggung kontraktor atau ditagih), DP, log bor per titik dengan sewa rig & pipa/casing dari persediaan, serah terima hanya bila uji debit memenuhi jaminan, provisi & klaim garansi debit |
| **Pengaturan** | Profil perusahaan, NPWP, tarif & nama pajak, syarat default, awal tahun buku, mata uang, rentang NSFP, instruksi pembayaran, tutup buku, pengguna & peran, riwayat aktivitas, profil & ganti password |

Lainnya: tombol **+ Baru** global, pencarian global (tekan `/`), `Ctrl+S` untuk menyimpan formulir, tampilan responsif untuk ponsel.

## Struktur kode

```
server/server.js      server HTTP: API REST + file statis
server/db.js          skema SQLite (companies, users, sessions, records, audit)
server/auth.js        hash password, sesi, pembatas login
server/mail.js        klien SMTP tanpa dependensi (STARTTLS/SSL, AUTH, MIME UTF-8)
server/render.js      HTML email & halaman faktur publik
server/reportvm.js    menjalankan mesin laporan klien di server (laporan terjadwal, alat Asisten AI)
server/ai.js          Asisten AI (Claude API): baca struk ke JSON terstruktur, tanya-jawab dengan alat baca-saja
server/extras.js      portal akuntan, login Google, sesi & pembatasan IP, Web Push (VAPID, aes128gcm), kotak masuk email, feed data
server/more.js        tanda tangan elektronik (halaman publik /sign/<token> & sertifikat)
server/automate.js    mesin aturan otomatisasi (saat simpan & harian), pembersihan jejak data pribadi (UU PDP)
server/cloud.js       cadangan cloud: enkripsi AES-256-GCM, AWS SigV4 (S3), Google Drive, jadwal & pemulihan
test/*.test.js        tes API (node:test), termasuk server SMTP palsu
index.html            kerangka aplikasi
css/app.css           gaya
js/util.js            format uang/tanggal, periode, CSV
js/i18n.js            kamus English + penerjemah DOM, label dokumen dwibahasa
js/perms.js           hak akses per modul (dipakai browser & server)
js/offline.js         salinan data IndexedDB, antrean perubahan offline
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
                      fiskal, proyeksi kas, impor, integrasi, 2FA, riwayat], access, sales2 [harga, komisi,
                      DP, portal], inventory2 [GRN, lot, BOM, landed cost], finance2 [rasio, kas kecil,
                      kasbon, konsolidasi], ai, wa, close [Q], procure [R],
                      retail & progress [S], connect [T: akuntan, keamanan, inbox, feed, simulasi kas],
                      crm [U], treasury [V], taxforms [W], audit [X: audit, otomatisasi, PDP],
                      cloudbk, rental, forecast [Y], coop/property/donors [Z], taxadv [AE: pajak tangguhan,
                      PBJT, TP], trade [AF: PIB/PEB, BG & L/C], control [AG: SoD, pemasok, perjanjian,
                      asuransi], industry2 [AH: restoran, sekolah, waralaba],
                      stdacct [AI: ECL, impairment, PSAK 72, CALK], equity [AJ: ekuitas, dividen,
                      thin cap, investasi], taxintl [AK: PPh 26, natura, KMS, PBB/PKB], hr3 & industry3
                      [AL: rekrutmen, KPI, hotel, klinik, pertanian], industry4 [AM: kontraktor,
                      developer], logistics [AN: armada, kanvas, picking], groupfin [AO: konsolidasi
                      lanjutan, derivatif, restitusi PPN, SPT OP], service & travel [AP: helpdesk, QC,
                      arsip, travel/umrah], sakadv [AQ: PSAK 24, revaluasi, pengembangan, segmen/EPS/
                      arus kas langsung], govtax [AR: pemerintah/WAPU, PPh 15, insentif, LKPM],
                      finance4 [AS: anjak piutang, SCF, cash pooling, ruang data], industry5 [AT:
                      konveksi, laundry/salon, SPBU, percetakan], collect [AU: tukar faktur,
                      kolektor, rebate, klaim principal], customs2 [AV: kawasan berikat/KITE,
                      freight forwarder], industry6 [AW: emas, outsourcing, event], capex [AX:
                      belanja modal, titik impas], control2 [AY: kas opname, perencanaan pajak,
                      whistleblowing], hr4 [AZ: roster, PKWT, DPLK & bonus], industry7 [BA:
                      amil zakat, BUMDes, emisi karbon], channel [BB: kanal & reseller, tender, HET], hr5 [BC: perjalanan dinas,
                      pelatihan, ESOP], govern [BD: APU-PPT, gratifikasi, risiko], mfg3 [BE: produk
                      bersama, recording kandang, OEE], books [BF: buku paralel, konfirmasi saldo,
                      dokumen TP], sharia [BG: murabahah, ijarah, mudharabah/musyarakah], metrics
                      [BH: covenant, metrik langganan, tindak lanjut opname], invplan [BI: peramalan,
                      EOQ, NRV], sector [BJ: pertambangan, klaim BPJS, rencana biaya SDM], stdacct2 [BK: hibah,
                      PSAK 58, properti investasi], corprep [BL: Pilar 2, XBRL, cut-off], intaudit
                      [BM: audit internal, kartu korporat], finco [BN: gadai, perusahaan pembiayaan],
                      groupacct [BO: metode ekuitas, provisi], hospital [BP: rawat inap], fintech
                      [BQ: P2P lending, uang elektronik], cryptoins [BR: aset kripto, asuransi umum],
                      plantation [BS: perkebunan sawit & PKS], capmkt [BT: manajer investasi, perusahaan efek], bpr [BU: BPR],
                      ecomtax [BV: PPh 22 pedagang online, agensi iklan],
                      pharma [BW: apotek & PBF], courier [BX: ekspedisi/kurir & gudang 3PL], legal [BY: notaris/PPAT & kantor hukum],
                      energy [BZ: migas KKKS & IPP listrik],
                      auto [CA: dealer kendaraan & bengkel resmi], maritime [CB: pelayaran & bongkar muat], mlmpub [CC: MLM & penerbit],
                      telcoedu [CD: ISP & perguruan tinggi],
                      excise [CE: cukai rokok & MMEA], leisure [CF: gym & bioskop], transport [CG: PO bus & perikanan tangkap],
                      labopt [CH: laboratorium & optik],
                      ricemill [CI: penggilingan padi & resi gudang], market [CJ: operator marketplace & agen properti],
                      utility [CK: air bersih & parkir], wastetix [CL: limbah B3 & biro tiket],
                      fxremit [CM: money changer & remitansi], livestock [CN: koperasi susu & broiler],
                      wetmarket [CO: pasar tradisional & bank sampah], media [CP: film & label musik],
                      refill [CQ: agen LPG & depot air minum], auction [CR: TPI & RPH], condo [CS: apartemen & SPKLU],
                      funeral [CT: rumah duka & P3MI],
                      tutoring [CU: bimbel & daycare], layer [CV: ayam petelur & roastery], vetart [CW: klinik hewan & galeri],
                      broker [CX: pialang asuransi & biro jasa kendaraan],
                      mbg [CY: dapur SPPG & coworking], feedlot [CZ: feedlot sapi & walet],
                      collector [DA: pengepul hasil bumi & alat berat], assoc [DB: asosiasi profesi & beasiswa], tofu [DC: tahu/tempe & bakery],
                      rubber [DD: karet & pembibitan], gamecenter [DE: game center & studio foto], ortho [DF: ortodonti & kos-kosan],
                      shrimp [DG: tambak udang & hidroponik], sawmill [DH: sawmill & mebel], pesantren [DI: pesantren & masjid],
                      coldchain [DJ: desa wisata & cold storage],
                      mushroom [DK: jamur tiram & lebah madu], atsiri [DL: minyak atsiri & batik tulis], quarry [DM: batako/paving & galian C],
                      dive [DN: dive center & sekolah mengemudi], salt [DO: garam rakyat & ikan asin/kerupuk],
                      aqiqah [DP: aqiqah/qurban & penetasan telur], maggot [DQ: maggot BSF & daur ulang plastik],
                      solar [DR: panel surya & sumur bor])
server/dataroom.js    ruang data investor (tautan /dr/:token)
server/whistle.js     saluran pelaporan pelanggaran (tautan publik /wb/:token)
server/confirm.js     konfirmasi saldo pihak ketiga (tautan publik /konf/:token)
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
| POST | `/portal` (buat/ganti tautan portal) · GET `/portal/:token`, POST `/portal/:token/estimates/:id/accept` | akses penjualan · publik (token) |
| POST | `/bank-feed/:akun` `{ transactions: [{ externalId, date, amount, description, reference }] }` | admin, standar, API key |
| GET · POST · DELETE · GET | `/group` · `/group/invite`, `/group/join` · `/group/members/:id` · `/group/data` | admin (data hanya admin induk) |
| GET · POST · POST | `/ai/status` · `/ai/receipt` `{ fileId }` · `/ai/ask` `{ question, history }` | semua (sesuai hak akses modul) |
| GET · GET / PUT · POST | `/wa/status` · `/wa/settings` · `/wa/send` `{ to, text }` | semua · admin · selain hanya-lihat |
| POST | `/ai/categorize` `{ lineIds }` (saran kategori mutasi bank) | akses ubah perbankan |
| POST | `/owner-summary/send` `{ month: "YYYY-MM" }` · `/tax-reminders/run` | admin |
| GET | `/group/peers` · `/interco/log` | semua · admin |
| GET · DELETE · POST | `/me/sessions` · `/me/sessions/:id` · `/me/sessions/logout-others` | pengguna sendiri |
| GET / PUT | `/security` `{ ipAllow: ["1.2.3.4", "10.0.0.0/24"] }` | admin |
| POST · GET · PATCH · DELETE | `/accountants/invite` · `/accountants` · `/accountants/:id` | admin |
| POST · GET · POST | `/accountant/join` `{ code }` · `/accountant/clients?stats=1` · `/me/switch` `{ companyId }` | akuntan |
| GET · POST | `/push/config` · `/push/subscribe` · `/push/unsubscribe` · `/push/test` | semua |
| GET · POST · GET · PATCH | `/inbox/config` · `/inbox/rotate` · `/inbox` · `/inbox/:id` | sesuai hak akses pengeluaran |
| GET · POST · DELETE | `/feeds` · `/feeds/:id` | admin |
| GET · POST · POST | `/esign` · `/esign` `{ coll, id, signerName, signerEmail }` · `/esign/:id/void` | sesuai hak akses modul |
| GET · POST · POST | `/automations/log` · `/automations/test` `{ rule }` · `/automations/run-daily` | admin |
| GET · POST | `/pdp/traces?coll=&id=&email=` · `/pdp/purge` `{ coll, id, email }` (hanya catatan yang sudah dianonimkan) | admin |
| GET · PUT | `/cloud-backup` · `/cloud-backup` `{ provider, enabled, schedule, keep, passphrase, passHint, confirmChange, s3 }` | admin |
| POST · GET | `/cloud-backup/run` · `/cloud-backup/files` | admin |
| POST · POST | `/cloud-backup/decrypt-check` `{ name, passphrase }` · `/cloud-backup/restore` `{ name, passphrase, otherCompany }` | admin |
| POST · POST | `/cloud-backup/gdrive/start` · `/cloud-backup/gdrive/disconnect` | admin |
| PUT / POST / DELETE | `/shipping/settings` · `/shipping/rates` · GET `/shipping/track?courier=&waybill=` · POST `/shipping/refresh` | admin (pengaturan) · selain hanya-lihat · API key |
| GET · PUT · DELETE · POST | `/snap` · `/snap/:id` · `/snap/:id` · `/snap/:id/sync` `{ from, to }`, `/snap/:id/test` | admin |
| GET | `/openapi.json` (spesifikasi OpenAPI 3) | publik |
| GET · PUT · POST | `/sso` · `/sso` · `/sso/scim-token` · GET `/auth/sso?email=` (publik) | admin |

Tanpa prefiks `/api`: `GET /auth/google` (masuk dengan Google), `GET /sso/:perusahaan/start`, `/sso/:perusahaan/oidc/callback`, `POST /sso/:perusahaan/saml/acs`, `GET /sso/:perusahaan/saml/metadata` (SSO), `/scim/v2/Users` (SCIM 2.0, token Bearer `scim_…`), `GET /sign/<token>` (halaman tanda tangan elektronik), `GET /cloud/gdrive` & `/cloud/gdrive/callback` (menghubungkan Google Drive), `POST /inbound/email/<token>` (webhook email masuk, JSON generik `{ from, subject, text, attachments: [{ filename, contentType, content(base64) }] }` atau format Postmark), `GET /feed/<token>/<tabel>.csv|json` dan `/feed/<token>/report/<kunci>.json` (filter `from`, `to`, `asOf`).

Aturan yang ditegakkan server: penggajian & data karyawan hanya admin; persetujuan tagihan dan persetujuan/penolakan klaim hanya admin; klaim harus disetujui sebelum dibayar dan tidak dapat diubah setelah disetujui. API key tidak dapat mengakses pengguna, audit, cadangan, pengaturan perusahaan, atau pengaturan email.

Webhook dikirim sebagai `POST` JSON `{ event: "invoices.create", coll, id, data, at }` dengan header `X-BukuKas-Event` dan `X-BukuKas-Signature: sha256=<HMAC-SHA256(body, secret)>`.

Perubahan transaksi di periode tertutup mengirim header `X-Close-Override` (password tutup buku, URL-encoded); tanpa itu server menjawab `423`.

Data akuntansi disimpan per catatan (`records`: faktur, pembayaran, akun, pelanggan, dll. sebagai JSON) dengan nomor revisi per perusahaan. Perhitungan buku besar & laporan tetap dilakukan di browser dari catatan tersebut.

## Catatan fitur lanjutan

- **Asisten AI** memanggil Claude API dari server dengan kunci di `ANTHROPIC_API_KEY`; data perusahaan dikirim ke API hanya sebatas hasil alat yang diminta model (dan gambar struk saat membaca struk). Bila model menolak suatu permintaan, server otomatis mencoba model cadangan. Data gaji disamarkan bagi pengguna tanpa akses gaji, dan transaksi dari modul yang tidak boleh dilihat pengguna disaring dari hasil pencarian. Pengguna tanpa akses Laporan tidak dapat memakai tanya-jawab.
- **WhatsApp Cloud API**: isi *Phone number ID* dan *access token* permanen dari Meta Business di Pengaturan › Integrasi. Pesan di luar jendela 24 jam memerlukan template yang disetujui Meta; isi nama template dengan satu variabel badan `{{1}}`.
- **Offline**: salinan data disimpan di IndexedDB perangkat dan dihapus saat keluar. Lampiran, email, AI, dan pengaturan perusahaan memerlukan koneksi.
- **e-Bupot & 1721-A1**: format XML mengikuti struktur impor e-Bupot; periksa kembali dengan versi aplikasi DJP yang berlaku sebelum diunggah.
- **Saran kategori AI & ringkasan bulanan** memakai server yang sama dengan Asisten AI (`ANTHROPIC_API_KEY`, batas permintaan per jam per perusahaan). Untuk saran kategori, yang dikirim ke API hanya keterangan/tanggal/jumlah mutasi yang dipilih, daftar nama akun & kontak, dan maksimal 60 contoh mutasi yang sudah dikategorikan. Untuk ringkasan, yang dikirim hanya angka ringkasan bulan itu.
- **Deteksi anomali** memakai aturan statistik sederhana (median/simpangan baku riwayat, rata-rata 6 bulan) sehingga dapat menghasilkan temuan yang ternyata wajar; tandai "wajar" agar tidak muncul lagi.
- **Kalender pajak** mengikuti ketentuan umum tenggat (PMK 81/2024); periksa kembali bila ada perubahan peraturan atau libur nasional tambahan (diatur di Pengaturan HR).
- **Lot/kedaluwarsa** dialokasikan FEFO (stok keluar mengambil lot paling cepat kedaluwarsa); produksi dan biaya pendaratan memperbarui HPP rata-rata produk.
- **Portal akuntan**: akuntan tetap terikat pada perusahaannya sendiri; saat membuka klien, perannya mengikuti peran yang diberikan klien (standar/hanya-lihat/admin). Pindah perusahaan ditolak bila masih ada perubahan offline yang belum terkirim.
- **Masuk dengan Google** memeriksa `aud`, `iss`, `exp`, nonce, dan `email_verified`; tidak membuat akun baru. Tautan Google dapat diputus di Keamanan & perangkat.
- **Web Push** hanya bekerja di HTTPS (atau `localhost`) dan di browser yang mendukung; di iPhone/iPad aplikasi perlu dipasang ke layar utama (iOS 16.4+).
- **Kotak masuk dokumen** memerlukan layanan email masuk (Postmark, Mailgun Routes, Cloudflare Email Workers, dll.) yang meneruskan email ke webhook. Alamat dan URL webhook bersifat rahasia; buat ulang bila bocor.
- **Feed data** memakai token di URL (setara password baca-saja) dan tunduk pada pembatasan IP perusahaan; Power BI Service yang menyegarkan dari cloud perlu IP-nya diizinkan bila pembatasan aktif.
- **PPh Final UMKM, nota retur, dan faktur masukan Coretax**: format impor/ekspor mengikuti struktur Coretax yang diketahui; periksa kembali dengan versi DJP yang berlaku.
- **Simulasi arus kas** adalah alat perencanaan berbasis jatuh tempo dan rata-rata 90 hari, bukan prediksi pasti.
- **Tanda tangan elektronik** BukuKas termasuk tanda tangan elektronik *tidak tersertifikasi* (UU ITE Pasal 11, PP 71/2019). Untuk dokumen yang mewajibkan tanda tangan tersertifikasi, gunakan PSrE berinduk Kominfo.
- **Impor marketplace**: nama kolom file ekspor berbeda antar-platform dan sering berubah; periksa pratinjau sebelum mengimpor.
- **SPT Masa PPN, SPT 1771, dan e-Meterai** adalah draf/alat bantu dari pembukuan, bukan pelaporan resmi. Isi dan laporkan di Coretax, cocokkan dengan e-Faktur yang diunggah, dan periksa dengan konsultan pajak. e-Meterai harus dibeli dan dibubuhkan melalui distributor resmi; BukuKas hanya mencatat nomor serinya.
- **Zakat** dihitung dengan metode aset lancar neto; nisab dan kebijakan pengecualian akun sebaiknya dikonfirmasi dengan amil zakat.
- **Aturan otomatisasi** berjalan di server; perubahan yang dibuat aturan tidak memicu aturan lain (mencegah perulangan), dan aturan harian dijalankan sekali per dokumen. Webhook hanya ke HTTPS.
- **Fitur UU PDP** adalah alat bantu pencatatan, bukan nasihat hukum. Anonimisasi tidak menghapus transaksi (wajib disimpan untuk keperluan pajak/akuntansi), tetapi menghapus identitas dan versi riwayat lama di server.
- **Cadangan cloud**: frasa sandi enkripsi disimpan di server agar cadangan terjadwal dapat berjalan (kunci S3 dan token Google juga); siapa pun yang menguasai server dapat membacanya. Simpan salinan frasa sandi di tempat lain — tanpanya cadangan tidak bisa dipulihkan. Google Drive memakai cakupan `drive.file`, sehingga aplikasi hanya melihat berkas yang dibuatnya.
- **Rolling forecast** adalah proyeksi statistik sederhana dari riwayat buku besar; sesuaikan angka secara manual untuk kejadian yang tidak tercermin di riwayat (kontrak baru, kenaikan harga, musim).
- **Koperasi**: persentase pembagian SHU dan dana-dana mengikuti AD/ART dan keputusan RAT; BukuKas hanya menghitung dan mencatat.
- **Tagihan properti**: sewa tanah/bangunan dikenai PPh final 10% (PP 34/2017) — oleh penyewa badan dipotong, oleh pemilik disetor sendiri bila penyewa orang pribadi.
- **Donasi**: sumbangan yang dapat dikurangkan dari penghasilan bruto pemberi mengikuti PP 93/2010 (dan zakat/sumbangan keagamaan wajib PP 60/2010); tanda terima BukuKas bukan bukti resmi untuk keperluan tersebut kecuali lembaga memenuhi syaratnya.
- **Biaya standar**: selisih standar adalah analisis manajemen; persediaan tetap dinilai dengan rata-rata tertimbang biaya aktual.
- **Analisis persediaan & RMA**: nomor seri tidak dicatat pada faktur, sehingga status "masih di stok" untuk nomor seri adalah perkiraan FEFO. Cadangan garansi (PSAK 57) adalah estimasi dari pengalaman klaim.
- **Pesangon & rekonsiliasi PPh 21**: perhitungan mengikuti PP 35/2021, PP 68/2009 (PPh final pesangon), dan PP 58/2023 (TER) sebagaimana dipahami; estimasi liabilitas imbalan kerja bukan penilaian aktuaria PSAK 24. Periksa dengan konsultan sebelum membayar.
- **Pengiriman, SNAP BI, dan SSO** diuji dengan layanan tiruan (mock); setiap bank/agregator/IdP bisa punya variasi jalur, kode layanan, atau atribut. Coba di sandbox penyedia sebelum dipakai di produksi. Kunci API, client secret, dan private key disimpan di server dan tidak pernah dikirim ke peramban.
- **SAML**: hanya assertion yang ditandatangani (RSA-SHA256/SHA1/SHA512, exc-c14n) yang diterima; assertion terenkripsi belum didukung. Admin tetap dapat masuk dengan password sebagai akses darurat saat SSO diwajibkan — lindungi dengan 2FA.
- **Persiapan pemeriksaan pajak** adalah simulasi uji yang lazim dipakai pemeriksa; hasilnya alat bantu, bukan kesimpulan hukum. Konsultasikan dengan konsultan pajak.
- **POJK 51**: konsumsi energi diperkirakan dari belanja ÷ harga rata-rata; ganti dengan data meter/struk bila tersedia. Faktor emisi default IPCC 2006 (BBM) dan faktor grid 0,87 kgCO₂e/kWh dapat diubah. Laporan keberlanjutan juga memerlukan narasi strategi & tata kelola dari manajemen.
- **Skor kredit** adalah heuristik dari riwayat pembayaran di BukuKas sendiri, bukan skor biro kredit (SLIK OJK/Pefindo).
- **Gabung data ganda** tidak dapat dibatalkan otomatis; buat cadangan lebih dulu. Rujukan di dokumen periode tertutup memerlukan password tutup buku.
- **Pajak tangguhan** adalah estimasi berdasarkan kelompok harta PMK 72/2023 (penyusutan fiskal mulai bulan perolehan). Entitas SAK EMKM tidak menerapkan pajak tangguhan. Jurnal pajak kini mengkredit Utang PPh 29 sebelum dikurangi PPh 22/25 — setelah setor, netkan dengan kredit pajaknya.
- **PBJT**: tanggal tenggat dapat diatur karena berbeda per perda; format SPTPD juga berbeda per daerah, jadi formulir di BukuKas adalah ringkasan untuk disalin ke sistem pemda.
- **Transaksi afiliasi**: uji ambang TP Doc memakai data tahun sebelumnya di BukuKas; selisih harga CUP bukan otomatis tidak wajar (perlu analisis kesebandingan). Dokumentasi TP lengkap tetap disusun konsultan.
- **PIB/PEB**: pembulatan bea masuk & PPN impor ke ribuan rupiah ke atas; aturan DHE (PP 36/2023 s.t.d.d. PP 8/2025, 100% selama 12 bulan untuk SDA) dapat diubah per PEB. Data resmi tetap dari CEISA.
- **Bank garansi & L/C** dicatat sebagai komitmen di luar neraca; hanya margin tunai dan provisi yang dijurnal.
- **Pemisahan tugas** memerlukan mode server (riwayat pembuat dokumen); konflik yang ditemukan bukan bukti kecurangan.
- **Kinerja pemasok** memakai bobot tetap: tepat waktu 40, kelengkapan 20, mutu 25, harga 15.
- **Asuransi**: underinsured ditandai bila nilai pertanggungan < 80% harga perolehan; nilai pengganti sebenarnya bisa berbeda.
- **Restoran**: bagi rata membagi qty tiap menu (pecahan) sehingga stok berkurang proporsional; struk dicetak per pembayaran. Layar dapur memuat ulang tiap 15 detik (bukan push real-time).
- **Sekolah**: tagihan dibuat tanpa PPN (jasa pendidikan); beasiswa dicatat sebagai potongan pendapatan. Dana BOS/hibah dicatat terpisah.
- **Waralaba**: royalti & dana pemasaran dikenai PPN; PPh 23 15% yang dipotong terwaralaba dicatat saat pembayaran diterima. Dana pemasaran dicatat sebagai kewajiban.
- **ECL** memakai tarif rugi historis/manual per umur; penghapusan piutang hanya dapat dibiayakan secara fiskal bila memenuhi Pasal 6(1)h UU PPh — cadangan & rugi penurunan nilai otomatis dikoreksi positif.
- **PSAK 72** disederhanakan: pengakuan bulanan garis lurus untuk kewajiban sepanjang waktu; komponen pembiayaan signifikan & imbalan variabel tidak dimodelkan.
- **CALK** hanya draf; kebijakan akuntansi dan pengungkapan wajib tetap ditelaah akuntan.
- **Dividen**: syarat investasi kembali untuk OP (PMK 18/2021) tidak diverifikasi otomatis; pengalihan saham hanya dicatat sebagai daftar pemegang saham (bukan jurnal).
- **Thin cap**: DER dari saldo akhir bulan rata-rata; utang usaha tanpa bunga sebaiknya tidak dipilih sebagai akun utang.
- **Investasi**: harga pasar diisi manual (tidak ada feed bursa); PPh final transaksi saham dicatat sebagai biaya transaksi.
- **PPh 26**: tarif P3B diisi pengguna per negara dan jenis penghasilan — tidak ada tabel P3B bawaan; draf e-Bupot bukan format unggah resmi.
- **Natura**: batas pengecualian sesuai PMK 66/2023 (bingkisan hari raya Rp3 jt/tahun, olahraga Rp1,5 jt/tahun, tempat tinggal Rp2 jt/bulan); proses ulang gaji bila natura dicatat setelah gaji diproses.
- **PPN KMS** memakai tarif efektif yang dapat diubah (bawaan 2,2%); periksa ketentuan tarif PPN terbaru.
- **KPI**: bonus dibagi proporsional terhadap pool; pembulatan ditanggung karyawan terakhir yang menerima bonus.
- **Hotel**: tarif kamar per reservasi (tanpa tarif dinamis/musim); check-out lebih awal membatalkan malam yang belum dilewati; deposit tamu dicatat lewat uang muka penjualan.
- **Klinik** bukan sistem rekam medis elektronik (tidak terhubung SATUSEHAT/BPJS); obat dikenai PPN 0% secara bawaan (`company.clinic.drugTax`).
- **Pertanian**: nilai wajar diukur manual per siklus; tanaman produktif (sawit, karet) dicatat sebagai aset tetap, bukan aset biologis.
- **Kontraktor**: pendapatan diakui sebesar tagihan termin (berdasarkan opname), bukan metode persentase penyelesaian biaya; PPh 4(2) dicatat sebagai nota kredit saat pemberi kerja memotong. Tarif mengikuti PP 9/2022 dan dapat ditimpa per kontrak.
- **Developer**: pendapatan diakui penuh saat serah terima (titik waktu); unit dengan pengendalian beralih sepanjang waktu (mis. apartemen inden tertentu) belum didukung. HPP unit diisi manual; BPHTB hanya simulasi.
- **Armada**: biaya per km belum memasukkan penyusutan & gaji pengemudi; pengingat servis memakai km odometer yang dicatat di perjalanan/servis.
- **Sales kanvas**: stok di mobil dicatat sebagai gudang tersendiri; selisih kas default ke akun piutang karyawan/beban lain-lain yang dipilih saat tutup rute.
- **Konsolidasi lanjutan** dihitung sebagai lapisan kertas kerja di atas laporan konsolidasi (tidak mengubah buku entitas); KNP memakai metode proporsional, ekuitas saat akuisisi diisi manual.
- **Derivatif**: nilai wajar tanpa diskonto & tanpa risiko kredit; lindung nilai dianggap efektif penuh — dokumentasi & uji efektivitas PSAK 71 tetap diperlukan.
- **Restitusi PPN**: batas waktu dihitung dalam hari kalender; imbalan bunga atas keterlambatan DJP tidak dihitung.
- **SPT OP** hanya draf; persentase NPPN diisi sesuai jenis usaha & kota, dan kredit PPh 22/23 diisi manual.
- **Helpdesk**: SLA dihitung dalam jam kalender (belum memakai jam kerja/hari libur); tiket dibuat oleh staf, belum dari email/portal pelanggan.
- **QC**: satu inspeksi per baris penerimaan/produksi; retur membuat kredit pemasok dengan harga perolehan baris penerimaan.
- **Arsip**: lampiran tetap disimpan di dokumen asalnya; pemusnahan dokumen setelah masa simpan dilakukan manual.
- **Travel**: pendapatan diakui saat kepulangan sebesar yang telah ditagih; biaya paket perlu ditandai proyek paket dan memakai akun Biaya Paket Dibayar di Muka agar ikut dibebankan saat pengakuan.
- **PSAK 24**: perhitungan aktuaria disederhanakan (tanpa tabel mortalita, manfaat pensiun saja); untuk laporan audit tetap gunakan laporan aktuaris independen dan masukkan hasilnya.
- **Revaluasi**: diterapkan per aset (bukan per kelompok aset sejenis seperti diwajibkan PSAK 16); pajak tangguhan atas surplus revaluasi belum dibentuk otomatis.
- **Kapitalisasi bunga**: tingkat kapitalisasi umum diambil dari jurnal bunga pinjaman bertanda pinjaman; penghasilan investasi sementara dari dana pinjaman spesifik diisi manual.
- **WAPU**: bukti pungut/potong dari bendahara disimpan sebagai lampiran pembayaran; PPh 22 bendahara 1,5% bawaan dapat diubah per kontrak.
- **PPh 15** memakai tarif efektif atas seluruh pendapatan akun terpilih; pemisahan pendapatan carter vs non-carter dilakukan lewat pemilihan akun.
- **Insentif pajak**: kelayakan fasilitas (notifikasi OSS, persyaratan PMK) tidak diverifikasi; tambahan pengurangan dihitung dari biaya bertanda proyek atau diisi manual.
- **LKPM**: kategori investasi ditebak dari nama akun aset tetap; jumlah TKA dari karyawan yang ditandai di profil LKPM; laporan diunggah manual di OSS.
- **Anjak piutang**: pembelian kembali faktur gagal bayar pada skema regres dicatat manual; faktur valuta asing belum dapat dialihkan.
- **Cash pooling**: sapu kas afiliasi diisi dari rekening koran (tidak ada koneksi host-to-host); PPh 23 atas bunga antar-perusahaan dicatat saat pembayaran.
- **Ruang data** memerlukan mode server; laporan dihitung saat dibuka (bukan snapshot); dokumen dari mode lokal (tersimpan di peramban) tidak dapat dibagikan.
- **Konveksi**: HPP aktual = biaya bertanda proyek pesanan dibagi potong lolos packing; persediaan bahan per pesanan tidak dilacak per gulungan.
- **Salon & laundry**: paket member dijual tunai tanpa PPN secara bawaan (jasa salon/spa dapat menjadi objek PBJT daerah — gunakan modul PBJT bila relevan); breakage sesi kedaluwarsa dicatat manual.
- **SPBU**: harga per liter per shift diambil dari pengaturan saat laporan dibuat; perlakuan PPN BBM mengikuti ketentuan pemasok dan tidak dihitung terpisah.
- **Percetakan**: jumlah plat buku memakai pendekatan per katern; harga kertas per plano & ongkos cetak diisi pengguna sesuai mesin.
- **Tukar faktur & kolektor**: jatuh tempo asli disimpan (`dueDateOrig`) saat dihitung ulang; komisi penagihan dihitung dari jumlah tertagih per periode dan dibukukan manual lewat tombol.
- **Rebate & klaim**: rebate bertingkat berlaku retroaktif atas seluruh volume; cadangan memakai pencapaian s.d. tanggal, bukan estimasi akhir periode. Klaim principal dihitung dari harga jual baris faktur.
- **Kawasan berikat**: dokumen BC dicatat manual (belum terhubung CEISA); bea masuk & PDRI yang ditangguhkan tidak dijurnal. Realisasi KITE memakai BOM barang jadi saat ini dengan metode FIFO dokumen impor.
- **Toko emas & outsourcing**: harga per kadar = harga emas murni × kemurnian; tagihan outsourcing membaca penggajian periode yang sama, jadi penggajian harus diproses lebih dulu.
- **Belanja modal & titik impas**: penyusutan garis lurus untuk penghematan pajak; IRR dengan bisection (tidak terdefinisi bila arus kas tidak berganti tanda). Per produk, biaya variabel = jumlah terjual × HPP satuan saat ini, bukan HPP historis.
- **Kas opname & perencanaan pajak**: selisih kas dijurnal pada tanggal opname; proyeksi PPh badan menyetahunkan laba secara linear (pendapatan musiman sebaiknya disesuaikan lewat simulasi), koreksi fiskal diambil dari pengaturan koreksi fiskal.
- **Whistleblowing** memerlukan mode server; tautan publik dapat diganti (rotasi) sehingga tautan lama tidak berlaku; batas kiriman per IP disimpan di memori dan hilang saat server dimulai ulang.
- **Roster**: satu jadwal per karyawan per bulan; hari libur nasional tidak otomatis ditandai. **PKWT**: kompensasi dibayar lewat penggajian periode yang dipilih; batas 5 tahun dihitung dari rantai kontrak karyawan yang sama.
- **DPLK & bonus**: iuran DPLK karyawan mengurangi penghasilan bruto PPh 21 sebagai iuran pensiun; cadangan bonus dihitung rata dari sisa bulan, selisih saat realisasi masuk beban bulan pembayaran.
- **Amil zakat**: hak amil dialokasikan per periode (sekali per rentang tanggal); dana nonhalal tidak dapat dipakai untuk operasional amil — validasi ini berupa peringatan saldo, bukan pemblokiran penggunaan.
- **BUMDes**: laba per unit memakai kelas lokasi pada baris transaksi; pembagian hasil usaha dari laba seluruh BUMDes tahun itu (belum dipotong pajak otomatis — isi laba setelah pajak bila sudah dihitung).
- **Emisi**: estimasi dari belanja memakai harga satuan rata-rata; faktor emisi bawaan bersifat indikatif dan sebaiknya diganti dengan faktor resmi terbaru (ESDM/KLHK). Lingkup 3 belum dihitung.
- **Kanal & reseller**: biaya kanal hanya beban yang tercatat pada dokumen penjualan itu sendiri; potongan marketplace yang dicatat terpisah (mis. lewat rekening koran) tidak teralokasi ke kanal. **Tender**: segel bersifat prosedural di aplikasi (pengguna dengan akses basis data tetap dapat membaca data mentah). **HET**: kasir (POS) belum memeriksa HET — pelanggaran tetap terlihat di laporan.
- **Perbaikan**: rute developer properti dipindah ke `#/realestate` karena bentrok dengan halaman Developer API di Pengaturan; fungsi `stockMoves` ganda yang membuat laporan Kartu Stok kosong telah diganti nama.
- **Perjalanan dinas & ESOP**: uang harian di atas batas wajar dapat menjadi objek PPh 21 (tidak dihitung otomatis). Beban ESOP dibukukan dengan tombol *Bukukan beban* per tanggal (mis. akhir bulan); nilai wajar dihitung saat pemberian dan tidak diukur ulang.
- **APU-PPT**: daftar terduga diisi manual dari DTTOT/DPPSPM terbaru; kecocokan nama bersifat indikatif dan harus diverifikasi dengan tanggal lahir/identitas. LTKT dihitung dari penerimaan tunai (akun kas atau metode tunai) per pelanggan per hari; laporan dikirim sendiri ke goAML.
- **Produk bersama & recording**: proses bersama tidak dapat diubah setelah dibukukan; koreksi dengan stok opname atau jurnal umum. Pakan dari gudang dicatat sebagai stok opname berkurang dengan akun lawan aset biologis.
- **Buku paralel**: penyesuaian tidak masuk buku besar lokal, laporan, maupun pajak; akun laba rugi sebelum awal periode ditampilkan sebagai laba ditahan. **Konfirmasi saldo** memerlukan mode server; saldo dan rincian dokumen yang dikirim dibekukan saat tautan dibuat.
- **Dokumen TP**: pembanding diisi manual dari basis data komersial; rentang memakai kuartil interpolasi linear (QUARTILE.INC) dari rata-rata sederhana nilai tiga tahun setiap pembanding.
- **Perbaikan**: modul perjalanan dinas memakai rute `#/biz-trips` karena `#/travel` sudah dipakai modul travel umrah, dan nama fungsi yang bentrok dengan modul umrah, armada, AI, dan donatur telah diganti; uji baru `test/globals.test.js` mencegah deklarasi global & rute ganda antar-skrip.
- **Akad syariah**: perlakuan mengikuti PSAK 102 (murabahah, metode anuitas/proporsional untuk margin), PSAK 107 (ijarah), dan PSAK 105/106 (mudharabah/musyarakah) secara ringkas; fatwa DSN-MUI dan ketentuan OJK spesifik produk tidak diperiksa otomatis.
- **Covenant**: definisi rasio mengikuti rumus umum; sesuaikan dengan definisi di perjanjian kredit (mis. pos yang dikecualikan dari EBITDA). Angsuran memakai jadwal pinjaman di modul Treasuri.
- **Metrik langganan**: MRR hanya dari faktur yang terhubung ke langganan; diskon atau nota kredit terpisah tidak mengurangi MRR. CAC diisi manual.
- **Perencanaan persediaan**: ramalan memerlukan minimal 6 bulan riwayat untuk pemilihan metode; produk baru memakai rata-rata. Cadangan NRV dihitung dari diskon per kelompok umur stok yang dapat diubah, bukan dari harga jual aktual setelah tanggal neraca.
- **Pertambangan**: tarif royalti bawaan untuk batubara IUP; IUPK/PKP2B dan mineral memakai tarif manual. Dasar pengenaan memakai harga jual yang diisi (pastikan tidak di bawah HBA/HPB). Jaminan reklamasi di bank dicatat terpisah.
- **Klaim BPJS**: integrasi langsung ke aplikasi E-Klaim/V-Claim belum ada; kode & tarif INA-CBG diisi manual dan diingat per kode. Obat pada klaim tetap mengurangi stok seperti tagihan pasien biasa.
- **Rencana biaya SDM**: simulasi memakai komponen gaji tetap (tanpa lembur/variabel); realisasi tahun lalu disetahunkan bila data penggajian kurang dari 12 bulan.
- **Hibah & PSAK 58**: hibah terkait aset disajikan sebagai pendapatan tangguhan (bukan pengurang aset). Operasi dihentikan memakai proyek/lokasi yang ditandai; pajak atas operasi dihentikan tidak dipisahkan otomatis.
- **Properti investasi**: satu kebijakan (biaya atau nilai wajar) untuk seluruh properti; mengganti model setelah ada properti tidak menyajikan ulang periode lalu.
- **Pilar 2**: perhitungan disederhanakan (tanpa penyesuaian GloBE rinci seperti pajak tangguhan yang disesuaikan, recapture, atau alokasi pajak lintas yurisdiksi); data yurisdiksi lain diisi dari paket pelaporan grup. **XBRL**: elemen bawaan adalah subset idx-cor; validasi formal taksonomi OJK/IDX tetap dilakukan di aplikasi pelaporan resmi.
- **Uji cut-off**: nilai barang dikirim memakai harga pesanan atau harga jual produk; penyesuaian dibalik otomatis pada hari berikutnya.
- **Audit internal**: pemisahan penyusun & penelaah memakai nama pengguna. **Kartu korporat**: format CSV tagihan bank berbeda-beda; kolom yang dibaca adalah tanggal, merchant, jumlah, kategori.
- **Gadai**: tarif sewa modal, LTV, dan bea lelang dapat diatur; perhitungan periode 15 hari dibulatkan ke atas. Uang kelebihan lelang yang tidak diambil tetap tercatat sebagai utang (penyaluran ke dana sosial dicatat manual).
- **Perusahaan pembiayaan**: pendapatan diakui dengan suku bunga efektif atas investasi neto; cadangan memakai tarif per kolektibilitas (pendekatan sederhana ECL); kelebihan hasil penjualan agunan di atas utang konsumen dianggap langsung dikembalikan ke konsumen.
- **Metode ekuitas**: nilai wajar aset neto asosiasi diisi saat perolehan (tanpa alokasi per aset); laba belum terealisasi dihitung dari laba dalam persediaan akhir yang diisi per periode. **Provisi**: tingkat diskonto satu tarif per provisi; aset kontinjensi tidak diakui (hanya diungkapkan).
- **Rawat inap**: pindah kamar pada hari yang sama dihitung satu hari pada kelas akhir. Paket INA-CBG diisi manual (tanpa grouper). Honor dokter memakai PPh 21 bukan pegawai per pembayaran.
- **P2P lending**: dana pemberi dana di escrow disajikan dengan liabilitas yang sama besar; risiko gagal bayar ditanggung pemberi dana (tanpa asuransi kredit). Pelaporan ke Pusdafil belum ada. **Uang elektronik**: ringkasan harian diimpor dari sistem penerbit; saldo per pengguna tidak disimpan.
- **Aset kripto**: tarif PPh 22 final dan PPN dapat diubah dan perlu dicocokkan dengan PMK terbaru; transaksi harus dicatat kronologis per koin. Model pengukuran tidak dapat diubah setelah ada penilaian. Penambangan dan staking belum didukung.
- **Asuransi umum**: pendekatan alokasi premi untuk kontrak ≤ 1 tahun (tanpa model pengukuran umum, diskonto, atau penyesuaian risiko); IBNR memakai persentase premi diperoleh, bukan metode chain-ladder; reasuransi hanya proporsional (quota share). Pembatalan polis belum didukung.
- **Perkebunan sawit**: penyusutan TM garis lurus tanpa nilai sisa; biaya bersama PKS dialokasikan ke CPO dan PK menurut nilai jual acuan yang diatur, bukan harga pasar harian. Aset biologis (TBS di pohon) tidak diukur pada nilai wajar.
- **Manajer investasi**: portofolio efek reksa dana tidak dicatat per efek — NAB dihitung dari nilai aset bruto yang diisi. **Broker**: hari bursa = Senin–Jumat (libur bursa belum diperhitungkan); dana nasabah di RDN tidak dicatat sebagai aset perusahaan efek.
- **BPR**: pendapatan bunga kredit diakui saat diterima (basis kas, sesuai praktik BPR untuk kredit bermasalah); kolektibilitas hanya berdasarkan hari tunggakan. KPMM merupakan perkiraan sederhana (modal = aset − liabilitas, ATMR = kredit neto PPAP). Laporan SLIK/APOLO belum ada.
- **PPh 22 pedagang online**: omzet diambil dari dokumen penjualan hasil impor marketplace; tarif dan batas omzet dapat diubah sesuai peraturan terbaru. **Agensi iklan**: PPh 23 dicatat sebagai perkiraan pada faktur — pemotongan aktual dicatat saat penerimaan pembayaran.
- **Apotek**: register psikotropika/narkotika dihitung dari mutasi stok (bukan kartu stok terpisah); saldo akhir dihitung mundur dari stok saat ini. **PBF**: audit penyaluran hanya memeriksa jenis sarana, masa izin, dan HET — CDOB/e-report BPOM belum terhubung.
- **Ekspedisi**: pengembalian ongkir tunai untuk kiriman hilang belum ditangani otomatis (ganti rugi dicatat sebagai klaim). **Gudang 3PL**: stok titipan dihitung dalam palet, bukan per unit/lokasi rak.
- **Notaris/PPAT**: PPh 21/23 atas honorarium belum dihitung; perkiraan BPHTB memakai satu NPOPTKP per kantor. **Kantor hukum**: PPh 23 dicatat sebagai perkiraan pada faktur.
- **Migas**: satu harga per bulan untuk seluruh lifting, 100% participating interest, tanpa investment credit/insentif; biaya dapat dipulihkan diisi per bulan (bukan ditarik otomatis dari buku besar). **IPP**: satu PPA per pembangkit, penyusutan bulanan penuh sejak bulan COD, tanpa eskalasi tarif atau kurs komponen USD.
- **Dealer kendaraan**: PPnBM/pajak kendaraan tidak dihitung ulang saat penjualan (diambil dari harga perolehan); satu perusahaan leasing per unit. **Bengkel resmi**: suku cadang klaim dinilai pada biaya standar produk.
- **Pelayaran**: satu tarif PPh 15 (default 1,2% dalam negeri), belum mencakup tarif perusahaan pelayaran luar negeri 2,64%. **PBM**: upah TKBM dihitung per satuan muatan saja (tanpa upah per jam/gang).
- **MLM**: BV diambil dari seluruh faktur pelanggan distributor; tanpa batas bonus (capping); tarif lebih tinggi untuk penerima tanpa NPWP hanya berupa pengaturan. **Penerbit**: HPP memakai biaya rata-rata pada produk; cadangan retur tidak dibalik otomatis.
- **ISP**: sewa menara/backbone tidak dimodelkan terpisah; isolir dilakukan manual dari daftar usulan. **Perguruan tinggi**: pendapatan UKT diakui sama rata per bulan semester; hibah tanpa anggaran multi-tahun per pos.
- **Pabrik rokok**: tarif cukai, HJE, pajak rokok, dan PPN hasil tembakau diisi manual per merek (belum ada tabel tarif PMK per golongan); pita rusak belum dimintakan penggantian. **MMEA**: cukai dibebankan langsung saat pelunasan (tidak dikapitalisasi ke persediaan); kuota pembelian per izin belum dibatasi.
- **Gym**: pengakuan iuran per bulan kalender (bukan harian); pembatalan kontrak & pengembalian iuran belum ditangani. **Bioskop**: rekap penjualan per hari (bukan per transaksi tiket); bagi hasil film memakai satu tingkatan per minggu tanpa batas minimum (floor/house nut).
- **PO bus**: satu trayek per perjalanan tanpa penumpang naik-turun di tengah rute; komisi agen tanpa PPh 23. **Perikanan tangkap**: satu persentase bagi hasil per trip (tanpa skema bagi hasil kotor); pajak atas penghasilan ABK belum dihitung.
- **Laboratorium**: satu reagen per pemeriksaan dari formulir (beberapa reagen hanya lewat data); belum ada paket/panel pemeriksaan. **Optik**: plafon BPJS bawaan perlu disesuaikan dengan ketentuan terbaru; garansi hanya dicatat tanggalnya.
- **Penggilingan padi**: refraksi memakai rumus standar sederhana (tanpa tabel rafaksi per mutu); produk sampingan dinilai pada harga jual tanpa dikurangi biaya penjualan. **Resi gudang**: hak jaminan hanya dicatat (tanpa integrasi sistem informasi SRG/Bappebti); susut komoditas selama penyimpanan belum dihitung.
- **Operator marketplace**: penyelesaian otomatis setelah N hari hanya ditandai (diproses manual); PPh 22 disetor lewat modul pajak umum. **Agen properti**: satu agen per listing; komisi co-broke tanpa PPN/PPh 23 pada tagihan.
- **Air bersih**: angka meter mundur (ganti meter) belum didukung; denda tetap per rekening (bukan persentase). **Parkir**: rekap per hari per lokasi (bukan per transaksi karcis); tarif progresif per jam hanya sebagai catatan setoran.
- **Limbah B3**: manifes dicatat manual (belum terhubung Festronik KLHK); biaya pengangkutan sendiri tidak dimodelkan. **Biro tiket**: PPN atas markup memakai satu tarif yang dapat diatur; komisi dari maskapai (model komisi) belum dipisahkan dari markup.
- **Money changer**: satu kas valas (tanpa pemisahan per cabang/kasir); pelaporan LTKT/KUPVA ke BI/PPATK belum dibuat otomatis. **Remitansi**: satu mata uang float per mitra; kurs mitra diisi manual per kiriman.
- **Koperasi susu**: satu harga dasar untuk semua peternak (tanpa harga per kelompok/TPK); potongan dibatasi nilai susu tanpa sisa terbawa ke periode berikut. **Broiler**: satu siklus berjalan per plasma; harga kontrak sapronak dan ayam hidup satu tingkat (tanpa tabel bobot).
- **Pasar**: unit disegel tidak ditagih selama disegel; PPh 4(2) atas sewa yang dipotong penyewa dicatat lewat pembayaran biasa. **Bank sampah**: tanpa bagi hasil keuntungan ke nasabah; selisih harga disajikan neto pada satu akun pendapatan.
- **Film**: modal investor yang tidak kembali sampai akhir masa edar tetap sebagai utang sampai diselesaikan manual; PPh atas bagi hasil investor belum dipotong. **Label musik**: PPh 21 bukan pegawai dihitung per transaksi tanpa akumulasi setahun; laporan agregator diinput manual (belum impor berkas CSV).
- **Agen LPG / depot air**: tabung/galon tidak dipisah antara kosong dan isi; stok isi dalam satuan tabung/galon dengan biaya rata-rata; kuota dihitung per bulan kalender. **TPI**: utang ke nelayan dilacak per lot (bukan subledger pemasok); satu tarif retribusi untuk semua jenis ikan. **RPH**: kurban titipan satu hewan per kelompok; hasil sampingan dijual tunai/faktur tanpa persediaan.
- **Apartemen**: denda dihitung dari seluruh tunggakan dan berbunga bulanan; sinking fund diterima ke rekening operasional (tanpa rekening terpisah otomatis). **SPKLU**: rekap harian diinput manual (belum terhubung OCPP/aplikasi); satu tarif per kWh untuk semua jenis charger.
- **Rumah duka**: dana perawatan diakui rata per bulan tanpa memperhitungkan nilai waktu uang; pemakaman di kavling milik pihak lain tidak dimodelkan; layanan duka tanpa PPN. **P3MI**: plafon satu angka untuk semua negara/jabatan; jasa penempatan tanpa PPN/PPh; dokumen SIP2MI/e-PMI BP2MI belum terhubung.
- **Bimbel**: satu tarif honor per jam untuk semua pengajar; PPh 21 bukan pegawai dihitung per pembayaran tanpa akumulasi setahun; paket tanpa cuti/pembekuan. **Daycare**: iuran penuh tanpa prorata untuk anak yang masuk atau keluar di tengah bulan; uang pangkal tidak dapat dikembalikan.
- **Ayam petelur**: pullet dibeli siap bertelur (fase pemeliharaan/grower tidak dimodelkan); deplesi masuk HPP langsung, bukan ke biaya persediaan telur; satu persediaan pakan untuk semua kandang. **Roastery**: biaya gas/tenaga sangrai tidak dikapitalisasi ke kopi sangrai; tanpa blend dari beberapa lot.
- **Klinik hewan**: rekam medis tanpa lampiran (foto/hasil lab); satu tarif pet hotel per jenis hewan. **Galeri**: jenis potongan PPh mengikuti karya pertama penitip saat pembayaran; buyer's premium tanpa PPN.
- **Pialang asuransi**: PPh 23 atas komisi yang dipotong penanggung belum dimodelkan; premi dibayar penuh tanpa cicilan. **Biro jasa**: biaya pembayaran Samsat yang melebihi titipan sementara tampil sebagai saldo negatif titipan sampai berkas diserahkan.
- **Dapur SPPG**: satu batas biaya bahan per porsi untuk semua jenis penerima; pemakaian bahan dicatat sebagai nilai total, bukan per bahan/menu. **Coworking**: kuota jam tidak terbawa ke bulan berikutnya; paket tanpa prorata untuk anggota yang masuk atau berhenti di tengah bulan.
- **Feedlot**: biaya pakan dibagi rata per ekor, bukan menurut bobot atau hari pemeliharaan; tanpa penilaian aset biologis pada nilai wajar (PSAK 69). **Walet**: alokasi biaya ke grade memakai harga acuan tetap; sarang dari panen yang berbeda tidak dapat digabung dalam satu proses grading.
- **Pengepul**: potongan kadar air memakai rumus setara kadar standar tanpa tabel refaksi khusus pabrik; uang muka tanpa bunga/bagi hasil. **Alat berat**: PPh 23 atas sewa yang dipotong penyewa belum dimodelkan; HM per unit tanpa penggantian meter rusak.
- **Asosiasi**: iuran tahunan untuk tahun kalender tanpa prorata anggota baru; SKP dihitung dari kehadiran seminar internal saja. **Beasiswa**: pencairan nominal tetap per semester; dana yang tidak terpakai tidak dapat dialihkan antarprogram.
- **Pabrik tahu/tempe**: rendemen standar satu angka per produk; ampas tidak menanggung biaya produksi. **Bakery titip jual**: satu harga titip per jenis roti untuk semua toko; roti sisa yang masih layak tidak dapat dititipkan ulang ke toko lain.
- **Kebun karet**: harga acuan bagi hasil satu angka untuk semua blok; selisih taksiran kebun dan berat kering hasil uji pabrik ditampilkan tetapi tidak dijurnal sebagai susut terpisah. **Pembibitan**: tanpa penilaian aset biologis pada nilai wajar (PSAK 69); kelompok umur dihitung dari tanggal semai batch.
- **Game center**: satu tarif per kelas tanpa paket jam/promo; saldo member tidak kedaluwarsa. **Studio foto**: honor fotografer satu orang per booking; tanpa PPN atas jasa foto dan sewa alat.
- **Ortodonti**: jadwal cicilan rata dengan jatuh tempo tanggal 10; tanpa denda tunggakan; persentase refund satu angka untuk semua paket. **Kos-kosan**: listrik dari meteran per bulan tanpa tarif bertingkat; sewa bulanan tanpa prorata saat check-out di tengah bulan; denda dihitung sekali per tagihan pada tanggal penagihan denda.
- **Tambak udang**: biomassa hanya dari sampling terakhir dikurangi panen setelahnya; tanpa penilaian aset biologis pada nilai wajar (PSAK 69); satu persediaan pakan untuk semua kolam. **Hidroponik**: listrik & tenaga kerja tidak dialokasikan ke siklus tanam; satu rak hanya satu siklus berjalan; langganan tanpa jeda/cuti.
- **Penggergajian kayu**: rendemen dan harga grade satu angka per grade; grade terakhir menampung selisih pembulatan alokasi. **Mebel custom**: provisi garansi satu persentase untuk semua pesanan; tanpa PPN atas pesanan.
- **Pesantren**: satu tarif syahriah & makan untuk semua santri tanpa beasiswa/potongan; uang pangkal dibagi rata per bulan masa studi. **Keuangan masjid**: dua dana (bebas & pembangunan) tanpa dana terikat lain seperti zakat; tanpa laporan ISAK 35 lengkap.
- **Desa wisata**: satu tarif tiket dewasa/anak tanpa tarif hari libur; porsi bagi hasil tetap dari neto. **Cold storage**: tarif sewa satu angka untuk semua jenis barang/suhu; biaya listrik ruang pendingin tidak dialokasikan ke pelanggan.
- **Jamur tiram**: taksiran hasil per baglog satu angka per batch; tanpa jadwal masa produktif otomatis (afkir dicatat manual). **Lebah madu**: pecah koloni tidak menambah nilai aset; nilai koloni mati memakai rata-rata semua lokasi; madu di atas batas kadar air hanya ditandai, tidak dipisahkan stoknya.
- **Minyak atsiri**: harga titipan linier per poin PA tanpa tabel harga eksportir; biaya uji lab tidak dicatat terpisah. **Batik tulis**: satu lembar kain mori per batik; tahap pewarnaan tidak dapat diulang; komisi galeri satu persentase per titipan.
- **Batako & paving**: pemakaian bahan dicatat aktual per cetakan tanpa resep standar; biaya truk pengiriman dicatat sebagai beban biasa. **Galian C**: material yang ditambang dianggap langsung terjual (tanpa stockpile); biaya alat berat dibagi rata per m³ untuk semua jenis material.
- **Dive center**: satu harga per peserta per trip tanpa paket kamar/makan; sewa alat tanpa deposit. **Sekolah mengemudi**: tanpa jadwal/booking slot mobil; titipan ujian satu nominal untuk semua golongan SIM.
- **Garam rakyat**: harga acuan satu angka per kualitas untuk bagi hasil & alokasi; bagi hasil dibayar tunai (tanpa bagi hasil natura). **Ikan asin & kerupuk**: satu jenis bahan basah per produk; batch ditolak seluruhnya (tanpa penolakan sebagian).
- **Aqiqah & qurban**: tanpa kematian/penyusutan hewan sebelum dipakai; Iduladha diisi manual per penabung; HPP patungan sapi dibagi rata per bagian. **Penetasan telur**: telur infertil dijual tunai tanpa faktur; biaya batch dibagi rata ke DOC baik dan afkir; tanpa sortir jenis kelamin DOC.
- **Maggot BSF**: sampah organik tidak bernilai persediaan; satu biopond satu siklus berjalan; maggot segar tanpa umur simpan. **Daur ulang plastik**: dua grade per proses; susut tidak dijual sebagai residu; harga acuan grade sama untuk semua jenis plastik.
- **Panel surya**: cicilan hanya jadwal informasi pada satu faktur (tanpa bunga); estimasi penghematan memakai satu tarif listrik dan produksi tetap per kWp. **Sumur bor**: hanya satu titik berair per kontrak; pipa di titik kering dianggap tidak dapat diangkat kembali; tagihan memakai meter aktual, bukan target kedalaman.
