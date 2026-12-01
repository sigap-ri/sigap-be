import { Inject, Injectable } from '@nestjs/common';
import { Clock, DAY } from '../../common/clock';
import { AppError } from '../../common/errors';
import { DATABASE, type Database, type Executor } from '../../db/database';
import { ACCESS_TTL_S, type AuthUser, hashToken, JwtService, newRefreshToken } from '../../security/auth';
import { hashPassword, passwordMatches } from '../../security/passwords';

/** Refresh token 30 hari, sekali pakai (rotasi tiap refresh) — DATABASE.md. */
const REFRESH_TTL_MS = 30 * DAY;

export interface TokenPair {
  token: string;
  refresh_token: string;
  expires_in: number;
}

interface UserRow {
  id: string;
  nama: string;
  foto_url: string | null;
  is_admin: boolean;
}

@Injectable()
export class AuthService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly clock: Clock,
    private readonly jwt: JwtService,
  ) {}

  async signUp(nama: string, email: string, password: string) {
    const passwordHash = await hashPassword(password);
    return this.db.transaction().execute(async (tx) => {
      const user = await tx
        .insertInto('users')
        .values({ nama, email, password_hash: passwordHash, created_at: this.clock.now() })
        .onConflict((oc) => oc.column('email').doNothing())
        .returning(['id', 'nama', 'foto_url', 'is_admin'])
        .executeTakeFirst();
      if (!user) throw new AppError('EMAIL_TAKEN');
      return this.session(tx, user);
    });
  }

  async signIn(email: string, password: string) {
    const user = await this.db.selectFrom('users').select(['id', 'nama', 'foto_url', 'is_admin', 'password_hash']).where('email', '=', email).executeTakeFirst();
    if (!user || !(await passwordMatches(user.password_hash, password))) throw new AppError('UNAUTHORIZED', 'Email atau password salah');
    return this.session(this.db, user);
  }

  /**
   * Tukar refresh token dengan pasangan baru. Token lama yang sudah dicabut dipakai lagi = tanda dicuri → semua
   * refresh token user dicabut.
   */
  async refresh(refreshToken: string): Promise<TokenPair> {
    const now = this.clock.now();
    const expired = new AppError('UNAUTHORIZED', 'Sesi sudah berakhir, silakan login kembali');
    const result = await this.db.transaction().execute(async (tx) => {
      const row = await tx
        .selectFrom('refresh_tokens as t')
        .innerJoin('users as u', 'u.id', 't.user_id')
        .select(['t.id', 't.user_id', 't.expires_at', 't.revoked_at', 'u.is_admin'])
        .where('t.token_hash', '=', hashToken(refreshToken))
        .forUpdate('t')
        .executeTakeFirst();
      if (!row) throw expired;
      if (row.revoked_at) {
        await tx.updateTable('refresh_tokens').set({ revoked_at: now }).where('user_id', '=', row.user_id).where('revoked_at', 'is', null).execute();
        return null;
      }
      if (row.expires_at <= now) throw expired;
      await tx.updateTable('refresh_tokens').set({ revoked_at: now }).where('id', '=', row.id).execute();
      return this.tokens(tx, { id: row.user_id, isAdmin: row.is_admin });
    });
    // Dilempar di luar transaksi supaya pencabutan tetap tersimpan.
    if (!result) throw expired;
    return result;
  }

  async logout(userId: string, refreshToken: string, fcmToken: string | undefined): Promise<void> {
    const revoked = await this.db
      .updateTable('refresh_tokens')
      .set({ revoked_at: this.clock.now() })
      .where('token_hash', '=', hashToken(refreshToken))
      .where('user_id', '=', userId)
      .where('revoked_at', 'is', null)
      .executeTakeFirst();
    if (revoked.numUpdatedRows === 0n) throw new AppError('UNAUTHORIZED', 'Gagal logout, token tidak dikenali');
    if (fcmToken) await this.db.deleteFrom('device_tokens').where('fcm_token', '=', fcmToken).where('user_id', '=', userId).execute();
  }

  private async session(ex: Executor, user: UserRow) {
    const pair = await this.tokens(ex, { id: user.id, isAdmin: user.is_admin });
    return { ...pair, user: { user_id: user.id, nama: user.nama, foto_url: user.foto_url } };
  }

  private async tokens(ex: Executor, user: AuthUser): Promise<TokenPair> {
    const refresh = newRefreshToken();
    await ex
      .insertInto('refresh_tokens')
      .values({ user_id: user.id, token_hash: hashToken(refresh), expires_at: new Date(this.clock.now().getTime() + REFRESH_TTL_MS) })
      .execute();
    return { token: this.jwt.sign(user), refresh_token: refresh, expires_in: ACCESS_TTL_S };
  }
}
