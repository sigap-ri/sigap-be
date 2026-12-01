import { type DynamicModule, type MiddlewareConsumer, Module, type NestModule } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { RequestContextMiddleware } from './common/request-context.middleware';
import { ENV } from './config/config.module';
import type { Env } from './config/env';
import { AiClient, createAiClient } from './modules/ai/ai-client';
import { AiController } from './modules/ai/ai.controller';
import { JobsScheduler } from './modules/ai/jobs.scheduler';
import { SiklusService } from './modules/ai/siklus.service';
import { AuthController } from './modules/auth/auth.controller';
import { AuthService } from './modules/auth/auth.service';
import { CommentsController } from './modules/comments/comments.controller';
import { HealthController } from './modules/health/health.controller';
import { KejadianController } from './modules/kejadian/kejadian.controller';
import { KejadianService } from './modules/kejadian/kejadian.service';
import { MeController } from './modules/me/me.controller';
import { NotificationsController } from './modules/notifications/notifications.controller';
import { NotifierService } from './modules/notifications/notifier.service';
import { createPushSender, PushSender } from './modules/push/push-sender';
import { ReportsController } from './modules/reports/reports.controller';
import { ReportsService } from './modules/reports/reports.service';
import { StorageModule } from './modules/storage/storage.module';
import { WilayahController } from './modules/wilayah/wilayah.controller';
import { WilayahService } from './modules/wilayah/wilayah.service';
import { AuthGuard, JwtService } from './security/auth';

/**
 * Semua endpoint API Docs Fase 1 dalam satu modul (aplikasinya kecil). Penjaga: pembatas request per IP → Bearer
 * token (semua rute kecuali `@Public`). Penjadwal siklus AI hanya dipasang bila [jobsEnabled] (uji memanggil
 * service langsung dengan jam tiruan).
 */
@Module({})
export class AppModule implements NestModule {
  static forRoot(jobsEnabled: boolean): DynamicModule {
    return {
      module: AppModule,
      imports: [
        // 120 request/menit per IP; rute auth lebih ketat (lihat @Throttle di AuthController).
        ThrottlerModule.forRootAsync({
          inject: [ENV],
          useFactory: (env: Env) => ({ throttlers: [{ name: 'default', ttl: 60_000, limit: 120 }], skipIf: () => !env.THROTTLE_ENABLED }),
        }),
        StorageModule,
        ...(jobsEnabled ? [ScheduleModule.forRoot()] : []),
      ],
      controllers: [HealthController, AuthController, MeController, WilayahController, ReportsController, CommentsController, KejadianController, AiController, NotificationsController],
      providers: [
        { provide: APP_GUARD, useClass: ThrottlerGuard },
        { provide: APP_GUARD, useClass: AuthGuard },
        JwtService,
        AuthService,
        WilayahService,
        ReportsService,
        KejadianService,
        NotifierService,
        SiklusService,
        { provide: PushSender, inject: [ENV], useFactory: (env: Env) => createPushSender(env) },
        { provide: AiClient, inject: [ENV], useFactory: (env: Env) => createAiClient(env) },
        ...(jobsEnabled ? [JobsScheduler] : []),
      ],
    };
  }

  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(RequestContextMiddleware).forRoutes('*');
  }
}
