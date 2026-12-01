import { boxAround, haversineM, jamWib, pointInGeometry } from './geo';

const kotak = { type: 'Polygon', coordinates: [[[106.68, -6.37], [106.88, -6.37], [106.88, -6.215], [106.68, -6.215], [106.68, -6.37]]] };

describe('geo', () => {
  it('haversine: 0.0045° lintang ≈ 500 m', () => {
    expect(haversineM(-6.26, 106.81, -6.2645, 106.81)).toBeCloseTo(500, -1);
  });

  it('kotak saring mencakup radius', () => {
    const b = boxAround(-6.26, 106.81, 500);
    expect(haversineM(-6.26, 106.81, b.maxLat, 106.81)).toBeCloseTo(500, -1);
    expect(b.maxLng - 106.81).toBeGreaterThan(0.0045);
  });

  it('point-in-polygon: Polygon, MultiPolygon, lubang, tipe lain', () => {
    expect(pointInGeometry(-6.2607, 106.8134, kotak)).toBe(true);
    expect(pointInGeometry(-6.1, 106.8134, kotak)).toBe(false);
    expect(pointInGeometry(-6.2607, 106.8134, { type: 'MultiPolygon', coordinates: [kotak.coordinates] })).toBe(true);
    const berlubang = { type: 'Polygon', coordinates: [...kotak.coordinates, [[106.8, -6.27], [106.82, -6.27], [106.82, -6.25], [106.8, -6.25], [106.8, -6.27]]] };
    expect(pointInGeometry(-6.2607, 106.8134, berlubang)).toBe(false);
    expect(pointInGeometry(-6.2607, 106.8134, { type: 'Point', coordinates: [106.8, -6.2] })).toBe(false);
  });

  it('jam WIB dari ISO', () => {
    expect(jamWib('2026-10-08T00:10:00Z')).toBe('07:10');
    expect(jamWib('2026-10-08T07:10:00+07:00')).toBe('07:10');
  });
});
