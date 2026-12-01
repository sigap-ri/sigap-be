-- =====================================================================================================================
-- Fase 1: ganti skema lama (incident/OTP/panel instansi) dengan ERD baru (Documentation/DATABASE.md).
-- Data lama TIDAK dipindahkan: desainnya berbeda total (tipe enum, akun OTP vs email, incident vs kejadian).
-- Tabel tetap di skema `app` (bukan `public`) supaya tidak terbuka lewat REST otomatis Supabase.
-- =====================================================================================================================

-- ---------- Buang skema lama ----------
do $$
declare
  r record;
begin
  for r in select tablename from pg_tables where schemaname = 'app' and tablename <> 'schema_migrations' loop
    execute format('drop table if exists app.%I cascade', r.tablename);
  end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'app' loop
    execute format('drop function if exists %s cascade', r.sig);
  end loop;
  for r in select t.typname from pg_type t join pg_namespace n on n.oid = t.typnamespace where n.nspname = 'app' and t.typtype = 'e' loop
    execute format('drop type if exists app.%I cascade', r.typname);
  end loop;
end $$;

set local search_path = app, public;

-- ---------- Enum ----------
-- SEMENTARA (DATABASE.md): kategori, urgensi, risk_level belum disepakati tim.
create type kategori_laporan as enum ('bencana', 'kecelakaan', 'kriminalitas', 'infrastruktur', 'kesehatan', 'lainnya');
-- Urutan penting: ringan ke berat. max(urgensi) dipakai untuk kejadian.urgensi_max.
create type urgensi_laporan as enum ('rendah', 'sedang', 'tinggi', 'darurat');
create type risk_level as enum ('rendah', 'sedang', 'tinggi');
create type status_kejadian as enum ('aktif', 'selesai', 'kedaluwarsa');
create type tipe_notifikasi as enum ('ringkasan_kota', 'komentar', 'jadi_marker', 'selesai', 'kedaluwarsa');

-- ---------- Akun ----------
create table users (
  id            uuid primary key default gen_random_uuid(),
  nama          varchar(100) not null,
  email         varchar(255) not null unique,
  password_hash varchar(255) not null,
  foto_url      text,
  is_admin      boolean not null default false,
  created_at    timestamptz not null default now()
);

create table refresh_tokens (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references users(id) on delete cascade,
  token_hash varchar(255) not null unique,
  expires_at timestamptz not null,
  revoked_at timestamptz
);
create index refresh_tokens_user_idx on refresh_tokens (user_id);

create table device_tokens (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references users(id) on delete cascade,
  fcm_token    text not null unique,
  device_model varchar(100),
  updated_at   timestamptz not null default now()
);
create index device_tokens_user_idx on device_tokens (user_id);

-- ---------- Wilayah ----------
create table wilayah (
  id         smallint primary key check (id between 1 and 5),
  nama       varchar(50) not null unique,
  boundary   jsonb not null,
  center_lat double precision not null,
  center_lng double precision not null
);

create table user_wilayah_pantauan (
  user_id    uuid not null references users(id) on delete cascade,
  wilayah_id smallint not null references wilayah(id),
  primary key (user_id, wilayah_id)
);
create index uwp_wilayah_idx on user_wilayah_pantauan (wilayah_id);

-- ---------- Kejadian ----------
create table kejadian (
  id              uuid primary key default gen_random_uuid(),
  wilayah_id      smallint not null references wilayah(id),
  kategori        kategori_laporan not null,
  judul           varchar(150),
  lat             double precision not null,
  lng             double precision not null,
  status          status_kejadian not null default 'aktif',
  urgensi_max     urgensi_laporan not null,
  is_marker       boolean not null default false,
  pendukung_unik  integer not null default 0 check (pendukung_unik >= 0),
  penyangkal_unik integer not null default 0 check (penyangkal_unik >= 0),
  jumlah_laporan  integer not null default 0 check (jumlah_laporan >= 0),
  embedding       double precision[] not null check (array_length(embedding, 1) = 384),
  kronologi       jsonb,
  berakhir_at     timestamptz not null,
  selesai_at      timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  check (status <> 'selesai' or selesai_at is not null)
);
create index kejadian_wilayah_status_idx on kejadian (wilayah_id, status);
create index kejadian_status_berakhir_idx on kejadian (status, berakhir_at);

-- ---------- Laporan ----------
create table reports (
  id                uuid primary key default gen_random_uuid(),
  user_id           uuid not null references users(id),
  wilayah_id        smallint not null references wilayah(id),
  kejadian_id       uuid references kejadian(id) on delete set null,
  kategori          kategori_laporan not null,
  urgensi           urgensi_laporan not null,
  deskripsi         text not null check (length(trim(deskripsi)) > 0),
  alamat            varchar(255),
  lat               double precision not null check (lat between -90 and 90),
  lng               double precision not null check (lng between -180 and 180),
  accuracy_m        real not null check (accuracy_m >= 0),
  benar_count       integer not null default 0 check (benar_count >= 0),
  tidak_benar_count integer not null default 0 check (tidak_benar_count >= 0),
  comment_count     integer not null default 0 check (comment_count >= 0),
  is_diragukan      boolean not null default false,
  is_relevan        boolean,
  embedding         double precision[] check (embedding is null or array_length(embedding, 1) = 384),
  edited_at         timestamptz,
  deleted_at        timestamptz,
  created_at        timestamptz not null default now()
);
create index reports_feed_idx     on reports (wilayah_id, created_at desc);
create index reports_kejadian_idx on reports (kejadian_id);
create index reports_user_idx     on reports (user_id, created_at desc);
create index reports_ai_queue_idx on reports (wilayah_id, created_at)
  where kejadian_id is null and deleted_at is null and is_diragukan = false;

create table report_media (
  id         uuid primary key default gen_random_uuid(),
  report_id  uuid not null references reports(id) on delete cascade,
  url        text not null,
  thumb_url  text,
  size_kb    integer not null check (size_kb > 0),
  created_at timestamptz not null default now()
);
create index report_media_report_idx on report_media (report_id, created_at);

create table report_votes (
  report_id  uuid not null references reports(id) on delete cascade,
  user_id    uuid not null references users(id) on delete cascade,
  value      smallint not null check (value in (-1, 1)),
  updated_at timestamptz not null default now(),
  primary key (report_id, user_id)
);

create table comments (
  id         uuid primary key default gen_random_uuid(),
  report_id  uuid not null references reports(id) on delete cascade,
  user_id    uuid not null references users(id),
  parent_id  uuid references comments(id),
  body       text not null check (length(trim(body)) > 0),
  deleted_at timestamptz,
  created_at timestamptz not null default now()
);
create index comments_report_idx on comments (report_id, created_at);
create index comments_parent_idx on comments (parent_id);

create table kejadian_votes (
  kejadian_id uuid not null references kejadian(id) on delete cascade,
  user_id     uuid not null references users(id) on delete cascade,
  value       smallint not null check (value in (-1, 1)),
  updated_at  timestamptz not null default now(),
  primary key (kejadian_id, user_id)
);
create index kejadian_votes_window_idx on kejadian_votes (kejadian_id, updated_at);

-- ---------- AI & notifikasi ----------
create table ai_summaries (
  id           uuid primary key default gen_random_uuid(),
  wilayah_id   smallint not null references wilayah(id),
  siklus_at    timestamptz not null default now(),
  risk_level   risk_level,
  content      jsonb not null default '{}'::jsonb,
  ai_available boolean not null
);
create index ai_summaries_latest_idx on ai_summaries (wilayah_id, siklus_at desc);

create table notifications (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references users(id) on delete cascade,
  tipe        tipe_notifikasi not null,
  judul       varchar(150) not null,
  report_id   uuid references reports(id) on delete set null,
  kejadian_id uuid references kejadian(id) on delete set null,
  is_read     boolean not null default false,
  created_at  timestamptz not null default now()
);
create index notifications_unread_idx on notifications (user_id, is_read);
create index notifications_list_idx   on notifications (user_id, created_at desc);

-- ---------- Seed wilayah ----------
-- SEMENTARA: batas berupa kotak kasar (lng/lat) supaya resolve GPS langsung jalan. Ganti dengan batas kota asli lewat
-- `npm run wilayah:import -- <file.geojson>` sebelum dipakai warga (lihat README).
insert into wilayah (id, nama, boundary, center_lat, center_lng) values
  (1, 'Jakarta Pusat',   '{"type":"Polygon","coordinates":[[[106.80,-6.215],[106.88,-6.215],[106.88,-6.155],[106.80,-6.155],[106.80,-6.215]]]}', -6.1865, 106.8341),
  (2, 'Jakarta Utara',   '{"type":"Polygon","coordinates":[[[106.68,-6.155],[106.98,-6.155],[106.98,-6.08],[106.68,-6.08],[106.68,-6.155]]]}',     -6.1214, 106.8740),
  (3, 'Jakarta Selatan', '{"type":"Polygon","coordinates":[[[106.68,-6.37],[106.88,-6.37],[106.88,-6.215],[106.68,-6.215],[106.68,-6.37]]]}',       -6.2615, 106.8106),
  (4, 'Jakarta Barat',   '{"type":"Polygon","coordinates":[[[106.68,-6.215],[106.80,-6.215],[106.80,-6.155],[106.68,-6.155],[106.68,-6.215]]]}', -6.1674, 106.7637),
  (5, 'Jakarta Timur',   '{"type":"Polygon","coordinates":[[[106.88,-6.37],[106.98,-6.37],[106.98,-6.155],[106.88,-6.155],[106.88,-6.37]]]}',     -6.2250, 106.9004);

-- ---------- Kunci dari peran REST Supabase (sama dengan 0002) ----------
do $$
declare
  t record;
begin
  for t in select tablename from pg_tables where schemaname = 'app' loop
    execute format('alter table app.%I enable row level security', t.tablename);
  end loop;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on all tables in schema app from anon';
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on all tables in schema app from authenticated';
  end if;
end $$;
