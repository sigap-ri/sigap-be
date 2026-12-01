import path from 'node:path';
import { ConsoleLogger, type INestApplication, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { AllExceptionsFilter } from './common/all-exceptions.filter';
import type { Clock } from './common/clock';
import { ConfigModule } from './config/config.module';
import type { Env } from './config/env';
import { CoreModule } from './core.module';
import type { Database } from './db/database';

export interface AppDeps {
  env: Env;
  db: Database;
  clock: Clock;
}

/**
 * Merakit aplikasi HTTP (dipakai `main.ts`, server lokal, dan uji e2e): helmet, batas body JSON 64 KB (multipart foto
 * dibatasi multer per rute), IP klien di belakang proxy, error seragam `{ msg, code }`.
 */
export async function createApp(deps: AppDeps, options: { logger?: false } = {}): Promise<INestApplication> {
  @Module({ imports: [ConfigModule.forRoot(deps.env), CoreModule.forRoot({ db: deps.db, clock: deps.clock }), AppModule.forRoot(deps.env.JOBS_ENABLED)] })
  class RootModule {}

  const app = await NestFactory.create<NestExpressApplication>(RootModule, {
    bodyParser: false,
    logger: options.logger ?? (deps.env.NODE_ENV === 'production' ? new ConsoleLogger({ json: true, logLevels: ['log', 'warn', 'error'] }) : ['log', 'warn', 'error', 'debug']),
  });
  app.set('trust proxy', deps.env.TRUST_PROXY);
  app.disable('x-powered-by');
  app.use(helmet());
  app.useBodyParser('json', { limit: '64kb' });
  // Driver fs (lokal/uji): foto dilayani backend di /media. Produksi (s3) memakai URL publik Supabase Storage.
  if (deps.env.STORAGE_DRIVER === 'fs') app.useStaticAssets(path.resolve(deps.env.STORAGE_DIR), { prefix: '/media', index: false, dotfiles: 'deny' });
  app.useGlobalFilters(new AllExceptionsFilter());
  return app;
}
