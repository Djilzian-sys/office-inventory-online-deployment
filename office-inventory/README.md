# Office Inventory Management System

Starter project Node.js + Express + PostgreSQL untuk inventaris kantor.

## Fitur yang sudah disiapkan
- Login multi-user berbasis session dan bcrypt.
- Role: super_admin, admin, staff, viewer.
- CRUD kategori (termasuk kategori induk/subkategori).
- Tambah barang dan stok awal.
- Transaksi barang masuk dan keluar dengan penguncian baris (`FOR UPDATE`).
- Riwayat transaksi dan activity log untuk aksi penting.
- Dashboard ringkasan.
- Export inventaris ke XLSX.
- Sinkronisasi data barang, stok, dan kategori ke Google Sheets setelah perubahan di aplikasi.
- UI dark mode dengan aksen neon ungu.

## Persiapan
1. Install Node.js LTS dan PostgreSQL.
2. Buat database PostgreSQL bernama `office_inventory`.
3. Salin `.env.example` menjadi `.env`.
4. Isi `DATABASE_URL` dan `SESSION_SECRET` dengan nilai rahasia yang kuat.
5. Jalankan:

```bash
npm install
npm run db:init
npm run admin:create
npm run dev
```

Buka `http://localhost:3000/login.html`.

## Role
- `super_admin`: akses penuh dan membuat akun.
- `admin`: mengelola kategori, barang, transaksi, dan pengguna.
- `staff`: menambah barang dan mencatat transaksi.
- `viewer`: akses baca.

## Catatan produksi
- Gunakan HTTPS dan set `SESSION_SECURE_COOKIE=true`.
- Tambahkan proteksi CSRF, rate limiting login, validasi schema request, backup database, dan kebijakan retensi log sebelum dipublikasikan.
- Batasi akses jaringan database dan gunakan secret manager.
- Sinkronisasi Google Sheets memakai service account. Aktifkan Google Sheets API pada Google Cloud project, buat service account, lalu bagikan spreadsheet kepada alamat email service account sebagai Editor. Isi `GOOGLE_SERVICE_ACCOUNT_EMAIL` dan `GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY` di environment lokal/deployment. Private key harus disimpan sebagai secret dan jangan dimasukkan ke Git atau dikirim lewat chat. `GOOGLE_SHEETS_ITEMS_TABS` berisi daftar tab inventaris dipisah koma; default-nya `LOGISTIK PRODUKSI,LOGISTIK HOSPITALITY,BARANG STUDIO`. Setiap tab dipetakan ke kategori database melalui `GOOGLE_SHEETS_TAB_CATEGORY_MAP` (JSON), dengan default Logistik Produksi, Logistik Hospitality, dan Logistik Studio. Baris pertama tiap tab harus memiliki header `Nama Barang`; header seperti `Kode Barang`, `Kategori`, `Jumlah`, `Jumlah Rusak`, `Kondisi`, `Lokasi`, dan `Keterangan` akan diisi jika tersedia. Jika ada tab kategori terpisah, isi `GOOGLE_SHEETS_CATEGORIES_TAB`. Sinkronisasi berjalan setelah perubahan barang, stok, atau kategori; jika kredensial tidak diatur, fitur tetap nonaktif.
- Import Excel belum diaktifkan; validasi file dan preview sebelum commit perlu dibuat agar data tidak masuk setengah.
- Dashboard frontend adalah starter dasar. Uji semua role dan skenario transaksi sebelum digunakan pada data operasional.


## Deployment online
Lihat [DEPLOYMENT.md](DEPLOYMENT.md) untuk konfigurasi Render + PostgreSQL, environment variables, health check, dan prosedur deploy.
