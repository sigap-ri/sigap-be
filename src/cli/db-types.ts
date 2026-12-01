import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { BACKEND_ROOT, startLocalPostgres } from '../db/embedded-postgres';
import { runMigrations } from '../db/migrator';

/**
 * `npm run db:types` — membangkitkan `src/db/types.ts` dari migrasi SQL (sumber kebenaran skema) lewat kysely-codegen
 * terhadap Postgres lokal. `--check` (dipakai `npm run check`) gagal bila file tidak sama dengan migrasi, sehingga
 * tipe TypeScript tidak pernah tertinggal dari skema.
 */
async function main(): Promise<void> {
  const check = process.argv.includes('--check');
  const pg = await startLocalPostgres('types-pg');
  try {
    await pg.dropDatabase('sigap_types');
    await pg.createDatabase('sigap_types');
    await runMigrations(pg.url('sigap_types'));
    const bin = path.join(BACKEND_ROOT, 'node_modules', 'kysely-codegen', 'dist', 'cli', 'bin.js');
    const args = [
      bin,
      '--dialect', 'postgres',
      '--date-parser', 'string',
      '--url', pg.url('sigap_types'),
      '--default-schema', 'app',
      '--include-pattern', 'app.*',
      '--exclude-pattern', 'app.schema_migrations',
      '--out-file', path.join(BACKEND_ROOT, 'src', 'db', 'types.ts'),
      ...(check ? ['--verify'] : []),
    ];
    execFileSync(process.execPath, args, { stdio: 'inherit', cwd: BACKEND_ROOT });
  } finally {
    await pg.stop();
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
