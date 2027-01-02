import { WILAYAH_MAKS } from '../../src/common/validation';
import { WilayahService } from '../../src/modules/wilayah/wilayah.service';
import { expectContract } from '../setup/contract';
import { createReport, jpeg, makeAdmin, signUp, startTestApp, type TestApp, type User } from '../setup/test-app';

describe('Profil, Wilayah, Komentar, Notifikasi', () => {
  let t: TestApp;
  let a: User;
  let b: User;
  beforeAll(async () => {
    t = await startTestApp();
    a = await signUp(t, 'Dimas Pratama');
    b = await signUp(t, 'Rina');
  });
  afterAll(() => t.close());

  it('wilayah: daftar publik, resolve GPS', async () => {
    const list = await t.http().get('/api/wilayah').expect(200);
    expectContract(list, 'get', '/api/wilayah');
    expect(list.body.data).toHaveLength(WILAYAH_MAKS);
    const ok = await t.http().get('/api/wilayah/resolve?lat=-6.2607&lng=106.8134').set(a.auth).expect(200);
    expectContract(ok, 'get', '/api/wilayah/resolve');
    expect(ok.body.data).toEqual({ wilayah_id: 3, nama: 'Jakarta Selatan' });
    const out = await t.http().get('/api/wilayah/resolve?lat=-7.8&lng=110.37').set(a.auth).expect(422);
    expectContract(out, 'get', '/api/wilayah/resolve');
    expect(out.body).toEqual({ msg: 'Sigap RI belum tersedia di wilayah ini', code: 'OUTSIDE_JAKARTA' });
  });

  it.each([
    ['Kajen, Kab. Pekalongan', -7.029, 109.583, 'Jawa Tengah'],
    ['Cepu', -7.15, 111.59, 'Jawa Tengah'],
    ['Bandung', -6.917, 107.619, 'Jawa Barat'],
    ['Depok', -6.4, 106.82, 'Jawa Barat'],
    ['Ngawi', -7.4, 111.45, 'Jawa Timur'],
    ['Banda Aceh', 5.55, 95.32, 'Aceh'],
    ['Medan', 3.595, 98.672, 'Sumatera Utara'],
    ['Padang', -0.947, 100.417, 'Sumatera Barat'],
    ['Pekanbaru', 0.507, 101.447, 'Riau'],
    ['Batam', 1.13, 104.05, 'Kepulauan Riau'],
    ['Sungai Penuh', -2.06, 101.39, 'Jambi'],
    ['Curup', -3.47, 102.52, 'Bengkulu'],
    ['Lubuklinggau', -3.3, 102.86, 'Sumatera Selatan'],
    ['Pangkalpinang', -2.13, 106.116, 'Kepulauan Bangka Belitung'],
    ['Bandar Lampung', -5.43, 105.26, 'Lampung'],
  ])('wilayah: %s', async (_kota, lat, lng, nama) => {
    expect((await t.app.get(WilayahService).resolve(lat, lng)).nama).toBe(nama);
  });

  it('wilayah luar Jakarta: bisa dipantau dan dibaca ringkasannya, id asing ditolak', async () => {
    const w = await t.http().put('/api/me/wilayah-pantauan').set(a.auth).send({ wilayah_ids: [6, WILAYAH_MAKS] }).expect(200);
    expectContract(w, 'put', '/api/me/wilayah-pantauan');
    const s = await t.http().get(`/api/ai/summary?wilayah_id=6`).set(a.auth).expect(200);
    expectContract(s, 'get', '/api/ai/summary');
    expect(s.body.data.wilayah).toEqual({ wilayah_id: 6, nama: 'Jawa Tengah' });
    await t.http().put('/api/me/wilayah-pantauan').set(a.auth).send({ wilayah_ids: [WILAYAH_MAKS + 1] }).expect(400);
  });

  it('profil: get, ubah nama + foto, kota pantauan, laporanku', async () => {
    await createReport(t, a);
    const kota = await t.http().put('/api/me/wilayah-pantauan').set(a.auth).send({ wilayah_ids: [3, 5] }).expect(200);
    expectContract(kota, 'put', '/api/me/wilayah-pantauan');
    expect(kota.body.data.wilayah_pantauan.map((w: { nama: string }) => w.nama)).toEqual(['Jakarta Selatan', 'Jakarta Timur']);
    const kosong = await t.http().put('/api/me/wilayah-pantauan').set(a.auth).send({ wilayah_ids: [] }).expect(400);
    expect(kosong.body.msg).toBe('Pilih minimal 1 kota');

    const me = await t.http().get('/api/me').set(a.auth).expect(200);
    expectContract(me, 'get', '/api/me');
    expect(me.body.data).toMatchObject({ nama: 'Dimas Pratama', email: a.email, total_laporan: 1, wilayah_pantauan: [{ wilayah_id: 3 }, { wilayah_id: 5 }] });

    const upd = await t.http().patch('/api/me').set(a.auth).field('nama', 'Dimas P.').attach('foto', await jpeg(), 'f.jpg').expect(200);
    expectContract(upd, 'patch', '/api/me');
    expect(upd.body.data.nama).toBe('Dimas P.');
    expect(upd.body.data.foto_url).toMatch(/\/media\/users\/.+\.webp$/);
    const upd2 = await t.http().patch('/api/me').set(a.auth).attach('foto', await jpeg(), 'g.jpg').expect(200);
    expect(upd2.body.data.foto_url).not.toBe(upd.body.data.foto_url);
    await t.http().get(new URL(upd.body.data.foto_url as string).pathname).expect(404);
    const pendek = await t.http().patch('/api/me').set(a.auth).field('nama', 'Di').expect(400);
    expect(pendek.body).toMatchObject({ msg: 'Nama minimal 3 karakter', code: 'VALIDATION_ERROR' });
    await t.http().patch('/api/me').set(a.auth).expect(400);

    const mine = await t.http().get('/api/me/reports?limit=1').set(a.auth).expect(200);
    expectContract(mine, 'get', '/api/me/reports');
    expect(mine.body.meta).toMatchObject({ total: 1, has_next: false });
  });

  it('komentar: kirim, balas 1 tingkat, notifikasi ke pemilik, hapus', async () => {
    const id = await createReport(t, a);
    await t.http().put('/api/devices/token').set(a.auth).send({ fcm_token: 'fcm-token-a-uji-1234567890', device_model: 'Samsung A54' }).expect(200);
    const c1 = await t.http().post(`/api/reports/${id}/comments`).set(b.auth).send({ body: 'Air sudah surut jam 11', parent_id: null }).expect(201);
    expectContract(c1, 'post', '/api/reports/{id}/comments');
    expect(c1.body.data.comment_count).toBe(1);
    const parent = c1.body.data.comment_id as string;
    t.clock.advance(1000);
    const reply = await t.http().post(`/api/reports/${id}/comments`).set(a.auth).send({ body: 'Terima kasih', parent_id: parent }).expect(201);
    const nested = await t.http().post(`/api/reports/${id}/comments`).set(b.auth).send({ body: 'x', parent_id: reply.body.data.comment_id }).expect(400);
    expect(nested.body.msg).toBe('Balasan hanya bisa untuk komentar utama');
    const kosong = await t.http().post(`/api/reports/${id}/comments`).set(b.auth).send({ body: '   ' }).expect(400);
    expectContract(kosong, 'post', '/api/reports/{id}/comments');
    expect(kosong.body.msg).toBe('Komentar tidak boleh kosong');

    const list = await t.http().get(`/api/reports/${id}/comments?sort=terlama`).set(a.auth).expect(200);
    expectContract(list, 'get', '/api/reports/{id}/comments');
    expect(list.body.data.map((c: { parent_id: string | null }) => c.parent_id)).toEqual([null, parent]);

    // Pemilik dapat notifikasi komentar (in-app + push), komentar sendiri tidak.
    expect(t.push.sent.some((p) => p.to === 'fcm-token-a-uji-1234567890' && p.data.tipe === 'komentar')).toBe(true);
    const notif = await t.http().get('/api/notifications').set(a.auth).expect(200);
    expectContract(notif, 'get', '/api/notifications');
    expect(notif.body.data).toHaveLength(1);
    expect(notif.body.data[0]).toMatchObject({ tipe: 'komentar', judul: 'Rina mengomentari laporanmu', report_id: id, is_read: false });
    expect(notif.body.meta.unread_count).toBe(1);

    const notOwner = await t.http().delete(`/api/comments/${parent}`).set(a.auth).expect(403);
    expectContract(notOwner, 'delete', '/api/comments/{id}');
    expect(notOwner.body.msg).toBe('Kamu hanya bisa menghapus komentar milikmu sendiri');
    const del = await t.http().delete(`/api/comments/${parent}`).set(b.auth).expect(200);
    expectContract(del, 'delete', '/api/comments/{id}');
    const admin = await makeAdmin(t, await signUp(t));
    await t.http().delete(`/api/comments/${reply.body.data.comment_id as string}`).set(admin.auth).expect(200);
    const detail = await t.http().get(`/api/reports/${id}`).set(a.auth).expect(200);
    expect(detail.body.data.comment_count).toBe(0);
    await t.http().delete(`/api/comments/${parent}`).set(b.auth).expect(404);
    const nf = await t.http().get('/api/reports/00000000-0000-4000-8000-000000000000/comments').set(a.auth).expect(404);
    expect(nf.body.msg).toBe('Laporan tidak ditemukan');
  });

  it('notifikasi: tandai dibaca satu & semua; milik orang lain → 404', async () => {
    const id = await createReport(t, b);
    await t.http().post(`/api/reports/${id}/comments`).set(a.auth).send({ body: 'Komentar satu' }).expect(201);
    await t.http().post(`/api/reports/${id}/comments`).set(a.auth).send({ body: 'Komentar dua' }).expect(201);
    const list = await t.http().get('/api/notifications?limit=1').set(b.auth).expect(200);
    expect(list.body.meta).toMatchObject({ total: 2, has_next: true, unread_count: 2 });
    const nid = list.body.data[0].notif_id as string;
    const other = await t.http().patch(`/api/notifications/${nid}/read`).set(a.auth).expect(404);
    expectContract(other, 'patch', '/api/notifications/{id}/read');
    expect(other.body.msg).toBe('Notifikasi tidak ditemukan');
    const one = await t.http().patch(`/api/notifications/${nid}/read`).set(b.auth).expect(200);
    expectContract(one, 'patch', '/api/notifications/{id}/read');
    const all = await t.http().patch('/api/notifications/read-all').set(b.auth).expect(200);
    expectContract(all, 'patch', '/api/notifications/read-all');
    expect((await t.http().get('/api/notifications').set(b.auth).expect(200)).body.meta.unread_count).toBe(0);
  });

  it('token perangkat: daftar ulang token yang sama pindah ke akun lain; token tidak valid ditolak', async () => {
    const res = await t.http().put('/api/devices/token').set(b.auth).send({ fcm_token: 'fcm-token-a-uji-1234567890' }).expect(200);
    expectContract(res, 'put', '/api/devices/token');
    const row = await t.db.selectFrom('device_tokens').select('user_id').where('fcm_token', '=', 'fcm-token-a-uji-1234567890').executeTakeFirstOrThrow();
    expect(row.user_id).toBe(b.id);
    const bad = await t.http().put('/api/devices/token').set(b.auth).send({ fcm_token: 'x' }).expect(400);
    expect(bad.body.msg).toBe('Token perangkat tidak valid');
  });
});
