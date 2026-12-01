import { Inject, Injectable, Logger } from '@nestjs/common';
import { Clock } from '../../common/clock';
import { DATABASE, type Database } from '../../db/database';
import type { TipeNotifikasi } from '../../db/types';
import { type PushData, PushSender } from '../push/push-sender';

export interface NotifInput {
  user_id: string;
  tipe: TipeNotifikasi;
  judul: string;
  report_id?: string | null;
  kejadian_id?: string | null;
}

/** Judul notifikasi maks 150 karakter (kolom `notifications.judul`). */
export function judulNotif(text: string): string {
  return text.length <= 150 ? text : `${text.slice(0, 149)}…`;
}

/**
 * Notifikasi in-app + push FCM ke semua HP user (DATABASE.md » Notifikasi). Push dikirim setelah baris tersimpan dan
 * tidak pernah menggagalkan pemanggil; token yang ditolak FCM dihapus.
 */
@Injectable()
export class NotifierService {
  private readonly logger = new Logger('Notifier');

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly clock: Clock,
    private readonly push: PushSender,
  ) {}

  async notify(items: NotifInput[], opts: { push?: boolean } = {}): Promise<void> {
    if (items.length === 0) return;
    const rows = await this.db
      .insertInto('notifications')
      .values(items.map((n) => ({ ...n, judul: judulNotif(n.judul), created_at: this.clock.now() })))
      .returning(['id', 'user_id', 'tipe', 'judul', 'report_id', 'kejadian_id'])
      .execute();
    if (opts.push === false) return;
    const tokens = await this.db.selectFrom('device_tokens').select(['user_id', 'fcm_token']).where('user_id', 'in', [...new Set(rows.map((r) => r.user_id))]).execute();
    for (const r of rows) {
      const data: PushData = { notif_id: r.id, tipe: r.tipe, judul: r.judul, report_id: r.report_id ?? '', kejadian_id: r.kejadian_id ?? '' };
      for (const t of tokens.filter((x) => x.user_id === r.user_id)) await this.send(t.fcm_token, data);
    }
  }

  /** Push ke topic `wilayah-{id}` (HP subscribe sendiri sesuai kota pantauan). */
  async notifyTopic(wilayahId: number, data: PushData): Promise<void> {
    if ((await this.push.sendTopic(`wilayah-${wilayahId}`, data)) !== 'sent') this.logger.warn(`Push topic wilayah-${wilayahId} gagal`);
  }

  private async send(token: string, data: PushData): Promise<void> {
    const result = await this.push.send(token, data);
    if (result === 'invalid_token') await this.db.deleteFrom('device_tokens').where('fcm_token', '=', token).execute();
  }
}
