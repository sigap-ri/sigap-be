import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Query, UploadedFiles, UseInterceptors } from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { z } from 'zod';
import { AppError } from '../../common/errors';
import { parse, WILAYAH_MAKS, ZodPipe, zIdParam, zLat, zLng, zPaging } from '../../common/validation';
import { type AuthUser, CurrentUser } from '../../security/auth';
import type { UploadFile } from '../storage/photo-processor';
import { MAX_MEDIA, ReportsService } from './reports.service';

export const zKategori = z.enum(['bencana', 'kecelakaan', 'kriminalitas', 'infrastruktur', 'kesehatan', 'lainnya'], 'Kategori tidak valid');
const zUrgensi = z.enum(['rendah', 'sedang', 'tinggi', 'darurat'], 'Urgensi tidak valid');
const zDeskripsi = z.string().trim().min(1, 'Deskripsi tidak boleh kosong').max(2000, 'Deskripsi maksimal 2000 karakter');
const zAlamat = z.string().trim().max(255, 'Alamat maksimal 255 karakter');

/** Foto: maks 3 per request, 2 MB per foto (API docs); lebih dari itu ditolak multer → MEDIA_LIMIT / 413. */
const PHOTOS = FilesInterceptor('images', 10, { limits: { fileSize: 2 * 1024 * 1024, files: MAX_MEDIA } });

const FeedQuery = z.strictObject({
  wilayah_id: z.coerce.number().int().min(1).max(WILAYAH_MAKS).optional(),
  kategori: zKategori.optional(),
  sort: z.enum(['terbaru', 'populer']).default('terbaru'),
  ...zPaging,
});
const NearbyQuery = z.strictObject({ lat: zLat, lng: zLng, radius_m: z.coerce.number().int().min(50).max(5000).default(1000) }, 'Koordinat tidak valid');
const CreateBody = z.strictObject({
  kategori: zKategori,
  urgensi: zUrgensi,
  deskripsi: zDeskripsi,
  alamat: zAlamat.optional(),
  lat: zLat,
  lng: zLng,
  accuracy_m: z.coerce.number().min(0),
  anonim: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
  report_id: z.uuid().optional(),
});
const MediaBody = z.strictObject({ media_id: z.uuid().optional() });
/** Kolom yang dikunci setelah laporan dibuat (DATABASE.md). */
const LOCKED = ['kategori', 'lat', 'lng', 'accuracy_m', 'wilayah_id'];
const PatchBody = z
  .strictObject({ deskripsi: zDeskripsi.optional(), urgensi: zUrgensi.optional(), alamat: zAlamat.nullable().optional() })
  .refine((b) => Object.keys(b).length > 0, 'Tidak ada yang diubah');
const MediaParam = z.strictObject({ id: z.uuid(), media_id: z.uuid() });
const VoteBody = z.strictObject({ value: z.union([z.literal(-1), z.literal(0), z.literal(1)], 'Nilai vote harus 1, -1, atau 0') });

/** Report Management, Vote Report, Get Nearby Report (API docs). */
@Controller('api/reports')
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get()
  async feed(@CurrentUser() user: AuthUser, @Query(new ZodPipe(FeedQuery)) q: z.infer<typeof FeedQuery>) {
    return { msg: 'Daftar laporan berhasil diambil', ...(await this.reports.feed(user.id, q)) };
  }

  // Didaftarkan sebelum `:id` supaya "nearby" tidak dianggap id.
  @Get('nearby')
  async nearby(@Query(new ZodPipe(NearbyQuery)) q: z.infer<typeof NearbyQuery>) {
    return { msg: 'Laporan di sekitar titik berhasil diambil', data: await this.reports.nearby(q.lat, q.lng, q.radius_m) };
  }

  @Get(':id')
  async detail(@CurrentUser() user: AuthUser, @Param(new ZodPipe(zIdParam)) p: z.infer<typeof zIdParam>) {
    return { msg: 'Detail laporan berhasil diambil', data: await this.reports.detail(user.id, p.id) };
  }

  @Post()
  @UseInterceptors(PHOTOS)
  async create(@CurrentUser() user: AuthUser, @Body() body: unknown, @UploadedFiles() files: UploadFile[] | undefined) {
    const { report_id, ...input } = parse(CreateBody, body);
    return { msg: 'Laporan berhasil dikirim', data: await this.reports.create(user.id, input, files ?? [], report_id) };
  }

  @Patch(':id')
  async update(@CurrentUser() user: AuthUser, @Param(new ZodPipe(zIdParam)) p: z.infer<typeof zIdParam>, @Body() body: unknown) {
    if (body && typeof body === 'object' && LOCKED.some((k) => k in body)) throw new AppError('FIELD_LOCKED');
    return { msg: 'Laporan berhasil diperbarui', data: await this.reports.update(user.id, p.id, parse(PatchBody, body)) };
  }

  @Post(':id/media')
  @UseInterceptors(PHOTOS)
  async addMedia(@CurrentUser() user: AuthUser, @Param(new ZodPipe(zIdParam)) p: z.infer<typeof zIdParam>, @Body() body: unknown, @UploadedFiles() files: UploadFile[] | undefined) {
    const { media_id } = parse(MediaBody, body ?? {});
    return { msg: 'Foto berhasil diunggah', data: await this.reports.addMedia(user.id, p.id, files ?? [], media_id) };
  }

  @Delete(':id/media/:media_id')
  async deleteMedia(@CurrentUser() user: AuthUser, @Param(new ZodPipe(MediaParam)) p: z.infer<typeof MediaParam>) {
    await this.reports.deleteMedia(user.id, p.id, p.media_id);
    return { msg: 'Foto berhasil dihapus' };
  }

  @Delete(':id')
  async remove(@CurrentUser() user: AuthUser, @Param(new ZodPipe(zIdParam)) p: z.infer<typeof zIdParam>) {
    await this.reports.remove(user, p.id);
    return { msg: 'Laporan berhasil dihapus' };
  }

  @Put(':id/vote')
  @HttpCode(200)
  async vote(@CurrentUser() user: AuthUser, @Param(new ZodPipe(zIdParam)) p: z.infer<typeof zIdParam>, @Body(new ZodPipe(VoteBody)) b: z.infer<typeof VoteBody>) {
    return { msg: 'Vote berhasil disimpan', data: await this.reports.vote(user.id, p.id, b.value) };
  }
}
