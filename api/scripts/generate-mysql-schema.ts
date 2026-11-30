/**
 * Build `prisma/mysql/schema.prisma` from `prisma/schema.prisma`.
 *
 * Production runs on Supabase (PostgreSQL), while local development can run on
 * MySQL (`DATA_SOURCE=mysql`). Prisma fixes the provider per schema file, so the
 * MySQL side needs its own schema. Keeping two hand-edited copies in sync is
 * how they drift, so the Postgres schema stays the single source of truth and
 * this script derives the MySQL one from it:
 *
 *   - `provider = "postgresql"` becomes `provider = "mysql"`.
 *   - A plain `String` maps to VARCHAR(191) on MySQL, which is too short for
 *     titles, HTML content, URLs and so on (Postgres `text` has no limit). Every
 *     string that is not a key, unique, indexed or relation column becomes
 *     `@db.Text`. Strings with a `@default` become `@db.VarChar(1000)` instead,
 *     because MySQL does not allow a literal default on a TEXT column. A field
 *     that is already `@db.Text` with a default loses the default on MySQL, so
 *     code must always write it (CI typechecks against the MySQL client).
 *   - MySQL has no array columns, so `String[]` becomes `Json @default("[]")`.
 *     Reads still return arrays, and writes already pass arrays.
 *
 * Usage:
 *   npm run db:mysql:schema           regenerate the file
 *   npm run db:mysql:schema -- --check  exit 1 when the file is out of date
 *
 * Run it after every change to prisma/schema.prisma, then create a MySQL
 * migration with `DATA_SOURCE=mysql npm run db:migrate`.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import path from 'path';

const ROOT = path.resolve(__dirname, '..');
export const POSTGRES_SCHEMA = path.join(ROOT, 'prisma', 'schema.prisma');
export const MYSQL_SCHEMA = path.join(ROOT, 'prisma', 'mysql', 'schema.prisma');

const HEADER = `// ---------------------------------------------------------------------------
// GENERATED FILE. DO NOT EDIT.
//
// Derived from prisma/schema.prisma by scripts/generate-mysql-schema.ts for
// local development on MySQL (DATA_SOURCE=mysql). Edit prisma/schema.prisma,
// then run \`npm run db:mysql:schema\`.
// ---------------------------------------------------------------------------

`;

/** Field names listed inside `[...]` of an attribute such as @@index([a, b]). */
function listNames(inner: string): string[] {
  return inner
    .split(',')
    .map((part) => part.trim().split(/[\s(]/)[0])
    .filter(Boolean);
}

/** Columns that MySQL must be able to index, so they stay VARCHAR(191). */
function keyedFields(body: string[]): Set<string> {
  const keyed = new Set<string>();
  for (const line of body) {
    const block = line.match(/^\s*@@(?:id|unique|index)\(\s*(?:fields:\s*)?\[([^\]]*)\]/);
    if (block) listNames(block[1]).forEach((name) => keyed.add(name));

    const relation = line.match(/@relation\([^)]*fields:\s*\[([^\]]*)\]/);
    if (relation) listNames(relation[1]).forEach((name) => keyed.add(name));

    const field = line.match(/^\s*(\w+)\s+\S+.*@(id|unique)\b/);
    if (field) keyed.add(field[1]);
  }
  return keyed;
}

/** Insert an attribute before any trailing `// comment` on the line. */
function addAttribute(line: string, attribute: string): string {
  const commentAt = line.indexOf('//');
  const code = commentAt === -1 ? line : line.slice(0, commentAt);
  const comment = commentAt === -1 ? '' : line.slice(commentAt);
  return `${code.trimEnd()} ${attribute}${comment ? ` ${comment}` : ''}`;
}

function convertField(line: string, keyed: Set<string>): string {
  const match = line.match(/^(\s*)(\w+)(\s+)(String(?:\[\]|\?)?)(\s*)(.*)$/);
  if (!match) return line;
  const [, indent, name, gap, type, space, rest] = match;

  if (type === 'String[]') {
    // Keep the column alignment: `Json` is four characters shorter.
    const attrs = rest.replace(/@default\(\s*\[\s*\]\s*\)\s*/, '').trim();
    return `${indent}${name}${gap}Json${space}    ${['@default("[]")', attrs].filter(Boolean).join(' ')}`;
  }

  if (/@db\.Text\b/.test(rest) && /@default\("/.test(rest)) {
    // MySQL rejects a literal default on TEXT. An expression default would
    // work, but Prisma cannot read it back and re-adds it in every migration,
    // so the column has no default on MySQL and writers must set it.
    return line.replace(/\s*@default\("(?:[^"\\]|\\.)*"\)/, '');
  }

  if (/@db\./.test(rest) || keyed.has(name)) return line;
  return addAttribute(line, /@default\(/.test(rest) ? '@db.VarChar(1000)' : '@db.Text');
}

export function toMysqlSchema(source: string): string {
  const lines = source.split('\n');
  const out: string[] = [];

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];

    if (/^datasource\s+\w+\s*\{/.test(line)) {
      // Rewrite the datasource block: same env vars, MySQL provider, and none
      // of the Postgres pooler commentary.
      while (i < lines.length && !/^\}/.test(lines[i])) i += 1;
      out.push(
        'datasource db {',
        '  provider  = "mysql"',
        '  url       = env("DATABASE_URL")',
        '  directUrl = env("DIRECT_URL")',
        '}'
      );
      i += 1;
      continue;
    }

    if (/^model\s+\w+\s*\{/.test(line)) {
      const body: string[] = [];
      let j = i + 1;
      while (j < lines.length && !/^\}/.test(lines[j])) {
        body.push(lines[j]);
        j += 1;
      }
      const keyed = keyedFields(body);
      out.push(line, ...body.map((field) => convertField(field, keyed)), lines[j] ?? '}');
      i = j + 1;
      continue;
    }

    out.push(line);
    i += 1;
  }

  return HEADER + out.join('\n');
}

function main(): void {
  const generated = toMysqlSchema(readFileSync(POSTGRES_SCHEMA, 'utf8'));
  const current = existsSync(MYSQL_SCHEMA) ? readFileSync(MYSQL_SCHEMA, 'utf8') : '';

  if (process.argv.includes('--check')) {
    if (generated !== current) {
      console.error(
        'prisma/mysql/schema.prisma is out of date with prisma/schema.prisma. Run `npm run db:mysql:schema`.'
      );
      process.exit(1);
    }
    console.log('prisma/mysql/schema.prisma is up to date.');
    return;
  }

  mkdirSync(path.dirname(MYSQL_SCHEMA), { recursive: true });
  writeFileSync(MYSQL_SCHEMA, generated);
  console.log(`Wrote ${path.relative(ROOT, MYSQL_SCHEMA)}`);
}

if (require.main === module) main();
