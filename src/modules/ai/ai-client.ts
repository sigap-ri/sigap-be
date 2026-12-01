import type { Env } from '../../config/env';
import type { SiklusRequest } from './kontrak';

/**
 * Pemanggil layanan AI (repo sigap-ai). Hasil mentah divalidasi `siklusResponseSchema` oleh pemanggil.
 * `AI_DRIVER=off` → null (siklus AI tidak jalan, laporan tetap `kejadian_id` null).
 */
export abstract class AiClient {
  abstract siklus(req: SiklusRequest): Promise<unknown>;
}

/**
 * Ambil output dari stream SSE Gradio (`event: complete` + `data: [output]`). Event `error` atau stream tanpa
 * `complete` = gagal.
 */
export function parseGradioSse(text: string): unknown {
  let event = '';
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith('event:')) event = line.slice(6).trim();
    else if (line.startsWith('data:') && event === 'complete') {
      const data = JSON.parse(line.slice(5).trim()) as unknown;
      if (!Array.isArray(data) || data.length === 0) throw new Error('Respons Gradio kosong');
      return data[0];
    } else if (line.startsWith('data:') && event === 'error') {
      throw new Error(`Layanan AI error: ${line.slice(5, 300).trim()}`);
    }
  }
  throw new Error('Stream Gradio berakhir tanpa event complete');
}

/**
 * Endpoint API Gradio `siklus` di Hugging Face Space: POST `/gradio_api/call/siklus` → `event_id`, lalu GET stream
 * sampai `complete`. `AI_SERVICE_TOKEN` dikirim sebagai Bearer (token layanan atau token HF untuk Space privat).
 */
class GradioAiClient extends AiClient {
  constructor(private readonly env: Env) {
    super();
  }

  async siklus(req: SiklusRequest): Promise<unknown> {
    const base = (this.env.AI_SERVICE_URL ?? '').replace(/\/+$/, '');
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (this.env.AI_SERVICE_TOKEN) headers.Authorization = `Bearer ${this.env.AI_SERVICE_TOKEN}`;
    const signal = AbortSignal.timeout(this.env.AI_TIMEOUT_MS);
    const start = await fetch(`${base}/gradio_api/call/siklus`, { method: 'POST', headers, body: JSON.stringify({ data: [req] }), signal });
    if (!start.ok) throw new Error(`Layanan AI HTTP ${start.status}`);
    const { event_id: eventId } = (await start.json()) as { event_id?: string };
    if (!eventId) throw new Error('Layanan AI tidak mengembalikan event_id');
    const stream = await fetch(`${base}/gradio_api/call/siklus/${encodeURIComponent(eventId)}`, { headers, signal });
    if (!stream.ok) throw new Error(`Layanan AI HTTP ${stream.status}`);
    return parseGradioSse(await stream.text());
  }
}

export function createAiClient(env: Env): AiClient | null {
  return env.AI_DRIVER === 'gradio' ? new GradioAiClient(env) : null;
}
