import type { DatabaseProvider } from '@itdesk/shared';
import type { z } from 'zod';
import type { Database, DbClient, DbTx } from '../client.ts';
import { newId } from '../ids.ts';

/** Filter for rows that are not soft-deleted. Deletes are soft (`deletedAt`) and handled in services. */
export const notDeleted = { deletedAt: null } as const;

export interface StringContainsFilter {
  contains: string;
  mode?: 'insensitive';
}

/**
 * Case-insensitive "contains" on every provider. PostgreSQL needs `mode: 'insensitive'`; SQLite
 * LIKE and SQL Server's default (CI) collation are already case-insensitive. Thai and Japanese
 * have no letter case, so they match as typed.
 */
export function containsInsensitive(
  provider: DatabaseProvider,
  term: string,
): StringContainsFilter {
  const escaped = escapeLikeWildcards(provider, term);
  return provider === 'postgresql'
    ? { contains: escaped, mode: 'insensitive' }
    : { contains: escaped };
}

/**
 * Prisma sends `contains` to SQL as LIKE without escaping `%` and `_`. PostgreSQL's LIKE escapes
 * with `\`; SQL Server's with `[ ]`. SQLite's LIKE has no default escape character, so there a `%`
 * or `_` typed by the user still acts as a wildcard (results are a superset). Full-text search per
 * provider replaces this in V3 (docs/02-architecture.md §5).
 */
export function escapeLikeWildcards(provider: DatabaseProvider, term: string): string {
  switch (provider) {
    case 'postgresql':
      return term.replace(/[\\%_]/g, '\\$&');
    case 'sqlserver':
      return term.replace(/[[%_]/g, '[$&]');
    case 'sqlite':
      return term;
  }
}

/** `{ OR: [{ title: contains }, { number: contains }, …] }` for a search box. */
export function searchWhere<F extends string>(
  provider: DatabaseProvider,
  fields: readonly F[],
  term: string,
): { OR: Record<F, StringContainsFilter>[] } {
  const filter = containsInsensitive(provider, term.trim());
  return { OR: fields.map((field) => ({ [field]: filter }) as Record<F, StringContainsFilter>) };
}

/** JSON columns are long text (Json is not portable to SQL Server). */
export function toJsonText(value: unknown): string {
  return JSON.stringify(value);
}

/** Parse a JSON text column and validate it; a bad value is a bug, so it throws. */
export function parseJsonText<S extends z.ZodType>(text: string, schema: S): z.infer<S> {
  return schema.parse(JSON.parse(text));
}

/** Prisma error code helpers, so services do not need to know Prisma's codes. */
function prismaCode(error: unknown): string | undefined {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const { code } = error;
    return typeof code === 'string' ? code : undefined;
  }
  return undefined;
}

export function isUniqueViolation(error: unknown): boolean {
  return prismaCode(error) === 'P2002';
}

export function isRecordNotFound(error: unknown): boolean {
  return prismaCode(error) === 'P2025';
}

/**
 * Base for module repositories (`modules/<x>/repo.ts` extends this). It is the only path from a
 * module to Prisma Client.
 */
export abstract class BaseRepository {
  protected readonly database: Database;

  constructor(database: Database) {
    this.database = database;
  }

  protected get db(): DbClient {
    return this.database.client;
  }

  protected get provider(): DatabaseProvider {
    return this.database.provider;
  }

  protected newId(): string {
    return newId();
  }

  protected search<F extends string>(
    fields: readonly F[],
    term: string,
  ): { OR: Record<F, StringContainsFilter>[] } {
    return searchWhere(this.provider, fields, term);
  }

  /** Run `work` in one transaction; it rolls back if `work` throws. */
  protected transaction<T>(work: (tx: DbTx) => Promise<T>): Promise<T> {
    return withTransaction(this.database, work);
  }
}

export function withTransaction<T>(database: Database, work: (tx: DbTx) => Promise<T>): Promise<T> {
  return database.client.$transaction(work, { maxWait: 5000, timeout: 15000 });
}
