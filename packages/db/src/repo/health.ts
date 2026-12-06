import type { Database } from '../client.ts';

/** Cheapest round trip that works on all three databases; used by GET /ready. */
export async function pingDatabase(database: Database): Promise<void> {
  await database.client.$queryRawUnsafe('SELECT 1');
}
