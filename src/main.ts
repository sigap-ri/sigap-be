import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { createApp } from './app';
import { SystemClock } from './common/clock';
import { loadEnv } from './config/env';
import { openDatabase } from './db/database';

/**
 * Server produksi. Migrasi dijalankan terpisah sebelum rilis (`npm run db:migrate`), tidak otomatis di sini, supaya
 * beberapa instance yang mulai bersamaan tidak berebut mengubah skema.
 */
async function main(): Promise<void> {
  if (!process.env.NODE_ENV?.trim()) {
    throw new Error('NODE_ENV wajib diisi (production di server; development untuk uji di laptop). Lihat .env.example.');
  }
  const env = loadEnv();
  const handle = await openDatabase(env.DATABASE_URL, env.DATABASE_POOL_MAX);
  const app = await createApp({ env, db: handle.db, clock: new SystemClock() });
  await app.listen(env.PORT);
  Logger.log(`SIGAP RI backend siap di port ${env.PORT} (${env.NODE_ENV})`, 'Main');
  const shutdown = async () => {
    await app.close();
    await handle.close();
  };
  process.once('SIGTERM', () => void shutdown());
  process.once('SIGINT', () => void shutdown());
}

main().catch((e: unknown) => {
  // Konfigurasi tidak valid / DB tidak terjangkau: pesan jelas, tanpa nilai rahasia.
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
