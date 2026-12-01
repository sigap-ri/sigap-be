import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';

/**
 * PostgreSQL asli tanpa Docker untuk uji & pengembangan lokal (paket dev `embedded-postgres`). Data cluster disimpan
 * di `.data/<nama>` (di-.gitignore) sehingga inisialisasi ±15 detik hanya terjadi sekali.
 * Hanya mendengarkan localhost; kata sandi lokal tidak rahasia.
 */
export interface LocalPostgres {
  /** URL koneksi ke database [name]. */
  url(name: string): string;
  createDatabase(name: string, template?: string): Promise<void>;
  dropDatabase(name: string): Promise<void>;
  stop(): Promise<void>;
}

const USER = 'postgres';
const PASSWORD = 'local-only';

export const BACKEND_ROOT = path.resolve(__dirname, '..', '..');

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(() => {
        if (address && typeof address === 'object') resolve(address.port);
        else reject(new Error('Port tidak tersedia'));
      });
    });
  });
}

export async function startLocalPostgres(name: string): Promise<LocalPostgres> {
  // Paket ESM: dimuat dinamis supaya build produksi tidak bergantung padanya.
  const { default: EmbeddedPostgres } = await import('embedded-postgres');
  const dir = path.join(BACKEND_ROOT, '.data', name);
  const port = await freePort();
  const fresh = !existsSync(path.join(dir, 'PG_VERSION'));
  if (fresh) await mkdir(path.dirname(dir), { recursive: true });
  const server = new EmbeddedPostgres({
    databaseDir: dir,
    port,
    user: USER,
    password: PASSWORD,
    persistent: true,
    // UTF8 seperti Supabase; tanpa ini Windows memakai WIN1252 dan teks seperti "≤" atau emoji ditolak.
    initdbFlags: ['--encoding=UTF8', '--locale=C'],
    onLog: () => undefined,
    onError: () => undefined,
  });
  if (fresh) await server.initialise();
  await server.start();

  const admin = async (sql: string) => {
    const client = server.getPgClient();
    await client.connect();
    try {
      await client.query(sql);
    } finally {
      await client.end();
    }
  };

  return {
    url: (db) => `postgres://${USER}:${PASSWORD}@127.0.0.1:${port}/${db}`,
    createDatabase: (db, template) => admin(`create database "${db}"${template ? ` template "${template}"` : ''}`),
    dropDatabase: (db) => admin(`drop database if exists "${db}" with (force)`),
    stop: () => server.stop(),
  };
}
