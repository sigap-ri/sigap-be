import { randomUUID } from 'node:crypto';
import { Body, Controller, Get, Inject, Patch, Put, Query, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { z } from 'zod';
import { AppError } from '../../common/errors';
import { parse, WILAYAH_MAKS, ZodPipe, zPaging } from '../../common/validation';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { DATABASE, type Database } from '../../db/database';
import { countRows } from '../../db/query-helpers';
import { type AuthUser, CurrentUser } from '../../security/auth';
import { ReportsService } from '../reports/reports.service';
import { mediaKey, mediaUrl, ObjectStorage } from '../storage/object-storage';
import { processPhoto, type UploadFile } from '../storage/photo-processor';

const ProfileBody = z.strictObject({ nama: z.string().trim().min(3, 'Nama minimal 3 karakter').max(100, 'Nama maksimal 100 karakter').optional() });
const WilayahBody = z.strictObject({
  wilayah_ids: z
    .array(z.number().int().min(1, 'Wilayah tidak dikenal').max(WILAYAH_MAKS, 'Wilayah tidak dikenal'), 'Pilih minimal 1 kota')
    .min(1, 'Pilih minimal 1 kota')
    .max(5, 'Maksimal 5 kota')
    .refine((ids) => new Set(ids).size === ids.length, 'Kota tidak boleh dipilih dua kali'),
});
const Paging = z.strictObject(zPaging);

/** Profile Management (API docs). */
@Controller('api/me')
export class MeController {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(ENV) private readonly env: Env,
    private readonly storage: ObjectStorage,
    private readonly reports: ReportsService,
  ) {}

  @Get()
  async profile(@CurrentUser() user: AuthUser) {
    const u = await this.db.selectFrom('users').select(['id', 'nama', 'email', 'foto_url', 'created_at']).where('id', '=', user.id).executeTakeFirst();
    if (!u) throw new AppError('UNAUTHORIZED');
    const mine = this.db.selectFrom('reports').where('user_id', '=', user.id).where('deleted_at', 'is', null);
    const [wilayah, total, tergabung, voteLaporan, voteKejadian] = await Promise.all([
      this.pantauan(user.id),
      countRows(mine),
      countRows(mine.where('kejadian_id', 'is not', null)),
      countRows(this.db.selectFrom('report_votes').where('user_id', '=', user.id).where('value', '=', 1)),
      countRows(this.db.selectFrom('kejadian_votes').where('user_id', '=', user.id).where('value', '=', 1)),
    ]);
    return { msg: 'Profil berhasil diambil', data: { user_id: u.id, nama: u.nama, email: u.email, foto_url: u.foto_url, wilayah_pantauan: wilayah, total_laporan: total, laporan_tergabung: tergabung, total_konfirmasi: voteLaporan + voteKejadian, created_at: u.created_at } };
  }

  /** multipart: `nama` dan/atau `foto` (avatar disimpan WebP 400 px). */
  @Patch()
  @UseInterceptors(FileInterceptor('foto', { limits: { fileSize: 2 * 1024 * 1024 } }))
  async update(@CurrentUser() user: AuthUser, @Body() body: unknown, @UploadedFile() foto: UploadFile | undefined) {
    const { nama } = parse(ProfileBody, body ?? {});
    if (!nama && !foto) throw new AppError('VALIDATION_ERROR', 'Tidak ada yang diubah');
    const old = await this.db.selectFrom('users').select('foto_url').where('id', '=', user.id).executeTakeFirst();
    if (!old) throw new AppError('UNAUTHORIZED');
    let fotoUrl: string | undefined;
    if (foto) {
      const p = await processPhoto(foto.buffer);
      if (!p) throw new AppError('VALIDATION_ERROR', 'File foto rusak atau bukan gambar');
      const key = `users/${user.id}/${randomUUID()}.webp`;
      await this.storage.put(key, p.thumb, 'image/webp');
      fotoUrl = mediaUrl(this.env.MEDIA_BASE_URL, key);
    }
    const u = await this.db
      .updateTable('users')
      .set({ ...(nama ? { nama } : {}), ...(fotoUrl ? { foto_url: fotoUrl } : {}) })
      .where('id', '=', user.id)
      .returning(['id as user_id', 'nama', 'foto_url'])
      .executeTakeFirstOrThrow();
    const oldKey = fotoUrl ? mediaKey(this.env.MEDIA_BASE_URL, old.foto_url) : null;
    if (oldKey) await this.storage.delete(oldKey);
    return { msg: 'Profil berhasil diperbarui', data: u };
  }

  /** Ganti seluruh daftar kota pantauan (1–5). HP subscribe topic FCM `wilayah-{id}` sendiri. */
  @Put('wilayah-pantauan')
  async setWilayah(@CurrentUser() user: AuthUser, @Body(new ZodPipe(WilayahBody)) b: z.infer<typeof WilayahBody>) {
    await this.db.transaction().execute(async (tx) => {
      await tx.deleteFrom('user_wilayah_pantauan').where('user_id', '=', user.id).execute();
      await tx.insertInto('user_wilayah_pantauan').values(b.wilayah_ids.map((w) => ({ user_id: user.id, wilayah_id: w }))).execute();
    });
    return { msg: 'Kota pantauan disimpan', data: { wilayah_pantauan: await this.pantauan(user.id) } };
  }

  @Get('reports')
  async myReports(@CurrentUser() user: AuthUser, @Query(new ZodPipe(Paging)) q: z.infer<typeof Paging>) {
    return { msg: 'Laporanmu berhasil diambil', ...(await this.reports.listMine(user.id, q.page, q.limit)) };
  }

  private pantauan(userId: string) {
    return this.db
      .selectFrom('user_wilayah_pantauan as p')
      .innerJoin('wilayah as w', 'w.id', 'p.wilayah_id')
      .select(['w.id as wilayah_id', 'w.nama'])
      .where('p.user_id', '=', userId)
      .orderBy('w.id')
      .execute();
  }
}
