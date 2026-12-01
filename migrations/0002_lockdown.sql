-- =====================================================================================================================
-- Kunci skema `app` dari akses selain backend (OWASP API8).
-- Di Supabase, peran `anon` & `authenticated` dipakai REST otomatis (PostgREST). Mereka tidak boleh menyentuh skema ini:
-- hak dicabut, dan RLS dinyalakan tanpa policy (tolak semua) sebagai lapisan kedua. Backend terhubung sebagai pemilik
-- tabel sehingga tidak terpengaruh RLS. Di Postgres lokal/uji peran Supabase tidak ada, jadi bagian itu dilewati.
-- =====================================================================================================================

do $$
declare
  t record;
begin
  for t in select tablename from pg_tables where schemaname = 'app' loop
    execute format('alter table app.%I enable row level security', t.tablename);
  end loop;

  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on schema app from anon';
    execute 'revoke all on all tables in schema app from anon';
    execute 'revoke all on all functions in schema app from anon';
    execute 'alter default privileges in schema app revoke all on tables from anon';
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on schema app from authenticated';
    execute 'revoke all on all tables in schema app from authenticated';
    execute 'revoke all on all functions in schema app from authenticated';
    execute 'alter default privileges in schema app revoke all on tables from authenticated';
  end if;
end $$;
