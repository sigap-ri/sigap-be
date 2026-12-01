import type { SelectQueryBuilder } from 'kysely';

/** Jumlah baris dari query `selectFrom(...).where(...)` (boleh dengan alias): `await countRows(db.selectFrom('reports as r').where(...))`. */
export async function countRows<D, TB extends keyof D>(qb: SelectQueryBuilder<D, TB, object>): Promise<number> {
  const row = await qb.select((eb) => eb.fn.countAll<number>().as('n')).executeTakeFirstOrThrow();
  return (row as { n: number }).n;
}
