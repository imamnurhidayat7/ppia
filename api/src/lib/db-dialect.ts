/**
 * The few places where PostgreSQL and MySQL need different Prisma input.
 *
 * Production runs on PostgreSQL (Supabase). Local development can run on MySQL
 * (`DATA_SOURCE=mysql`). Everything else in the API is provider-neutral Prisma,
 * so only these helpers branch on the provider. Postgres keeps exactly the
 * queries it had before MySQL support was added.
 */
import { DATABASE_PROVIDER } from './data-source';

export const IS_MYSQL = DATABASE_PROVIDER === 'mysql';

/**
 * Case-insensitive substring filter for a string column.
 *
 * Postgres compares case-sensitively, so Prisma needs `mode: 'insensitive'`.
 * That option does not exist on the MySQL connector (Prisma rejects the query),
 * and is not needed there: the utf8mb4_unicode_ci collation Prisma creates
 * tables with already compares case-insensitively.
 */
export function containsInsensitive(value: string): { contains: string; mode?: 'insensitive' } {
  return IS_MYSQL ? { contains: value } : { contains: value, mode: 'insensitive' };
}

/** One row of a per-day count query, with the count as a plain number. */
export interface DailyCount {
  date: Date;
  count: number;
}

/**
 * Normalise per-day rows from `$queryRaw`. MySQL returns COUNT(*) as a BigInt,
 * which `res.json` cannot serialise.
 */
export function toDailyCounts(rows: { date: Date; count: number | bigint }[]): DailyCount[] {
  return rows.map((row) => ({ date: row.date, count: Number(row.count) }));
}
