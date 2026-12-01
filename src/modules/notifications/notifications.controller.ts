import { Body, Controller, Get, HttpCode, Inject, Param, Patch, Put, Query } from '@nestjs/common';
import { z } from 'zod';
import { Clock } from '../../common/clock';
import { AppError } from '../../common/errors';
import { pageMeta, ZodPipe, zIdParam, zPaging } from '../../common/validation';
import { DATABASE, type Database } from '../../db/database';
import { countRows } from '../../db/query-helpers';
import { type AuthUser, CurrentUser } from '../../security/auth';

const DeviceToken = z.strictObject({
  fcm_token: z.string().trim().min(20, 'Token perangkat tidak valid').max(4096, 'Token perangkat tidak valid'),
  device_model: z.string().trim().max(100).optional(),
});
const Paging = z.strictObject(zPaging);

/** Notification Management (API docs). Query sederhana, jadi langsung di controller tanpa service. */
@Controller('api')
export class NotificationsController {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly clock: Clock,
  ) {}

  @Put('devices/token')
  async registerToken(@CurrentUser() user: AuthUser, @Body(new ZodPipe(DeviceToken)) b: z.infer<typeof DeviceToken>) {
    // Satu token = satu HP; kalau HP dipakai akun lain, token pindah ke akun itu.
    const values = { user_id: user.id, fcm_token: b.fcm_token, device_model: b.device_model ?? null, updated_at: this.clock.now() };
    await this.db
      .insertInto('device_tokens')
      .values(values)
      .onConflict((oc) => oc.column('fcm_token').doUpdateSet({ user_id: values.user_id, device_model: values.device_model, updated_at: values.updated_at }))
      .execute();
    return { msg: 'Token perangkat berhasil didaftarkan' };
  }

  @Get('notifications')
  async list(@CurrentUser() user: AuthUser, @Query(new ZodPipe(Paging)) q: z.infer<typeof Paging>) {
    const mine = this.db.selectFrom('notifications').where('user_id', '=', user.id);
    const [rows, total, unread] = await Promise.all([
      mine
        .select(['id as notif_id', 'tipe', 'judul', 'report_id', 'kejadian_id', 'is_read', 'created_at'])
        .orderBy('created_at', 'desc')
        .orderBy('id')
        .limit(q.limit)
        .offset((q.page - 1) * q.limit)
        .execute(),
      countRows(mine),
      countRows(mine.where('is_read', '=', false)),
    ]);
    return { msg: 'Daftar notifikasi berhasil diambil', data: rows, meta: { ...pageMeta(q.page, q.limit, total), unread_count: unread } };
  }

  // Didaftarkan sebelum `:id/read` supaya "read-all" tidak dianggap id.
  @Patch('notifications/read-all')
  @HttpCode(200)
  async readAll(@CurrentUser() user: AuthUser) {
    await this.db.updateTable('notifications').set({ is_read: true }).where('user_id', '=', user.id).where('is_read', '=', false).execute();
    return { msg: 'Semua notifikasi ditandai dibaca' };
  }

  @Patch('notifications/:id/read')
  @HttpCode(200)
  async read(@CurrentUser() user: AuthUser, @Param(new ZodPipe(zIdParam)) p: z.infer<typeof zIdParam>) {
    const r = await this.db.updateTable('notifications').set({ is_read: true }).where('id', '=', p.id).where('user_id', '=', user.id).executeTakeFirst();
    if (r.numUpdatedRows === 0n) throw new AppError('NOT_FOUND', 'Notifikasi tidak ditemukan');
    return { msg: 'Notifikasi ditandai dibaca' };
  }
}
