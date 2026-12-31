# UD. HIKAM: Aplikasi Inventori & Kasir

Toko furniture (springbed, lemari, rak, dll.) & sembako.

Frontend di **GitHub Pages**, backend di **Google Apps Script**, database di **Google Spreadsheet**, foto di **Google Drive**.

```
toko-inventori/
├─ apps-script/   ← disalin ke editor Apps Script (backend)
├─ docs/          ← di-hosting di GitHub Pages (frontend, termasuk img/ logo, manifest & sw.js)
└─ dev/           ← uji coba lokal tanpa Google (opsional)
```

## Fitur

- Login **admin** & **kasir**, jumlah karyawan bebas (tambah/nonaktifkan di menu Pengguna)
- Barang dengan **banyak satuan** (pcs, pak, dus…), harga jual per satuan, barcode per satuan, **maks 3 foto** (Google Drive)
- **Pembayaran Tunai, Transfer, atau Tunai + Transfer** (gabungan). Rekening tujuan dipilih dari daftar rekening toko, kembalian hanya dihitung dari uang tunai. Dashboard & laporan memisahkan uang tunai (laci) dan transfer (bank).
- **Keranjang pending**: tahan keranjang (⏸ Tahan), layani pelanggan lain, lalu lanjutkan nanti dari 📋 Pending. Stok tidak dikurangi, tapi ada peringatan jika barangnya sedang di keranjang pending. Terhapus otomatis setelah dibayar atau setelah 7 hari.
- **Filter kategori & urutan** berupa dropdown (nama, stok, harga, terbaru) di halaman Barang & Kasir
- **Kasir/POS**: cari nama/kode, **scan barcode pakai kamera HP** atau scanner USB/Bluetooth, diskon per barang & per nota (Rp atau %), kembalian
- **Pembelian / stok masuk** dari supplier, harga beli otomatis diperbarui
- **Hutang & piutang**: bayar 0 atau sebagian (DP) otomatis tercatat sebagai hutang, cicilan bisa tunai atau transfer, jatuh tempo, cicilan dengan keterangan, bayar gabungan per pelanggan, tagih lewat WhatsApp
- **Pengantaran barang**: alamat & jadwal antar, **ongkir**, status *Perlu diantar → Di perjalanan → Diterima*, nama sopir, link Google Maps, kabari pelanggan via WhatsApp, **Surat Jalan** (tanpa harga + tanda tangan), tagih sisa pembayaran saat barang tiba
- Struk: **cetak** (58/80 mm) & **kirim WhatsApp**
- Pembatalan transaksi (admin, stok dikembalikan), stok opname
- **Arsip bulanan otomatis** ke spreadsheet terpisah + laporan tahunan yang menggabungkan semua arsip
- Kasir **tidak bisa melihat harga beli / laba** (disaring di server)
- **Bisa di-install** sebagai aplikasi (PWA): ikon UD. HIKAM di daftar aplikasi HP/laptop, terbuka layar penuh tanpa address bar
- Backup mingguan otomatis

## Langkah 1: Backend (Google Apps Script)

1. Buka <https://script.google.com>, lalu klik **New project**. Beri nama, misalnya `API Toko`.
2. Buat file sesuai isi folder `apps-script/`:
   - `Code.gs`, `Setup.gs`, `Master.gs`, `Transaksi.gs`, `Arsip.gs`, `Pengiriman.gs`. Klik **+**, pilih **Script**, ketik nama tanpa `.gs`, lalu tempel isinya.
   - `appsscript.json`: buka **Project Settings** (ikon ⚙️), centang **Show "appsscript.json" manifest file in editor**, lalu ganti isinya.
3. Di editor, pilih fungsi **`setup`** lalu klik **Run**. Izinkan akses ke Drive & Spreadsheet saat diminta.
   Fungsi ini membuat folder `Toko/` di Drive (berisi `Toko_Utama`, `Arsip/`, `Foto_Barang/`, `Backup/`), akun admin, dan trigger otomatis.
4. Klik **Deploy**, pilih **New deployment**, lalu klik ⚙️ dan pilih **Web app**:
   - *Execute as*: **Me**
   - *Who has access*: **Anyone**
5. Klik **Deploy**, lalu salin **Web app URL** (berakhiran `/exec`).

> Setiap kali kode `.gs` diubah, buka **Deploy**, pilih **Manage deployments**, klik ✏️, lalu pilih **Version: New version** dan **Deploy**. URL tetap sama.

## Langkah 2: Frontend (GitHub Pages)

1. Edit `docs/js/config.js`, lalu ganti `API_URL` dengan URL dari langkah 1.5.
2. Upload seluruh isi repositori ini ke GitHub.
3. Buka **Settings**, pilih **Pages**. Di bagian *Source* pilih **Deploy from a branch**, branch `main`, folder **`/docs`**, lalu klik Save.
4. Buka `https://USERNAME.github.io/NAMA-REPO/`.
5. Login dengan **admin / admin123**, lalu **segera ganti password** di menu Akun Saya.
6. Buka **Pengaturan** dan isi **rekening bank** UD. HIKAM, satu rekening per baris, misalnya `BRI 1234567890 a.n. UD. HIKAM`.

### Tips barang furniture

- Ukuran/warna yang berbeda (springbed 160x200 vs 180x200) dibuat sebagai **barang terpisah** supaya stoknya terpisah. Bedakan dengan nama, misalnya `Springbed Central 160x200`.
- Satuan dasar furniture biasanya `unit` atau `set`. Fitur multi satuan lebih cocok untuk sembako (pcs → dus, kg → karung).
- Kategori bawaan: Springbed, Kasur, Lemari, Rak, Meja, Kursi, Sofa, Divan, Sembako. Kategori baru bisa diketik bebas.

### Install aplikasi di HP / laptop

- **Android (Chrome / Edge / Samsung Internet):** buka aplikasi, lalu tekan tombol **📲 Install aplikasi** (di halaman login, Menu, atau Akun Saya), atau buka menu **⋮ → Instal aplikasi**. Aplikasi muncul di daftar aplikasi HP seperti aplikasi biasa.
- **Laptop (Chrome / Edge):** klik ikon install ⊕ di ujung kanan address bar, atau tombol **📲 Install aplikasi** di menu samping.
- **iPhone / iPad:** buka di **Safari**, tekan **Bagikan ⬆︎**, lalu pilih **Tambah ke Layar Utama**.

Pembaruan dari GitHub otomatis terpakai saat aplikasi dibuka dengan internet. Tidak perlu install ulang.

Scan kamera hanya jalan di **https** (GitHub Pages sudah https). Pertama kali scan, izinkan akses kamera.

## Struktur database (sheet di `Toko_Utama`)

| Sheet | Isi |
|---|---|
| Users | akun login (password di-hash SHA-256 + salt) |
| Barang | data barang, stok (dalam satuan dasar), harga beli, ID foto |
| Barang_Satuan | satuan per barang: isi, harga jual, barcode |
| Pelanggan / Supplier | kontak |
| Transaksi | header nota JUAL/BELI: total, dibayar, sisa, status, keterangan |
| Transaksi_Detail | isi nota (nama & harga disalin, tidak berubah jika harga barang diganti) |
| Pembayaran | DP & cicilan hutang (tunai / transfer + rekening) |
| Keranjang_Pending | keranjang yang ditahan (belum dibayar) |
| Pengiriman | jadwal antar, alamat, ongkir, sopir, status pengantaran |
| Stok_Log | perubahan stok selain penjualan (pembelian, opname, batal) |
| Pengaturan | nama toko, batas diskon kasir, dll |
| Arsip_Index | daftar file arsip bulanan |
| Rekap_Bulanan / Rekap_Barang_Bulanan | ringkasan per bulan untuk laporan cepat |

**Jangan mengedit sheet transaksi secara manual.** Semua perubahan lewat aplikasi supaya stok & hutang tetap sinkron. Mengubah nama toko, menambah kategori, dll. bisa dilakukan dari aplikasi.

### Arsip bulanan

- Setiap **tanggal 1 jam 01.00**, transaksi bulan lalu otomatis direkap lalu dipindah ke `Arsip/YYYY/Arsip_YYYY-MM`.
- Nota yang **masih hutang** atau **belum selesai diantar** tidak dipindah. Nota itu tetap di file utama sampai lunas, lalu ikut diarsip ke file bulan asalnya.
- Data disalin dan **diverifikasi dulu**, baru dihapus dari file utama.
- Riwayat & laporan membaca arsip secara otomatis. Rentang beberapa bulan dimuat paralel (±1–3 detik per bulan).
- Jika trigger gagal, dashboard admin menampilkan peringatan. Klik **Laporan & Arsip**, lalu **Tutup bulan sekarang**.

## Memperbarui aplikasi (jika ada versi baru)

1. **Apps Script**: salin ulang semua file `.gs`, termasuk file baru jika ada. Jalankan **`setup`** sekali, karena sheet dan kolom baru ditambahkan otomatis tanpa menghapus data. Lalu buka **Deploy → Manage deployments → ✏️ → Version: New version → Deploy**.
2. **GitHub**: upload ulang isi folder `docs/`, tapi **jangan timpa `docs/js/config.js`** yang sudah berisi URL Anda.

## Reset / rollback data (mulai dari nol, akun tetap)

Gunakan setelah masa uji coba, atau jika ingin mengosongkan data:

1. Di editor Apps Script, pilih fungsi **`resetDataKecualiUser`**, lalu klik **Run**.
2. **Dihapus:** barang, satuan, transaksi, pembayaran/hutang, pengiriman, keranjang pending, stok log, pelanggan, supplier, rekap laporan, file arsip bulanan, dan foto barang. Nomor urut mulai dari awal (BRG-0001, TRX-…-0001).
3. **Tetap:** semua **akun pengguna** dan **Pengaturan** (nama toko, rekening, dll).
4. **Pengaman:** spreadsheet utama otomatis disalin ke `Toko/Backup/Backup_SEBELUM_RESET_…`. File arsip & foto masuk **Sampah Google Drive** dan bisa dipulihkan selama 30 hari.
5. Di aplikasi, tekan tombol ⟳ atau muat ulang halaman.

⚠️ Tidak ada tombol reset di aplikasi, supaya data tidak terhapus karena salah tekan.

## Lupa password admin

Di editor Apps Script, pilih fungsi **`resetPasswordAdmin`** lalu klik **Run**. Password user `admin` kembali menjadi `admin123`.

## Uji coba lokal (tanpa Google)

Butuh Node.js 18 atau lebih baru.

```bash
node dev/test-backend.js     # 146 pemeriksaan otomatis untuk backend
node dev/server.js           # buka http://localhost:8080, login admin / admin123
```

`dev/mock-gas.js` meniru layanan Google di memori. Data hilang saat server dimatikan.
