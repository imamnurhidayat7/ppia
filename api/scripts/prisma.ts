/**
 * Run the Prisma CLI against whichever database `DATA_SOURCE` selects.
 *
 * The Prisma CLI reads `env("DATABASE_URL")` straight from the environment and
 * cannot call application code, so `prisma migrate deploy` would otherwise
 * ignore the DATA_SOURCE switch and use whatever raw `DATABASE_URL` happened to
 * be in `.env`. Importing the resolver first fixes that: it writes the resolved
 * pair into `process.env`, which the spawned CLI inherits.
 *
 * With `DATA_SOURCE=mysql` it also points the CLI at the MySQL schema
 * (prisma/mysql/schema.prisma, with its own migrations folder), regenerating
 * that schema from prisma/schema.prisma first so the two cannot drift.
 *
 * Usage (see the db:* scripts in package.json):
 *   tsx scripts/prisma.ts migrate deploy
 *   tsx scripts/prisma.ts --ensure-client   regenerate the client only when it
 *                                           was built for the other provider
 */
import { spawnSync } from 'child_process';
import { readFileSync, writeFileSync } from 'fs';
import path from 'path';
import { DATABASE_PROVIDER, DATA_SOURCE, describeDatabase } from '../src/lib/data-source';
import { generatedClientProvider } from '../src/lib/prisma-client-provider';
import { MYSQL_SCHEMA, POSTGRES_SCHEMA, toMysqlSchema } from './generate-mysql-schema';

const ROOT = path.resolve(__dirname, '..');

function run(args: string[]): number {
  const result = spawnSync('npx', ['prisma', ...args], {
    stdio: 'inherit',
    env: process.env,
    cwd: ROOT,
  });
  if (result.error) {
    console.error(`Could not run the Prisma CLI: ${result.error.message}`);
    return 1;
  }
  return result.status ?? 1;
}

function schemaArgs(): string[] {
  if (DATABASE_PROVIDER !== 'mysql') return [];

  const generated = toMysqlSchema(readFileSync(POSTGRES_SCHEMA, 'utf8'));
  let current = '';
  try {
    current = readFileSync(MYSQL_SCHEMA, 'utf8');
  } catch {
    // Missing: written below.
  }
  if (generated !== current) {
    writeFileSync(MYSQL_SCHEMA, generated);
    console.log('Updated prisma/mysql/schema.prisma from prisma/schema.prisma.');
  }
  return ['--schema', path.relative(ROOT, MYSQL_SCHEMA)];
}

const args = process.argv.slice(2);

if (args.length === 0) {
  console.error('Usage: tsx scripts/prisma.ts <prisma args…>, e.g. migrate deploy');
  process.exit(1);
}

if (args[0] === '--ensure-client') {
  const installed = generatedClientProvider();
  if (installed === DATABASE_PROVIDER) process.exit(0);
  console.log(
    `Prisma Client was generated for ${installed ?? 'an unknown provider'}, ` +
      `but DATA_SOURCE=${DATA_SOURCE} needs ${DATABASE_PROVIDER}. Regenerating…`
  );
  process.exit(run(['generate', ...schemaArgs()]));
}

console.log(`Prisma → DATA_SOURCE=${DATA_SOURCE} (${describeDatabase()})`);
process.exit(run([...args, ...schemaArgs()]));
