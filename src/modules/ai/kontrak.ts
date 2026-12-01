import { z } from 'zod';
import type { KategoriLaporan, UrgensiLaporan } from '../../db/types';

/**
 * Kontrak siklus AI backend ↔ repo sigap-ai (`sigap_ai/kontrak.py`, `docs/KONTRAK.md` di repo itu). Naikkan
 * VERSI_KONTRAK di KEDUA repo bila bentuknya berubah. Fixture bersama: `test/fixtures/ai/*.json` (salinan dari
 * `sigap-ai/tests/fixtures`).
 */
export const VERSI_KONTRAK = '1';
const DIM = 384;

export interface Kronologi {
  waktu: string;
  ringkasan: string;
  report_ids: string[];
}

interface LaporanVote {
  vote_benar_user_ids: string[];
  vote_tidak_benar_user_ids: string[];
}

export interface SiklusRequest {
  versi_kontrak: typeof VERSI_KONTRAK;
  wilayah_id: number;
  waktu_siklus: string;
  laporan_baru: (LaporanVote & {
    id: string;
    user_id: string;
    kategori: KategoriLaporan;
    urgensi: UrgensiLaporan;
    deskripsi: string;
    lat: number;
    lng: number;
    created_at: string;
    embedding: number[] | null;
  })[];
  kejadian_aktif: {
    id: string;
    kategori: KategoriLaporan;
    lat: number;
    lng: number;
    embedding: number[];
    jumlah_laporan: number;
    urgensi_max: UrgensiLaporan;
    judul: string | null;
    kronologi: Kronologi[];
    is_marker: boolean;
    laporan: (LaporanVote & { id: string; user_id: string; urgensi: UrgensiLaporan; deskripsi: string; created_at: string; is_relevan: boolean | null })[];
  }[];
}

const zEmbedding = z.array(z.number()).length(DIM);
const zKategori = z.enum(['bencana', 'kecelakaan', 'kriminalitas', 'infrastruktur', 'kesehatan', 'lainnya']);
const zUrgensi = z.enum(['rendah', 'sedang', 'tinggi', 'darurat']);
const zKronologi = z.array(z.object({ waktu: z.iso.datetime({ offset: true }), ringkasan: z.string(), report_ids: z.array(z.uuid()) }));

/** Respons siklus. Field tambahan dari versi AI yang lebih baru diabaikan (z.object, bukan strict). */
export const siklusResponseSchema = z.object({
  versi_kontrak: z.literal(VERSI_KONTRAK),
  wilayah_id: z.number().int().min(1).max(5),
  ai_available: z.boolean(),
  laporan: z.array(z.object({ id: z.uuid(), kejadian_id: z.uuid().nullable(), embedding: zEmbedding.nullable(), is_relevan: z.boolean().nullable() })),
  kejadian: z.array(
    z.object({
      id: z.uuid(),
      baru: z.boolean(),
      kategori: zKategori,
      lat: z.number().min(-90).max(90),
      lng: z.number().min(-180).max(180),
      embedding: zEmbedding,
      jumlah_laporan: z.number().int().min(0),
      urgensi_max: zUrgensi,
      judul: z.string().max(150).nullable(),
      kronologi: zKronologi,
      pendukung_unik: z.number().int().min(0),
      penyangkal_unik: z.number().int().min(0),
      is_marker: z.boolean(),
      jadi_marker: z.boolean(),
      laporan_masuk: z.array(z.uuid()),
    }),
  ),
  ringkasan: z.object({ risk_level: z.enum(['rendah', 'sedang', 'tinggi']), rekomendasi: z.string(), kejadian_ids: z.array(z.uuid()) }).nullable(),
  gagal: z.array(z.object({ report_id: z.uuid(), alasan: z.string() })),
});

export type SiklusResponse = z.infer<typeof siklusResponseSchema>;
