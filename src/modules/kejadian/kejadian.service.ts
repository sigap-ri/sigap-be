import { Inject, Injectable } from '@nestjs/common';
import { type ExpressionBuilder, sql } from 'kysely';
import { Clock, DAY } from '../../common/clock';
import { AppError } from '../../common/errors';
import { DATABASE, type Database, type Executor } from '../../db/database';
import type { DB, KategoriLaporan, StatusKejadian } from '../../db/types';
import { penulis } from '../../domain/anonim';
import { jamWib } from '../../domain/geo';
import type { Kronologi } from '../ai/kontrak';
import { judulNotif, NotifierService } from '../notifications/notifier.service';

/** Aturan kejadian (DATABASE.md » Kejadian). */
export const PERPANJANG_MS = 3 * DAY;
const SELESAI_MIN_VOTE = 3;
/** Riwayat di aplikasi menyimpan kejadian yang sudah berakhir selama 90 hari. */
const RIWAYAT_MS = 90 * DAY;

/** Kronologi tersimpan (ISO) → tampilan API (`HH:mm` WIB). */
export function formatKronologi(k: unknown) {
  return ((k ?? []) as Kronologi[]).map((x) => ({ waktu: jamWib(x.waktu), ringkasan: x.ringkasan, report_ids: x.report_ids }));
}

const notFound = () => new AppError('NOT_FOUND', 'Kejadian tidak ditemukan');

@Injectable()
export class KejadianService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly clock: Clock,
    private readonly notifier: NotifierService,
  ) {}

  /** Kejadian + data turunan dari laporannya; `my_vote` dilihat dari [userId]. */
  private query(userId: string) {
    const laporan = (eb: ExpressionBuilder<DB & { k: DB['kejadian'] }, 'k'>) => eb.selectFrom('reports as r').whereRef('r.kejadian_id', '=', 'k.id').where('r.deleted_at', 'is', null);
    return this.db
      .selectFrom('kejadian as k')
      .innerJoin('wilayah as w', 'w.id', 'k.wilayah_id')
      .select(['k.id', 'k.judul', 'k.kategori', 'k.status', 'k.lat', 'k.lng', 'k.is_marker', 'k.jumlah_laporan', 'k.created_at', 'k.updated_at', 'k.berakhir_at', 'k.selesai_at', 'k.wilayah_id', 'w.nama as wilayah_nama'])
      .select((eb) => [
        laporan(eb).where('r.alamat', 'is not', null).select('r.alamat').orderBy('r.created_at').limit(1).as('alamat'),
        laporan(eb).select((e) => e.fn.max('r.created_at').as('t')).as('laporan_terakhir_at'),
        laporan(eb).select(sql<number>`coalesce(sum(r.comment_count), 0)::int`.as('n')).as('comment_count'),
        laporan(eb).innerJoin('report_media as m', 'm.report_id', 'r.id').select((e) => e.fn.countAll<number>().as('n')).as('media_count'),
        laporan(eb).innerJoin('report_media as m', 'm.report_id', 'r.id').select('m.thumb_url').orderBy('m.created_at').limit(1).as('thumb_url'),
        eb.selectFrom('kejadian_votes as v').whereRef('v.kejadian_id', '=', 'k.id').where('v.value', '=', 1).select((e) => e.fn.countAll<number>().as('n')).as('konfirmasi_count'),
        eb.selectFrom('kejadian_votes as v').whereRef('v.kejadian_id', '=', 'k.id').where('v.user_id', '=', userId).select('v.value').as('my_vote'),
      ]);
  }

  private toItem(k: Awaited<ReturnType<ReturnType<KejadianService['query']>['executeTakeFirstOrThrow']>>) {
    const { id, wilayah_id, wilayah_nama, ...rest } = k;
    return {
      kejadian_id: id,
      ...rest,
      wilayah: { wilayah_id, nama: wilayah_nama },
      laporan_terakhir_at: k.laporan_terakhir_at ?? k.created_at,
      comment_count: k.comment_count ?? 0,
      media_count: k.media_count ?? 0,
      konfirmasi_count: k.konfirmasi_count ?? 0,
      my_vote: k.my_vote ?? 0,
    };
  }

  /**
   * Marker peta (query 5 DATABASE.md) dalam bbox, format GeoJSON [lng, lat]. [semua] ikut menyertakan kejadian yang
   * belum jadi marker dan yang berakhir ≤ 90 hari (daftar & Riwayat aplikasi).
   */
  async map(userId: string, bbox: [number, number, number, number], kategori: KategoriLaporan | undefined, semua: boolean) {
    const now = this.clock.now();
    const [minLng, minLat, maxLng, maxLat] = bbox;
    let q = this.query(userId)
      .where('k.lng', '>=', minLng)
      .where('k.lng', '<=', maxLng)
      .where('k.lat', '>=', minLat)
      .where('k.lat', '<=', maxLat)
      .where((eb) =>
        eb.or([
          eb.and([eb('k.status', '=', 'aktif'), eb('k.berakhir_at', '>', now)]),
          semua
            ? eb.and([eb('k.status', '!=', 'aktif'), eb('k.updated_at', '>', new Date(now.getTime() - RIWAYAT_MS))])
            : eb.and([eb('k.status', '=', 'selesai'), eb('k.selesai_at', '>', new Date(now.getTime() - DAY))]),
        ]),
      );
    if (!semua) q = q.where('k.is_marker', '=', true);
    if (kategori) q = q.where('k.kategori', '=', kategori);
    const rows = await q.orderBy('k.updated_at', 'desc').limit(1000).execute();
    return {
      type: 'FeatureCollection' as const,
      features: rows.map((k) => ({
        type: 'Feature' as const,
        geometry: { type: 'Point' as const, coordinates: [k.lng, k.lat] },
        properties: this.toItem(k),
      })),
    };
  }

  async detail(userId: string, id: string) {
    const k = await this.query(userId).select(['k.urgensi_max', 'k.pendukung_unik', 'k.kronologi']).where('k.id', '=', id).executeTakeFirst();
    if (!k) throw notFound();
    const [votes, laporan, media] = await Promise.all([
      this.votes24j(this.db, id),
      this.db
        .selectFrom('reports as r')
        .innerJoin('users as u', 'u.id', 'r.user_id')
        .select(['r.id', 'r.deskripsi', 'r.urgensi', 'r.created_at', 'r.comment_count', 'r.user_id', 'u.nama', 'r.anonim'])
        .where('r.kejadian_id', '=', id)
        .where('r.deleted_at', 'is', null)
        .orderBy('r.created_at')
        .execute(),
      this.db
        .selectFrom('report_media as m')
        .innerJoin('reports as r', 'r.id', 'm.report_id')
        .select(['m.report_id', 'm.id as media_id', 'm.url', 'm.thumb_url'])
        .where('r.kejadian_id', '=', id)
        .where('r.deleted_at', 'is', null)
        .orderBy('m.created_at')
        .execute(),
    ]);
    return {
      ...this.toItem(k),
      urgensi_max: k.urgensi_max,
      pendukung_unik: k.pendukung_unik,
      ...votes,
      kronologi: formatKronologi(k.kronologi),
      laporan: laporan.map((r) => ({
        report_id: r.id,
        deskripsi: r.deskripsi,
        urgensi: r.urgensi,
        comment_count: r.comment_count,
        user: penulis(userId, r),
        media: media.filter((m) => m.report_id === r.id).map(({ media_id, url, thumb_url }) => ({ media_id, url, thumb_url })),
        created_at: r.created_at,
      })),
    };
  }

  /**
   * Vote Masih terjadi (1) / Sudah beres (-1) / batal (0). "Masih terjadi" memperpanjang `berakhir_at`; kejadian
   * jadi `selesai` bila sudah_beres_24j ≥ 3 dan lebih banyak dari masih_terjadi_24j.
   */
  async vote(userId: string, id: string, value: -1 | 0 | 1) {
    const now = this.clock.now();
    const result = await this.db.transaction().execute(async (tx) => {
      const k = await tx.selectFrom('kejadian').select(['status', 'berakhir_at', 'judul', 'kategori']).where('id', '=', id).forUpdate().executeTakeFirst();
      if (!k) throw notFound();
      if (k.status !== 'aktif' || k.berakhir_at <= now) throw new AppError('KEJADIAN_CLOSED');
      if (value === 0) {
        await tx.deleteFrom('kejadian_votes').where('kejadian_id', '=', id).where('user_id', '=', userId).execute();
      } else {
        await tx
          .insertInto('kejadian_votes')
          .values({ kejadian_id: id, user_id: userId, value, updated_at: now })
          .onConflict((oc) => oc.columns(['kejadian_id', 'user_id']).doUpdateSet({ value, updated_at: now }))
          .execute();
      }
      const votes = await this.votes24j(tx, id);
      let status: StatusKejadian = 'aktif';
      if (votes.sudah_beres_24j >= SELESAI_MIN_VOTE && votes.sudah_beres_24j > votes.masih_terjadi_24j) {
        status = 'selesai';
        await tx.updateTable('kejadian').set({ status, selesai_at: now, updated_at: now }).where('id', '=', id).execute();
      } else if (value === 1) {
        await tx.updateTable('kejadian').set({ berakhir_at: new Date(now.getTime() + PERPANJANG_MS), updated_at: now }).where('id', '=', id).execute();
      }
      return { data: { kejadian_id: id, ...votes, my_vote: value, status }, judul: k.judul ?? `Kejadian ${k.kategori}` };
    });
    if (result.data.status === 'selesai') await this.notifyReporters([id], 'selesai', () => `Kejadian sudah selesai: ${result.judul}`);
    return result.data;
  }

  /** Job status (query 6): kejadian aktif yang lewat `berakhir_at` → kedaluwarsa + notifikasi ke pelapor. */
  async expireDue(): Promise<number> {
    const now = this.clock.now();
    const rows = await this.db
      .updateTable('kejadian')
      .set({ status: 'kedaluwarsa', updated_at: now })
      .where('status', '=', 'aktif')
      .where('berakhir_at', '<=', now)
      .returning(['id', 'judul', 'kategori'])
      .execute();
    const judul = new Map(rows.map((r) => [r.id, r.judul ?? `Kejadian ${r.kategori}`]));
    await this.notifyReporters([...judul.keys()], 'kedaluwarsa', (kid) => `Kejadian sudah tidak aktif: ${judul.get(kid) ?? ''}`);
    return rows.length;
  }

  /** Satu notifikasi per pelapor unik per kejadian. */
  async notifyReporters(kejadianIds: string[], tipe: 'selesai' | 'kedaluwarsa' | 'jadi_marker', judul: (kejadianId: string) => string): Promise<void> {
    if (kejadianIds.length === 0) return;
    const reporters = await this.db
      .selectFrom('reports')
      .select(['kejadian_id', 'user_id'])
      .distinct()
      .where('kejadian_id', 'in', kejadianIds)
      .where('deleted_at', 'is', null)
      .execute();
    await this.notifier.notify(reporters.map((r) => ({ user_id: r.user_id, tipe, judul: judulNotif(judul(r.kejadian_id ?? '')), kejadian_id: r.kejadian_id })));
  }

  /** Query 4 DATABASE.md: vote dalam 24 jam terakhir. */
  private async votes24j(ex: Executor, id: string) {
    const since = new Date(this.clock.now().getTime() - DAY);
    const c = await ex
      .selectFrom('kejadian_votes')
      .select((eb) => [eb.fn.countAll<number>().filterWhere('value', '=', 1).as('masih'), eb.fn.countAll<number>().filterWhere('value', '=', -1).as('beres')])
      .where('kejadian_id', '=', id)
      .where('updated_at', '>', since)
      .executeTakeFirstOrThrow();
    return { masih_terjadi_24j: c.masih, sudah_beres_24j: c.beres };
  }
}
