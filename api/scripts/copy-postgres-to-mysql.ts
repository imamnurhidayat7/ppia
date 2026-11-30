/**
 * Copy every row from the Postgres database (Supabase) into an empty MySQL
 * database that already has the MySQL migrations applied.
 *
 * It only READS from Postgres: nothing there is changed. MySQL must be empty;
 * the script refuses to run otherwise, so it cannot merge into or overwrite
 * live data.
 *
 * Usage (from api/):
 *   SOURCE_DATABASE_URL='postgresql://…'  (Supabase: use the direct 5432 URL)
 *   TARGET_DATABASE_URL='mysql://…'
 *   npm run db:copy-to-mysql -- --check   # checks only, writes nothing
 *   npm run db:copy-to-mysql              # checks, then copies
 *
 * Steps:
 *   1. Check that both databases have the same tables and columns.
 *   2. Check for values MySQL would reject: unique text columns are compared
 *      case-insensitively there (utf8mb4_unicode_ci), so "A@x.com" and
 *      "a@x.com" collide on MySQL even though Postgres stores both.
 *   3. Copy table by table in batches with foreign key checks off, converting
 *      Postgres arrays and JSON to MySQL JSON text.
 *   4. Compare row counts.
 */
import 'dotenv/config';
import { Client, types } from 'pg';
import mysql from 'mysql2/promise';

const BATCH_SIZE = 500;

// Prisma stores DateTime as UTC in `timestamp without time zone`. node-postgres
// would read those as local time, shifting every date on a machine outside UTC.
types.setTypeParser(types.builtins.TIMESTAMP, (value) => new Date(`${value.replace(' ', 'T')}Z`));
const SKIP_TABLES = new Set(['_prisma_migrations']);

function required(name: string): string {
  const value = (process.env[name] || '').trim();
  if (!value) {
    console.error(`Set ${name}. See the header of scripts/copy-postgres-to-mysql.ts.`);
    process.exit(1);
  }
  return value;
}

interface PgColumn {
  name: string;
  dataType: string;
}

async function pgTables(pg: Client): Promise<Map<string, PgColumn[]>> {
  const { rows } = await pg.query<{ table_name: string; column_name: string; data_type: string }>(
    `SELECT table_name, column_name, data_type
       FROM information_schema.columns
      WHERE table_schema = 'public'
      ORDER BY table_name, ordinal_position`
  );
  const tables = new Map<string, PgColumn[]>();
  for (const row of rows) {
    if (SKIP_TABLES.has(row.table_name)) continue;
    const columns = tables.get(row.table_name) ?? [];
    columns.push({ name: row.column_name, dataType: row.data_type });
    tables.set(row.table_name, columns);
  }
  return tables;
}

async function mysqlTables(db: mysql.Connection): Promise<Map<string, string[]>> {
  const [rows] = await db.query<mysql.RowDataPacket[]>(
    `SELECT TABLE_NAME AS t, COLUMN_NAME AS c
       FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE()
      ORDER BY TABLE_NAME, ORDINAL_POSITION`
  );
  const tables = new Map<string, string[]>();
  for (const row of rows) {
    if (SKIP_TABLES.has(row.t)) continue;
    const columns = tables.get(row.t) ?? [];
    columns.push(row.c);
    tables.set(row.t, columns);
  }
  return tables;
}

const quotePg = (name: string) => `"${name.replace(/"/g, '""')}"`;
const quoteMy = (name: string) => `\`${name.replace(/`/g, '``')}\``;

/** Problems that would make the copy fail or lose data. Empty means OK. */
async function preflight(
  pg: Client,
  db: mysql.Connection,
  source: Map<string, PgColumn[]>,
  target: Map<string, string[]>
): Promise<string[]> {
  const problems: string[] = [];

  for (const [table, columns] of source) {
    const targetColumns = target.get(table);
    if (!targetColumns) {
      problems.push(`Table ${table} is missing in MySQL. Run \`npm run db:deploy\` with DATA_SOURCE=mysql first.`);
      continue;
    }
    for (const column of columns) {
      if (!targetColumns.includes(column.name)) {
        problems.push(`Column ${table}.${column.name} is missing in MySQL.`);
      }
    }
  }
  for (const table of target.keys()) {
    if (!source.has(table)) problems.push(`Table ${table} exists in MySQL but not in Postgres.`);
  }

  for (const table of target.keys()) {
    const [rows] = await db.query<mysql.RowDataPacket[]>(`SELECT COUNT(*) AS n FROM ${quoteMy(table)}`);
    if (Number(rows[0].n) > 0) {
      problems.push(`MySQL table ${table} already has ${rows[0].n} rows. The target must be empty.`);
    }
  }

  // Unique text columns: duplicates that differ only by letter case collide on MySQL.
  const { rows: uniques } = await pg.query<{ table_name: string; column_name: string }>(
    `SELECT t.relname AS table_name, a.attname AS column_name
       FROM pg_index i
       JOIN pg_class t ON t.oid = i.indrelid
       JOIN pg_namespace n ON n.oid = t.relnamespace
       JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = i.indkey[0]
      WHERE n.nspname = 'public' AND i.indisunique AND i.indnatts = 1
        AND a.atttypid IN ('text'::regtype, 'varchar'::regtype)`
  );
  for (const { table_name: table, column_name: column } of uniques) {
    if (SKIP_TABLES.has(table)) continue;
    const { rows } = await pg.query<{ value: string; n: string }>(
      `SELECT lower(${quotePg(column)}) AS value, COUNT(*) AS n
         FROM ${quotePg(table)}
        WHERE ${quotePg(column)} IS NOT NULL
        GROUP BY lower(${quotePg(column)})
       HAVING COUNT(*) > 1
        LIMIT 20`
    );
    for (const row of rows) {
      problems.push(
        `${table}.${column}: ${row.n} rows equal "${row.value}" when case is ignored. ` +
          'MySQL treats them as duplicates; merge or rename them in Postgres first.'
      );
    }
  }

  return problems;
}

/** Turn a Postgres value into something mysql2 writes correctly. */
function toMysqlValue(value: unknown, dataType: string): unknown {
  if (value === null || value === undefined) return null;
  if (dataType === 'ARRAY' || dataType === 'json' || dataType === 'jsonb') return JSON.stringify(value);
  return value;
}

async function copyTable(pg: Client, db: mysql.Connection, table: string, columns: PgColumn[]): Promise<number> {
  const columnList = columns.map((c) => quotePg(c.name)).join(', ');
  const insertColumns = columns.map((c) => quoteMy(c.name)).join(', ');
  // Order by every column for a stable LIMIT/OFFSET walk without assuming an `id`.
  const orderBy = columns.some((c) => c.name === 'id') ? quotePg('id') : columnList;

  let copied = 0;
  for (let offset = 0; ; offset += BATCH_SIZE) {
    const { rows } = await pg.query(
      `SELECT ${columnList} FROM ${quotePg(table)} ORDER BY ${orderBy} LIMIT ${BATCH_SIZE} OFFSET ${offset}`
    );
    if (rows.length === 0) break;
    const values = rows.map((row) => columns.map((c) => toMysqlValue(row[c.name], c.dataType)));
    await db.query(`INSERT INTO ${quoteMy(table)} (${insertColumns}) VALUES ?`, [values]);
    copied += rows.length;
    if (rows.length < BATCH_SIZE) break;
  }
  return copied;
}

async function main(): Promise<void> {
  const checkOnly = process.argv.includes('--check');
  const pg = new Client({ connectionString: required('SOURCE_DATABASE_URL') });
  const db = await mysql.createConnection({
    uri: required('TARGET_DATABASE_URL'),
    // Keep DateTime values exact: Prisma stores UTC in MySQL DATETIME(3).
    timezone: 'Z',
    dateStrings: false,
  });
  await pg.connect();

  try {
    const source = await pgTables(pg);
    const target = await mysqlTables(db);
    console.log(`Postgres: ${source.size} tables. MySQL: ${target.size} tables.`);

    const problems = await preflight(pg, db, source, target);
    if (problems.length > 0) {
      console.error(`\n✖ ${problems.length} problem(s) found, nothing was copied:\n`);
      for (const problem of problems) console.error(`  - ${problem}`);
      process.exit(1);
    }
    console.log('✓ Checks passed: same tables and columns, MySQL is empty, no case-only duplicates.');
    if (checkOnly) return;

    await db.query('SET FOREIGN_KEY_CHECKS = 0');
    await db.beginTransaction();
    try {
      for (const [table, columns] of source) {
        const count = await copyTable(pg, db, table, columns);
        console.log(`  ${table}: ${count} rows`);
      }
      await db.commit();
    } catch (error) {
      await db.rollback();
      throw error;
    } finally {
      await db.query('SET FOREIGN_KEY_CHECKS = 1');
    }

    let mismatches = 0;
    for (const table of source.keys()) {
      const { rows } = await pg.query<{ n: string }>(`SELECT COUNT(*) AS n FROM ${quotePg(table)}`);
      const [my] = await db.query<mysql.RowDataPacket[]>(`SELECT COUNT(*) AS n FROM ${quoteMy(table)}`);
      if (Number(rows[0].n) !== Number(my[0].n)) {
        mismatches += 1;
        console.error(`✖ ${table}: Postgres ${rows[0].n}, MySQL ${my[0].n}`);
      }
    }
    if (mismatches > 0) process.exit(1);
    console.log('\n✓ Copy finished. Row counts match in every table.');
  } finally {
    await pg.end();
    await db.end();
  }
}

main().catch((error) => {
  console.error('Copy failed:', error instanceof Error ? error.message : error);
  process.exit(1);
});
