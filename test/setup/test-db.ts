import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { type DatabaseHandle, openDatabase } from '../../src/db/database';

const TEMPLATE_DB = 'sigap_template';

function urlFor(db: string): string {
  const pattern = process.env.SIGAP_TEST_PG_URL;
  if (!pattern) throw new Error('SIGAP_TEST_PG_URL kosong — jalankan uji lewat `npm test`');
  return pattern.replace('__DB__', db);
}

export interface TestDatabase extends DatabaseHandle {
  url: string;
  /** Tutup koneksi & hapus database uji. */
  dispose(): Promise<void>;
}

/** Database baru (salinan template yang sudah dimigrasi) untuk satu file uji. */
export async function createTestDatabase(): Promise<TestDatabase> {
  const name = `sigap_t_${randomUUID().replaceAll('-', '').slice(0, 16)}`;
  const admin = new pg.Client({ connectionString: urlFor('postgres') });
  await admin.connect();
  await admin.query(`create database "${name}" template "${TEMPLATE_DB}"`);
  await admin.end();
  const url = urlFor(name);
  const handle = await openDatabase(url, 5);
  return {
    ...handle,
    url,
    async dispose() {
      await handle.close();
      const c = new pg.Client({ connectionString: urlFor('postgres') });
      await c.connect();
      await c.query(`drop database if exists "${name}" with (force)`);
      await c.end();
    },
  };
}
