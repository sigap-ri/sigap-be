import { type ArgumentsHost, Catch, type ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import { ThrottlerException } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { AppError } from './errors';

/**
 * Semua error menjadi `{ msg, code, ...extra }`. Error tak terduga → 500 SERVER_ERROR tanpa stack trace ke klien;
 * detailnya ke log bersama request id.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('Error');

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const res = http.getResponse<Response>();
    const req = http.getRequest<Request>();
    const error = toAppError(exception);
    if (error.status >= 500) {
      const detail = exception instanceof Error ? (exception.stack ?? exception.message) : String(exception);
      this.logger.error(`${req.method} ${req.path} [${String(req.headers['x-request-id'] ?? '-')}] ${detail}`);
    }
    if (res.headersSent) return;
    res.status(error.status).json({ msg: error.message, code: error.code, ...error.extra });
  }
}

function toAppError(exception: unknown): AppError {
  if (exception instanceof AppError) return exception;
  if (exception instanceof ThrottlerException) return new AppError('RATE_LIMITED');
  if (exception instanceof HttpException) {
    const status = exception.getStatus();
    if (status === 404) return new AppError('NOT_FOUND', 'Alamat tidak ditemukan');
    if (status === 413) return new AppError('PAYLOAD_TOO_LARGE');
    if (status === 401) return new AppError('UNAUTHORIZED');
    // Multer lewat Nest: kelebihan jumlah file (limits.files) = 400 "Too many files".
    if (status === 400 && exception.message === 'Too many files') return new AppError('MEDIA_LIMIT');
    if (status === 400) return new AppError('VALIDATION_ERROR');
  }
  // body-parser & multer: JSON rusak, body/file terlalu besar, terlalu banyak file.
  const e = exception as { type?: string; code?: string } | null;
  if (e?.type === 'entity.parse.failed') return new AppError('VALIDATION_ERROR');
  if (e?.type === 'entity.too.large' || e?.code === 'LIMIT_FILE_SIZE') return new AppError('PAYLOAD_TOO_LARGE');
  return new AppError('SERVER_ERROR');
}
