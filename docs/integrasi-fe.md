# Integrasi Android ↔ Backend SIGAP RI

Acuan untuk tim Android saat menyambungkan aplikasi ke backend. Bentuk tiap endpoint (field, tipe, status) ada di
kontrak `openapi.yaml`, bisa dibuka sebagai Swagger di `http://localhost:3000/api/docs` saat backend jalan lokal.
Dokumen ini berisi hal yang **tidak terlihat dari kontrak**: aturan main, pembagian tugas FE/BE, dan jebakan umum.

## 1. Alamat server

| Lingkungan | Base URL |
|---|---|
| Emulator atau HP lewat USB → backend di laptop | `http://localhost:3000` setelah `adb reverse tcp:3000 tcp:3000` |
| Produksi | `https://api.sigapri.id` (sesuai `openapi.yaml`) |

- `10.0.2.2` dan IP laptop diblokir Android 17 (izin jaringan lokal) untuk aplikasi ber-targetSdk 37, jadi pakai `adb reverse`.
- Port lokal bisa berbeda bila 3000 dipakai aplikasi lain (`PORT` di `.env` backend). Samakan base URL di aplikasi.
- Android menolak `http://` (cleartext) secara bawaan. Untuk build debug yang memanggil backend lokal, izinkan lewat
  `network_security_config` khusus debug. Jangan ikut ke build rilis.

## 2. Bentuk respons dan error

- Sukses: `{ msg, data?, meta? }`. Gagal: `{ msg, code, fields? }`.
- `msg` sudah berbahasa Indonesia dan aman ditampilkan ke pengguna.
- Logika aplikasi bercabang berdasarkan **`code`**, bukan teks `msg`, karena teksnya bisa berubah.
- `fields` (khusus `VALIDATION_ERROR`) = daftar nama field yang bermasalah. Pakai untuk menandai input di form.

| `code` | HTTP | Kapan |
|---|---|---|
| `VALIDATION_ERROR` | 400 | Input tidak lolos validasi (lihat `fields`) |
| `UNAUTHORIZED` | 401 | Token tidak ada, salah, atau kedaluwarsa; refresh token tidak berlaku |
| `NOT_OWNER` | 403 | Mengubah/menghapus milik orang lain |
| `OWN_REPORT` | 403 | Vote laporan sendiri |
| `NOT_FOUND` | 404 | Data tidak ada atau sudah dihapus |
| `EMAIL_TAKEN` | 409 | Signup dengan email terdaftar |
| `KEJADIAN_CLOSED` | 409 | Vote kejadian yang sudah selesai/kedaluwarsa |
| `PAYLOAD_TOO_LARGE` | 413 | Foto > 2 MB atau body JSON > 64 KB |
| `FIELD_LOCKED` | 422 | Mengubah kategori/lokasi laporan |
| `OUTSIDE_JAKARTA` | 422 | Koordinat di luar wilayah yang dilayani (DKI Jakarta, Jawa Tengah/Barat/Timur, Sumatra) |
| `GPS_INACCURATE` | 422 | `accuracy_m` > 100 |
| `MEDIA_LIMIT` | 422 | Lebih dari 3 foto per laporan |
| `RATE_LIMITED` | 429 | Terlalu banyak request (lihat §8) |
| `SERVER_ERROR` | 500 | Kesalahan server; tampilkan `msg`, boleh tawarkan coba lagi |

## 3. Login, token, dan refresh

### Dua jenis token

| | `token` (access) | `refresh_token` |
|---|---|---|
| Masa berlaku | **1 jam** (`expires_in: 3600`) | **30 hari**, **sekali pakai** |
| Dipakai untuk | Header `Authorization: Bearer <token>` di setiap request | Body `POST /api/auth/refresh` dan `POST /api/auth/logout` |
| Disimpan BE? | Tidak (dicek lewat tanda tangan) | Hanya hash-nya, di tabel `refresh_tokens` |

### Pembagian tugas

| Backend | Aplikasi (FE) |
|---|---|
| Membuat token saat signup/signin/refresh | Menyimpan `token` + `refresh_token` di penyimpanan lokal yang aman |
| Mengecek token di setiap request (tanda tangan + kedaluwarsa) | Mengirim `Authorization: Bearer <token>` di setiap request |
| Mencabut refresh token lama di database saat refresh/logout | Memanggil refresh saat perlu, lalu **mengganti keduanya** di penyimpanan lokal |
| | Menghapus token dari penyimpanan lokal saat logout atau sesi berakhir |

Backend tidak bisa menyentuh penyimpanan di HP. Mengganti atau menghapus token di HP sepenuhnya tugas aplikasi.

### Alur refresh

1. Request biasa dibalas **401 `UNAUTHORIZED`**. Bisa juga refresh lebih awal, sebelum 1 jam habis, memakai `expires_in`.
2. Panggil `POST /api/auth/refresh` dengan `{ "refresh_token": "<tersimpan>" }`.
3. Berhasil → respons berisi **pasangan baru** (`token` + `refresh_token`). Simpan **keduanya**, timpa yang lama, lalu
   ulangi request yang tadi gagal.
4. Refresh dibalas 401 ("Sesi sudah berakhir, silakan login kembali") → hapus token lokal, arahkan ke layar login.

### ⚠️ Jebakan penting

- **Refresh token sekali pakai.** Setelah refresh, token lama langsung dicabut. Mengirim token lama lagi dianggap tanda
  pencurian: backend mencabut **semua** refresh token akun itu, dan pengguna harus login ulang di semua HP.
- **Request paralel.** Bila beberapa request mendapat 401 bersamaan, **hanya satu** yang boleh memanggil refresh. Yang
  lain menunggu lalu memakai token baru (mis. `Authenticator` OkHttp yang di-`synchronized`, atau mutex). Kalau dua
  request refresh berjalan bersamaan dengan token yang sama, yang kedua terhitung "pakai ulang" dan semua sesi dicabut.
- **Access token tidak bisa dicabut.** Setelah logout atau refresh, access token lama tetap diterima sampai 1 jamnya
  habis. Karena itu aplikasi wajib menghapusnya dari penyimpanan lokal saat logout.
- Simpan token di penyimpanan terenkripsi (EncryptedSharedPreferences / DataStore + Android Keystore). Jangan pernah
  menulis token ke log.

### Logout

`POST /api/auth/logout` dengan `{ "refresh_token": "...", "fcm_token": "..." }`. `fcm_token` menghentikan push ke HP itu.
Hapus token lokal **walaupun** request logout gagal (mis. offline).

## 4. Format data

- ID = UUID (string), kecuali `wilayah_id` = angka: 1–5 kota DKI (1 Jakarta Pusat, 2 Utara, 3 Selatan, 4 Barat, 5 Timur), 6 ke atas
  provinsi (6 Jawa Tengah, 7 Jawa Barat, 8 Jawa Timur, 9–18 Sumatra). Daftar lengkap: `GET /api/wilayah`.
- Waktu = ISO 8601 UTC (akhiran `Z`). Ubah ke WIB saat ditampilkan. Pengecualian: `kronologi[].waktu` sudah `HH:mm` WIB.
- Paging: `page` (mulai 1) dan `limit` (bawaan 15, maks 50). Lanjut muat selama `meta.has_next` = true.
- Peta (`GET /api/map/kejadian`) berformat GeoJSON: **`coordinates` = `[lng, lat]`**, urutannya terbalik dari kebiasaan.
  Query `bbox` = `minLng,minLat,maxLng,maxLat`.
- Enum `kategori`, `urgensi`, dan `risk_level` masih **SEMENTARA**. Tangani nilai yang tidak dikenal tanpa crash
  (mis. tampilkan sebagai "Lainnya").

## 5. Laporan dan foto

- `POST /api/reports` memakai **multipart/form-data**: `kategori`, `urgensi`, `deskripsi`, `alamat` (opsional), `lat`,
  `lng`, `accuracy_m`, dan `images` (0–3 file).
- Foto laporan dan foto profil maks **2 MB per file**. Kompres di HP sebelum unggah.
- `accuracy_m` maks 100 meter (`GPS_INACCURATE`). Koordinat harus di wilayah yang dilayani (`OUTSIDE_JAKARTA`).
- Setelah dibuat, **kategori dan lokasi terkunci**. Form edit hanya menampilkan `deskripsi`, `urgensi`, `alamat`.
- Maks **5 laporan per jam** per pengguna (`RATE_LIMITED`).
- Tambah foto belakangan: `POST /api/reports/:id/media`. Total tetap maks 3 per laporan.
- **Aman dikirim ulang:** sertakan `report_id` (UUID buatan HP) saat membuat laporan dan `media_id` saat menambah foto.
  Permintaan ulang dengan id yang sama tidak membuat data ganda.
- `anonim` = `true` menyembunyikan nama pelapor dari pengguna lain (`user.nama` = "Anonim", `user.user_id` = null). Berlaku
  juga untuk komentar.
- Respons foto berisi `url` dan `thumb_url`. `thumb_url` bisa `null`, jadi siapkan fallback ke `url`.
- **Lokal:** URL foto bawaan backend = `http://localhost:3000/media/...`, terbaca dari emulator/HP selama `adb reverse` aktif.

## 6. Vote dan komentar

- Vote laporan (`PUT /api/reports/:id/vote`) dan kejadian (`PUT /api/kejadian/:id/vote`): `{ "value": 1 | -1 | 0 }`,
  `0` = batalkan vote.
- Respons vote berisi angka terbaru (`benar_count`, `my_vote`, dll.). Perbarui UI dari respons, bukan dari hitungan
  sendiri.
- Komentar: `body` 1–1000 karakter. Balasan hanya 1 tingkat lewat `parent_id`.

## 7. Notifikasi (FCM)

Aplikasi Android saat ini **belum** memasang FCM; notifikasi dibaca dari `GET /api/notifications`. Bagian ini untuk nanti.

- Daftarkan token FCM lewat `PUT /api/devices/token` (`{ "fcm_token", "device_model" }`) setelah login **dan** setiap
  kali Firebase memberi token baru (`onNewToken`).
- Push dikirim sebagai **data message** (tanpa blok `notification`, prioritas tinggi). Aplikasi yang membuat dan
  menampilkan notifikasinya sendiri di `onMessageReceived`.
- Semua nilai di payload berupa **string**:

| Sumber | Isi `data` |
|---|---|
| Ke HP pengguna | `notif_id`, `tipe`, `judul`, `report_id`, `kejadian_id` (string kosong bila tidak ada) |
| Topic `wilayah-{id}` | `tipe` = `ringkasan_kota`, `judul`, `wilayah_id` |

- `tipe`: `ringkasan_kota`, `komentar`, `jadi_marker`, `selesai`, `kedaluwarsa`.
- Topic **di-subscribe sendiri oleh aplikasi** sesuai kota pantauan. Saat pengguna mengubah kota
  (`PUT /api/me/wilayah-pantauan`), unsubscribe topic lama lalu subscribe yang baru.

## 8. Batas request

- Umum: 120 request/menit per IP. Rute `/api/auth/*`: 20 request/menit per IP. Lewat batas → 429 `RATE_LIMITED`.
- Hindari polling rapat. Muat ulang saat layar dibuka atau ditarik (pull-to-refresh).

## 9. AI dan kejadian

- `GET /api/ai/summary`: bila siklus AI belum pernah berjalan untuk kota itu, field-nya `null` dan `ai_available` bisa
  `false`. Tampilkan keadaan kosong, bukan error.
- Aplikasi Android menampilkan laporan yang belum masuk kejadian (`kejadian` = null) sebagai "Belum terkonfirmasi", karena
  siklus AI bisa baru berjalan sejam kemudian. `GET /api/map/kejadian?semua=true` ikut mengembalikan kejadian yang belum jadi marker.
- Di backend lokal, AI mati (`AI_DRIVER=off`), sehingga peta kejadian dan ringkasan kosong. Itu normal.

## 10. Tes lokal

1. Di repo backend: `npm ci`, lalu `npm run dev` (alias `npm run start:dev`).
2. Swagger: `http://localhost:3000/api/docs`. Postman: Import → Link → `http://localhost:3000/api/docs-json`.
3. Akun dibuat lewat `POST /api/auth/signup`.
