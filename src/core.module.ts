import { Global, Module } from '@nestjs/common';
import { Clock } from './common/clock';
import { DATABASE, type Database } from './db/database';

/** Layanan dasar yang dipakai semua modul: database dan jam. */
@Global()
@Module({})
export class CoreModule {
  static forRoot(deps: { db: Database; clock: Clock }) {
    return {
      module: CoreModule,
      providers: [{ provide: DATABASE, useValue: deps.db }, { provide: Clock, useValue: deps.clock }],
      exports: [DATABASE, Clock],
    };
  }
}
