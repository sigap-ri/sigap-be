import { Inject, Injectable } from '@nestjs/common';
import { AppError } from '../../common/errors';
import { DATABASE, type Database } from '../../db/database';
import { type Geometry, pointInGeometry } from '../../domain/geo';

export interface WilayahRef {
  wilayah_id: number;
  nama: string;
}

@Injectable()
export class WilayahService {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  list(): Promise<WilayahRef[]> {
    return this.db.selectFrom('wilayah').select(['id as wilayah_id', 'nama']).orderBy('id').execute();
  }

  /** Wilayah yang memuat titik GPS (point-in-polygon ke `wilayah.boundary`, urut id). Di luar semuanya → OUTSIDE_JAKARTA. */
  async resolve(lat: number, lng: number): Promise<WilayahRef> {
    const rows = await this.db.selectFrom('wilayah').select(['id', 'nama', 'boundary']).orderBy('id').execute();
    const hit = rows.find((w) => pointInGeometry(lat, lng, w.boundary as unknown as Geometry));
    if (!hit) throw new AppError('OUTSIDE_JAKARTA');
    return { wilayah_id: hit.id, nama: hit.nama };
  }
}
