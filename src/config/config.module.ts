import { Global, Module } from '@nestjs/common';
import { type Env, loadEnv } from './env';

/** Token injeksi untuk konfigurasi tervalidasi: `constructor(@Inject(ENV) private readonly env: Env)`. */
export const ENV = Symbol('ENV');

@Global()
@Module({})
export class ConfigModule {
  /** [env] diberikan uji; tanpa itu dibaca dari process.env. */
  static forRoot(env?: Env) {
    return {
      module: ConfigModule,
      providers: [{ provide: ENV, useValue: env ?? loadEnv() }],
      exports: [ENV],
    };
  }
}
