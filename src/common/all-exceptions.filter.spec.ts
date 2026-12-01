import { HttpException, Logger, NotFoundException } from '@nestjs/common';
import { ThrottlerException } from '@nestjs/throttler';
import { AllExceptionsFilter } from './all-exceptions.filter';
import { AppError } from './errors';

function run(exception: unknown) {
  const res = { statusCode: 0, body: undefined as unknown, headersSent: false, status(c: number) { this.statusCode = c; return this; }, json(b: unknown) { this.body = b; return this; } };
  const req = { method: 'GET', path: '/x', headers: { 'x-request-id': 'req-1' } };
  const host = { switchToHttp: () => ({ getResponse: () => res, getRequest: () => req }) };
  new AllExceptionsFilter().catch(exception, host as never);
  return res;
}

describe('AllExceptionsFilter', () => {
  const logged = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  afterAll(() => {
    logged.mockRestore();
  });

  it('AppError → status katalog, pesan khusus endpoint', () => {
    const r = run(new AppError('NOT_FOUND', 'Laporan tidak ditemukan'));
    expect(r.statusCode).toBe(404);
    expect(r.body).toEqual({ msg: 'Laporan tidak ditemukan', code: 'NOT_FOUND' });
  });

  it('error tak terduga → 500 tanpa detail', () => {
    const r = run(new Error('relation "app.x" does not exist'));
    expect(r.statusCode).toBe(500);
    expect(r.body).toEqual({ msg: 'Terjadi kesalahan di server. Silakan coba lagi nanti', code: 'SERVER_ERROR' });
    expect(logged).toHaveBeenCalledWith(expect.stringContaining('[req-1]'));
  });

  it.each([
    [new NotFoundException(), 404, 'NOT_FOUND'],
    [new HttpException('x', 401), 401, 'UNAUTHORIZED'],
    [new HttpException('x', 400), 400, 'VALIDATION_ERROR'],
    [new HttpException('x', 413), 413, 'PAYLOAD_TOO_LARGE'],
    [new ThrottlerException(), 429, 'RATE_LIMITED'],
    [{ type: 'entity.parse.failed' }, 400, 'VALIDATION_ERROR'],
    [{ code: 'LIMIT_FILE_SIZE' }, 413, 'PAYLOAD_TOO_LARGE'],
    [new HttpException('Too many files', 400), 422, 'MEDIA_LIMIT'],
    [null, 500, 'SERVER_ERROR'],
  ])('%p → %i %s', (exception, status, code) => {
    const r = run(exception);
    expect(r.statusCode).toBe(status);
    expect(r.body).toMatchObject({ code });
  });
});
