# SIGAP RI — Backend Fase 1 (NestJS)

REST API untuk aplikasi Android Sigap RI, sesuai **API Docs Sigap RI — Fase 1** dan ERD `Documentation/DATABASE.md`.
Siklus AI memanggil layanan stateless di repo `sigap-ai` (kontrak: `src/modules/ai/kontrak.ts`).

| Dokumen | Isi |
|---|---|
| [`openapi.yaml`](openapi.yaml) | Kontrak mesin 29 endpoint API docs + `GET /health` |
| [`docs/setup.md`](docs/setup.md) | Lokal, Supabase, Storage, Firebase, layanan AI |
| [`docs/progress.md`](docs/progress.md) | Log kerja + daftar file per perubahan |
| [`CLAUDE.md`](CLAUDE.md) | Aturan proyek |

## Mulai cepat
Butuh Node.js 24 (22 juga jalan untuk lokal).
```bash
npm ci
npm run dev        # Postgres tertanam + migrasi, http://localhost:3000 (emulator/HP: `adb reverse tcp:3000 tcp:3000`); alias: npm run start:dev
npm run check      # kata terlarang, lint OpenAPI, ESLint, typecheck, knip, tipe DB = migrasi, uji + cakupan ≥ 85%
```
Port lain: `PORT=3001 npm run dev`. Samakan juga port di `MEDIA_BASE_URL` (bawaan `http://localhost:3000/media`) supaya
`foto_url` bisa dibuka, mis. isi `.env`: `PORT=3001` dan `MEDIA_BASE_URL=http://localhost:3001/media`. Dokumentasi interaktif (bukan produksi): Swagger UI `http://localhost:3000/api/docs`,
JSON `http://localhost:3000/api/docs-json` (Postman › Import › Link) — isinya `openapi.yaml`.
Akun dibuat lewat `POST /api/auth/signup`. Admin: isi `ADMIN_*` di `.env` lalu `npm run admin:create`.

## Endpoint
| Kelompok | Endpoint |
|---|---|
| Auth | `POST /api/auth/{signup,signin,refresh,logout}` |
| Profil | `GET/PATCH /api/me`, `PUT /api/me/wilayah-pantauan`, `GET /api/me/reports` |
| Wilayah | `GET /api/wilayah` (publik), `GET /api/wilayah/resolve` |
| Laporan | `GET/POST /api/reports`, `GET /api/reports/nearby`, `GET/PATCH/DELETE /api/reports/:id`, `POST /api/reports/:id/media`, `DELETE /api/reports/:id/media/:media_id`, `PUT /api/reports/:id/vote` |
| Komentar | `GET/POST /api/reports/:id/comments`, `DELETE /api/comments/:id` |
| Peta & kejadian | `GET /api/map/kejadian`, `GET /api/kejadian/:id`, `PUT /api/kejadian/:id/vote` |
| AI | `GET /api/ai/summary` |
| Notifikasi | `PUT /api/devices/token`, `GET /api/notifications`, `PATCH /api/notifications/:id/read`, `PATCH /api/notifications/read-all` |
| Lainnya (di luar API docs) | `GET /health`, `GET /media/*` (hanya driver `fs` lokal), `GET /api/docs` + `GET /api/docs-json` (Swagger, mati di produksi) |

Respons sukses `{ msg, data?, meta? }`, gagal `{ msg, code }`. ID = UUID string (kecuali `wilayah_id` 1–5).

## Susunan kode
```
src/
  app.ts, app.module.ts   rakit aplikasi; guard global: pembatas request → Bearer JWT (kecuali @Public)
  config/env.ts           variabel lingkungan (zod); produksi menolak driver lokal
  common/                 errors.ts (kode error), validation.ts (ZodPipe, paging), clock.ts, filter error
  db/                     Kysely (skema app), migrator, Postgres tertanam, types.ts (DIBANGKITKAN: npm run db:types)
  domain/geo.ts           haversine, point-in-polygon, jam WIB (murni + diuji)
  security/               auth.ts (JWT, guard, @Public/@CurrentUser), passwords.ts (argon2id)
  modules/
    auth, me, wilayah, reports, comments, kejadian, notifications   endpoint API docs
    ai/                   kontrak.ts, ai-client.ts (Gradio), siklus.service.ts (orkestrator), jobs.scheduler.ts
    storage, push         penyimpanan foto (fs/S3) + WebP, pengirim FCM (log/fcm)
  cli/                    dev-local, migrate, db-types, create-admin, import-wilayah
migrations/               0001–0003 skema lama, 0004 = ERD Fase 1 (membuang skema lama)
test/                     e2e per kelompok endpoint + fixtures/ai (kontrak bersama sigap-ai)
```

## Pekerjaan terjadwal (`JOBS_ENABLED=true`)
| Jadwal | Isi |
|---|---|
| tiap 5 menit | Siklus AI per kota bila siklus terakhir ≥ 60 menit lalu atau ada laporan `darurat` baru (berurutan per kota) |
| tiap 15 menit | Kejadian `aktif` yang lewat `berakhir_at` → `kedaluwarsa` + notifikasi pelapor |
