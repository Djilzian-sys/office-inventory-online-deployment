# Deployment online — Render + PostgreSQL

## Konfigurasi Render Web Service
- Runtime: Node
- Region: pilih region yang sama dengan PostgreSQL.
- Build Command: `npm install`
- Start Command: `npm run db:init && npm start`
- Health Check Path: `/healthz`
- Node: `>=20` (lihat `engines` pada package.json)

## Environment Variables pada Render
Set melalui Dashboard > Web Service > Environment:
- `NODE_ENV` = `production`
- `DATABASE_URL` = Internal Database URL dari Render PostgreSQL (bukan External URL)
- `SESSION_SECRET` = secret acak panjang, minimal 32 byte acak
- `SESSION_SECURE_COOKIE` = `true`

Jangan commit `.env`, password database, session secret, atau OAuth secret ke Git.

## Database
1. Buat PostgreSQL database di Render.
2. Pilih region yang sama dengan Web Service.
3. Copy **Internal Database URL** dari menu Connect.
4. Tempel sebagai `DATABASE_URL` pada Web Service.
5. Pastikan database dan service berada di akun/workspace serta region yang sesuai agar private network dapat dipakai.

## Deploy dari GitHub
1. Buat repository GitHub private.
2. Upload project ini, tanpa folder `node_modules` dan tanpa `.env`.
3. Di Render pilih New > Web Service.
4. Hubungkan repository dan branch `main`.
5. Masukkan Build Command, Start Command, Health Check Path, dan environment variables di atas.
6. Deploy, lalu cek `/healthz`.
7. Buka URL `onrender.com`, login memakai akun super admin yang dibuat setelah database tersedia.

## Membuat super admin pertama
Setelah deployment berjalan, buka Render > Web Service > Shell (jika tersedia), lalu jalankan:
`npm run admin:create`

Masukkan nama, email, dan password kuat. Jika paket layanan tidak menyediakan Shell, jalankan script dari komputer lokal dengan `DATABASE_URL` sementara memakai External Database URL dan `sslmode=require`, lalu segera hapus variabel tersebut dari terminal/environment setelah selesai. Jangan pernah membagikan URL database atau password kepada orang lain.

## Catatan penting
- Perintah `npm run db:init` aman diulang untuk schema starter karena memakai `IF NOT EXISTS` dan seed kategori anti-duplikat. Untuk perubahan schema ke depan, gunakan migration versioned, bukan mengandalkan schema.sql.
- Render filesystem bersifat ephemeral. Jangan menyimpan foto, file import, atau upload penting hanya di folder lokal aplikasi. Gunakan object storage (misalnya S3-compatible) atau persistent disk berbayar; untuk project multi-instance, object storage lebih tepat.
- Data inventaris dan transaksi disimpan di PostgreSQL, bukan pada filesystem web service.
- Aktifkan backup/PITR sesuai kebutuhan dan biaya paket database. Uji pemulihan backup secara berkala.
- Gunakan HTTPS, session cookie Secure, password kuat, dan batasi akses role.
- Starter ini masih perlu proteksi CSRF untuk operasi berbasis cookie, rate limit login, validasi upload, serta pengujian keamanan sebelum dipakai untuk data kantor sesungguhnya.
