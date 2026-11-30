// Resolves DATABASE_URL / DIRECT_URL from DATA_SOURCE before the client is
// constructed. Prisma reads them from the environment, so this import has to
// come first.
import { DATABASE_PROVIDER, DATA_SOURCE } from './data-source';
import { PrismaClient } from '@prisma/client';
import { generatedClientProvider } from './prisma-client-provider';

// Postgres and MySQL need different Prisma Client builds. Fail with a clear
// message rather than Prisma's own error when the build on disk is the wrong
// one (for example after `npm install` while DATA_SOURCE=mysql).
const clientProvider = generatedClientProvider();
if (clientProvider && clientProvider !== DATABASE_PROVIDER) {
  throw new Error(
    `Prisma Client was generated for ${clientProvider}, but DATA_SOURCE=${DATA_SOURCE} uses ` +
      `${DATABASE_PROVIDER}. Run \`npm run db:generate\` in api/ and restart.`
  );
}

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

export const prisma = globalForPrisma.prisma ?? new PrismaClient();

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = prisma;

export default prisma;
