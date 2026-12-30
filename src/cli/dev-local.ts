import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Logger } from '@nestjs/common';
import { createApp } from '../app';
import { SystemClock } from '../common/clock';
import { loadEnv } from '../config/env';
import { openDatabase } from '../db/database';
import { BACKEND_ROOT, startLocalPostgres } from '../db/embedded-postgres';
import { runMigrations } from '../db/migrator';

/**
 * `npm run dev` — server lokal TANPA konfigurasi: Postgres tertanam (`.data/dev-pg`), migrasi otomatis, foto di
 * `.data/storage` (dilayani di /media), push ke log, AI mati. JWT_SECRET lokal dibuat sekali di `.data/dev-keys.json`.
 * Nilai di `.env` (bila ada) menimpa bawaan ini. `--reset` (npm run dev:reset) menghapus database lokal.
 * Akun dibuat lewat POST /api/auth/signup; admin lewat `npm run admin:create`.
 */
async function main(): Promise<void> {
  const envFile = path.join(BACKEND_ROOT, '.env');
  if (existsSync(envFile)) process.loadEnvFile(envFile);
  const keysFile = path.join(BACKEND_ROOT, '.data', 'dev-keys.json');
  const pg = await startLocalPostgres('dev-pg');
  if (!existsSync(keysFile)) writeFileSync(keysFile, JSON.stringify({ JWT_SECRET: randomBytes(32).toString('base64url') }), { mode: 0o600 });
  const keys = JSON.parse(readFileSync(keysFile, 'utf8')) as Record<string, string>;
  const url = pg.url('sigap_dev');
  if (process.argv.includes('--reset')) await pg.dropDatabase('sigap_dev');
  await pg.createDatabase('sigap_dev').catch(() => undefined); // sudah ada
  await runMigrations(url);

  const env = loadEnv({ NODE_ENV: 'development', STORAGE_DIR: path.join(BACKEND_ROOT, '.data', 'storage'), ...keys, ...process.env, DATABASE_URL: url });
  const handle = await openDatabase(url, env.DATABASE_POOL_MAX);
  const app = await createApp({ env, db: handle.db, clock: new SystemClock() });
  await app.listen(env.PORT);
  new Logger('DevLocal').log(`SIGAP RI backend lokal: http://localhost:${env.PORT}  (HP/emulator: adb reverse tcp:${env.PORT} tcp:${env.PORT})  DB: ${url}`);
  const shutdown = async () => {
    await app.close();
    await handle.close();
    await pg.stop();
    process.exit(0);
  };
  process.once('SIGINT', () => void shutdown());
  process.once('SIGTERM', () => void shutdown());
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
