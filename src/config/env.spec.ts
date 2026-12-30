import { loadEnv } from './env';

const base = { DATABASE_URL: 'postgres://x', JWT_SECRET: 'x'.repeat(32) };

const productionComplete = {
  ...base,
  NODE_ENV: 'production',
  TRUST_PROXY: '1',
  STORAGE_DRIVER: 's3',
  S3_ENDPOINT: 'https://s3',
  S3_ACCESS_KEY_ID: 'a',
  S3_SECRET_ACCESS_KEY: 'b',
  MEDIA_BASE_URL: 'https://cdn.example/media',
  PUSH_DRIVER: 'fcm',
  FIREBASE_SERVICE_ACCOUNT_FILE: 'sa.json',
};

describe('konfigurasi', () => {
  it('nilai bawaan aman untuk pengembangan', () => {
    const env = loadEnv(base);
    expect(env.PORT).toBe(3000);
    expect(env.AI_DRIVER).toBe('off');
  });

  it('menolak JWT_SECRET pendek tanpa menampilkan nilainya', () => {
    expect(() => loadEnv({ ...base, JWT_SECRET: 'bocor' })).toThrow(expect.objectContaining({ message: expect.not.stringContaining('bocor') as unknown }) as Error);
    expect(() => loadEnv({ ...base, JWT_SECRET: 'bocor' })).toThrow(/JWT_SECRET/);
  });

  it('produksi menolak driver pengembangan & TRUST_PROXY kosong', () => {
    expect(() => loadEnv({ ...base, NODE_ENV: 'production' })).toThrow(/STORAGE_DRIVER[\s\S]*MEDIA_BASE_URL[\s\S]*TRUST_PROXY/);
  });

  it('driver eksternal wajib kredensialnya', () => {
    expect(() => loadEnv({ ...base, STORAGE_DRIVER: 's3' })).toThrow(/s3 butuh/);
    expect(() => loadEnv({ ...base, PUSH_DRIVER: 'fcm' })).toThrow(/fcm butuh/);
    expect(() => loadEnv({ ...base, AI_DRIVER: 'gradio' })).toThrow(/gradio butuh/);
  });

  it('produksi tanpa Firebase boleh: push hanya ke log', () => {
    expect(loadEnv({ ...productionComplete, PUSH_DRIVER: 'log' }).PUSH_DRIVER).toBe('log');
  });

  it('produksi lengkap diterima', () => {
    expect(loadEnv(productionComplete).NODE_ENV).toBe('production');
  });
});
