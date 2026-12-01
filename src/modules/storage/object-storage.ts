import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { DeleteObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import type { Env } from '../../config/env';

/**
 * Penyimpanan foto. Produksi: Supabase Storage lewat API S3 (`STORAGE_DRIVER=s3`), bucket PUBLIK karena API docs
 * mengembalikan URL foto langsung. Lokal & uji: folder (`fs`), dilayani di `/media` oleh `app.ts`.
 */
export abstract class ObjectStorage {
  abstract put(key: string, body: Buffer, contentType: string): Promise<void>;
  abstract delete(key: string): Promise<void>;
}

/** Kunci objek tidak boleh keluar dari foldernya ("../"). */
function safeKey(key: string): string {
  if (!/^[A-Za-z0-9/_.-]+$/.test(key) || key.includes('..')) throw new Error(`Kunci objek tidak sah: ${key}`);
  return key;
}

class FsStorage extends ObjectStorage {
  constructor(private readonly root: string) {
    super();
  }

  async put(key: string, body: Buffer): Promise<void> {
    const f = path.join(this.root, safeKey(key));
    await mkdir(path.dirname(f), { recursive: true });
    await writeFile(f, body);
  }

  async delete(key: string): Promise<void> {
    await rm(path.join(this.root, safeKey(key)), { force: true });
  }
}

class S3Storage extends ObjectStorage {
  private readonly client: S3Client;

  constructor(private readonly env: Env) {
    super();
    this.client = new S3Client({
      endpoint: env.S3_ENDPOINT,
      region: env.S3_REGION,
      forcePathStyle: true,
      credentials: { accessKeyId: env.S3_ACCESS_KEY_ID ?? '', secretAccessKey: env.S3_SECRET_ACCESS_KEY ?? '' },
    });
  }

  async put(key: string, body: Buffer, contentType: string): Promise<void> {
    await this.client.send(new PutObjectCommand({ Bucket: this.env.S3_BUCKET_MEDIA, Key: safeKey(key), Body: body, ContentType: contentType }));
  }

  async delete(key: string): Promise<void> {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.env.S3_BUCKET_MEDIA, Key: safeKey(key) }));
  }
}

/** URL publik objek [key] (MEDIA_BASE_URL + key). */
export function mediaUrl(base: string, key: string): string {
  return `${base.replace(/\/+$/, '')}/${key}`;
}

/** Kunci objek dari URL buatan [mediaUrl]; null bila URL bukan milik penyimpanan ini. */
export function mediaKey(base: string, url: string | null): string | null {
  const prefix = `${base.replace(/\/+$/, '')}/`;
  return url?.startsWith(prefix) ? url.slice(prefix.length) : null;
}

export function createStorage(env: Env): ObjectStorage {
  return env.STORAGE_DRIVER === 's3' ? new S3Storage(env) : new FsStorage(path.resolve(env.STORAGE_DIR));
}
