-- Laporan & komentar anonim (dipakai aplikasi Android, pilihan "Anonim"): nama dan user_id tidak keluar lewat API.
-- API baru, di luar API docs Fase 1; bawaan false sehingga klien lama tidak berubah.
alter table app.reports  add column anonim boolean not null default false;
alter table app.comments add column anonim boolean not null default false;
