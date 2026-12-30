import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { Clock, HOUR } from '../../common/clock';
import { AppError } from '../../common/errors';
import { pageMeta } from '../../common/validation';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { DATABASE, type Database, type Executor } from '../../db/database';
import { countRows } from '../../db/query-helpers';
import type { KategoriLaporan, UrgensiLaporan } from '../../db/types';
import { boxAround, haversineM } from '../../domain/geo';
import { penulis } from '../../domain/anonim';
import type { AuthUser } from '../../security/auth';
import { mediaKey, mediaUrl, ObjectStorage } from '../storage/object-storage';
import { processPhoto, type UploadFile } from '../storage/photo-processor';
import { WilayahService } from '../wilayah/wilayah.service';

/** Aturan laporan (DATABASE.md » Aturan data). */
export const MAX_MEDIA = 3;
const MAX_ACCURACY_M = 100;
const REPORTS_PER_HOUR = 5;
const NEARBY_LIMIT = 50;

export interface NewReport {
  kategori: KategoriLaporan;
  urgensi: UrgensiLaporan;
  deskripsi: string;
  alamat?: string | null;
  lat: number;
  lng: number;
  accuracy_m: number;
  anonim: boolean;
}

export interface ReportPatch {
  deskripsi?: string;
  urgensi?: UrgensiLaporan;
  alamat?: string | null;
}

export interface FeedFilter {
  wilayah_id?: number;
  kategori?: KategoriLaporan;
  sort: 'terbaru' | 'populer';
  page: number;
  limit: number;
}

interface StoredPhoto {
  id: string;
  key: string;
  thumbKey: string;
  url: string;
  thumb_url: string;
  size_kb: number;
}

const notFound = () => new AppError('NOT_FOUND', 'Laporan tidak ditemukan');
const NOT_OWNER_EDIT = 'Kamu hanya bisa mengubah laporan milikmu sendiri';

@Injectable()
export class ReportsService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(ENV) private readonly env: Env,
    private readonly clock: Clock,
    private readonly storage: ObjectStorage,
    private readonly wilayah: WilayahService,
  ) {}

  /** Laporan aktif + data turunan untuk feed/detail; `my_vote` dilihat dari [viewerId]. */
  private feedQuery(viewerId: string) {
    return this.db
      .selectFrom('reports as r')
      .innerJoin('users as u', 'u.id', 'r.user_id')
      .innerJoin('wilayah as w', 'w.id', 'r.wilayah_id')
      .leftJoin('kejadian as k', 'k.id', 'r.kejadian_id')
      .where('r.deleted_at', 'is', null)
      .select((eb) => [
        'r.id', 'r.kategori', 'r.urgensi', 'r.deskripsi', 'r.alamat', 'r.lat', 'r.lng', 'r.wilayah_id', 'w.nama as wilayah_nama',
        'r.benar_count', 'r.tidak_benar_count', 'r.is_diragukan', 'r.comment_count', 'r.kejadian_id', 'k.status as kejadian_status',
        'r.user_id', 'u.nama', 'r.anonim', 'r.created_at', 'r.edited_at',
        eb.selectFrom('report_media as m').select('m.thumb_url').whereRef('m.report_id', '=', 'r.id').orderBy('m.created_at').limit(1).as('thumb_url'),
        eb.selectFrom('report_media as m').select((e) => e.fn.countAll<number>().as('n')).whereRef('m.report_id', '=', 'r.id').as('media_count'),
        eb.selectFrom('report_votes as v').select('v.value').whereRef('v.report_id', '=', 'r.id').where('v.user_id', '=', viewerId).as('my_vote'),
      ]);
  }

  private toItem(viewerId: string, r: Awaited<ReturnType<ReturnType<ReportsService['feedQuery']>['executeTakeFirstOrThrow']>>) {
    return {
      report_id: r.id,
      kategori: r.kategori,
      urgensi: r.urgensi,
      deskripsi: r.deskripsi,
      alamat: r.alamat,
      lat: r.lat,
      lng: r.lng,
      wilayah: { wilayah_id: r.wilayah_id, nama: r.wilayah_nama },
      thumb_url: r.thumb_url,
      media_count: r.media_count ?? 0,
      benar_count: r.benar_count,
      tidak_benar_count: r.tidak_benar_count,
      my_vote: r.my_vote ?? 0,
      is_diragukan: r.is_diragukan,
      comment_count: r.comment_count,
      kejadian: r.kejadian_id && r.kejadian_status ? { kejadian_id: r.kejadian_id, status: r.kejadian_status } : null,
      user: penulis(viewerId, r),
      created_at: r.created_at,
    };
  }

  async feed(viewerId: string, f: FeedFilter) {
    let q = this.feedQuery(viewerId);
    let total = this.db.selectFrom('reports as r').where('r.deleted_at', 'is', null);
    if (f.wilayah_id) {
      q = q.where('r.wilayah_id', '=', f.wilayah_id);
      total = total.where('r.wilayah_id', '=', f.wilayah_id);
    }
    if (f.kategori) {
      q = q.where('r.kategori', '=', f.kategori);
      total = total.where('r.kategori', '=', f.kategori);
    }
    if (f.sort === 'populer') q = q.orderBy('r.benar_count', 'desc');
    const [rows, count] = await Promise.all([
      q.orderBy('r.created_at', 'desc').orderBy('r.id').limit(f.limit).offset((f.page - 1) * f.limit).execute(),
      countRows(total),
    ]);
    return { data: rows.map((r) => this.toItem(viewerId, r)), meta: pageMeta(f.page, f.limit, count) };
  }

  async detail(viewerId: string, id: string) {
    const r = await this.feedQuery(viewerId).where('r.id', '=', id).executeTakeFirst();
    if (!r) throw notFound();
    const media = await this.db.selectFrom('report_media').select(['id as media_id', 'url', 'thumb_url']).where('report_id', '=', id).orderBy('created_at').execute();
    return { ...this.toItem(viewerId, r), media, edited_at: r.edited_at };
  }

  async listMine(userId: string, page: number, limit: number) {
    const mine = this.db.selectFrom('reports as r').where('r.user_id', '=', userId).where('r.deleted_at', 'is', null);
    const [rows, total] = await Promise.all([
      mine
        .leftJoin('kejadian as k', 'k.id', 'r.kejadian_id')
        .select(['r.id as report_id', 'r.kategori', 'r.urgensi', 'r.deskripsi', 'r.alamat', 'r.lat', 'r.lng', 'r.created_at', 'k.id as kejadian_id', 'k.judul', 'k.status', 'k.jumlah_laporan'])
        .orderBy('r.created_at', 'desc')
        .orderBy('r.id')
        .limit(limit)
        .offset((page - 1) * limit)
        .execute(),
      countRows(mine),
    ]);
    const data = rows.map(({ kejadian_id, judul, status, jumlah_laporan, ...r }) => ({ ...r, kejadian: kejadian_id ? { kejadian_id, judul, status, jumlah_laporan } : null }));
    return { data, meta: pageMeta(page, limit, total) };
  }

  /** [clientId] = UUID buatan klien: kirim ulang setelah jaringan putus mengembalikan laporan yang sama, bukan duplikat. */
  async create(userId: string, input: NewReport, files: UploadFile[], clientId?: string) {
    if (clientId) {
      const old = await this.db
        .selectFrom('reports as r')
        .innerJoin('wilayah as w', 'w.id', 'r.wilayah_id')
        .select(['r.user_id', 'r.wilayah_id', 'w.nama', 'r.created_at'])
        .where('r.id', '=', clientId)
        .executeTakeFirst();
      if (old && old.user_id !== userId) throw new AppError('VALIDATION_ERROR', 'report_id sudah dipakai');
      if (old) return { report_id: clientId, wilayah: { wilayah_id: old.wilayah_id, nama: old.nama }, kejadian: null, created_at: old.created_at };
    }
    if (input.accuracy_m > MAX_ACCURACY_M) throw new AppError('GPS_INACCURATE');
    const wilayah = await this.wilayah.resolve(input.lat, input.lng);
    if (files.length > MAX_MEDIA) throw new AppError('MEDIA_LIMIT');
    const now = this.clock.now();
    const recent = await countRows(this.db.selectFrom('reports').where('user_id', '=', userId).where('created_at', '>', new Date(now.getTime() - HOUR)));
    if (recent >= REPORTS_PER_HOUR) throw new AppError('RATE_LIMITED', `Maksimal ${REPORTS_PER_HOUR} laporan per jam. Coba lagi nanti`);
    const id = clientId ?? randomUUID();
    const media = await this.storePhotos(id, files);
    await this.db.transaction().execute(async (tx) => {
      await tx.insertInto('reports').values({ id, user_id: userId, wilayah_id: wilayah.wilayah_id, ...input, alamat: input.alamat ?? null, created_at: now }).execute();
      await this.insertMedia(tx, id, media, now);
    });
    return { report_id: id, wilayah, kejadian: null, created_at: now };
  }

  async update(userId: string, id: string, patch: ReportPatch) {
    await this.owned(userId, id, NOT_OWNER_EDIT);
    return this.db
      .updateTable('reports')
      .set({ ...patch, edited_at: this.clock.now() })
      .where('id', '=', id)
      .returning(['id as report_id', 'deskripsi', 'urgensi', 'alamat', 'edited_at'])
      .executeTakeFirstOrThrow();
  }

  /** [mediaId] = UUID buatan klien untuk unggahan satu foto; kirim ulang mengembalikan foto yang sama. */
  async addMedia(userId: string, id: string, files: UploadFile[], mediaId?: string) {
    if (files.length === 0) throw new AppError('VALIDATION_ERROR', 'Pilih minimal 1 foto');
    await this.owned(userId, id, NOT_OWNER_EDIT);
    if (files.length > MAX_MEDIA) throw new AppError('MEDIA_LIMIT');
    if (mediaId) {
      if (files.length > 1) throw new AppError('VALIDATION_ERROR', 'media_id hanya untuk satu foto');
      const old = await this.db.selectFrom('report_media').select(['report_id', 'id as media_id', 'url', 'thumb_url']).where('id', '=', mediaId).executeTakeFirst();
      if (old && old.report_id !== id) throw new AppError('VALIDATION_ERROR', 'media_id sudah dipakai');
      if (old) return [{ media_id: old.media_id, url: old.url, thumb_url: old.thumb_url }];
    }
    const stored = await this.storePhotos(id, files, mediaId);
    const now = this.clock.now();
    try {
      return await this.db.transaction().execute(async (tx) => {
        // Kunci baris laporan supaya dua unggahan bersamaan tidak melewati batas 3 foto.
        await tx.selectFrom('reports').select('id').where('id', '=', id).forUpdate().execute();
        const existing = await countRows(tx.selectFrom('report_media').where('report_id', '=', id));
        if (existing + stored.length > MAX_MEDIA) throw new AppError('MEDIA_LIMIT');
        await this.insertMedia(tx, id, stored, now);
        await tx.updateTable('reports').set({ edited_at: now }).where('id', '=', id).execute();
        return stored.map((m) => ({ media_id: m.id, url: m.url, thumb_url: m.thumb_url }));
      });
    } catch (e) {
      await Promise.all(stored.flatMap((m) => [this.storage.delete(m.key), this.storage.delete(m.thumbKey)]));
      throw e;
    }
  }

  async deleteMedia(userId: string, id: string, mediaId: string): Promise<void> {
    await this.owned(userId, id, NOT_OWNER_EDIT);
    const media = await this.db.deleteFrom('report_media').where('id', '=', mediaId).where('report_id', '=', id).returning(['url', 'thumb_url']).executeTakeFirst();
    if (!media) throw new AppError('NOT_FOUND', 'Foto tidak ditemukan');
    await this.db.updateTable('reports').set({ edited_at: this.clock.now() }).where('id', '=', id).execute();
    for (const url of [media.url, media.thumb_url]) {
      const key = mediaKey(this.env.MEDIA_BASE_URL, url);
      if (key) await this.storage.delete(key);
    }
  }

  /** Soft delete. Admin boleh menghapus laporan siapa pun. */
  async remove(user: AuthUser, id: string): Promise<void> {
    await this.owned(user.id, id, 'Kamu hanya bisa menghapus laporan milikmu sendiri', user.isAdmin);
    await this.db.updateTable('reports').set({ deleted_at: this.clock.now() }).where('id', '=', id).execute();
  }

  /** Vote Benar (1) / Tidak benar (-1) / batal (0); hitungan & `is_diragukan` dihitung ulang dalam satu transaksi. */
  async vote(userId: string, id: string, value: -1 | 0 | 1) {
    const now = this.clock.now();
    return this.db.transaction().execute(async (tx) => {
      const report = await tx.selectFrom('reports').select('user_id').where('id', '=', id).where('deleted_at', 'is', null).forUpdate().executeTakeFirst();
      if (!report) throw notFound();
      if (report.user_id === userId) throw new AppError('OWN_REPORT');
      if (value === 0) {
        await tx.deleteFrom('report_votes').where('report_id', '=', id).where('user_id', '=', userId).execute();
      } else {
        await tx
          .insertInto('report_votes')
          .values({ report_id: id, user_id: userId, value, updated_at: now })
          .onConflict((oc) => oc.columns(['report_id', 'user_id']).doUpdateSet({ value, updated_at: now }))
          .execute();
      }
      const c = await tx
        .selectFrom('report_votes')
        .select((eb) => [eb.fn.countAll<number>().filterWhere('value', '=', 1).as('benar'), eb.fn.countAll<number>().filterWhere('value', '=', -1).as('tidak')])
        .where('report_id', '=', id)
        .executeTakeFirstOrThrow();
      const isDiragukan = c.tidak >= 3 && c.tidak > c.benar;
      await tx.updateTable('reports').set({ benar_count: c.benar, tidak_benar_count: c.tidak, is_diragukan: isDiragukan }).where('id', '=', id).execute();
      return { report_id: id, benar_count: c.benar, tidak_benar_count: c.tidak, my_vote: value, is_diragukan: isDiragukan };
    });
  }

  /** Laporan aktif dalam [radiusM] dari titik, terdekat dulu (maks 50). */
  async nearby(lat: number, lng: number, radiusM: number) {
    const b = boxAround(lat, lng, radiusM);
    const rows = await this.db
      .selectFrom('reports')
      .select(['id', 'kategori', 'urgensi', 'deskripsi', 'lat', 'lng', 'benar_count', 'created_at'])
      .where('deleted_at', 'is', null)
      .where('lat', '>=', b.minLat)
      .where('lat', '<=', b.maxLat)
      .where('lng', '>=', b.minLng)
      .where('lng', '<=', b.maxLng)
      .execute();
    return rows
      .map((r) => ({ report_id: r.id, kategori: r.kategori, urgensi: r.urgensi, deskripsi: r.deskripsi, jarak_m: Math.round(haversineM(lat, lng, r.lat, r.lng)), benar_count: r.benar_count, created_at: r.created_at }))
      .filter((r) => r.jarak_m <= radiusM)
      .sort((a, z) => a.jarak_m - z.jarak_m)
      .slice(0, NEARBY_LIMIT);
  }

  /** Laporan aktif milik [userId]; admin lolos bila [allowAdmin]. */
  private async owned(userId: string, id: string, notOwnerMsg: string, allowAdmin = false): Promise<void> {
    const r = await this.db.selectFrom('reports').select('user_id').where('id', '=', id).where('deleted_at', 'is', null).executeTakeFirst();
    if (!r) throw notFound();
    if (r.user_id !== userId && !allowAdmin) throw new AppError('NOT_OWNER', notOwnerMsg);
  }

  /** Kompres semua foto dulu (gagal satu = tolak semua), baru unggah. */
  private async storePhotos(reportId: string, files: UploadFile[], mediaId?: string): Promise<StoredPhoto[]> {
    const processed = await Promise.all(files.map((f) => processPhoto(f.buffer)));
    const ok = processed.filter((p) => p !== null);
    if (ok.length !== processed.length) throw new AppError('VALIDATION_ERROR', 'File foto rusak atau bukan gambar');
    const base = this.env.MEDIA_BASE_URL;
    return Promise.all(
      ok.map(async (p) => {
        const id = mediaId ?? randomUUID();
        const key = `reports/${reportId}/${id}.webp`;
        const thumbKey = `reports/${reportId}/${id}_t.webp`;
        await this.storage.put(key, p.main, 'image/webp');
        await this.storage.put(thumbKey, p.thumb, 'image/webp');
        return { id, key, thumbKey, url: mediaUrl(base, key), thumb_url: mediaUrl(base, thumbKey), size_kb: Math.max(1, Math.ceil(p.main.length / 1024)) };
      }),
    );
  }

  private async insertMedia(ex: Executor, reportId: string, media: StoredPhoto[], now: Date): Promise<void> {
    if (media.length === 0) return;
    // created_at berbeda 1 ms per foto supaya urutan unggah terjaga.
    await ex
      .insertInto('report_media')
      .values(media.map((m, i) => ({ id: m.id, report_id: reportId, url: m.url, thumb_url: m.thumb_url, size_kb: m.size_kb, created_at: new Date(now.getTime() + i) })))
      .execute();
  }
}
