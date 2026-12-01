import { randomBytes } from 'node:crypto';
import { type Env, loadEnv } from '../../src/config/env';

/** Konfigurasi uji: driver lokal, pekerjaan terjadwal mati (dipanggil langsung oleh uji dengan jam tiruan). */
export function testEnv(overrides: Record<string, string> = {}, databaseUrl = 'postgres://unused'): Env {
  return loadEnv({
    NODE_ENV: 'test',
    DATABASE_URL: databaseUrl,
    JWT_SECRET: randomBytes(32).toString('base64url'),
    JOBS_ENABLED: 'false',
    THROTTLE_ENABLED: 'false',
    STORAGE_DRIVER: 'fs',
    STORAGE_DIR: '.data/test-storage',
    MEDIA_BASE_URL: 'http://localhost:3000/media',
    ...overrides,
  });
}
