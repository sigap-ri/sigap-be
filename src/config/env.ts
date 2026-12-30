import { z } from 'zod';

/**
 * Konfigurasi dari variabel lingkungan, divalidasi saat server mulai. Server MENOLAK jalan bila ada yang kurang atau
 * tidak aman untuk produksi. Nilai rahasia hanya diisi pemilik proyek di `.env` (lihat `.env.example`).
 */
const bool = z.enum(['true', 'false']).transform((v) => v === 'true');

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    DATABASE_URL: z.string().min(1),
    DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),
    /** Jumlah proxy tepercaya di depan server (untuk IP klien yang benar). 0 = langsung. */
    TRUST_PROXY: z.coerce.number().int().min(0).max(5).default(0),

    /** Kunci HMAC untuk JWT access token (HS256). */
    JWT_SECRET: z.string().min(32, 'minimal 32 karakter'),

    STORAGE_DRIVER: z.enum(['fs', 's3']).default('fs'),
    STORAGE_DIR: z.string().default('.data/storage'),
    S3_ENDPOINT: z.string().optional(),
    S3_REGION: z.string().default('ap-southeast-1'),
    S3_ACCESS_KEY_ID: z.string().optional(),
    S3_SECRET_ACCESS_KEY: z.string().optional(),
    S3_BUCKET_MEDIA: z.string().default('media'),
    /** Awalan URL publik foto, mis. `https://<ref>.supabase.co/storage/v1/object/public/media`. */
    MEDIA_BASE_URL: z.url().default('http://localhost:3000/media'),

    /** `log` boleh di produksi: notifikasi in-app tetap jalan, hanya push ke HP yang tidak dikirim. */
    PUSH_DRIVER: z.enum(['log', 'fcm']).default('log'),
    FIREBASE_SERVICE_ACCOUNT_FILE: z.string().optional(),

    /** Layanan AI (repo sigap-ai, Gradio di Hugging Face Space). `off` = siklus AI tidak jalan. */
    AI_DRIVER: z.enum(['off', 'gradio']).default('off'),
    AI_SERVICE_URL: z.url().optional(),
    AI_SERVICE_TOKEN: z.string().optional(),
    AI_TIMEOUT_MS: z.coerce.number().int().min(1000).default(180_000),

    JOBS_ENABLED: bool.default(true),
    /** Pembatas request per IP (429). Hanya dimatikan di uji. */
    THROTTLE_ENABLED: bool.default(true),
  })
  .superRefine((env, ctx) => {
    const need = (ok: boolean, path: string, message: string) => {
      if (!ok) ctx.addIssue({ code: 'custom', path: [path], message });
    };
    if (env.STORAGE_DRIVER === 's3') {
      need(!!env.S3_ENDPOINT && !!env.S3_ACCESS_KEY_ID && !!env.S3_SECRET_ACCESS_KEY, 'STORAGE_DRIVER', 's3 butuh S3_ENDPOINT, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY');
    }
    if (env.PUSH_DRIVER === 'fcm') need(!!env.FIREBASE_SERVICE_ACCOUNT_FILE, 'PUSH_DRIVER', 'fcm butuh FIREBASE_SERVICE_ACCOUNT_FILE');
    if (env.AI_DRIVER === 'gradio') need(!!env.AI_SERVICE_URL, 'AI_DRIVER', 'gradio butuh AI_SERVICE_URL');
    if (env.NODE_ENV === 'production') {
      need(env.STORAGE_DRIVER === 's3', 'STORAGE_DRIVER', 'produksi wajib s3 (Supabase Storage)');
      need(env.THROTTLE_ENABLED, 'THROTTLE_ENABLED', 'produksi wajib pembatas request');
      need(env.MEDIA_BASE_URL.startsWith('https://'), 'MEDIA_BASE_URL', 'produksi wajib https');
    }
  });

export type Env = z.infer<typeof envSchema>;

/** Membaca & memvalidasi env. Pesan error menyebut nama variabel, tidak pernah nilainya. */
export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = envSchema.safeParse(source);
  const lines = parsed.success ? [] : parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`);
  if (source.NODE_ENV === 'production' && !source.TRUST_PROXY?.trim()) {
    lines.push('  - TRUST_PROXY: produksi wajib diisi eksplisit (jumlah proxy di depan server; 0 bila langsung)');
  }
  if (!parsed.success || lines.length > 0) throw new Error(`Konfigurasi backend tidak valid:\n${lines.join('\n')}`);
  return parsed.data;
}
