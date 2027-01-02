import { readFileSync } from 'node:fs';
import path from 'node:path';
import { DAY, HOUR } from '../../src/common/clock';
import { AiClient } from '../../src/modules/ai/ai-client';
import type { SiklusRequest } from '../../src/modules/ai/kontrak';
import { SiklusService } from '../../src/modules/ai/siklus.service';
import { KejadianService } from '../../src/modules/kejadian/kejadian.service';
import { NotifierService } from '../../src/modules/notifications/notifier.service';
import { expectContract } from '../setup/contract';
import { signUp, startTestApp, type TestApp, type User } from '../setup/test-app';

/** Fixture kontrak bersama — salinan identik `sigap-ai/tests/fixtures`. */
const fixture = (name: string) => JSON.parse(readFileSync(path.join(__dirname, '..', 'fixtures', 'ai', name), 'utf8')) as Record<string, unknown>;
const REQ = fixture('siklus_request.json') as unknown as SiklusRequest;
const RES = fixture('siklus_response.json');
const K_LAMA = 'cccccccc-0000-4000-8000-000000000001';
const K_BARU = 'cccccccc-0000-4000-8000-000000000002';

class FakeAi extends AiClient {
  requests: SiklusRequest[] = [];
  constructor(private readonly reply: (req: SiklusRequest) => unknown) {
    super();
  }
  siklus(req: SiklusRequest): Promise<unknown> {
    this.requests.push(req);
    return Promise.resolve(this.reply(req));
  }
}

describe('Siklus AI (kontrak sigap-ai) + Kejadian + Peta + Summary', () => {
  let t: TestApp;
  let v: User;
  const siklus = (ai: AiClient | null) => new SiklusService(t.db, t.clock, t.app.get(NotifierService), t.app.get(KejadianService), ai);

  /** Isi DB persis seperti keadaan yang menghasilkan siklus_request.json. */
  async function seedDariFixture(): Promise<void> {
    const users = new Set<string>();
    const k = REQ.kejadian_aktif[0]!;
    for (const r of [...REQ.laporan_baru, ...k.laporan]) users.add(r.user_id);
    for (const r of [...REQ.laporan_baru, ...k.laporan]) for (const id of [...r.vote_benar_user_ids, ...r.vote_tidak_benar_user_ids]) users.add(id);
    await t.db.insertInto('users').values([...users].map((id, i) => ({ id, nama: `Pelapor ${i + 1}`, email: `p${i}@fixture.id`, password_hash: 'x', created_at: t.clock.now() }))).execute();
    await t.db
      .insertInto('kejadian')
      .values({ id: k.id, wilayah_id: REQ.wilayah_id, kategori: k.kategori, judul: k.judul, lat: k.lat, lng: k.lng, urgensi_max: k.urgensi_max, is_marker: k.is_marker, jumlah_laporan: k.jumlah_laporan, embedding: k.embedding, kronologi: JSON.stringify(k.kronologi), berakhir_at: new Date(t.clock.now().getTime() + DAY), created_at: new Date('2026-12-01T05:05:00Z') })
      .execute();
    for (const r of k.laporan) {
      await t.db.insertInto('reports').values({ id: r.id, user_id: r.user_id, wilayah_id: REQ.wilayah_id, kejadian_id: k.id, kategori: k.kategori, urgensi: r.urgensi, deskripsi: r.deskripsi, lat: k.lat, lng: k.lng, accuracy_m: 10, is_relevan: r.is_relevan, created_at: r.created_at }).execute();
    }
    for (const r of REQ.laporan_baru) {
      await t.db.insertInto('reports').values({ id: r.id, user_id: r.user_id, wilayah_id: REQ.wilayah_id, kategori: r.kategori, urgensi: r.urgensi, deskripsi: r.deskripsi, lat: r.lat, lng: r.lng, accuracy_m: 10, embedding: r.embedding, created_at: r.created_at }).execute();
    }
    for (const r of [...REQ.laporan_baru, ...k.laporan]) {
      for (const u of r.vote_benar_user_ids) await t.db.insertInto('report_votes').values({ report_id: r.id, user_id: u, value: 1 }).execute();
      for (const u of r.vote_tidak_benar_user_ids) await t.db.insertInto('report_votes').values({ report_id: r.id, user_id: u, value: -1 }).execute();
    }
    // Pemantau Jakarta Selatan = pelapor laporan baru pertama.
    await t.db.insertInto('user_wilayah_pantauan').values({ user_id: REQ.laporan_baru[0]!.user_id, wilayah_id: REQ.wilayah_id }).execute();
  }

  beforeAll(async () => {
    t = await startTestApp();
    t.clock.set(REQ.waktu_siklus);
    await seedDariFixture();
    v = await signUp(t, 'Pengamat');
  });
  afterAll(() => t.close());

  it('AI mati / gagal / wilayah salah: laporan tetap belum diproses', async () => {
    expect(await siklus(null).jalankan(3)).toBe('off');
    expect(await siklus(new FakeAi(() => ({ rusak: true }))).jalankan(3)).toBe('gagal');
    expect(await siklus(new FakeAi(() => ({ ...RES, wilayah_id: 4 }))).jalankan(3)).toBe('gagal');
    expect(await siklus(new FakeAi(() => Promise.reject(new Error('timeout')))).jalankan(3)).toBe('gagal');
    expect(await siklus(new FakeAi(() => RES)).jalankan(1)).toBe('kosong');
    const r = await t.db.selectFrom('reports').select('kejadian_id').where('id', '=', REQ.laporan_baru[0]!.id).executeTakeFirstOrThrow();
    expect(r.kejadian_id).toBeNull();
  });

  it('snapshot backend IDENTIK dengan siklus_request.json, respons diterapkan ke DB', async () => {
    const ai = new FakeAi(() => RES);
    expect(await siklus(ai).jalankan(3)).toBe('ok');
    const sent = JSON.parse(JSON.stringify(ai.requests[0]).replaceAll('.000Z', 'Z')) as unknown;
    expect(sent).toEqual(REQ);

    const baru1 = await t.db.selectFrom('reports').select(['kejadian_id', 'is_relevan', 'embedding']).where('id', '=', REQ.laporan_baru[0]!.id).executeTakeFirstOrThrow();
    expect(baru1).toMatchObject({ kejadian_id: K_LAMA, is_relevan: true });
    expect(baru1.embedding).toHaveLength(384);
    const kBaru = await t.db.selectFrom('kejadian').selectAll().where('id', '=', K_BARU).executeTakeFirstOrThrow();
    expect(kBaru).toMatchObject({ status: 'aktif', kategori: 'infrastruktur', wilayah_id: 3, jumlah_laporan: 1 });
    expect(kBaru.berakhir_at.getTime()).toBe(t.clock.now().getTime() + 3 * DAY);
    const kLama = await t.db.selectFrom('kejadian').selectAll().where('id', '=', K_LAMA).executeTakeFirstOrThrow();
    expect(kLama).toMatchObject({ is_marker: true, urgensi_max: 'darurat', pendukung_unik: 3, judul: 'Banjir sepinggang di Kemang Raya' });
    expect(kLama.berakhir_at.getTime()).toBe(t.clock.now().getTime() + 3 * DAY);

    // jadi_marker → semua pelapor kejadian lama (3 orang); ringkasan_kota → pemantau (in-app) + topic.
    const notif = await t.db.selectFrom('notifications').select(['tipe', 'user_id']).execute();
    expect(notif.filter((n) => n.tipe === 'jadi_marker')).toHaveLength(3);
    expect(notif.filter((n) => n.tipe === 'ringkasan_kota')).toEqual([{ tipe: 'ringkasan_kota', user_id: REQ.laporan_baru[0]!.user_id }]);
    expect(t.push.sent.some((p) => p.to === '/topics/wilayah-3' && p.data.tipe === 'ringkasan_kota')).toBe(true);
  });

  it('jadwal: tidak jalan lagi sebelum 60 menit kecuali ada laporan darurat baru', async () => {
    const ai = new FakeAi(() => ({ ...RES, kejadian: [], laporan: [], ringkasan: null }));
    const svc = siklus(ai);
    expect((await svc.jalankanYangJatuhTempo())[3]).toBeUndefined();
    t.clock.advance(HOUR);
    expect((await svc.jalankanYangJatuhTempo())[3]).toBe('ok');
    const s = await t.db.selectFrom('ai_summaries').select(['risk_level', 'content']).orderBy('siklus_at', 'desc').limit(1).executeTakeFirstOrThrow();
    expect(s.risk_level).toBe('sedang');
    expect(s.content).toMatchObject({ rekomendasi: 'Hindari Jl. Kemang Raya, pakai jalur alternatif' });
  });

  it('GET summary, peta, detail kejadian (kronologi HH:mm WIB)', async () => {
    v = await signUp(t, 'Pengamat');
    const sum = await t.http().get('/api/ai/summary?wilayah_id=3').set(v.auth).expect(200);
    expectContract(sum, 'get', '/api/ai/summary');
    expect(sum.body.data).toMatchObject({ wilayah: { wilayah_id: 3 }, risk_level: 'sedang', rekomendasi: 'Hindari Jl. Kemang Raya, pakai jalur alternatif' });
    expect(sum.body.data.kejadian[0].kronologi[0].waktu).toBe('12:10');
    const kosong = await t.http().get('/api/ai/summary?wilayah_id=1').set(v.auth).expect(200);
    expect(kosong.body.data).toMatchObject({ siklus_at: null, risk_level: null, kejadian: [], rekomendasi: null });
    const bad = await t.http().get('/api/ai/summary?wilayah_id=99').set(v.auth).expect(400);
    expect(bad.body).toMatchObject({ msg: 'Wilayah tidak dikenal', code: 'VALIDATION_ERROR' });

    const map = await t.http().get('/api/map/kejadian?bbox=106.7,-6.4,106.9,-6.1').set(v.auth).expect(200);
    expectContract(map, 'get', '/api/map/kejadian');
    expect(map.body.data.features.map((f: { properties: { kejadian_id: string } }) => f.properties.kejadian_id)).toEqual([K_LAMA]);
    expect(map.body.data.features[0].geometry.coordinates).toEqual([106.8109, -6.2612]);
    expect(map.body.data.features[0].properties).toMatchObject({ is_marker: true, wilayah: { nama: 'Jakarta Selatan' }, konfirmasi_count: 0, my_vote: 0, media_count: 0, thumb_url: null });
    const semua = await t.http().get('/api/map/kejadian?bbox=106.7,-6.4,106.9,-6.1&semua=true').set(v.auth).expect(200);
    expectContract(semua, 'get', '/api/map/kejadian');
    expect(semua.body.data.features.map((f: { properties: { kejadian_id: string } }) => f.properties.kejadian_id).sort()).toEqual([K_LAMA, K_BARU]);
    expect((await t.http().get('/api/map/kejadian?bbox=106.7,-6.4,106.9,-6.1&kategori=kesehatan').set(v.auth).expect(200)).body.data.features).toHaveLength(0);
    const badBox = await t.http().get('/api/map/kejadian?bbox=1,2,3').set(v.auth).expect(400);
    expect(badBox.body.msg).toBe('Format bbox tidak valid');

    const det = await t.http().get(`/api/kejadian/${K_LAMA}`).set(v.auth).expect(200);
    expectContract(det, 'get', '/api/kejadian/{id}');
    expect(det.body.data.kronologi.map((k: { waktu: string }) => k.waktu)).toEqual(['12:10', '13:41']);
    expect(det.body.data.laporan).toHaveLength(3);
    expect(det.body.data.laporan[0]).toMatchObject({ media: [], user: { nama: expect.stringMatching(/^Pelapor/) } });
    const nf = await t.http().get('/api/kejadian/00000000-0000-4000-8000-000000000000').set(v.auth).expect(404);
    expect(nf.body.msg).toBe('Kejadian tidak ditemukan');
  });

  it('vote kejadian: masih terjadi memperpanjang; 3 sudah beres → selesai + notifikasi; lalu KEJADIAN_CLOSED', async () => {
    const before = await t.db.selectFrom('kejadian').select('berakhir_at').where('id', '=', K_LAMA).executeTakeFirstOrThrow();
    t.clock.advance(HOUR);
    v = await signUp(t, 'Pengamat');
    const masih = await t.http().put(`/api/kejadian/${K_LAMA}/vote`).set(v.auth).send({ value: 1 }).expect(200);
    expectContract(masih, 'put', '/api/kejadian/{id}/vote');
    expect(masih.body.data).toMatchObject({ masih_terjadi_24j: 1, my_vote: 1, status: 'aktif' });
    const after = await t.db.selectFrom('kejadian').select('berakhir_at').where('id', '=', K_LAMA).executeTakeFirstOrThrow();
    expect(after.berakhir_at.getTime()).toBeGreaterThan(before.berakhir_at.getTime());

    let last = masih;
    for (const u of [await signUp(t), await signUp(t), await signUp(t)]) last = await t.http().put(`/api/kejadian/${K_LAMA}/vote`).set(u.auth).send({ value: -1 }).expect(200);
    expect(last.body.data).toMatchObject({ masih_terjadi_24j: 1, sudah_beres_24j: 3, status: 'selesai' });
    expect(await t.db.selectFrom('notifications').select('id').where('tipe', '=', 'selesai').execute()).toHaveLength(3);
    const closed = await t.http().put(`/api/kejadian/${K_LAMA}/vote`).set(v.auth).send({ value: 0 }).expect(409);
    expectContract(closed, 'put', '/api/kejadian/{id}/vote');
    expect(closed.body.code).toBe('KEJADIAN_CLOSED');
  });

  it('respons AI untuk kejadian yang sudah selesai tidak menimpa status & laporan tidak ditautkan', async () => {
    const r = await t.db
      .insertInto('reports')
      .values({ user_id: v.id, wilayah_id: 3, kategori: 'bencana', urgensi: 'tinggi', deskripsi: 'Banjir lagi di Kemang', lat: -6.2612, lng: 106.8109, accuracy_m: 5, created_at: t.clock.now() })
      .returning('id')
      .executeTakeFirstOrThrow();
    const res = { ...RES, laporan: [{ id: r.id, kejadian_id: K_LAMA, embedding: null, is_relevan: true }], kejadian: [{ ...(RES.kejadian as object[])[0], laporan_masuk: [r.id] }], ringkasan: null };
    expect(await siklus(new FakeAi(() => res)).jalankan(3)).toBe('ok');
    expect(await t.db.selectFrom('kejadian').select('status').where('id', '=', K_LAMA).executeTakeFirstOrThrow()).toEqual({ status: 'selesai' });
    expect(await t.db.selectFrom('reports').select(['kejadian_id', 'is_relevan']).where('id', '=', r.id).executeTakeFirstOrThrow()).toEqual({ kejadian_id: null, is_relevan: true });
  });

  it('job status: kejadian aktif lewat berakhir_at → kedaluwarsa + notifikasi pelapor', async () => {
    t.clock.advance(4 * DAY);
    expect(await t.app.get(KejadianService).expireDue()).toBe(1);
    expect(await t.db.selectFrom('kejadian').select('status').where('id', '=', K_BARU).executeTakeFirstOrThrow()).toEqual({ status: 'kedaluwarsa' });
    expect(await t.db.selectFrom('notifications').select('user_id').where('tipe', '=', 'kedaluwarsa').execute()).toHaveLength(1);
    expect(await t.app.get(KejadianService).expireDue()).toBe(0);
  });
});
