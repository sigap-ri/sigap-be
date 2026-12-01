import { Inject, Injectable } from '@nestjs/common';
import { Clock, DAY } from '../../common/clock';
import { AppError } from '../../common/errors';
import { DATABASE, type Database, type Executor } from '../../db/database';
import type { KategoriLaporan, StatusKejadian } from '../../db/types';
import { jamWib } from '../../domain/geo';
import type { Kronologi } from '../ai/kontrak';
import { judulNotif, NotifierService } from '../notifications/notifier.service';

/** Aturan kejadian (DATABASE.md » Kejadian). */
export const PERPANJANG_MS = 3 * DAY;
const SELESAI_MIN_VOTE = 3;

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

  /** Marker peta (query 5 DATABASE.md) dalam bbox, format GeoJSON [lng, lat]. */
  async map(bbox: [number, number, number, number], kategori: KategoriLaporan | undefined) {
    const now = this.clock.now();
    const [minLng, minLat, maxLng, maxLat] = bbox;
    let q = this.db
      .selectFrom('kejadian')
      .select(['id', 'lat', 'lng', 'judul', 'kategori', 'status', 'jumlah_laporan'])
      .where('is_marker', '=', true)
      .where('lng', '>=', minLng)
      .where('lng', '<=', maxLng)
      .where('lat', '>=', minLat)
      .where('lat', '<=', maxLat)
      .where((eb) =>
        eb.or([
          eb.and([eb('status', '=', 'aktif'), eb('berakhir_at', '>', now)]),
          eb.and([eb('status', '=', 'selesai'), eb('selesai_at', '>', new Date(now.getTime() - DAY))]),
        ]),
      );
    if (kategori) q = q.where('kategori', '=', kategori);
    const rows = await q.limit(1000).execute();
    return {
      type: 'FeatureCollection' as const,
      features: rows.map((k) => ({
        type: 'Feature' as const,
        geometry: { type: 'Point' as const, coordinates: [k.lng, k.lat] },
        properties: { kejadian_id: k.id, judul: k.judul, kategori: k.kategori, status: k.status, jumlah_laporan: k.jumlah_laporan },
      })),
    };
  }

  async detail(userId: string, id: string) {
    const k = await this.db
      .selectFrom('kejadian')
      .select(['id', 'judul', 'kategori', 'status', 'urgensi_max', 'lat', 'lng', 'is_marker', 'jumlah_laporan', 'pendukung_unik', 'kronologi', 'berakhir_at', 'selesai_at'])
      .where('id', '=', id)
      .executeTakeFirst();
    if (!k) throw notFound();
    const [votes, mine, laporan] = await Promise.all([
      this.votes24j(this.db, id),
      this.db.selectFrom('kejadian_votes').select('value').where('kejadian_id', '=', id).where('user_id', '=', userId).executeTakeFirst(),
      this.db.selectFrom('reports').select(['id as report_id', 'deskripsi', 'urgensi', 'created_at']).where('kejadian_id', '=', id).where('deleted_at', 'is', null).orderBy('created_at').execute(),
    ]);
    const { id: kejadianId, kronologi, ...rest } = k;
    return { kejadian_id: kejadianId, ...rest, ...votes, my_vote: mine?.value ?? 0, kronologi: formatKronologi(kronologi), laporan };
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
