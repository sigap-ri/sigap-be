import { Controller, Get, Query } from '@nestjs/common';
import { z } from 'zod';
import { ZodPipe, zLat, zLng } from '../../common/validation';
import { Public } from '../../security/auth';
import { WilayahService } from './wilayah.service';

const ResolveQuery = z.strictObject({ lat: zLat, lng: zLng });

/** Wilayah Management (API docs). */
@Controller('api/wilayah')
export class WilayahController {
  constructor(private readonly wilayah: WilayahService) {}

  @Get()
  @Public()
  async list() {
    return { msg: 'Daftar wilayah berhasil diambil', data: await this.wilayah.list() };
  }

  @Get('resolve')
  async resolve(@Query(new ZodPipe(ResolveQuery)) q: z.infer<typeof ResolveQuery>) {
    return { msg: 'Wilayah ditemukan', data: await this.wilayah.resolve(q.lat, q.lng) };
  }
}
