import { Logger } from '@nestjs/common';
import type { Env } from '../../config/env';

export type PushResult = 'sent' | 'invalid_token' | 'failed';
/** Payload data FCM: semua nilai WAJIB string (DATABASE.md » Notifikasi). */
export type PushData = Record<string, string>;

/**
 * Pengirim push lewat `PUSH_DRIVER`: `log` (lokal/uji, disimpan di memori) atau `fcm` (firebase-admin, produksi).
 * Pesan berupa data saja; aplikasi Android menampilkan sendiri.
 */
export abstract class PushSender {
  abstract send(token: string, data: PushData): Promise<PushResult>;
  abstract sendTopic(topic: string, data: PushData): Promise<PushResult>;
}

export class LogPushSender extends PushSender {
  private readonly logger = new Logger('Push');
  readonly sent: { to: string; data: PushData }[] = [];

  send(token: string, data: PushData): Promise<PushResult> {
    return this.record(`token …${token.slice(-6)}`, token, data);
  }

  sendTopic(topic: string, data: PushData): Promise<PushResult> {
    return this.record(`topic ${topic}`, `/topics/${topic}`, data);
  }

  private record(label: string, to: string, data: PushData): Promise<PushResult> {
    this.sent.push({ to, data });
    if (this.sent.length > 200) this.sent.shift();
    this.logger.log(`[DEV] push ${data.tipe ?? '-'} → ${label}`);
    return Promise.resolve('sent');
  }
}

/** Kode error FCM yang berarti token tidak berlaku lagi (aplikasi dihapus / token diganti). */
const INVALID_TOKEN_CODES = new Set(['messaging/registration-token-not-registered', 'messaging/invalid-registration-token', 'messaging/invalid-argument']);

class FcmPushSender extends PushSender {
  private readonly logger = new Logger('Push');
  private messaging: Promise<import('firebase-admin/messaging').Messaging> | null = null;

  constructor(private readonly env: Env) {
    super();
  }

  /** Firebase dimuat saat pertama dipakai (berat; tidak perlu saat uji). */
  private client() {
    this.messaging ??= (async () => {
      const { cert, getApps, initializeApp } = await import('firebase-admin/app');
      const { getMessaging } = await import('firebase-admin/messaging');
      const app = getApps()[0] ?? initializeApp({ credential: cert(this.env.FIREBASE_SERVICE_ACCOUNT_FILE ?? '') });
      return getMessaging(app);
    })();
    return this.messaging;
  }

  send(token: string, data: PushData): Promise<PushResult> {
    return this.deliver({ token, data });
  }

  sendTopic(topic: string, data: PushData): Promise<PushResult> {
    return this.deliver({ topic, data });
  }

  private async deliver(message: { token: string; data: PushData } | { topic: string; data: PushData }): Promise<PushResult> {
    try {
      const messaging = await this.client();
      await messaging.send({ ...message, android: { priority: 'high', ttl: 60 * 60 * 1000 } });
      return 'sent';
    } catch (e) {
      const code = (e as { code?: string }).code ?? '';
      if (INVALID_TOKEN_CODES.has(code)) return 'invalid_token';
      this.logger.warn(`FCM gagal (${code || 'tanpa kode'})`);
      return 'failed';
    }
  }
}

export function createPushSender(env: Env): PushSender {
  return env.PUSH_DRIVER === 'fcm' ? new FcmPushSender(env) : new LogPushSender();
}
