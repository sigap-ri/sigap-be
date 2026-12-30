import { Body, Controller, Get, HttpCode, Param, Put, Query } from '@nestjs/common';
import { z } from 'zod';
import { ZodPipe, zIdParam } from '../../common/validation';
import { type AuthUser, CurrentUser } from '../../security/auth';
import { zKategori } from '../reports/reports.controller';
import { KejadianService } from './kejadian.service';

/** bbox = minLng,minLat,maxLng,maxLat (urutan GeoJSON). */
const zBbox = z
  .string('Format bbox tidak valid')
  .transform((s) => s.split(',').map(Number))
  .refine(
    (n): n is [number, number, number, number] =>
      n.length === 4 && n.every(Number.isFinite) && (n[0] ?? 0) < (n[2] ?? 0) && (n[1] ?? 0) < (n[3] ?? 0) && Math.abs(n[1] ?? 0) <= 90 && Math.abs(n[3] ?? 0) <= 90,
    'Format bbox tidak valid',
  );
const MapQuery = z.strictObject({ bbox: zBbox, kategori: zKategori.optional(), semua: z.enum(['true', 'false']).default('false') });
const VoteBody = z.strictObject({ value: z.union([z.literal(-1), z.literal(0), z.literal(1)], 'Nilai vote harus 1, -1, atau 0') });

/** Map Management (peta kejadian) + Vote Kejadian (API docs). */
@Controller('api')
export class KejadianController {
  constructor(private readonly kejadian: KejadianService) {}

  @Get('map/kejadian')
  async map(@CurrentUser() user: AuthUser, @Query(new ZodPipe(MapQuery)) q: z.infer<typeof MapQuery>) {
    return { msg: 'Data peta berhasil diambil', data: await this.kejadian.map(user.id, q.bbox, q.kategori, q.semua === 'true') };
  }

  @Get('kejadian/:id')
  async detail(@CurrentUser() user: AuthUser, @Param(new ZodPipe(zIdParam)) p: z.infer<typeof zIdParam>) {
    return { msg: 'Detail kejadian berhasil diambil', data: await this.kejadian.detail(user.id, p.id) };
  }

  @Put('kejadian/:id/vote')
  @HttpCode(200)
  async vote(@CurrentUser() user: AuthUser, @Param(new ZodPipe(zIdParam)) p: z.infer<typeof zIdParam>, @Body(new ZodPipe(VoteBody)) b: z.infer<typeof VoteBody>) {
    return { msg: 'Vote berhasil disimpan', data: await this.kejadian.vote(user.id, p.id, b.value) };
  }
}
