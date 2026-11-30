/**
 * `prisma generate` for the database this install will talk to.
 *
 * Used by `postinstall` and `build`, which run on servers where devDependencies
 * such as tsx may be missing, so this is plain Node. It mirrors the provider
 * choice in src/lib/data-source.ts:
 *
 *   DATA_SOURCE=mysql, or DATA_SOURCE unset with a mysql:// DATABASE_URL
 *     → prisma/mysql/schema.prisma (MySQL client)
 *   anything else (local, supabase, unset)
 *     → prisma/schema.prisma (PostgreSQL client), exactly as before
 *
 * prisma/mysql/schema.prisma is committed and kept in sync with the Postgres
 * schema by a test, so it does not need regenerating here.
 */
const { spawnSync } = require('child_process');
const path = require('path');

try {
  require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });
} catch {
  // dotenv missing: rely on the real environment.
}

function read(name) {
  return (process.env[name] || '').split('#')[0].trim();
}

const configured = read('DATA_SOURCE').toLowerCase();
const isMysql =
  configured === 'mysql' || (!configured && read('DATABASE_URL').startsWith('mysql://'));

const args = ['prisma', 'generate'];
if (isMysql) args.push('--schema', path.join('prisma', 'mysql', 'schema.prisma'));

console.log(`prisma generate → ${isMysql ? 'mysql' : 'postgresql'} client`);
const result = spawnSync('npx', args, {
  stdio: 'inherit',
  cwd: path.join(__dirname, '..'),
  env: process.env,
});
process.exit(result.error ? 1 : (result.status ?? 1));
