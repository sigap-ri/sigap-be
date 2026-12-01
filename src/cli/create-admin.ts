import { openDatabase } from '../db/database';
import { hashPassword, PASSWORD_MIN_LENGTH } from '../security/passwords';

/**
 * `npm run admin:create` — buat/perbarui SATU akun admin (`is_admin = true`, DATABASE.md » Seed) dari env
 * `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ADMIN_NAMA` (opsional). Password tidak pernah ditulis di kode atau log.
 */
async function main(): Promise<void> {
  const { DATABASE_URL: url, ADMIN_EMAIL: email, ADMIN_PASSWORD: password, ADMIN_NAMA: nama = 'Admin Sigap RI' } = process.env;
  if (!url || !email || !password) throw new Error('Isi DATABASE_URL, ADMIN_EMAIL, ADMIN_PASSWORD di .env lalu jalankan lagi.');
  if (password.length < PASSWORD_MIN_LENGTH) throw new Error(`ADMIN_PASSWORD minimal ${PASSWORD_MIN_LENGTH} karakter.`);
  const handle = await openDatabase(url, 1);
  try {
    const passwordHash = await hashPassword(password);
    await handle.db
      .insertInto('users')
      .values({ nama, email: email.toLowerCase(), password_hash: passwordHash, is_admin: true, created_at: new Date() })
      .onConflict((oc) => oc.column('email').doUpdateSet({ password_hash: passwordHash, is_admin: true }))
      .execute();
    console.log(`Akun admin siap: ${email.toLowerCase()}`);
  } finally {
    await handle.close();
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
