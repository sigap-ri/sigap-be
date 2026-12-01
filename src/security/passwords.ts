import * as argon2 from '@node-rs/argon2';

/**
 * Kata sandi user: argon2id (lebih kuat dari bcrypt yang disebut DATABASE.md; muat di varchar(255)) (bawaan pustaka) dengan parameter minimum OWASP Password Storage Cheat Sheet
 * (19 MiB, 2 iterasi, 1 jalur).
 */
const OPTIONS = { memoryCost: 19_456, timeCost: 2, parallelism: 1 };

export function hashPassword(password: string): Promise<string> {
  return argon2.hash(password, OPTIONS);
}

/** Kata sandi cocok dengan hash argon2id? Hash rusak/asing dianggap tidak cocok. */
export async function passwordMatches(hashed: string, password: string): Promise<boolean> {
  try {
    return await argon2.verify(hashed, password);
  } catch {
    return false;
  }
}

/** Kata sandi minimal 8 karakter (contoh API docs "Rahasia123!" = 11 karakter). */
export const PASSWORD_MIN_LENGTH = 8;
