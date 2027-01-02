# Menyiapkan backend SIGAP RI (Fase 1)

Kredensial **tidak pernah** ditulis oleh Claude dan **tidak pernah** di-commit (`.env` di-.gitignore).

## 1. Lokal — tanpa konfigurasi
```bash
npm ci
npm run dev          # Postgres tertanam (.data/dev-pg), migrasi otomatis, foto di .data/storage (/media), push ke log, AI mati
npm run dev:reset    # hapus database lokal lalu mulai ulang
```
- Alamat: `http://localhost:3000` · emulator/HP: `adb reverse tcp:3000 tcp:3000` lalu `http://localhost:3000`.
- Akun: `POST /api/auth/signup`. Untuk mencoba siklus AI lokal, isi `AI_DRIVER=gradio` + `AI_SERVICE_URL` di `.env`.

## 2. Produksi (Supabase + hosting Node)
1. **Database.** Isi `DATABASE_URL` (koneksi langsung), lalu `npm run db:migrate`.
   **Perhatian:** migrasi `0004_fase1.sql` **menghapus semua tabel skema lama** di skema `app` (incident, OTP, panel,
   dsb.) dan membuat ERD Fase 1. Data lama tidak dipindahkan. Backup dulu bila datanya masih dibutuhkan.
2. **Batas wilayah.** Seed 0004 (kota DKI) dan 0006 (provinsi) memakai batas kasar (SEMENTARA). Ganti dengan GeoJSON asli:
   `npm run wilayah:import -- <file.geojson>` (FeatureCollection; properti feature memuat nama wilayah, mis. "Jakarta Selatan" atau "Jawa Tengah").
3. **Admin.** Isi `ADMIN_EMAIL`, `ADMIN_PASSWORD` di `.env` → `npm run admin:create`.
4. **Storage.** Buat bucket **publik** `media` di Supabase Storage, aktifkan S3 Connection, isi `S3_*` dan
   `MEDIA_BASE_URL=https://<ref>.supabase.co/storage/v1/object/public/media`.
5. **JWT.** Isi `JWT_SECRET` (≥ 32 karakter acak).
6. **Firebase (opsional).** Bawaan `PUSH_DRIVER=log`: notifikasi tetap tersimpan dan tampil di dalam aplikasi, tanpa push ke HP.
   Untuk push: `PUSH_DRIVER=fcm` + `FIREBASE_SERVICE_ACCOUNT_FILE`. Push kota dikirim ke topic `wilayah-{id}`;
   aplikasi Android subscribe sendiri sesuai kota pantauan.
7. **AI.** Setelah Space `sigap-ai` (Tahap 4) jalan: `AI_DRIVER=gradio`, `AI_SERVICE_URL`, `AI_SERVICE_TOKEN`.
8. Jalankan: `NODE_ENV=production`, `TRUST_PROXY` eksplisit, `npm run build && node --env-file=.env dist/main.js`.
