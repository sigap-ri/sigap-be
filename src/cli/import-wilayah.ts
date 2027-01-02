import { readFileSync } from 'node:fs';
import { openDatabase } from '../db/database';

interface Feature {
  properties?: Record<string, unknown> | null;
  geometry?: { type: string; coordinates: unknown } | null;
}

/** Titik tengah kotak pembatas geometri (cukup untuk center_lat/lng kota). */
function bboxCenter(coords: unknown): { lat: number; lng: number } {
  const pts: number[][] = [];
  const walk = (c: unknown) => {
    if (Array.isArray(c) && typeof c[0] === 'number') pts.push(c as number[]);
    else if (Array.isArray(c)) c.forEach(walk);
  };
  walk(coords);
  const lngs = pts.map((p) => p[0] ?? 0);
  const lats = pts.map((p) => p[1] ?? 0);
  return { lat: (Math.min(...lats) + Math.max(...lats)) / 2, lng: (Math.min(...lngs) + Math.max(...lngs)) / 2 };
}

/**
 * `npm run wilayah:import -- <file.geojson>` — ganti batas SEMENTARA di migrasi 0004 dengan batas kota asli.
 * File = FeatureCollection; feature dicocokkan ke `wilayah.nama` lewat nilai properti mana pun yang memuat nama
 * kota (mis. "KOTA ADM. JAKARTA SELATAN"). Geometri wajib Polygon/MultiPolygon berurutan [lng, lat].
 */
async function main(): Promise<void> {
  const file = process.argv[2];
  const url = process.env.DATABASE_URL;
  if (!file || !url) throw new Error('Pakai: npm run wilayah:import -- <file.geojson> (DATABASE_URL di .env)');
  const fc = JSON.parse(readFileSync(file, 'utf8')) as { features?: Feature[] };
  const handle = await openDatabase(url, 1);
  try {
    const wilayah = await handle.db.selectFrom('wilayah').select(['id', 'nama']).execute();
    for (const w of wilayah) {
      // Nama persis didahulukan: "Riau" juga termuat di "Kepulauan Riau".
      const cari = (cocok: (v: string) => boolean) => fc.features?.find((x) => Object.values(x.properties ?? {}).some((v) => typeof v === 'string' && cocok(v.toLowerCase())));
      const nama = w.nama.toLowerCase();
      const f = cari((v) => v === nama) ?? cari((v) => v.includes(nama));
      if (!f?.geometry || !['Polygon', 'MultiPolygon'].includes(f.geometry.type)) {
        console.warn(`Lewati ${w.nama}: tidak ada feature Polygon/MultiPolygon yang cocok`);
        continue;
      }
      const c = bboxCenter(f.geometry.coordinates);
      await handle.db.updateTable('wilayah').set({ boundary: JSON.stringify(f.geometry), center_lat: c.lat, center_lng: c.lng }).where('id', '=', w.id).execute();
      console.log(`Batas ${w.nama} diperbarui`);
    }
  } finally {
    await handle.close();
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
