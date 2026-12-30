import { Body, Controller, Delete, Get, Inject, Param, Post, Query } from '@nestjs/common';
import { sql } from 'kysely';
import { z } from 'zod';
import { Clock } from '../../common/clock';
import { AppError } from '../../common/errors';
import { pageMeta, ZodPipe, zIdParam, zPaging } from '../../common/validation';
import { DATABASE, type Database } from '../../db/database';
import { countRows } from '../../db/query-helpers';
import { penulis } from '../../domain/anonim';
import { type AuthUser, CurrentUser } from '../../security/auth';
import { NotifierService } from '../notifications/notifier.service';

const ListQuery = z.strictObject({ sort: z.enum(['terlama', 'terbaru']).default('terlama'), ...zPaging });
const CreateBody = z.strictObject({
  body: z.string('Komentar tidak boleh kosong').trim().min(1, 'Komentar tidak boleh kosong').max(1000, 'Komentar maksimal 1000 karakter'),
  parent_id: z.uuid().nullable().optional(),
  anonim: z.boolean().default(false),
});

const reportNotFound = () => new AppError('NOT_FOUND', 'Laporan tidak ditemukan');

/** Comment Management (API docs). Balasan hanya 1 tingkat; jumlah komentar diupdate dalam transaksi yang sama. */
@Controller('api')
export class CommentsController {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly clock: Clock,
    private readonly notifier: NotifierService,
  ) {}

  @Get('reports/:id/comments')
  async list(@CurrentUser() user: AuthUser, @Param(new ZodPipe(zIdParam)) p: z.infer<typeof zIdParam>, @Query(new ZodPipe(ListQuery)) q: z.infer<typeof ListQuery>) {
    const report = await this.db.selectFrom('reports').select('id').where('id', '=', p.id).where('deleted_at', 'is', null).executeTakeFirst();
    if (!report) throw reportNotFound();
    const active = this.db.selectFrom('comments as c').where('c.report_id', '=', p.id).where('c.deleted_at', 'is', null);
    const [rows, total] = await Promise.all([
      active
        .innerJoin('users as u', 'u.id', 'c.user_id')
        .select(['c.id', 'c.body', 'c.parent_id', 'c.user_id', 'u.nama', 'c.anonim', 'c.created_at'])
        .orderBy('c.created_at', q.sort === 'terbaru' ? 'desc' : 'asc')
        .orderBy('c.id')
        .limit(q.limit)
        .offset((q.page - 1) * q.limit)
        .execute(),
      countRows(active),
    ]);
    const data = rows.map((c) => ({ comment_id: c.id, body: c.body, parent_id: c.parent_id, user: penulis(user.id, c), created_at: c.created_at }));
    return { msg: 'Daftar komentar berhasil diambil', data, meta: pageMeta(q.page, q.limit, total) };
  }

  @Post('reports/:id/comments')
  async create(@CurrentUser() user: AuthUser, @Param(new ZodPipe(zIdParam)) p: z.infer<typeof zIdParam>, @Body(new ZodPipe(CreateBody)) b: z.infer<typeof CreateBody>) {
    const parentId = b.parent_id ?? null;
    const result = await this.db.transaction().execute(async (tx) => {
      const report = await tx
        .updateTable('reports')
        .set({ comment_count: sql<number>`comment_count + 1` })
        .where('id', '=', p.id)
        .where('deleted_at', 'is', null)
        .returning(['user_id', 'comment_count'])
        .executeTakeFirst();
      if (!report) throw reportNotFound();
      if (parentId) {
        const parent = await tx.selectFrom('comments').select('parent_id').where('id', '=', parentId).where('report_id', '=', p.id).where('deleted_at', 'is', null).executeTakeFirst();
        if (!parent || parent.parent_id !== null) throw new AppError('VALIDATION_ERROR', 'Balasan hanya bisa untuk komentar utama');
      }
      const c = await tx.insertInto('comments').values({ report_id: p.id, user_id: user.id, parent_id: parentId, body: b.body, anonim: b.anonim, created_at: this.clock.now() }).returning('id').executeTakeFirstOrThrow();
      return { commentId: c.id, count: report.comment_count, ownerId: report.user_id };
    });
    if (result.ownerId !== user.id) {
      const me = await this.db.selectFrom('users').select('nama').where('id', '=', user.id).executeTakeFirstOrThrow();
      await this.notifier.notify([{ user_id: result.ownerId, tipe: 'komentar', judul: `${b.anonim ? 'Seseorang' : me.nama} mengomentari laporanmu`, report_id: p.id }]);
    }
    return { msg: 'Komentar berhasil dikirim', data: { comment_id: result.commentId, comment_count: result.count } };
  }

  /** Soft delete. Admin boleh menghapus komentar siapa pun. */
  @Delete('comments/:id')
  async remove(@CurrentUser() user: AuthUser, @Param(new ZodPipe(zIdParam)) p: z.infer<typeof zIdParam>) {
    await this.db.transaction().execute(async (tx) => {
      const c = await tx.selectFrom('comments').select(['user_id', 'report_id']).where('id', '=', p.id).where('deleted_at', 'is', null).forUpdate().executeTakeFirst();
      if (!c) throw new AppError('NOT_FOUND', 'Komentar tidak ditemukan');
      if (c.user_id !== user.id && !user.isAdmin) throw new AppError('NOT_OWNER', 'Kamu hanya bisa menghapus komentar milikmu sendiri');
      await tx.updateTable('comments').set({ deleted_at: this.clock.now() }).where('id', '=', p.id).execute();
      await tx.updateTable('reports').set({ comment_count: sql<number>`greatest(comment_count - 1, 0)` }).where('id', '=', c.report_id).execute();
    });
    return { msg: 'Komentar berhasil dihapus' };
  }
}
