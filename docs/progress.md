# Progres pembangunan SIGAP RI — repo backend

**AKSI BERIKUTNYA:** Backend sudah disamakan dengan API Docs Fase 1 + ERD `DATABASE.md` (2026-12-01). Menunggu:
(1) keputusan enum final, (2) GeoJSON batas kota asli (`npm run wilayah:import`), (3) `npm run db:migrate` ke Supabase
(0004 menghapus skema lama), (4) Space `sigap-ai` Tahap 4 agar siklus AI bisa dinyalakan (`AI_DRIVER=gradio`).

Aturan: `CLAUDE.md`. Claude tidak menjalankan git; daftar file per perubahan di bawah dipakai pemilik proyek untuk commit.
Log sebelum 2026-12-01 menjelaskan desain lama (OTP, incident, panel instansi) yang sudah diganti.

## Status
| Tahap | Status | Verifikasi | Hasil |
|---|---|---|---|
| Fase 1 — sinkron API docs + ERD baru + kontrak sigap-ai | selesai | `npm run check` bagian demi bagian | Kata terlarang OK, OpenAPI valid, ESLint & typecheck bersih, knip bersih, tipe DB = migrasi 0004, **50 uji** (8 suite, PostgreSQL asli), cakupan baris 91,06% |

## Log

### Wilayah Jawa dan Sumatra + data contoh — 2027-01-02 (permintaan pemilik proyek)
- Migrasi `0006_wilayah_jawa_sumatra.sql`: 13 provinsi (id 6–18), batas kasar SEMENTARA. **Sudah dijalankan di Supabase.**
- Batas id wilayah 1–5 → `WILAYAH_MAKS` (18); respons siklus AI menerima id ≥ 1 (sama dengan sigap-ai). Kode
  `OUTSIDE_JAKARTA` tetap (dipakai Android), pesannya jadi "Sigap RI belum tersedia di wilayah ini".
- `npm run seed:contoh -- <wilayah...>`: laporan contoh, 5 kejadian per wilayah. Sudah dijalankan di Supabase untuk 13 wilayah.
- `wilayah:import` mendahulukan nama persis ("Riau" juga termuat di "Kepulauan Riau").
- `check:words` tidak lagi memindai `.env`: baris yang cocok (koneksi database) tercetak ke terminal.
- File: `migrations/0006_*.sql`, `src/cli/{seed-contoh,import-wilayah}.ts`, `src/common/{errors,validation}.ts`,
  `src/modules/{ai,me,reports,wilayah}/*`, `test/e2e/*`, `scripts/check-words.mjs`, `openapi.yaml`, `package.json`,
  `CLAUDE.md`, `docs/{integrasi-fe,setup,progress}.md`, `../Documentation/DATABASE.md`.
- Hasil uji: `../Documentation/Laporan Uji Siklus AI - 2 Jan 2027.md`. `npm run check` hijau (8 suite / 69 uji).

### Swagger + `npm run start:dev` — 2026-12-04 (permintaan pemilik proyek)
- **API baru (di luar API docs, mati bila `NODE_ENV=production`):** `GET /api/docs` (Swagger UI) dan `GET /api/docs-json`
  (OpenAPI JSON, bisa diimpor Postman). Isinya `openapi.yaml` apa adanya (validasi memakai zod, jadi pindai decorator
  kosong); server pertama = host yang sedang diakses. Tidak lewat guard JWT. Logika endpoint lain tidak berubah.
- `npm run start:dev` = alias `npm run dev` (sebelumnya "Missing script"). Port 3000 terpakai → `PORT=3001 npm run dev`.
- Dependensi: baru `@nestjs/swagger` 11.4.8 (jalur 11.x = NestJS 11; 12.x butuh NestJS 12); `yaml` pindah ke
  `dependencies` karena dibaca saat runtime.
- Temuan lama, tidak diubah: `npm audit --omit=dev` = 1 critical `websocket-driver` 0.7.5 (`firebase-admin` ›
  `@firebase/database` › `faye-websocket`) — langkah CI `npm audit --omit=dev --audit-level=high` akan gagal karenanya.
- File: `src/app.ts`, `test/e2e/auth.e2e-spec.ts`, `package.json`, `package-lock.json`, `README.md`, `docs/progress.md`.
- Verifikasi: `npm run check` hijau — 8 suite / **51 uji**, cakupan baris 91,14%; `PORT=3001 npm run start:dev` jalan,
  Swagger UI tampil di Chrome dengan 31 operasi tanpa error CSP.

### Sinkron API Docs Fase 1 + ERD baru + sigap-ai — 2026-12-01 (permintaan pemilik proyek)
- Skema: baru `migrations/0004_fase1.sql` (buang skema lama, ERD DATABASE.md di skema `app`, seed 5 wilayah SEMENTARA, RLS).
- Dihapus (tidak ada di API docs): modul `agency-applications, ai-summary, audit, auth (OTP), comments (lama), corrections,
  engagement, holidays, incidents, jobs, moderation, notifications (lama), officer, panel, panel-auth, places, profile,
  reports (lama), uploads, users, watch-areas`, `src/domain/*` lama, `src/security/{access,access.guard,crypto.service,
  key-rotation,panel-csrf.middleware,totp}*`, `src/cli/{create-panel-user,rotate-keys,seed-demo}.ts`, `test/e2e/*` lama,
  `test/setup/factories.ts`, `fixtures/fe/`, `scripts/sync-fe-fixtures.mjs`, `docs/{api,ai,koordinasi-fe-be,serah-terima-be}.md`,
  `src/modules/push/push.module.ts`, dependensi `@anthropic-ai/sdk, qrcode, cookie-parser, @types/{qrcode,cookie-parser,multer}`.
- Baru: `src/security/auth.ts`, `src/domain/geo.ts(+spec)`, `src/modules/{auth/*,me/*,wilayah/*,reports/*,comments/*,
  kejadian/*,notifications/*,ai/*}`, `src/cli/{create-admin,import-wilayah}.ts`, `test/e2e/{auth,reports,akun-komentar,
  siklus-kejadian}.e2e-spec.ts`, `test/fixtures/ai/siklus_{request,response}.json`.
- Diubah: `src/{app,app.module,core.module,main}.ts`, `src/common/{errors,validation,all-exceptions.filter(+spec)}.ts`,
  `src/config/env(.spec).ts`, `src/db/{types,query-helpers}.ts`, `src/modules/storage/*`, `src/modules/push/push-sender.ts`,
  `src/security/passwords.ts`, `src/cli/dev-local.ts`, `test/setup/{test-app,test-env,contract}.ts`, `openapi.yaml`,
  `.env.example`, `package.json`, `package-lock.json`, `knip.jsonc`, `CLAUDE.md`, `README.md`, `docs/{setup,progress}.md`.

### Serah terima backend — 2026-12-01 (permintaan pemilik proyek)
- Baru `docs/serah-terima-be.md`: produk, hari pertama, akses & rahasia yang harus diterima, struktur, fitur FE ↔ endpoint ↔ modul, kontrak, angka, database, pekerjaan terjadwal, konfigurasi, cara mengubah, keamanan, pekerjaan tersisa, jebakan, checklist.
- Diperbarui: `README.md`, `CLAUDE.md` (penunjuk), `docs/{setup,api,koordinasi-fe-be,progress}.md` (salinan `koordinasi-fe-be.md` di repo frontend ikut diperbarui).
- Pencocokan otomatis klien ↔ kontrak: 66 panggilan unik Android + panel semuanya ada di `openapi.yaml`; hanya `GET /health` yang tidak dipanggil klien.
- Verifikasi: `check:words` + `check:openapi` hijau (hanya dokumen yang berubah).

### Perbaikan keamanan S2–S10 — 2026-11-30 (permintaan pemilik proyek)
Ringkasan temuan & status: `SIGAPRI_FE/docs/tinjauan-teknis.md` §9.
- **S2** `main.ts` menolak jalan tanpa `NODE_ENV`. **S7** `TRUST_PROXY` wajib eksplisit di produksi (`loadEnv`).
- **S4** OTP maks 10 kode/nomor/24 jam (`OTP.perPhonePerDay`, angka usulan menunggu keputusan pemilik proyek); `otp_limit` memberi `retry_after_s` sampai kode tertua lewat 24 jam.
- **S9** panel: status "dikunci" hanya untuk yang tahu kata sandi (anti enumerasi email).
- **S10** rotasi kunci: `src/security/key-rotation.ts` + `npm run keys:rotate` (`src/cli/rotate-keys.ts`), satu transaksi.
- **S5/S8** `docs/setup.md`: syarat deploy (panel & API satu domain induk, header keamanan panel, pembatas per instance) + prosedur rotasi kunci; `.env.example` diberi keterangan.
- **S6** dependensi: `firebase-admin` 14.5.1 + `@google-cloud/firestore` 9.4.1 (lockfile), `eslint` 10.16.0, `typescript-eslint` 8.74.0. Runtime 0 celah; sisa 18 moderate di rantai `jest`. Aturan baru `no-unsafe-class-instance-assignment` dimatikan (alarm palsu untuk tipe opsi NestJS, alasan di `eslint.config.mjs`).
- File: `src/main.ts`, `src/config/{env,env.spec}.ts`, `src/domain/thresholds.ts`, `src/modules/auth/otp.service.ts`, `src/modules/panel-auth/panel-auth.service.ts`, `src/security/key-rotation.ts` (baru), `src/cli/rotate-keys.ts` (baru), `test/e2e/{auth,panel-auth}.e2e-spec.ts`, `test/e2e/key-rotation.e2e-spec.ts` (baru), `openapi.yaml`, `eslint.config.mjs`, `package.json`, `package-lock.json`, `.env.example`, `docs/{setup,api,progress}.md`, `CLAUDE.md`.
- `.env` lokal dibuat dari `.env.example` untuk uji Supabase di laptop (tidak di-commit; kredensial diisi pemilik proyek).
- Verifikasi: `npm run check` hijau — 25 suite / **297 uji**, cakupan baris 95,88%.

### Celah keamanan dependensi — 2026-10-30 (permintaan pemilik proyek)
- `npm audit --omit=dev` menemukan 3 celah **high** (DoS) di dependensi runtime: `multer` 2.4.0 (GHSA-q7qp-rjg7-q26m) yang dikunci persis oleh `@nestjs/platform-express` 11.2.x, dan `body-parser` 2.3.0 (GHSA-27r3-jxmh-p828) lewat `express` 5.2.1.
- Perbaikan tanpa naik versi mayor: `multer` langsung 2.5.0 + `overrides: { multer: "$multer" }` (versi NestJS ikut memakai 2.5.0); `body-parser` 2.4.0 dan `fast-uri` 3.1.9 lewat lockfile (`npm update` / `npm audit fix`).
- Hasil: `npm audit --omit=dev` = 0 celah. Sisa 5 celah **low** hanya di `jest` (alat uji); perbaikan otomatisnya menurunkan jest ke v25, jadi tidak dipakai. Rencana tuntas: upgrade NestJS 12 terencana.
- File: `package.json`, `package-lock.json`, `docs/progress.md`.
- Verifikasi: `npm run check` hijau — 293 uji, cakupan baris 95,85%.

### Database lokal kosong — 2026-10-19 (permintaan pemilik proyek)
- `npm run dev:empty`: hapus database lokal, migrasi, lalu hanya akun petugas + akun panel (`seedDemo(…, { content: false })`). Penanda "sudah di-seed" kini tabel `panel_accounts` (bukan `incidents`), supaya `npm run dev` berikutnya tidak mengisi ulang data contoh ke database yang sengaja kosong.
- File: `src/cli/{dev-local,seed-demo}.ts`, `package.json`, `README.md`, `docs/{setup,progress}.md`.
- Verifikasi: `npm run check` hijau (293 uji, cakupan baris 95,85%).

### AI, kode mati, dan struktur — 2026-10-18 (permintaan pemilik proyek)
- **AI** (`docs/ai.md`, baru): rilis 1 tanpa model sendiri. Peta fitur → pendekatan, cara kerja Ringkasan SIGAP AI, biaya per model, keputusan yang dibutuhkan (penanda inkonsistensi = G31 repo frontend; `AI_MODEL`), dan tugas tim AI sekarang/nanti.
- **Bug laten ringkasan AI diperbaiki:**
  - `max_tokens: 300` habis untuk berpikir adaptif, sehingga ringkasan kosong → kini 4096.
  - `stop_reason` tidak diperiksa → hanya `end_turn` yang diterima; refusal dan jawaban terpotong menghasilkan null.
  - Lain-lain: `effort: low`, fallback sisi server untuk model yang mendukungnya, klien malas.
  - Model bawaan `claude-opus-5-5`; model lebih murah adalah keputusan biaya pemilik proyek.
- **Kode mati:**
  - Gerbang `check:unused` (knip, `knip.jsonc`) masuk `npm run check`.
  - Dibuang: `zQueryNumber`, `export` yang hanya dipakai lokal, dan `@nestjs/testing`.
  - Kolom `users.home_area_label` dibuang (migrasi `0003`, field `UserProfile.home_area_label` di OpenAPI, pemetaan profil).

File (untuk commit):
- **Baru:** `docs/ai.md`, `knip.jsonc`, `migrations/0003_drop_home_area_label.sql`, `src/modules/ai-summary/ai-summarizer.spec.ts`.
- **Berubah:**
  - AI: `src/modules/ai-summary/ai-summarizer.ts`, `src/config/env.ts`, `.env.example`.
  - Export lokal: `src/common/{clock,errors,validation}.ts`, `src/db/migrator.ts`, `src/domain/{jakarta-time,notification-text}.ts`, `src/modules/auth/otp-sender.ts`, `src/modules/push/push-sender.ts`, `src/modules/storage/object-storage.ts`.
  - Kolom profil: `src/modules/profile/profile.service.ts`, `src/db/types.ts` (dibangkitkan), `openapi.yaml`, `fixtures/fe/android/profile.json`.
  - Dependensi & dokumen: `package.json` + `package-lock.json` (knip, tanpa `@nestjs/testing`), `README.md`, `CLAUDE.md`, `docs/koordinasi-fe-be.md` (salinan identik repo frontend), `docs/progress.md`.
- **Verifikasi:** `npm run check` hijau — 24 suite / 293 uji, cakupan baris 95,85%. Kode Android yang memakai kontrak ini juga hijau (repo frontend).

### Repo mandiri SIGAPRI_BE — 2026-10-18 (permintaan pemilik proyek)
Folder `backend/` repo frontend dipindah ke sini (SIGAPRI_FE CLAUDE.md » Keputusan tambahan #26).
- **Disalin apa adanya** (166 file, dibandingkan identik): `src/`, `test/`, `migrations/`, `openapi.yaml`, `package.json`, `package-lock.json`, `tsconfig*.json`, `jest.config.js`, `eslint.config.mjs`, `redocly.yaml`, `.redocly.lint-ignore.yaml`, `.env.example`, `README.md`, `scripts/check-words.mjs`.
- **Ketergantungan ke repo frontend diputus:**
  - `config/banned-words.txt` (salinan identik repo frontend) + `config/banned-words-allow.txt` (pengecualian backend); `scripts/check-words.mjs` membaca `config/` repo ini dan melewati `CLAUDE.md` (file aturan yang memang menyebut kata terlarang).
  - `fixtures/fe/` — snapshot data contoh Android & panel untuk seed dev (`src/cli/seed-demo.ts`) dan uji kontrak (`test/e2e/fe-contract.e2e-spec.ts`); `scripts/sync-fe-fixtures.mjs` + `npm run fixtures:sync` / `fixtures:check`.
- **Baru:** `CLAUDE.md`, `.gitignore`, `.gitleaks.toml`, `.github/workflows/ci.yml` (check + audit + gitleaks + semgrep), `docs/api.md` (pindah dari repo frontend), `docs/setup.md` (dari `setup-backend.md` repo frontend), `docs/koordinasi-fe-be.md` (salinan identik di kedua repo), `docs/progress.md`, `fixtures/fe/README.md`.
- **Disesuaikan:** `README.md` (repo mandiri), `package.json` (skrip `fixtures:*`), `src/cli/seed-demo.ts` (jalur snapshot + `citizenPhones`), `src/cli/dev-local.ts` (log akun warga contoh berumur > 7 hari), komentar jalur `backend/…` di `src/cli/{create-panel-user,migrate}.ts`, `src/config/env.ts`, `src/db/{embedded-postgres,migrator}.ts`, `test/setup/contract.ts`, `test/e2e/fe-contract.e2e-spec.ts`, `migrations/0001_init.sql` (komentar saja; belum pernah dijalankan di produksi), `openapi.yaml` (komentar enum).
- **Verifikasi:** `npm ci` bersih (`npm audit --omit=dev`: 0 kerentanan; 22 temuan hanya di alat pengembangan, dilaporkan CI tanpa menggagalkan) → `npm run check` hijau: 289/289 uji, cakupan baris 95,01%, OpenAPI valid, tipe DB cocok → `npm run dev:reset` dari lokasi baru → uji asap Android dari repo frontend ke server ini: 38 permintaan lulus.
- Tidak disalin (dibuat ulang otomatis): `node_modules/`, `dist/`, `dist-tools/`, `coverage/`, `.data/` (database & kunci dev lokal).

### API untuk aplikasi Android — 2026-12-27
Menyambungkan `sigap-android` (varian prod) ke backend ini. **API baru / field baru** ada di `openapi.yaml`.
- **Baru:** `migrations/0005_anonim.sql` (laporan & komentar anonim), `src/domain/anonim.ts`.
- **Berubah:** `.env.example`, `README.md`, `openapi.yaml`, `src/cli/dev-local.ts`, `src/config/env.ts` + spec (`PUSH_DRIVER=log` boleh di produksi), `src/db/types.ts`
  (dibangkitkan), `src/modules/{comments/comments.controller,kejadian/kejadian.controller,kejadian/kejadian.service,me/me.controller,reports/reports.controller,reports/reports.service}.ts`,
  `test/e2e/{reports,siklus-kejadian}.e2e-spec.ts`, `docs/{setup,integrasi-fe,progress}.md`.
- **Dicek:** `npm run check` hijau, 8 suite / 53 uji.
