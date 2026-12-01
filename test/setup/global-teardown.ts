import type { LocalPostgres } from '../../src/db/embedded-postgres';

export default async function globalTeardown(): Promise<void> {
  await (globalThis as { __SIGAP_PG__?: LocalPostgres }).__SIGAP_PG__?.stop();
}
