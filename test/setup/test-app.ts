import type { INestApplication } from '@nestjs/common';
import sharp from 'sharp';
import request from 'supertest';
import type TestAgent from 'supertest/lib/agent';
import { createApp } from '../../src/app';
import { FakeClock } from '../../src/common/clock';
import type { Database } from '../../src/db/database';
import { LogPushSender, PushSender } from '../../src/modules/push/push-sender';
import { createTestDatabase, type TestDatabase } from './test-db';
import { testEnv } from './test-env';

export interface TestApp {
  app: INestApplication;
  db: Database;
  clock: FakeClock;
  http: () => TestAgent;
  push: LogPushSender;
  close(): Promise<void>;
}

/** Aplikasi lengkap di atas database uji sendiri + jam tiruan (mulai 1 Des 2026 14.00 WIB). */
export async function startTestApp(envOverrides: Record<string, string> = {}): Promise<TestApp> {
  const t: TestDatabase = await createTestDatabase();
  const clock = new FakeClock('2026-12-01T07:00:00Z');
  const app = await createApp({ env: testEnv(envOverrides, t.url), db: t.db, clock }, process.env.SIGAP_TEST_LOGS ? {} : { logger: false });
  await app.init();
  return {
    app,
    db: t.db,
    clock,
    http: () => request(app.getHttpServer()),
    push: app.get<PushSender, LogPushSender>(PushSender),
    async close() {
      await app.close();
      await t.dispose();
    },
  };
}

export interface User {
  id: string;
  nama: string;
  email: string;
  token: string;
  refresh: string;
  auth: { Authorization: string };
}

let seq = 0;
export const PASSWORD = 'Rahasia123!';

/** Daftar akun baru lewat POST /api/auth/signup. */
export async function signUp(t: TestApp, nama = 'Warga Uji'): Promise<User> {
  seq += 1;
  const email = `warga${seq}-${Date.now()}@mail.com`;
  const res = await t.http().post('/api/auth/signup').send({ nama, email, password: PASSWORD, confirm_password: PASSWORD }).expect(201);
  const d = res.body.data as { token: string; refresh_token: string; user: { user_id: string } };
  return { id: d.user.user_id, nama, email, token: d.token, refresh: d.refresh_token, auth: { Authorization: `Bearer ${d.token}` } };
}

/** Jadikan admin lalu login ulang (klaim `adm` ada di token). */
export async function makeAdmin(t: TestApp, u: User): Promise<User> {
  await t.db.updateTable('users').set({ is_admin: true }).where('id', '=', u.id).execute();
  const res = await t.http().post('/api/auth/signin').send({ email: u.email, password: PASSWORD }).expect(200);
  return { ...u, token: res.body.data.token, auth: { Authorization: `Bearer ${res.body.data.token}` } };
}

/** Titik di Jakarta Selatan (Kemang) — sesuai batas wilayah SEMENTARA migrasi 0004. */
export const KEMANG = { lat: -6.2607, lng: 106.8134 };

export function reportFields(o: Record<string, string | number> = {}): Record<string, string | number> {
  return { kategori: 'bencana', urgensi: 'darurat', deskripsi: 'Banjir 40 cm', alamat: 'Jl. Kemang Raya No. 14', lat: KEMANG.lat, lng: KEMANG.lng, accuracy_m: 12, ...o };
}

/** POST /api/reports (multipart) tanpa foto; mengembalikan report_id. */
export async function createReport(t: TestApp, u: User, o: Record<string, string | number> = {}): Promise<string> {
  let req = t.http().post('/api/reports').set(u.auth);
  for (const [k, v] of Object.entries(reportFields(o))) req = req.field(k, String(v));
  const res = await req;
  if (res.status !== 201) throw new Error(`Buat laporan gagal ${res.status}: ${JSON.stringify(res.body)}`);
  return res.body.data.report_id as string;
}

export function jpeg(width = 64, height = 48): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 3, background: { r: 30, g: 90, b: 160 } } }).jpeg({ quality: 90 }).toBuffer();
}
