import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import pg from 'pg';

/** Folder migrasi SQL (`migrations/`), sama dari `src/db` (uji) maupun `dist/db` (build). */
const MIGRATIONS_DIR = path.resolve(__dirname, '..', '..', 'migrations');

/**
 * Menjalankan file `migrations/NNNN_nama.sql` yang belum pernah dijalankan, berurutan, masing-masing dalam satu
 * transaksi. Dikunci advisory lock agar dua instance tidak bermigrasi bersamaan. Mengembalikan nama file yang dijalankan.
 */
export async function runMigrations(connectionString: string, dir = MIGRATIONS_DIR): Promise<string[]> {
  const client = new pg.Client({ connectionString });
  await client.connect();
  try {
    await client.query(`select pg_advisory_lock(hashtext('sigap_migrations'))`);
    await client.query('create schema if not exists app');
    await client.query('create table if not exists app.schema_migrations (version text primary key, applied_at timestamptz not null)');
    const done = new Set((await client.query<{ version: string }>('select version from app.schema_migrations')).rows.map((r) => r.version));
    const files = (await readdir(dir)).filter((f) => /^\d{4}_.+\.sql$/.test(f)).sort();
    const applied: string[] = [];
    for (const file of files) {
      if (done.has(file)) continue;
      const sql = await readFile(path.join(dir, file), 'utf8');
      await client.query('begin');
      try {
        await client.query(sql);
        await client.query('insert into app.schema_migrations (version, applied_at) values ($1, clock_timestamp())', [file]);
        await client.query('commit');
      } catch (e) {
        await client.query('rollback');
        throw new Error(`Migrasi ${file} gagal: ${(e as Error).message}`, { cause: e });
      }
      applied.push(file);
    }
    return applied;
  } finally {
    await client.query(`select pg_advisory_unlock(hashtext('sigap_migrations'))`).catch(() => undefined);
    await client.end();
  }
}
