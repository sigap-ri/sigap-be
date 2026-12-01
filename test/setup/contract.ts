import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Ajv2020 } from 'ajv/dist/2020';
import addFormats from 'ajv-formats';
import type { Response } from 'supertest';
import { parse } from 'yaml';

/**
 * Kontrak = uji: setiap respons di uji e2e dicocokkan dengan `openapi.yaml` (status terdaftar + bentuk body).
 * Bila server dan kontrak berbeda, uji gagal — dokumentasi API tidak bisa tertinggal dari kode.
 */
interface OpenApiDoc {
  paths: Record<string, Record<string, { responses: Record<string, { $ref?: string; content?: Record<string, { schema: unknown }> }> }>>;
  components: { responses: Record<string, { content?: Record<string, { schema: unknown }> }> };
}

const OPENAPI = parse(readFileSync(path.resolve(__dirname, '..', '..', 'openapi.yaml'), 'utf8')) as OpenApiDoc;

const ajv = new Ajv2020({ strict: false, allErrors: true });
addFormats(ajv);
ajv.addFormat('binary', true);
ajv.addSchema(OPENAPI, 'openapi');

const escape = (s: string) => s.replaceAll('~', '~0').replaceAll('/', '~1');

/** Periksa respons [res] untuk operasi `[method] [template]` (mis. 'get', '/v1/incidents/{id}'). */
export function expectContract(res: Response, method: string, template: string): void {
  const op = OPENAPI.paths[template]?.[method.toLowerCase()];
  if (!op) throw new Error(`Operasi tidak ada di openapi.yaml: ${method.toUpperCase()} ${template}`);
  const status = String(res.status);
  let response = op.responses[status];
  if (!response) throw new Error(`Status ${status} tidak terdaftar untuk ${method.toUpperCase()} ${template} (body: ${JSON.stringify(res.body)})`);
  let pointer = `openapi#/paths/${escape(template)}/${method.toLowerCase()}/responses/${status}`;
  if (response.$ref) {
    const name = response.$ref.split('/').at(-1) ?? '';
    response = OPENAPI.components.responses[name] ?? {};
    pointer = `openapi#/components/responses/${name}`;
  }
  const json = response.content?.['application/json'];
  if (!json) {
    if (res.text && res.text.length > 0 && res.status !== 201) throw new Error(`Respons ${status} seharusnya tanpa isi, tapi ada: ${res.text.slice(0, 200)}`);
    return;
  }
  const validate = ajv.getSchema(`${pointer}/content/application~1json/schema`);
  if (!validate) throw new Error(`Skema tidak ditemukan: ${pointer}`);
  if (!validate(res.body)) {
    throw new Error(`Respons ${method.toUpperCase()} ${template} ${status} tidak sesuai kontrak:\n${ajv.errorsText(validate.errors, { separator: '\n' })}\nbody: ${JSON.stringify(res.body).slice(0, 800)}`);
  }
}
