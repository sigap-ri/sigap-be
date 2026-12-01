-- =====================================================================================================================
-- SIGAP RI — skema database backend NestJS (skema `app`).
-- Angka ambang: CLAUDE.md » Angka ambang & Keputusan tambahan; aturan dijalankan di src/ (bukan PL/pgSQL).
-- Di database hanya ada: tabel, constraint (batas yang tidak boleh dilanggar siapa pun), indeks, dan pelindung log audit.
-- Kata terlarang (config/banned-words.txt) tidak dipakai di nama apa pun.
-- =====================================================================================================================

-- Teks warga (nama, komentar, "≤ 300 m") wajib UTF-8; tolak database dengan encoding lain sejak awal.
do $$
begin
  if current_setting('server_encoding') <> 'UTF8' then
    raise exception 'Database SIGAP RI wajib berencoding UTF8 (sekarang %)', current_setting('server_encoding');
  end if;
end $$;

create schema if not exists app;

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. Enum (sama dengan openapi.yaml dan core/model/Enums.kt di repo frontend)
-- ---------------------------------------------------------------------------------------------------------------------
create type app.category as enum ('fire', 'flood', 'road', 'landslide', 'other');
create type app.other_subtype as enum ('pohon_tumbang', 'listrik_padam', 'gempa', 'angin_kencang', 'kecelakaan', 'lain_lain');
create type app.incident_status as enum ('single_report', 'active', 'monitoring', 'resolved');
create type app.processing_state as enum ('received', 'matching', 'merged', 'new_incident');
create type app.moderation_state as enum ('visible', 'hidden_pending', 'removed', 'restored');
create type app.actor_type as enum ('system', 'agency', 'moderator', 'account_admin', 'citizen');
create type app.watch_area_kind as enum ('current', 'home', 'work', 'other');
create type app.notification_type as enum (
  'area_new_incident', 'area_status_change', 'official_update', 'following_merged', 'following_status',
  'my_report_merged', 'my_report_new_incident', 'still_happening_ask', 'my_report_still_happening'
);
create type app.abuse_reason as enum ('misleading', 'spam', 'victim_face_or_child', 'abusive', 'other');
create type app.merge_feedback_reason as enum ('different_event', 'too_far', 'wrong_category', 'irrelevant_report');
create type app.still_happening_answer as enum ('yes', 'no');
create type app.sensitive_media_mode as enum ('hide', 'ask', 'show');
create type app.author_type as enum ('citizen', 'agency');
create type app.content_target as enum ('report', 'comment', 'photo');
create type app.application_status as enum ('pending', 'approved', 'rejected');
create type app.panel_role as enum ('moderator', 'agency', 'admin');

-- Jarak dua titik (meter, haversine, jari-jari bumi rata-rata). Sama dengan src/domain/geo.ts (diuji agar sama).
create function app.distance_m(lat1 float8, lng1 float8, lat2 float8, lng2 float8) returns float8
language sql immutable parallel safe as $$
  select 2 * 6371008.8 * asin(sqrt(
    power(sin(radians(lat2 - lat1) / 2), 2) + cos(radians(lat1)) * cos(radians(lat2)) * power(sin(radians(lng2 - lng1) / 2), 2)))
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. Akun warga & sesi
-- ---------------------------------------------------------------------------------------------------------------------
-- Nomor HP disimpan terenkripsi (AES-256-GCM) + HMAC untuk pencarian (UU PDP: minimalisasi). Akun yang dihapus
-- menjadi "nisan": nomor & nama dihapus, baris tetap ada agar laporan publik tetap utuh sebagai anonim.
create table app.users (
  id                uuid primary key default gen_random_uuid(),
  phone_enc         bytea,
  phone_hmac        bytea unique,
  display_name      text not null default 'Warga' check (char_length(display_name) between 2 and 40),
  joined_at         timestamptz not null,
  home_area_label   text,
  anon_default      boolean not null default true,
  notify_types      jsonb not null default '{"area": true, "official": true, "following": true, "mine": true, "ask": false}',
  quiet_enabled     boolean not null default false,
  quiet_from        text not null default '22:00' check (quiet_from ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  quiet_to          text not null default '05:00' check (quiet_to ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  notify_radius_m   int not null default 2000 check (notify_radius_m between 500 and 3000 and notify_radius_m % 500 = 0),
  sensitive_media   app.sensitive_media_mode not null default 'hide',
  wifi_only_media   boolean not null default true,
  violation_count   int not null default 0,
  restricted_until  timestamptz,
  deleted_at        timestamptz,
  check ((deleted_at is null) = (phone_hmac is not null))
);

create table app.otp_challenges (
  id            uuid primary key default gen_random_uuid(),
  phone_hmac    bytea not null,
  code_hash     bytea not null,
  channel       text not null check (channel in ('sms', 'whatsapp')),
  ip_hash       bytea not null,
  created_at    timestamptz not null,
  expires_at    timestamptz not null,
  attempts      int not null default 0,
  consumed_at   timestamptz,
  locked_until  timestamptz
);
create index otp_challenges_phone_idx on app.otp_challenges (phone_hmac, created_at desc);
create index otp_challenges_ip_idx on app.otp_challenges (ip_hash, created_at desc);

-- Satu sesi = satu perangkat (keluarga token). Token disimpan sebagai hash SHA-256, tidak pernah apa adanya.
create table app.sessions (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references app.users (id) on delete cascade,
  device_name     text,
  created_at      timestamptz not null,
  last_used_at    timestamptz not null,
  revoked_at      timestamptz,
  revoked_reason  text
);
create index sessions_user_idx on app.sessions (user_id);

create table app.session_tokens (
  token_hash   bytea primary key,
  session_id   uuid not null references app.sessions (id) on delete cascade,
  kind         text not null check (kind in ('access', 'refresh')),
  created_at   timestamptz not null,
  expires_at   timestamptz not null,
  used_at      timestamptz
);
create index session_tokens_session_idx on app.session_tokens (session_id);
create index session_tokens_expires_idx on app.session_tokens (expires_at);

create table app.push_tokens (
  token       text primary key,
  user_id     uuid not null references app.users (id) on delete cascade,
  session_id  uuid not null references app.sessions (id) on delete cascade,
  platform    text not null check (platform in ('android')),
  updated_at  timestamptz not null
);
create index push_tokens_user_idx on app.push_tokens (user_id);

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. Instansi, petugas, akun panel
-- ---------------------------------------------------------------------------------------------------------------------
create table app.agencies (
  id                     uuid primary key default gen_random_uuid(),
  name                   text not null unique,
  scope_categories       app.category[] not null,
  -- Kosong = seluruh DKI Jakarta; selain itu dicocokkan dengan incidents.area_long ("…, Jakarta Timur").
  regions                text[] not null default '{}',
  official_phone         text,
  official_phone_source  text
);
-- Kewenangan rilis 1 (Keputusan tambahan #5). `road` belum punya instansi.
insert into app.agencies (name, scope_categories, regions) values
  ('BPBD DKI Jakarta', '{flood,landslide,other}', '{}'),
  ('Damkar Jakarta Timur', '{fire}', '{Jakarta Timur}');

create table app.officer_memberships (
  user_id    uuid not null references app.users (id) on delete cascade,
  agency_id  uuid not null references app.agencies (id),
  scope      app.category[] not null,
  regions    text[] not null default '{}',
  active     boolean not null default true,
  primary key (user_id, agency_id)
);

-- Akun panel moderasi: email + kata sandi (argon2id) + TOTP. Terpisah dari akun warga. Dibuat lewat CLI.
create table app.panel_accounts (
  id               uuid primary key default gen_random_uuid(),
  email            text not null unique check (email = lower(email)),
  password_hash    text not null,
  totp_secret_enc  bytea not null,
  role             app.panel_role not null,
  display_name     text not null,
  title            text not null,
  agency_id        uuid references app.agencies (id),
  scope            app.category[] not null default '{}',
  regions          text[] not null default '{}',
  failed_attempts  int not null default 0,
  locked_until     timestamptz,
  -- Langkah TOTP terakhir yang dipakai: kode yang sama tidak bisa dipakai dua kali (anti-replay).
  last_totp_step   bigint,
  disabled_at      timestamptz,
  created_at       timestamptz not null,
  check ((role = 'agency') = (agency_id is not null))
);

create table app.panel_challenges (
  id             uuid primary key default gen_random_uuid(),
  account_id     uuid not null references app.panel_accounts (id) on delete cascade,
  created_at     timestamptz not null,
  expires_at     timestamptz not null,
  attempts_left  int not null default 5,
  consumed_at    timestamptz
);

create table app.panel_sessions (
  token_hash    bytea primary key,
  account_id    uuid not null references app.panel_accounts (id) on delete cascade,
  created_at    timestamptz not null,
  last_seen_at  timestamptz not null,
  expires_at    timestamptz not null,
  revoked_at    timestamptz
);

create table app.agency_applications (
  id                   uuid primary key default gen_random_uuid(),
  applicant_id         uuid not null references app.users (id) on delete cascade,
  agency_name          text not null,
  agency_id            uuid references app.agencies (id),
  scope                app.category[] not null check (cardinality(scope) > 0),
  regions              text[] not null default '{}',
  email                text not null check (email ~* '^[^@\s]+@([a-z0-9-]+\.)+go\.id$'),
  nip                  text not null,
  document_key         text,
  document_name        text not null,
  document_type        text not null check (document_type in ('application/pdf', 'image/jpeg', 'image/png')),
  submitted_at         timestamptz not null,
  status               app.application_status not null default 'pending',
  rejection_reason     text,
  phone_check          jsonb,
  document_checked_by  uuid references app.panel_accounts (id),
  document_checked_at  timestamptz,
  decided_at           timestamptz
);
create unique index agency_applications_one_pending on app.agency_applications (applicant_id) where status = 'pending';

create table app.agency_application_approvals (
  application_id  uuid not null references app.agency_applications (id) on delete cascade,
  admin_id        uuid not null references app.panel_accounts (id),
  approved_at     timestamptz not null,
  reason          text not null,
  primary key (application_id, admin_id)  -- admin yang sama tidak bisa menyetujui dua kali
);

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. Kejadian, laporan, foto
-- ---------------------------------------------------------------------------------------------------------------------
create table app.incidents (
  id                     uuid primary key default gen_random_uuid(),
  slug                   text unique,
  title                  text not null,
  canonical_category     app.category not null,
  subtype                app.other_subtype,
  status                 app.incident_status not null default 'single_report',
  status_changed_at      timestamptz not null,
  center_lat             float8 not null check (center_lat between -90 and 90),
  center_lng             float8 not null check (center_lng between -180 and 180),
  street                 text not null default '',
  area_short             text not null default '',
  area_long              text,
  started_at             timestamptz not null,
  last_report_at         timestamptz not null,
  last_activity_at       timestamptz not null,
  resolved_at            timestamptz,
  resolved_by            text,
  report_count           int not null default 0,
  corroboration_count    int not null default 0,
  comment_count          int not null default 0,
  media_count            int not null default 0,
  primary_agency_id      uuid references app.agencies (id),
  merged_into_id         uuid references app.incidents (id),
  comments_open          boolean not null default true,
  comments_closed_until  timestamptz,
  inconsistency          jsonb,
  created_at             timestamptz not null
);
create index incidents_geo_idx on app.incidents (center_lat, center_lng) where merged_into_id is null;
create index incidents_match_idx on app.incidents (canonical_category, last_activity_at) where merged_into_id is null;
create index incidents_status_idx on app.incidents (status, last_activity_at) where merged_into_id is null;

create table app.reports (
  id                  uuid primary key,  -- UUID v4 dari HP = kunci idempotensi
  user_id             uuid not null references app.users (id),
  is_anonymous        boolean not null default false,
  reporter_category   app.category not null,  -- pilihan pelapor, tidak pernah ditimpa
  reporter_subtype    app.other_subtype,
  canonical_category  app.category not null,  -- dipakai logika sistem
  category_adjusted_at timestamptz,          -- kapan kategori kanonik disesuaikan petugas ("Kategori disesuaikan")
  text                text not null default '' check (char_length(text) <= 500),  -- boleh kosong (report-form.jsx)
  lat                 float8 not null check (lat between -90 and 90),
  lng                 float8 not null check (lng between -180 and 180),
  gps_accuracy_m      int,
  pin_shift_m         int not null default 0 check (pin_shift_m between 0 and 150),
  place_street        text,
  place_area          text,
  reported_at         timestamptz not null,  -- jam HP (UTC), dipangkas ke received_at bila di masa depan
  received_at         timestamptz not null,  -- jam server
  processing_state    app.processing_state not null default 'received',
  incident_id         uuid references app.incidents (id),
  photo_count         smallint not null default 0 check (photo_count between 0 and 3),
  moderation_state    app.moderation_state not null default 'visible',
  hidden_at           timestamptz,
  review_due_at       timestamptz,
  removed_at          timestamptz,
  removal_reason      text,
  appealed            boolean not null default false,
  check (reporter_category <> 'other' or reporter_subtype is not null),
  check (reporter_category = 'other' or reporter_subtype is null)
);
create index reports_user_idx on app.reports (user_id, received_at desc);
create index reports_incident_idx on app.reports (incident_id);

-- Unggahan tus yang sedang berjalan. Potongan disimpan di sini (maks 5 MB) sampai lengkap, lalu diproses & dihapus.
create table app.photo_uploads (
  photo_id      uuid primary key,
  report_id     uuid not null references app.reports (id),
  user_id       uuid not null references app.users (id) on delete cascade,
  position      smallint not null check (position between 0 and 2),
  length        int not null check (length between 1 and 5242880),
  data          bytea not null default '',
  created_at    timestamptz not null,
  completed_at  timestamptz
);
create unique index photo_uploads_position_idx on app.photo_uploads (report_id, position);

create table app.report_photos (
  id           uuid primary key,  -- photo_id dari HP
  report_id    uuid not null references app.reports (id),
  position     smallint not null check (position between 0 and 2),
  storage_key  text not null,
  bytes        int not null,
  width        int not null,
  height       int not null,
  sensitive    boolean not null default false,
  uploaded_at  timestamptz not null,
  unique (report_id, position)
);

create table app.official_updates (
  id            uuid primary key default gen_random_uuid(),
  incident_id   uuid not null references app.incidents (id),
  agency_id     uuid not null references app.agencies (id),
  officer_id    uuid not null references app.users (id),
  title         text,
  body          text not null check (char_length(body) between 20 and 500),
  source_url    text check (source_url is null or source_url ~* '^https://'),
  notify        boolean not null default false,
  published_at  timestamptz not null
);
create index official_updates_incident_idx on app.official_updates (incident_id, published_at desc);

-- Imbauan: HANYA teks instansi (sumber GuidanceBar). Ringkasan AI tidak pernah masuk tabel ini.
create table app.guidance (
  incident_id  uuid primary key references app.incidents (id),
  agency_id    uuid not null references app.agencies (id),
  text         text not null,
  issued_at    timestamptz not null
);

-- Ringkasan SIGAP AI: tidak pernah dipakai untuk imbauan maupun isi push notification.
create table app.ai_summaries (
  incident_id         uuid primary key references app.incidents (id),
  summary             text not null check (char_length(summary) <= 600),
  generated_at        timestamptz not null,
  basis_report_count  int not null check (basis_report_count >= 3),
  model               text not null
);

create table app.corroborations (
  incident_id  uuid not null references app.incidents (id),
  user_id      uuid not null references app.users (id) on delete cascade,
  distance_m   int not null check (distance_m between 0 and 500),
  created_at   timestamptz not null,
  primary key (incident_id, user_id)
);

create table app.still_happening_answers (
  incident_id  uuid not null references app.incidents (id),
  user_id      uuid not null references app.users (id) on delete cascade,
  answer       app.still_happening_answer not null,
  answered_at  timestamptz not null,
  primary key (incident_id, user_id)  -- jawaban terakhir per akun
);

-- Pengingat "Masih terjadi?" untuk pelapor tiap 3 jam (Keputusan tambahan #22).
create table app.reporter_reminders (
  incident_id    uuid not null references app.incidents (id),
  user_id        uuid not null references app.users (id) on delete cascade,
  last_asked_at  timestamptz,
  unanswered     smallint not null default 0,
  stopped        boolean not null default false,
  primary key (incident_id, user_id)
);

-- "Masih terjadi?" untuk warga sekitar kejadian Mereda (sekali per orang per kejadian).
create table app.neighbor_asks (
  incident_id  uuid not null references app.incidents (id),
  user_id      uuid not null references app.users (id) on delete cascade,
  asked_at     timestamptz not null,
  primary key (incident_id, user_id)
);

create table app.follows (
  user_id      uuid not null references app.users (id) on delete cascade,
  incident_id  uuid not null references app.incidents (id),
  created_at   timestamptz not null,
  primary key (user_id, incident_id)
);
create index follows_incident_idx on app.follows (incident_id);

create table app.watch_areas (
  id          uuid primary key,  -- dari HP
  user_id     uuid not null references app.users (id) on delete cascade,
  kind        app.watch_area_kind not null,
  name        text not null check (char_length(name) between 1 and 40),
  address     text,
  center_lat  float8 not null check (center_lat between -90 and 90),
  center_lng  float8 not null check (center_lng between -180 and 180),
  radius_m    int not null check (radius_m between 500 and 3000 and radius_m % 500 = 0),
  enabled     boolean not null default true,
  updated_at  timestamptz not null
);
create index watch_areas_user_idx on app.watch_areas (user_id);
create index watch_areas_geo_idx on app.watch_areas (center_lat, center_lng) where enabled;

-- Tempat untuk Pencarian & alamat laporan (jalan / kelurahan / patokan). Diisi dari geocoder/OSM (api-gaps G5).
create table app.places (
  id               uuid primary key default gen_random_uuid(),
  kind             text not null check (kind in ('street', 'area', 'place')),
  name             text not null,
  admin_hierarchy  text not null,
  -- Bentuk panjang untuk alamat & wilayah kewenangan: "Kampung Melayu, Jatinegara, Jakarta Timur".
  area_long        text,
  lat              float8 not null,
  lng              float8 not null,
  unique (kind, name, admin_hierarchy)
);
create index places_geo_idx on app.places (lat, lng);
create index places_name_idx on app.places (lower(name) text_pattern_ops);

create table app.notifications (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references app.users (id) on delete cascade,
  type           app.notification_type not null,
  incident_id    uuid references app.incidents (id),
  watch_area_id  uuid references app.watch_areas (id) on delete set null,
  agency_id      uuid references app.agencies (id),
  category       app.category,
  status         app.incident_status,
  icon           text,
  title          text not null,  -- hanya fakta mekanis / kutipan resmi, tidak pernah teks AI
  body           text,
  context        text,
  created_at     timestamptz not null,
  read_at        timestamptz,
  -- Push: null = belum diproses; 'sent' | 'quiet' (jam tenang) | 'no_token' | 'failed'.
  push_state     text check (push_state in ('sent', 'quiet', 'no_token', 'failed')),
  pushed_at      timestamptz
);
create index notifications_user_idx on app.notifications (user_id, created_at desc);
create index notifications_push_idx on app.notifications (created_at) where push_state is null;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. Komentar, moderasi, koreksi
-- ---------------------------------------------------------------------------------------------------------------------
create table app.comments (
  id                 uuid primary key default gen_random_uuid(),
  incident_id        uuid not null references app.incidents (id),
  author_type        app.author_type not null,
  user_id            uuid not null references app.users (id),
  agency_id          uuid references app.agencies (id),
  is_anonymous       boolean not null default false,
  text               text not null check (char_length(text) between 3 and 280),
  created_at         timestamptz not null,
  helpful_count      int not null default 0,
  author_distance_m  int,
  moderation_state   app.moderation_state not null default 'visible'
);
create index comments_incident_idx on app.comments (incident_id, created_at);
create index comments_user_idx on app.comments (user_id, created_at desc);

create table app.comment_helpful (
  comment_id  uuid not null references app.comments (id),
  user_id     uuid not null references app.users (id) on delete cascade,
  primary key (comment_id, user_id)
);

create table app.abuse_flags (
  id           uuid primary key default gen_random_uuid(),
  target_type  app.content_target not null,
  target_id    uuid not null,
  user_id      uuid not null references app.users (id) on delete cascade,
  reason       app.abuse_reason not null,
  note         text check (char_length(note) <= 200),
  created_at   timestamptz not null,
  unique (target_type, target_id, user_id)  -- satu akun dihitung sekali per konten
);

create table app.moderation_items (
  id                 uuid primary key default gen_random_uuid(),
  target_type        app.content_target not null,
  target_id          uuid not null,
  incident_id        uuid references app.incidents (id),
  priority           text not null default 'normal' check (priority in ('high', 'review', 'normal', 'low')),
  flagger_diversity  text not null default 'ok' check (flagger_diversity in ('ok', 'suspect')),
  hidden_at          timestamptz,
  due_at             timestamptz,  -- 2×24 jam kerja
  decision           text check (decision in ('restore', 'remove', 'remove_warn')),
  decided_by         uuid references app.panel_accounts (id),
  decided_at         timestamptz,
  reason             text,
  created_at         timestamptz not null,
  unique (target_type, target_id)
);

create table app.appeals (
  id                  uuid primary key default gen_random_uuid(),
  moderation_item_id  uuid not null unique references app.moderation_items (id),  -- satu kali per item
  user_id             uuid not null references app.users (id) on delete cascade,
  text                text not null check (char_length(text) between 10 and 400),
  created_at          timestamptz not null,
  due_at              timestamptz not null,  -- 3×24 jam kerja
  new_evidence        boolean not null default false,
  decision            text check (decision in ('accept', 'reject')),
  decided_by          uuid references app.panel_accounts (id),
  decided_at          timestamptz,
  reason              text
);

create table app.category_disputes (
  id                  uuid primary key default gen_random_uuid(),
  target_type         text not null check (target_type in ('report', 'incident')),
  target_id           uuid not null,
  reporter_category   app.category,
  reporter_subtype    app.other_subtype,
  canonical_category  app.category not null,
  suggested_category  app.category not null,
  by_user_id          uuid not null references app.users (id) on delete cascade,
  note                text check (char_length(note) <= 200),
  system_reason       text,
  created_at          timestamptz not null,
  decision            text check (decision in ('keep', 'change')),
  decided_by          uuid references app.panel_accounts (id),
  decided_at          timestamptz,
  decision_reason     text
);
create unique index category_disputes_open_idx on app.category_disputes (target_type, target_id, by_user_id) where decision is null;

create table app.merge_feedback (
  id           uuid primary key default gen_random_uuid(),
  incident_id  uuid not null references app.incidents (id),
  report_id    uuid references app.reports (id),
  user_id      uuid not null references app.users (id) on delete cascade,
  reason       app.merge_feedback_reason not null,
  note         text check (char_length(note) <= 200),
  created_at   timestamptz not null
);

create table app.possible_related (
  id                     uuid primary key default gen_random_uuid(),
  report_id              uuid not null references app.reports (id),
  candidate_incident_id  uuid not null references app.incidents (id),
  distance_m             int not null,
  gap_min                int not null,
  same_category          boolean not null,
  -- 'different' = pelapor mengirim "Bukan kejadian yang sama?" untuk kejadian tempat laporannya digabung.
  reporter_answer        text not null default 'none' check (reporter_answer in ('different', 'none')),
  note                   text,
  created_at             timestamptz not null,
  decision               text check (decision in ('merge', 'keep')),
  decided_by             uuid references app.panel_accounts (id),
  decided_at             timestamptz,
  unique (report_id, candidate_incident_id)  -- pasangan yang sudah diputuskan tidak diusulkan lagi
);

-- Riwayat perubahan & log audit: APPEND-ONLY. `public = true` tampil ke warga di Detail » Riwayat perubahan.
-- Kolom aktor sengaja tanpa foreign key: menghapus akun tidak boleh mengubah log.
create table app.audit_entries (
  id               uuid primary key default gen_random_uuid(),
  -- Urutan tulis: pemecah seri bila beberapa entri tercatat pada waktu yang sama (mis. dalam satu transaksi).
  seq              bigint generated always as identity,
  occurred_at      timestamptz not null,
  actor_type       app.actor_type not null,
  actor_user_id    uuid,
  actor_panel_id   uuid,
  actor_agency_id  uuid,
  actor_display    text not null,
  action           text not null check (action in (
    'incident_created', 'reports_merged', 'manual_merge', 'kept_separate', 'report_split', 'status_changed',
    'official_update_published', 'content_flagged', 'category_disputed', 'content_auto_hidden', 'content_restored', 'content_removed',
    'content_removed_warn', 'appeal_accepted', 'appeal_rejected', 'comments_closed', 'comments_reopened',
    'category_kept', 'category_changed', 'account_approval_1', 'account_approval_2', 'account_rejected',
    'application_document_opened'
  )),
  target_type      text not null,
  target_id        uuid not null,
  payload          jsonb not null default '{}',
  reason           text,
  rule_id          text,
  public           boolean not null default false,
  -- Perubahan oleh manusia wajib alasan; transisi otomatis memakai aturan sebagai alasan.
  check ((actor_type = 'system' and rule_id is not null)
         or (actor_type <> 'system' and nullif(trim(reason), '') is not null)
         or action in ('official_update_published', 'application_document_opened'))
);
create index audit_entries_target_idx on app.audit_entries (target_type, target_id, occurred_at desc, seq desc);
create index audit_entries_time_idx on app.audit_entries (occurred_at desc, seq desc);

create function app.audit_entries_immutable() returns trigger language plpgsql as $$
begin
  raise exception 'audit_entries tidak dapat diubah atau dihapus' using errcode = '42501';
end $$;
create trigger audit_entries_no_change before update or delete on app.audit_entries
  for each row execute function app.audit_entries_immutable();
create trigger audit_entries_no_truncate before truncate on app.audit_entries
  for each statement execute function app.audit_entries_immutable();

-- Hari libur nasional & cuti bersama untuk hitungan "jam kerja" (api-gaps G10; diisi tiap tahun).
create table app.public_holidays (day date primary key, name text not null);
