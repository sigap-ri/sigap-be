/** Aturan geografis & waktu murni (tanpa DB/NestJS). Koordinat GeoJSON berurutan [lng, lat]. */

const EARTH_RADIUS_M = 6_371_000;
const rad = (d: number) => (d * Math.PI) / 180;

export function haversineM(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const a = Math.sin(rad(lat2 - lat1) / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lng2 - lng1) / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.sqrt(a));
}

/** Kotak kasar ±[radiusM] di sekitar titik, untuk saring awal di SQL sebelum haversine. */
export function boxAround(lat: number, lng: number, radiusM: number) {
  const dLat = radiusM / 111_320;
  const dLng = radiusM / (111_320 * Math.max(Math.cos(rad(lat)), 0.01));
  return { minLat: lat - dLat, maxLat: lat + dLat, minLng: lng - dLng, maxLng: lng + dLng };
}

type Ring = number[][];
export interface Geometry {
  type: string;
  coordinates: unknown;
}

/** Ray casting; titik di tepi bisa jatuh ke salah satu sisi (cukup untuk batas kota). */
function inRing(lng: number, lat: number, ring: Ring): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi = 0, yi = 0] = ring[i] ?? [];
    const [xj = 0, yj = 0] = ring[j] ?? [];
    if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Polygon: ring pertama = luar, sisanya = lubang. */
function inPolygon(lng: number, lat: number, rings: Ring[]): boolean {
  const [outer, ...holes] = rings;
  return !!outer && inRing(lng, lat, outer) && !holes.some((h) => inRing(lng, lat, h));
}

/** Titik di dalam GeoJSON Polygon / MultiPolygon? Tipe lain = tidak. */
export function pointInGeometry(lat: number, lng: number, g: Geometry): boolean {
  if (g.type === 'Polygon') return inPolygon(lng, lat, g.coordinates as Ring[]);
  if (g.type === 'MultiPolygon') return (g.coordinates as Ring[][]).some((p) => inPolygon(lng, lat, p));
  return false;
}

/** "HH:mm" WIB dari waktu ISO (kronologi disimpan ISO, ditampilkan jam saja — DATABASE.md). */
export function jamWib(iso: string): string {
  return new Date(iso).toLocaleTimeString('en-GB', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit', hour12: false });
}
