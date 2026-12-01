import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { sql } from 'kysely';
import { DATABASE, type Database } from '../../db/database';
import { KejadianService } from '../kejadian/kejadian.service';
import { SiklusService } from './siklus.service';

/**
 * Jadwal: siklus AI (cek tiap 5 menit, jalan per kota bila jatuh tempo) dan job status kedaluwarsa (15 menit).
 * Berurutan dalam satu instance; antar-instance dikunci advisory lock Postgres. Aktif bila `JOBS_ENABLED=true`.
 */
@Injectable()
export class JobsScheduler {
  private readonly logger = new Logger('Jobs');
  private queue: Promise<void> = Promise.resolve();

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly siklus: SiklusService,
    private readonly kejadian: KejadianService,
  ) {}

  @Cron('*/5 * * * *', { name: 'siklus-ai' })
  siklusAi() {
    return this.run('siklus-ai', () => this.siklus.jalankanYangJatuhTempo());
  }

  @Cron('*/15 * * * *', { name: 'status-kejadian' })
  statusKejadian() {
    return this.run('status-kejadian', () => this.kejadian.expireDue());
  }

  private run(name: string, fn: () => Promise<unknown>): Promise<void> {
    this.queue = this.queue.then(() => this.runLocked(name, fn));
    return this.queue;
  }

  private async runLocked(name: string, fn: () => Promise<unknown>): Promise<void> {
    try {
      await this.db.connection().execute(async (conn) => {
        const lock = await sql<{ ok: boolean }>`select pg_try_advisory_lock(hashtext(${`sigap:job:${name}`})) as ok`.execute(conn);
        if (!lock.rows[0]?.ok) return;
        try {
          this.logger.debug(`${name}: ${JSON.stringify(await fn())}`);
        } finally {
          await sql`select pg_advisory_unlock(hashtext(${`sigap:job:${name}`}))`.execute(conn);
        }
      });
    } catch (e) {
      this.logger.error(`Pekerjaan ${name} gagal: ${(e as Error).message}`);
    }
  }
}
