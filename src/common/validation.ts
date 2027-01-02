import { Injectable, type PipeTransform } from '@nestjs/common';
import { z } from 'zod';
import { AppError } from './errors';

// Pesan bawaan zod berbahasa Inggris; skema tanpa pesan sendiri memakai kalimat umum ini.
z.config({ customError: () => 'Data yang dikirim tidak valid' });

/**
 * Validasi body/query/param dengan zod. Gagal → 400 VALIDATION_ERROR, `msg` = pesan masalah pertama (pesan skema bila
 * ada, mis. "Nama minimal 3 karakter"), `fields` = daftar field yang bermasalah (tanpa menggemakan nilainya).
 */
@Injectable()
export class ZodPipe<T extends z.ZodType> implements PipeTransform<unknown, z.infer<T>> {
  constructor(private readonly schema: T) {}

  transform(value: unknown): z.infer<T> {
    return parse(this.schema, value);
  }
}

export function parse<T extends z.ZodType>(schema: T, value: unknown): z.infer<T> {
  const result = schema.safeParse(value);
  if (!result.success) {
    const fields = result.error.issues.map((i) => i.path.join('.') || '(body)');
    throw new AppError('VALIDATION_ERROR', result.error.issues[0]?.message, { fields });
  }
  return result.data;
}

export const zIdParam = z.strictObject({ id: z.uuid() });
/** Paging bersama: page ≥ 1, limit 1–50 (bawaan 15, sesuai contoh API docs). */
export const zPaging = { page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(50).default(15) };
export const zLat = z.coerce.number().min(-90).max(90);
export const zLng = z.coerce.number().min(-180).max(180);
/** Id terakhir di tabel `wilayah` (migrasi 0006); naikkan bersama migrasi yang menambah wilayah. */
export const WILAYAH_MAKS = 18;

/** `meta` paging untuk respons daftar. */
export function pageMeta(page: number, limit: number, total: number) {
  return { page, limit, total, has_next: page * limit < total };
}
