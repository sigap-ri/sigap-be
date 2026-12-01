import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { Clock, HOUR } from '../../common/clock';
import { DATABASE, type Database } from '../../db/database';
import { KejadianService, PERPANJANG_MS } from '../kejadian/kejadian.service';
import { judulNotif, NotifierService } from '../notifications/notifier.service';
import { AiClient } from './ai-client';
import { type Kronologi, type SiklusRequest, type SiklusResponse, siklusResponseSchema, VERSI_KONTRAK } from './kontrak';

/** Siklus tiap 60 menit per kota; 5 menit bila ada laporan darurat baru (API docs » AI Management). */
const INTERVAL_MS = HOUR;

export type HasilSiklus = 'off' | 'kosong' | 'gagal' | 'ok';

/**
 * Orkestrator siklus AI milik backend: susun snapshot satu kota → panggil sigap-ai → terapkan respons dalam satu
 * transaksi → notifikasi. Backend yang memegang DB; layanan AI stateless (lihat kontrak.ts).
 */
@Injectable()
export class SiklusService {
  private readonly logger = new Logger('SiklusAI');

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly clock: Clock,
    private readonly notifier: NotifierService,
    private readonly kejadian: KejadianService,
    @Optional() @Inject(AiClient) private readonly ai: AiClient | null,
  ) {}

  /** Jalankan siklus untuk kota yang jatuh tempo, berurutan (tidak 5 kota sekaligus — limit token Groq). */
  async jalankanYangJatuhTempo(): Promise<Record<number, HasilSiklus>> {
    const hasil: Record<number, HasilSiklus> = {};
    const wilayah = await this.db.selectFrom('wilayah').select('id').orderBy('id').execute();
    for (const w of wilayah) if (await this.jatuhTempo(w.id)) hasil[w.id] = await this.jalankan(w.id);
    return hasil;
  }

  async jalankan(wilayahId: number): Promise<HasilSiklus> {
    if (!this.ai) return 'off';
    const req = await this.snapshot(wilayahId);
    if (req.laporan_baru.length === 0 && req.kejadian_aktif.length === 0) return 'kosong';
    let res: SiklusResponse;
    try {
      res = siklusResponseSchema.parse(await this.ai.siklus(req));
      if (res.wilayah_id !== wilayahId) throw new Error(`wilayah_id respons ${res.wilayah_id} ≠ ${wilayahId}`);
    } catch (e) {
      // Laporan tetap kejadian_id null dan ikut siklus berikutnya.
      this.logger.warn(`Siklus wilayah ${wilayahId} gagal: ${(e as Error).message.slice(0, 300)}`);
      return 'gagal';
    }
    await this.terapkan(wilayahId, res);
    return 'ok';
  }

  private async jatuhTempo(wilayahId: number): Promise<boolean> {
    const last = await this.db.selectFrom('ai_summaries').select('siklus_at').where('wilayah_id', '=', wilayahId).orderBy('siklus_at', 'desc').limit(1).executeTakeFirst();
    if (!last || this.clock.now().getTime() - last.siklus_at.getTime() >= INTERVAL_MS) return true;
    const darurat = await this.antrian(wilayahId).where('urgensi', '=', 'darurat').where('created_at', '>', last.siklus_at).select('id').limit(1).executeTakeFirst();
    return !!darurat;
  }

  /** Query 1 DATABASE.md: laporan belum diproses, tidak diragukan, tidak dihapus. */
  private antrian(wilayahId: number) {
    return this.db.selectFrom('reports').where('wilayah_id', '=', wilayahId).where('kejadian_id', 'is', null).where('deleted_at', 'is', null).where('is_diragukan', '=', false);
  }

  /** Snapshot satu kota sesuai kontrak (aturan isi: docs/KONTRAK.md di sigap-ai). */
  async snapshot(wilayahId: number): Promise<SiklusRequest> {
    const baru = await this.antrian(wilayahId).select(['id', 'user_id', 'kategori', 'urgensi', 'deskripsi', 'lat', 'lng', 'created_at', 'embedding']).orderBy('created_at').execute();
    const aktif = await this.db
      .selectFrom('kejadian')
      .select(['id', 'kategori', 'lat', 'lng', 'embedding', 'jumlah_laporan', 'urgensi_max', 'judul', 'kronologi', 'is_marker'])
      .where('wilayah_id', '=', wilayahId)
      .where('status', '=', 'aktif')
      .orderBy('created_at')
      .execute();
    const anggota = aktif.length
      ? await this.db
          .selectFrom('reports')
          .select(['id', 'user_id', 'kejadian_id', 'urgensi', 'deskripsi', 'created_at', 'is_relevan'])
          .where('kejadian_id', 'in', aktif.map((k) => k.id))
          .where('deleted_at', 'is', null)
          .where('is_diragukan', '=', false)
          .orderBy('created_at')
          .execute()
      : [];
    const ids = [...baru.map((r) => r.id), ...anggota.map((r) => r.id)];
    const votes = ids.length ? await this.db.selectFrom('report_votes').select(['report_id', 'user_id', 'value']).where('report_id', 'in', ids).execute() : [];
    const voters = (id: string) => ({
      vote_benar_user_ids: votes.filter((v) => v.report_id === id && v.value === 1).map((v) => v.user_id),
      vote_tidak_benar_user_ids: votes.filter((v) => v.report_id === id && v.value === -1).map((v) => v.user_id),
    });
    return {
      versi_kontrak: VERSI_KONTRAK,
      wilayah_id: wilayahId,
      waktu_siklus: this.clock.now().toISOString(),
      laporan_baru: baru.map((r) => ({ ...r, created_at: r.created_at.toISOString(), ...voters(r.id) })),
      kejadian_aktif: aktif.map((k) => ({
        ...k,
        kronologi: (k.kronologi ?? []) as unknown as Kronologi[],
        laporan: anggota
          .filter((r) => r.kejadian_id === k.id)
          .map((r) => ({ id: r.id, user_id: r.user_id, urgensi: r.urgensi, deskripsi: r.deskripsi, created_at: r.created_at.toISOString(), is_relevan: r.is_relevan, ...voters(r.id) })),
      })),
    };
  }

  /**
   * Terapkan respons dalam satu transaksi. Update kejadian lama hanya bila masih `aktif` (query 7) supaya status yang
   * baru diubah backend (vote selesai / job kedaluwarsa) tidak tertimpa; laporan untuk kejadian seperti itu tidak
   * ditautkan dan ikut siklus berikutnya.
   */
  private async terapkan(wilayahId: number, res: SiklusResponse): Promise<void> {
    const now = this.clock.now();
    const berakhir = new Date(now.getTime() + PERPANJANG_MS);
    const ditolak = new Set<string>();
    await this.db.transaction().execute(async (tx) => {
      for (const k of res.kejadian) {
        const cols = {
          judul: k.judul,
          lat: k.lat,
          lng: k.lng,
          embedding: k.embedding,
          jumlah_laporan: k.jumlah_laporan,
          urgensi_max: k.urgensi_max,
          pendukung_unik: k.pendukung_unik,
          penyangkal_unik: k.penyangkal_unik,
          is_marker: k.is_marker,
          kronologi: JSON.stringify(k.kronologi),
          updated_at: now,
        };
        if (k.baru) {
          await tx.insertInto('kejadian').values({ id: k.id, wilayah_id: wilayahId, kategori: k.kategori, ...cols, berakhir_at: berakhir, created_at: now }).execute();
          continue;
        }
        const r = await tx
          .updateTable('kejadian')
          .set({ ...cols, ...(k.laporan_masuk.length > 0 ? { berakhir_at: berakhir } : {}) })
          .where('id', '=', k.id)
          .where('wilayah_id', '=', wilayahId)
          .where('status', '=', 'aktif')
          .executeTakeFirst();
        if (r.numUpdatedRows === 0n) ditolak.add(k.id);
      }
      for (const l of res.laporan) {
        const set = {
          ...(l.embedding ? { embedding: l.embedding } : {}),
          ...(l.is_relevan !== null ? { is_relevan: l.is_relevan } : {}),
          ...(l.kejadian_id && !ditolak.has(l.kejadian_id) ? { kejadian_id: l.kejadian_id } : {}),
        };
        if (Object.keys(set).length > 0) await tx.updateTable('reports').set(set).where('id', '=', l.id).where('wilayah_id', '=', wilayahId).execute();
      }
      const prev = await tx.selectFrom('ai_summaries').select(['risk_level', 'content']).where('wilayah_id', '=', wilayahId).orderBy('siklus_at', 'desc').limit(1).executeTakeFirst();
      const r = res.ringkasan;
      const content = r
        ? {
            rekomendasi: r.rekomendasi,
            kejadian: r.kejadian_ids.flatMap((id) => {
              const k = res.kejadian.find((x) => x.id === id);
              return k ? [{ kejadian_id: id, judul: k.judul, status: 'aktif', kronologi: k.kronologi }] : [];
            }),
          }
        : (prev?.content ?? {});
      // Ringkasan null (LLM tidak dipanggil/gagal) → ringkasan terakhir dibawa supaya GET summary tidak kosong.
      await tx
        .insertInto('ai_summaries')
        .values({ wilayah_id: wilayahId, siklus_at: now, risk_level: r ? r.risk_level : (prev?.risk_level ?? null), content: JSON.stringify(content), ai_available: res.ai_available })
        .execute();
    });

    const markerBaru = res.kejadian.filter((k) => k.jadi_marker && !ditolak.has(k.id));
    const judul = new Map(res.kejadian.map((k) => [k.id, k.judul ?? `Kejadian ${k.kategori}`]));
    await this.kejadian.notifyReporters(markerBaru.map((k) => k.id), 'jadi_marker', (id) => `Laporanmu kini tampil di peta: ${judul.get(id) ?? ''}`);
    if (res.ringkasan) await this.kirimRingkasan(wilayahId, res.ringkasan.kejadian_ids.map((id) => judul.get(id)).find(Boolean));
  }

  /** `ringkasan_kota`: 1 baris per pemantau kota + push ke topic `wilayah-{id}`. */
  private async kirimRingkasan(wilayahId: number, judulUtama: string | undefined): Promise<void> {
    const w = await this.db.selectFrom('wilayah').select('nama').where('id', '=', wilayahId).executeTakeFirstOrThrow();
    const judul = judulNotif(`${w.nama}: ${judulUtama ?? 'ringkasan kejadian terbaru'}`);
    const pemantau = await this.db.selectFrom('user_wilayah_pantauan').select('user_id').where('wilayah_id', '=', wilayahId).execute();
    // Push cukup lewat topic (HP pemantau sudah subscribe), jadi baris in-app tanpa push per token.
    await this.notifier.notify(pemantau.map((p) => ({ user_id: p.user_id, tipe: 'ringkasan_kota' as const, judul })), { push: false });
    await this.notifier.notifyTopic(wilayahId, { tipe: 'ringkasan_kota', judul, wilayah_id: String(wilayahId) });
  }
}
