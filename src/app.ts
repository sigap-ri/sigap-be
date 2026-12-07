import { readFileSync } from 'node:fs';
import path from 'node:path';
import { ConsoleLogger, type INestApplication, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { type OpenAPIObject, SwaggerModule } from '@nestjs/swagger';
import type { Request } from 'express';
import helmet from 'helmet';
import { parse as parseYaml } from 'yaml';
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
  if (deps.env.NODE_ENV !== 'production') setupApiDocs(app);
  return app;
}

/** Kontrak mesin di akar repo (dari `src/` saat uji maupun `dist/` saat jalan). */
const OPENAPI_FILE = path.resolve(__dirname, '..', 'openapi.yaml');

/**
 * Dokumentasi API (di luar API docs, hanya non-produksi): Swagger UI di /api/docs, JSON di /api/docs-json (bisa diimpor
 * Postman). Isinya `openapi.yaml` apa adanya — validasi memakai zod, jadi dokumen hasil pindai decorator akan kosong.
 * Server pertama = host yang sedang diakses, supaya "Try it out" dan Postman memanggil server ini, bukan produksi.
 */
function setupApiDocs(app: INestApplication): void {
  const doc = parseYaml(readFileSync(OPENAPI_FILE, 'utf8')) as OpenAPIObject;
  SwaggerModule.setup('api/docs', app, doc, {
    jsonDocumentUrl: 'api/docs-json',
    raw: ['json'],
    swaggerOptions: { persistAuthorization: true },
    patchDocumentOnRequest: (req, _res, d) => {
      const r = req as Request;
      return { ...d, servers: [{ url: `${r.protocol}://${r.get('host') ?? 'localhost'}` }, ...(d.servers ?? [])] };
    },
  });
}
