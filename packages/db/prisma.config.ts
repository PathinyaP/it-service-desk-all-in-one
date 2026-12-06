// Prisma CLI config. The provider comes from DATABASE_PROVIDER; each provider has its own generated
// schema and migrations folder (docs/02-architecture.md §5). Prisma 7 does not read .env itself:
// the db scripts run with `node --env-file-if-exists=../../.env`.
import { defineConfig } from 'prisma/config';
import { databaseTargetFromEnv } from './scripts/lib.ts';

const { provider, url } = databaseTargetFromEnv();

export default defineConfig({
  schema: `prisma/providers/${provider}/schema.prisma`,
  migrations: {
    path: `prisma/migrations/${provider}`,
  },
  datasource: { url },
});
