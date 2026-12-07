import { HOUR } from '../../src/common/clock';
import { expectContract } from '../setup/contract';
import { PASSWORD, signUp, startTestApp, type TestApp } from '../setup/test-app';

describe('Authentication', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await startTestApp();
  });
  afterAll(() => t.close());

  it('health publik', async () => {
    const res = await t.http().get('/health').expect(200);
    expectContract(res, 'get', '/health');
  });

  it('dokumentasi API non-produksi: Swagger UI + JSON (isi openapi.yaml, server = host yang diakses), tanpa token', async () => {
    const json = await t.http().get('/api/docs-json').expect(200);
    expect(json.body.paths['/api/auth/signup'].post.summary).toBe('Sign Up');
    expect(json.body.servers[0].url).toMatch(/^http:\/\/[^/]+$/);
    expect(json.body.servers[1].url).toBe('https://api.sigapri.id');
    await t.http().get('/api/docs').expect(200).expect('Content-Type', /html/);
  });

  it('sign up → token + user; email dobel → EMAIL_TAKEN; validasi pesan Indonesia', async () => {
    const body = { nama: 'Dimas Pratama', email: 'Dimas@Mail.com', password: PASSWORD, confirm_password: PASSWORD };
    const ok = await t.http().post('/api/auth/signup').send(body).expect(201);
    expectContract(ok, 'post', '/api/auth/signup');
    expect(ok.body).toMatchObject({ msg: 'Akun berhasil dibuat', data: { expires_in: 3600, user: { nama: 'Dimas Pratama', foto_url: null } } });
    const dup = await t.http().post('/api/auth/signup').send({ ...body, email: 'dimas@mail.com' }).expect(409);
    expectContract(dup, 'post', '/api/auth/signup');
    expect(dup.body).toEqual({ msg: 'Email sudah terdaftar', code: 'EMAIL_TAKEN' });
    const bad = await t.http().post('/api/auth/signup').send({ ...body, email: 'x@mail.com', confirm_password: 'beda' }).expect(400);
    expect(bad.body).toMatchObject({ msg: 'Konfirmasi password tidak sama', code: 'VALIDATION_ERROR' });
    const short = await t.http().post('/api/auth/signup').send({ ...body, email: 'y@mail.com', nama: 'Di' }).expect(400);
    expect(short.body.msg).toBe('Nama minimal 3 karakter');
  });

  it('sign in: benar → token; salah → UNAUTHORIZED', async () => {
    const u = await signUp(t);
    const ok = await t.http().post('/api/auth/signin').send({ email: u.email.toUpperCase(), password: PASSWORD }).expect(200);
    expectContract(ok, 'post', '/api/auth/signin');
    const bad = await t.http().post('/api/auth/signin').send({ email: u.email, password: 'salah-salah' }).expect(401);
    expectContract(bad, 'post', '/api/auth/signin');
    expect(bad.body).toEqual({ msg: 'Email atau password salah', code: 'UNAUTHORIZED' });
  });

  it('token wajib di rute non-publik; token kedaluwarsa setelah 1 jam', async () => {
    const u = await signUp(t);
    const none = await t.http().get('/api/me').expect(401);
    expect(none.body.code).toBe('UNAUTHORIZED');
    await t.http().get('/api/me').set({ Authorization: `Bearer ${u.token}x` }).expect(401);
    await t.http().get('/api/me').set(u.auth).expect(200);
    t.clock.advance(HOUR);
    await t.http().get('/api/me').set(u.auth).expect(401);
  });

  it('refresh berputar; token lama dipakai lagi → semua sesi dicabut', async () => {
    const u = await signUp(t);
    const r1 = await t.http().post('/api/auth/refresh').send({ refresh_token: u.refresh }).expect(200);
    expectContract(r1, 'post', '/api/auth/refresh');
    const next = r1.body.data.refresh_token as string;
    expect(next).not.toBe(u.refresh);
    const reuse = await t.http().post('/api/auth/refresh').send({ refresh_token: u.refresh }).expect(401);
    expectContract(reuse, 'post', '/api/auth/refresh');
    expect(reuse.body.msg).toBe('Sesi sudah berakhir, silakan login kembali');
    await t.http().post('/api/auth/refresh').send({ refresh_token: next }).expect(401);
  });

  it('logout mencabut refresh token & token FCM', async () => {
    const u = await signUp(t);
    await t.http().put('/api/devices/token').set(u.auth).send({ fcm_token: 'fcm-token-logout-uji-123456' }).expect(200);
    const res = await t.http().post('/api/auth/logout').set(u.auth).send({ refresh_token: u.refresh, fcm_token: 'fcm-token-logout-uji-123456' }).expect(200);
    expectContract(res, 'post', '/api/auth/logout');
    expect(await t.db.selectFrom('device_tokens').where('user_id', '=', u.id).select('id').execute()).toHaveLength(0);
    const again = await t.http().post('/api/auth/logout').set(u.auth).send({ refresh_token: u.refresh }).expect(401);
    expect(again.body.msg).toBe('Gagal logout, token tidak dikenali');
    await t.http().post('/api/auth/refresh').send({ refresh_token: u.refresh }).expect(401);
  });

  it('rute tak dikenal → 404 dengan bentuk error seragam', async () => {
    const u = await signUp(t);
    const res = await t.http().get('/api/tidak-ada').set(u.auth).expect(404);
    expect(res.body).toEqual({ msg: 'Alamat tidak ditemukan', code: 'NOT_FOUND' });
  });
});
