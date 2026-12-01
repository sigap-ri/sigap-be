import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { type CanActivate, createParamDecorator, type ExecutionContext, Inject, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { Clock } from '../common/clock';
import { AppError } from '../common/errors';
import { ENV } from '../config/config.module';
import type { Env } from '../config/env';

/** Access token berlaku 1 jam (`expires_in: 3600` di API docs). */
export const ACCESS_TTL_S = 3600;

export interface AuthUser {
  id: string;
  isAdmin: boolean;
}

const b64 = (v: object) => Buffer.from(JSON.stringify(v)).toString('base64url');
const HEADER = b64({ alg: 'HS256', typ: 'JWT' });

/** JWT HS256 (cukup crypto bawaan Node, tanpa pustaka). */
@Injectable()
export class JwtService {
  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly clock: Clock,
  ) {}

  sign(user: AuthUser): string {
    const iat = Math.floor(this.clock.now().getTime() / 1000);
    const body = `${HEADER}.${b64({ sub: user.id, adm: user.isAdmin, iat, exp: iat + ACCESS_TTL_S })}`;
    return `${body}.${this.mac(body)}`;
  }

  /** null bila format salah, tanda tangan salah, atau kedaluwarsa. */
  decode(token: string): AuthUser | null {
    const [h, p, s] = token.split('.');
    if (h !== HEADER || !p || !s) return null;
    const expected = Buffer.from(this.mac(`${h}.${p}`));
    const given = Buffer.from(s);
    if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
    try {
      const claims = JSON.parse(Buffer.from(p, 'base64url').toString('utf8')) as { sub?: unknown; adm?: unknown; exp?: unknown };
      if (typeof claims.sub !== 'string' || typeof claims.exp !== 'number') return null;
      if (claims.exp * 1000 <= this.clock.now().getTime()) return null;
      return { id: claims.sub, isAdmin: claims.adm === true };
    } catch {
      return null;
    }
  }

  private mac(data: string): string {
    return createHmac('sha256', this.env.JWT_SECRET).update(data).digest('base64url');
  }
}

/** Refresh token acak 256-bit; di DB hanya hash SHA-256-nya. */
export function newRefreshToken(): string {
  return `v1.${randomBytes(32).toString('base64url')}`;
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

const PUBLIC_KEY = 'sigap:public';
/** Rute tanpa login. Semua rute lain WAJIB Bearer token (tolak secara bawaan). */
export const Public = () => SetMetadata(PUBLIC_KEY, true);

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwt: JwtService,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    if (this.reflector.getAllAndOverride<boolean | undefined>(PUBLIC_KEY, [context.getHandler(), context.getClass()])) return true;
    const req = context.switchToHttp().getRequest<Request>();
    const header = req.headers.authorization;
    const user = header?.startsWith('Bearer ') ? this.jwt.decode(header.slice(7).trim()) : null;
    if (!user) throw new AppError('UNAUTHORIZED');
    req.user = user;
    return true;
  }
}

/** `@CurrentUser()` — user dari Bearer token. */
export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthUser => {
  const user = ctx.switchToHttp().getRequest<Request>().user;
  if (!user) throw new AppError('UNAUTHORIZED');
  return user;
});
