import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { z } from 'zod';
import { ZodPipe } from '../../common/validation';
import { type AuthUser, CurrentUser, Public } from '../../security/auth';
import { PASSWORD_MIN_LENGTH } from '../../security/passwords';
import { AuthService } from './auth.service';

const zEmail = z.email('Format email tidak valid').max(255).transform((e) => e.toLowerCase());
const SignUp = z
  .strictObject({
    nama: z.string().trim().min(3, 'Nama minimal 3 karakter').max(100, 'Nama maksimal 100 karakter'),
    email: zEmail,
    password: z.string().min(PASSWORD_MIN_LENGTH, `Password minimal ${PASSWORD_MIN_LENGTH} karakter`).max(128),
    confirm_password: z.string(),
  })
  .refine((b) => b.password === b.confirm_password, { error: 'Konfirmasi password tidak sama', path: ['confirm_password'] });
const SignIn = z.strictObject({ email: zEmail, password: z.string().min(1).max(128) });
const Refresh = z.strictObject({ refresh_token: z.string().min(1).max(200) });
const Logout = z.strictObject({ refresh_token: z.string().min(1).max(200), fcm_token: z.string().max(4096).optional() });

/** Authentication (API docs). Dibatasi lebih ketat per IP terhadap tebak password. */
@Controller('api/auth')
@Throttle({ default: { limit: 20, ttl: 60_000 } })
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post('signup')
  @Public()
  async signUp(@Body(new ZodPipe(SignUp)) b: z.infer<typeof SignUp>) {
    return { msg: 'Akun berhasil dibuat', data: await this.auth.signUp(b.nama, b.email, b.password) };
  }

  @Post('signin')
  @Public()
  @HttpCode(200)
  async signIn(@Body(new ZodPipe(SignIn)) b: z.infer<typeof SignIn>) {
    return { msg: 'Login berhasil', data: await this.auth.signIn(b.email, b.password) };
  }

  @Post('refresh')
  @Public()
  @HttpCode(200)
  async refresh(@Body(new ZodPipe(Refresh)) b: z.infer<typeof Refresh>) {
    return { msg: 'Token berhasil diperbarui', data: await this.auth.refresh(b.refresh_token) };
  }

  @Post('logout')
  @HttpCode(200)
  async logout(@CurrentUser() user: AuthUser, @Body(new ZodPipe(Logout)) b: z.infer<typeof Logout>) {
    await this.auth.logout(user.id, b.refresh_token, b.fcm_token);
    return { msg: 'Logout berhasil' };
  }
}
