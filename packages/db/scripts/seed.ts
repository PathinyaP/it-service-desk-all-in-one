// pnpm db:seed — add first-run defaults to DATABASE_URL (idempotent).
import { createDatabase } from '../src/client.ts';
import { seedDefaults } from '../src/seed.ts';
import { databaseTargetFromEnv } from './lib.ts';

const database = await createDatabase(databaseTargetFromEnv());
try {
  const result = await seedDefaults(database);
  console.log(`db:seed (${database.provider}) added:`, result);
} finally {
  await database.disconnect();
}
