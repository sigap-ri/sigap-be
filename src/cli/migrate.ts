import { runMigrations } from '../db/migrator';

/**
 * `npm run db:migrate` — jalankan migrasi SQL yang belum dijalankan terhadap `DATABASE_URL` (Supabase: pakai koneksi
 * langsung/"session", bukan pooler mode transaksi). Dijalankan sebelum rilis, bukan otomatis saat server mulai.
 */
async function main(): Promise<void> {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL kosong. Isi .env (lihat .env.example) lalu jalankan lagi.');
  const applied = await runMigrations(url);
  console.log(applied.length ? `Migrasi dijalankan: ${applied.join(', ')}` : 'Skema sudah terbaru.');
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
