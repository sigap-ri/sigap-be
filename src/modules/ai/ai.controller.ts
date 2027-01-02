import { Controller, Get, Inject, Query } from '@nestjs/common';
import { z } from 'zod';
import { WILAYAH_MAKS, ZodPipe } from '../../common/validation';
import { DATABASE, type Database } from '../../db/database';
import { formatKronologi } from '../kejadian/kejadian.service';

const SummaryQuery = z.strictObject({ wilayah_id: z.coerce.number('Wilayah tidak dikenal').int('Wilayah tidak dikenal').min(1, 'Wilayah tidak dikenal').max(WILAYAH_MAKS, 'Wilayah tidak dikenal') });

interface SummaryContent {
  rekomendasi?: string;
  kejadian?: { kejadian_id: string; judul: string | null; status: string; kronologi: unknown }[];
}

/** AI Management (API docs): baca hasil siklus AI terakhir satu kota. Belum pernah ada siklus → field null/kosong. */
@Controller('api/ai')
export class AiController {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  @Get('summary')
  async summary(@Query(new ZodPipe(SummaryQuery)) q: z.infer<typeof SummaryQuery>) {
    const [w, s] = await Promise.all([
      this.db.selectFrom('wilayah').select(['id as wilayah_id', 'nama']).where('id', '=', q.wilayah_id).executeTakeFirstOrThrow(),
      this.db.selectFrom('ai_summaries').select(['siklus_at', 'risk_level', 'content', 'ai_available']).where('wilayah_id', '=', q.wilayah_id).orderBy('siklus_at', 'desc').limit(1).executeTakeFirst(),
    ]);
    const content = (s?.content ?? {}) as SummaryContent;
    return {
      msg: 'Rangkuman wilayah berhasil diambil',
      data: {
        wilayah: w,
        siklus_at: s?.siklus_at ?? null,
        risk_level: s?.risk_level ?? null,
        ai_available: s?.ai_available ?? false,
        kejadian: (content.kejadian ?? []).map((k) => ({ ...k, kronologi: formatKronologi(k.kronologi) })),
        rekomendasi: content.rekomendasi ?? null,
      },
    };
  }
}
