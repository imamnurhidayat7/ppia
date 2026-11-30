/**
 * Which database provider the installed Prisma Client was generated for.
 *
 * Postgres and MySQL need different Prisma Client builds, and `npm install`
 * (postinstall) always generates the Postgres one, since that is what
 * production uses. After switching to `DATA_SOURCE=mysql`, or reinstalling,
 * the client on disk can be the wrong one, and Prisma's own error for that is
 * cryptic. This lets `npm run dev` regenerate it and lets startup fail with a
 * clear message instead.
 */
import { existsSync, readFileSync } from 'fs';
import path from 'path';

/** Provider of the generated client, or null when it cannot be determined. */
export function generatedClientProvider(): string | null {
  try {
    const clientDir = path.dirname(require.resolve('.prisma/client/package.json'));
    const schemaPath = path.join(clientDir, 'schema.prisma');
    if (!existsSync(schemaPath)) return null;
    const schema = readFileSync(schemaPath, 'utf8');
    const datasource = schema.match(/datasource\s+\w+\s*\{[^}]*provider\s*=\s*"([^"]+)"/);
    return datasource ? datasource[1] : null;
  } catch {
    return null;
  }
}
