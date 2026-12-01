import { Kysely, PostgresDialect, type Transaction } from 'kysely';
import { Logger } from '@nestjs/common';
import pg from 'pg';
import type { DB } from './types';

/** Basis data bertipe (tabel di skema `app`, tipe dari `src/db/types.ts` yang dibangkitkan dari migrasi). */
export type Database = Kysely<DB>;
/** Query di luar atau di dalam transaksi — repository menerima keduanya. */
export type Executor = Kysely<DB> | Transaction<DB>;

/** Token injeksi: `constructor(@Inject(DATABASE) private readonly db: Database)`. */
export const DATABASE = Symbol('DATABASE');

const logger = new Logger('Database');

type TypeId = Parameters<typeof pg.types.setTypeParser>[0];
/** OID `text[]` (tidak ada di daftar builtins pg). */
const TEXT_ARRAY_OID = 1009;

// COUNT(*) dan bigint dikembalikan pg sebagai string; semua hitungan di aplikasi ini jauh di bawah 2^53.
pg.types.setTypeParser(pg.types.builtins.INT8, (v) => Number.parseInt(v, 10));
// Kolom `date` (hari libur) tetap "YYYY-MM-DD" — tanpa diubah ke Date zona lokal yang bisa bergeser sehari.
pg.types.setTypeParser(pg.types.builtins.DATE, (v) => v);

/**
 * Array enum (mis. `app.category[]`) tidak dikenali pg dan datang sebagai teks "{flood,fire}". Parser array teks
 * bawaan didaftarkan untuk OID array setiap enum di skema `app`.
 */
async function registerEnumArrayParsers(pool: pg.Pool): Promise<void> {
  // OID dari pg_type tidak ada di enum TypeId milik @types/pg, jadi perlu dikonversi.
  // eslint-disable-next-line @typescript-eslint/no-unsafe-enum-assignment
  const parseTextArray = pg.types.getTypeParser(TEXT_ARRAY_OID as TypeId) as (value: string) => string[];
  const { rows } = await pool.query<{ typarray: number }>(
    `select t.typarray from pg_type t join pg_namespace n on n.oid = t.typnamespace where n.nspname = 'app' and t.typtype = 'e'`,
  );
  // eslint-disable-next-line @typescript-eslint/no-unsafe-enum-assignment -- OID enum dari pg_type (lihat atas)
  for (const r of rows) pg.types.setTypeParser(r.typarray, parseTextArray);
}

export interface DatabaseHandle {
  db: Database;
  pool: pg.Pool;
  close(): Promise<void>;
}

/** Membuka pool koneksi. Migrasi harus sudah dijalankan (enum array diambil dari skema). */
export async function openDatabase(url: string, poolMax = 10): Promise<DatabaseHandle> {
  const pool = new pg.Pool({ connectionString: url, max: poolMax, statement_timeout: 10_000, idleTimeoutMillis: 30_000 });
  // Koneksi idle yang diputus server (restart/failover Supabase) tidak boleh menjatuhkan proses; pool membuat koneksi baru.
  pool.on('error', (e) => {
    logger.warn(`Koneksi database idle terputus: ${e.message}`);
  });
  await registerEnumArrayParsers(pool);
  const base = new Kysely<DB>({ dialect: new PostgresDialect({ pool }) });
  return {
    db: base.withSchema('app'),
    pool,
    close: () => base.destroy(),
  };
}
