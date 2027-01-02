# SIGAP RI Backend — aturan untuk Claude Code

## Produk dalam satu paragraf
SIGAP RI (Fase 1) = forum laporan kejadian warga DKI Jakarta, Jawa Tengah/Barat/Timur, dan Sumatra. Warga login email + password, melapor (kategori,
urgensi, deskripsi, GPS, 0–3 foto), vote Benar/Tidak benar, dan berkomentar. Siklus AI menggabungkan laporan menjadi
**kejadian**; kejadian yang cukup didukung tampil sebagai marker di peta. Repo ini = **backend NestJS** untuk aplikasi
Android (repo `sigap-android`). Logika AI (embedding, merge, LLM) ada di repo `sigap-ai` yang stateless.

## Sumber kebenaran (urut prioritas)
1. **API Docs Sigap RI — Fase 1** (`Documentation/API Docs Sigap RI — Fase 1.docx` di folder organisasi) → bentuk
   endpoint. Versi mesinnya `openapi.yaml`; setiap respons di uji e2e divalidasi terhadapnya (`expectContract`).
2. **`Documentation/DATABASE.md`** → skema & aturan data. Skema nyata = `migrations/` (0004 = ERD Fase 1). Beda dengan
   dokumen → ikuti database, laporkan.
3. **Kontrak siklus AI** → `src/modules/ai/kontrak.ts` = cermin `sigap-ai/sigap_ai/kontrak.py`. Fixture bersama di
   `test/fixtures/ai/` (salinan `sigap-ai/tests/fixtures`). Ubah satu sisi = ubah keduanya + naikkan `VERSI_KONTRAK`.
4. Pesan & kode error: `src/common/errors.ts` (bentuk `{ msg, code }`).

## Stack
NestJS 11 + TypeScript strict, Kysely + migrasi SQL biasa (`migrations/`, skema `app`), PostgreSQL (produksi: Supabase
hanya sebagai PostgreSQL + Storage S3), zod, JWT HS256 (crypto bawaan), argon2id, sharp (WebP), firebase-admin (FCM),
Jest + supertest + embedded-postgres. Gerbang mutu: `npm run check`.

## Aturan data yang tidak boleh dilanggar (DATABASE.md)
- Laporan: `kategori`, `lat`, `lng` dikunci setelah dibuat; `accuracy_m` ≤ 100; maks 5 laporan/jam/user; hapus = soft
  delete; semua query baca menyaring `deleted_at IS NULL`.
- Vote laporan & `comment_count` diupdate dalam satu transaksi dengan barisnya. Diragukan = tidak_benar ≥ 3 dan > benar.
- Kolom milik siklus AI (`reports.embedding/kejadian_id/is_relevan`, isi `kejadian`) hanya ditulis `SiklusService`;
  update kejadian lama hanya `WHERE status = 'aktif'`.
- Enum kategori/urgensi/risk_level masih **SEMENTARA** — ubah lewat migrasi baru + kontrak AI.
- Payload data FCM semua string.

## Cara kerja
- **Claude tidak menjalankan git** — operasi repo hanya oleh pemilik proyek. Daftar file per perubahan di `docs/progress.md`.
- **Kredensial** hanya di `.env` (di-.gitignore), diisi pemilik proyek.
- **Kontrak dulu:** endpoint baru/berubah → `openapi.yaml` → controller/service → uji e2e dengan `expectContract(...)`.
  Endpoint di luar API docs wajib dilaporkan sebagai "API baru".
- Waktu selalu dari `Clock` (bisa diganti di uji), tidak pernah `new Date()` di aturan bisnis.
- Migrasi yang sudah dijalankan di produksi tidak boleh diubah; buat file migrasi baru.
- Tanpa kode mati (knip). Kata `verified/verify/terverifikasi` dilarang (`npm run check:words`).
- Nilai produk (angka, copy) yang tidak ada di sumber kebenaran → tanyakan dulu.
