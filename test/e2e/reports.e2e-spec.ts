import { HOUR } from '../../src/common/clock';
import { expectContract } from '../setup/contract';
import { createReport, jpeg, KEMANG, makeAdmin, PASSWORD, reportFields, signUp, startTestApp, type TestApp, type User } from '../setup/test-app';

describe('Report Management + Vote + Nearby', () => {
  let t: TestApp;
  let a: User;
  let b: User;
  beforeAll(async () => {
    t = await startTestApp();
    a = await signUp(t, 'Dimas Pratama');
    b = await signUp(t, 'Rina');
  });
  afterAll(() => t.close());

  const post = (u: User, o: Record<string, string | number> = {}) => {
    let req = t.http().post('/api/reports').set(u.auth);
    for (const [k, v] of Object.entries(reportFields(o))) req = req.field(k, String(v));
    return req;
  };

  it('create multipart + 2 foto → WebP & thumbnail; detail & feed', async () => {
    const res = await post(a).attach('images', await jpeg(), 'a.jpg').attach('images', await jpeg(80, 60), 'b.jpg').expect(201);
    expectContract(res, 'post', '/api/reports');
    expect(res.body.data).toMatchObject({ wilayah: { wilayah_id: 3, nama: 'Jakarta Selatan' }, kejadian: null });
    const id = res.body.data.report_id as string;

    const detail = await t.http().get(`/api/reports/${id}`).set(b.auth).expect(200);
    expectContract(detail, 'get', '/api/reports/{id}');
    expect(detail.body.data.media).toHaveLength(2);
    expect(detail.body.data.media[0].url).toMatch(/\.webp$/);
    await t.http().get(new URL(detail.body.data.media[0].thumb_url as string).pathname).expect(200).expect('Content-Type', /image\/webp/);

    const feed = await t.http().get('/api/reports?wilayah_id=3&kategori=bencana&limit=5').set(b.auth).expect(200);
    expectContract(feed, 'get', '/api/reports');
    expect(feed.body.data[0]).toMatchObject({ report_id: id, user: { nama: 'Dimas Pratama' }, my_vote: 0 });
    expect(feed.body.data[0].thumb_url).toMatch(/_t\.webp$/);
    const empty = await t.http().get('/api/reports?wilayah_id=1&sort=populer').set(b.auth).expect(200);
    expect(empty.body.meta).toEqual({ page: 1, limit: 15, total: 0, has_next: false });
  });

  it('klien aplikasi: kirim ulang tidak menggandakan laporan/foto; anonim menutup identitas', async () => {
    const id = '11111111-1111-4111-8111-111111111111';
    const mediaId = '22222222-2222-4222-8222-222222222222';
    const c = await signUp(t, 'Pelapor Rahasia');
    for (let i = 0; i < 2; i++) {
      const res = await post(c, { report_id: id, anonim: 'true' }).expect(201);
      expectContract(res, 'post', '/api/reports');
      expect(res.body.data.report_id).toBe(id);
      const foto = await t.http().post(`/api/reports/${id}/media`).set(c.auth).field('media_id', mediaId).attach('images', await jpeg(), 'a.jpg').expect(201);
      expect(foto.body.data[0].media_id).toBe(mediaId);
    }
    expect((await post(b, { report_id: id }).expect(400)).body.msg).toBe('report_id sudah dipakai');

    const orang = await t.http().get(`/api/reports/${id}`).set(b.auth).expect(200);
    expectContract(orang, 'get', '/api/reports/{id}');
    expect(orang.body.data).toMatchObject({ user: { user_id: null, nama: 'Anonim' }, media_count: 1 });
    expect(JSON.stringify(orang.body)).not.toContain(c.id);
    const mine = await t.http().get('/api/me/reports').set(c.auth).expect(200);
    expectContract(mine, 'get', '/api/me/reports');
    expect(mine.body.data).toHaveLength(1);

    const kom = await t.http().post(`/api/reports/${id}/comments`).set(b.auth).send({ body: 'Hati-hati', anonim: true }).expect(201);
    expectContract(kom, 'post', '/api/reports/{id}/comments');
    const list = await t.http().get(`/api/reports/${id}/comments`).set(c.auth).expect(200);
    expectContract(list, 'get', '/api/reports/{id}/comments');
    expect(list.body.data[0].user).toEqual({ user_id: null, nama: 'Anonim' });
    const notif = await t.http().get('/api/notifications').set(c.auth).expect(200);
    expect(notif.body.data[0].judul).toBe('Seseorang mengomentari laporanmu');
  });

  it('GPS kurang akurat, di luar wilayah layanan, kategori salah, foto rusak', async () => {
    const gps = await post(a, { accuracy_m: 150 }).expect(422);
    expectContract(gps, 'post', '/api/reports');
    expect(gps.body).toEqual({ msg: 'Lokasi GPS kurang akurat, coba di tempat terbuka', code: 'GPS_INACCURATE' });
    expect((await post(a, { lat: -7.8, lng: 110.37 }).expect(422)).body.code).toBe('OUTSIDE_JAKARTA');
    expect((await post(a, { kategori: 'banjir' }).expect(400)).body.msg).toBe('Kategori tidak valid');
    const rusak = await post(a).attach('images', Buffer.from('bukan gambar'), 'x.jpg').expect(400);
    expect(rusak.body.msg).toBe('File foto rusak atau bukan gambar');
  });

  it('update: kategori/lokasi dikunci, hanya pemilik', async () => {
    const id = await createReport(t, a);
    const ok = await t.http().patch(`/api/reports/${id}`).set(a.auth).send({ deskripsi: 'Banjir sudah 60 cm', urgensi: 'darurat' }).expect(200);
    expectContract(ok, 'patch', '/api/reports/{id}');
    expect(ok.body.data.edited_at).toBeTruthy();
    const locked = await t.http().patch(`/api/reports/${id}`).set(a.auth).send({ kategori: 'kesehatan' }).expect(422);
    expect(locked.body).toEqual({ msg: 'Kategori dan lokasi tidak bisa diubah', code: 'FIELD_LOCKED' });
    const notOwner = await t.http().patch(`/api/reports/${id}`).set(b.auth).send({ deskripsi: 'x' }).expect(403);
    expectContract(notOwner, 'patch', '/api/reports/{id}');
    expect(notOwner.body.code).toBe('NOT_OWNER');
  });

  it('foto: tambah sampai 3, lebih → MEDIA_LIMIT, > 2 MB → 413, hapus', async () => {
    const id = await createReport(t, a);
    const up = await t.http().post(`/api/reports/${id}/media`).set(a.auth).attach('images', await jpeg(), 'a.jpg').attach('images', await jpeg(), 'b.jpg').expect(201);
    expectContract(up, 'post', '/api/reports/{id}/media');
    const more = await t.http().post(`/api/reports/${id}/media`).set(a.auth).attach('images', await jpeg(), 'c.jpg').attach('images', await jpeg(), 'd.jpg').expect(422);
    expectContract(more, 'post', '/api/reports/{id}/media');
    expect(more.body).toEqual({ msg: 'Maksimal 3 foto per laporan', code: 'MEDIA_LIMIT' });
    await t.http().post(`/api/reports/${id}/media`).set(a.auth).attach('images', await jpeg(), 'e.jpg').expect(201);
    const big = await t.http().post(`/api/reports/${id}/media`).set(a.auth).attach('images', Buffer.alloc(2 * 1024 * 1024 + 1), 'big.jpg').expect(413);
    expect(big.body.code).toBe('PAYLOAD_TOO_LARGE');
    const mediaId = up.body.data[0].media_id as string;
    const del = await t.http().delete(`/api/reports/${id}/media/${mediaId}`).set(a.auth).expect(200);
    expectContract(del, 'delete', '/api/reports/{id}/media/{media_id}');
    const gone = await t.http().delete(`/api/reports/${id}/media/${mediaId}`).set(a.auth).expect(404);
    expect(gone.body.msg).toBe('Foto tidak ditemukan');
    await t.http().post(`/api/reports/${id}/media`).set(a.auth).expect(400);
  });

  it('create dengan 4 foto → MEDIA_LIMIT', async () => {
    let req = post(a);
    for (let i = 0; i < 4; i++) req = req.attach('images', await jpeg(), `f${i}.jpg`);
    expect((await req.expect(422)).body.code).toBe('MEDIA_LIMIT');
  });

  it('vote: tidak boleh laporan sendiri; batal; diragukan saat tidak benar ≥ 3 dan > benar', async () => {
    const id = await createReport(t, a);
    const own = await t.http().put(`/api/reports/${id}/vote`).set(a.auth).send({ value: 1 }).expect(403);
    expectContract(own, 'put', '/api/reports/{id}/vote');
    expect(own.body.code).toBe('OWN_REPORT');
    const v = await t.http().put(`/api/reports/${id}/vote`).set(b.auth).send({ value: 1 }).expect(200);
    expectContract(v, 'put', '/api/reports/{id}/vote');
    expect(v.body.data).toMatchObject({ benar_count: 1, tidak_benar_count: 0, my_vote: 1 });
    await t.http().put(`/api/reports/${id}/vote`).set(b.auth).send({ value: 0 }).expect(200);
    const voters = [b, await signUp(t), await signUp(t)];
    let last = v;
    for (const u of voters) last = await t.http().put(`/api/reports/${id}/vote`).set(u.auth).send({ value: -1 }).expect(200);
    expect(last.body.data).toMatchObject({ benar_count: 0, tidak_benar_count: 3, is_diragukan: true });
    await t.http().put(`/api/reports/${id}/vote`).set(b.auth).send({ value: 2 }).expect(400);
  });

  it('hapus: pemilik atau admin; laporan terhapus hilang dari detail', async () => {
    const id = await createReport(t, a);
    const no = await t.http().delete(`/api/reports/${id}`).set(b.auth).expect(403);
    expect(no.body.msg).toBe('Kamu hanya bisa menghapus laporan milikmu sendiri');
    const admin = await makeAdmin(t, await signUp(t));
    const del = await t.http().delete(`/api/reports/${id}`).set(admin.auth).expect(200);
    expectContract(del, 'delete', '/api/reports/{id}');
    const nf = await t.http().get(`/api/reports/${id}`).set(a.auth).expect(404);
    expect(nf.body).toEqual({ msg: 'Laporan tidak ditemukan', code: 'NOT_FOUND' });
  });

  it('nearby: urut jarak, dalam radius', async () => {
    const far = await createReport(t, b, { lat: -6.27, lng: 106.8134 });
    const res = await t.http().get(`/api/reports/nearby?lat=${KEMANG.lat}&lng=${KEMANG.lng}&radius_m=500`).set(a.auth).expect(200);
    expectContract(res, 'get', '/api/reports/nearby');
    expect(res.body.data.length).toBeGreaterThan(0);
    expect(res.body.data.map((r: { report_id: string }) => r.report_id)).not.toContain(far);
    expect(res.body.data[0].jarak_m).toBeLessThanOrEqual(res.body.data.at(-1).jarak_m);
    const bad = await t.http().get('/api/reports/nearby?lat=abc&lng=1').set(a.auth).expect(400);
    expect(bad.body.code).toBe('VALIDATION_ERROR');
  });

  it('batas 5 laporan per jam per user', async () => {
    const c = await signUp(t);
    for (let i = 0; i < 5; i++) await createReport(t, c);
    const res = await post(c).expect(429);
    expectContract(res, 'post', '/api/reports');
    t.clock.advance(HOUR);
    const again = await t.http().post('/api/auth/signin').send({ email: c.email, password: PASSWORD }).expect(200);
    await createReport(t, { ...c, auth: { Authorization: `Bearer ${again.body.data.token}` } });
  });

});
