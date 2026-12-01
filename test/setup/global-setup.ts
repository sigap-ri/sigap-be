import { runMigrations } from '../../src/db/migrator';
import { startLocalPostgres, type LocalPostgres } from '../../src/db/embedded-postgres';

/**
 * Sekali per `jest`: nyalakan Postgres lokal, buat database template yang sudah dimigrasi. Setiap file uji lalu
 * membuat database sendiri dari template (cepat, terisolasi, bisa paralel) — lihat test/setup/test-db.ts.
 */
export const TEMPLATE_DB = 'sigap_template';

export default async function globalSetup(): Promise<void> {
  const pg: LocalPostgres = await startLocalPostgres('test-pg');
  await pg.dropDatabase(TEMPLATE_DB);
  await pg.createDatabase(TEMPLATE_DB);
  await runMigrations(pg.url(TEMPLATE_DB));
  process.env.SIGAP_TEST_PG_URL = pg.url('__DB__');
  (globalThis as { __SIGAP_PG__?: LocalPostgres }).__SIGAP_PG__ = pg;
}
