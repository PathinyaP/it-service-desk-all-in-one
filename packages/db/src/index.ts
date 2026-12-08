// @itdesk/db — the only package that imports Prisma Client (ADR-002).
// Server modules access data through repositories (`modules/<x>/repo.ts` extends BaseRepository).
export type { DatabaseProvider } from '@itdesk/shared';
export {
  createDatabase,
  type CreateDatabaseOptions,
  type Database,
  type DbClient,
  type DbTx,
} from './client.ts';
export { newId, isUuidV7, uuidV7Time } from './ids.ts';
export { resolveDatabaseUrl, urlMatchesProvider } from './url.ts';
export {
  BaseRepository,
  containsInsensitive,
  escapeLikeWildcards,
  isRecordNotFound,
  isUniqueViolation,
  notDeleted,
  parseJsonText,
  searchWhere,
  toJsonText,
  withTransaction,
  type StringContainsFilter,
} from './repo/base.ts';
export { CounterRepository } from './repo/counter.ts';
export { pingDatabase } from './repo/health.ts';
export { seedDefaults, seedHolidays, type SeedResult } from './seed.ts';
