import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { DatabaseProvider } from '@itdesk/shared';
import type { PrismaClient as SqlitePrismaClient } from '../generated/sqlite/client.ts';
import { findWorkspaceRoot } from './paths.ts';
import { resolveDatabaseUrl, sqliteFilePath } from './url.ts';

/**
 * One client type for all providers. The three generated clients come from the same models, so
 * their model APIs match; the SQLite one is used as the shared static type. Provider-only options
 * (e.g. PostgreSQL `mode: 'insensitive'`) are added by helpers in this package, never by modules.
 */
export type DbClient = SqlitePrismaClient;

/** A transaction client (what `$transaction(async (tx) => …)` hands to the callback). */
export type DbTx = Omit<DbClient, '$connect' | '$disconnect' | '$on' | '$transaction' | '$extends'>;

export interface Database {
  readonly provider: DatabaseProvider;
  readonly client: DbClient;
  disconnect(): Promise<void>;
}

export interface CreateDatabaseOptions {
  provider: DatabaseProvider;
  url: string;
  /** Base for relative SQLite paths. Default: the workspace root. */
  baseDir?: string;
}

/**
 * Create the Prisma client for DATABASE_PROVIDER. Only the selected provider's generated client and
 * driver adapter are loaded (dynamic import), so e.g. SQLite installs never load `mssql`.
 */
export async function createDatabase(options: CreateDatabaseOptions): Promise<Database> {
  const { provider } = options;
  const url = resolveDatabaseUrl(provider, options.url, options.baseDir ?? findWorkspaceRoot());
  const client = await createClient(provider, url);
  if (provider === 'sqlite') await tuneSqlite(client);
  return {
    provider,
    client,
    disconnect: () => client.$disconnect(),
  };
}

async function createClient(provider: DatabaseProvider, url: string): Promise<DbClient> {
  switch (provider) {
    case 'sqlite': {
      mkdirSync(dirname(sqliteFilePath(url)), { recursive: true });
      const [{ PrismaClient }, { PrismaBetterSqlite3 }] = await Promise.all([
        import('../generated/sqlite/client.ts'),
        import('@prisma/adapter-better-sqlite3'),
      ]);
      return new PrismaClient({ adapter: new PrismaBetterSqlite3({ url }) });
    }
    case 'postgresql': {
      const [{ PrismaClient }, { PrismaPg }] = await Promise.all([
        import('../generated/postgresql/client.ts'),
        import('@prisma/adapter-pg'),
      ]);
      return new PrismaClient({ adapter: new PrismaPg(url) }) as unknown as DbClient;
    }
    case 'sqlserver': {
      const [{ PrismaClient }, { PrismaMssql }] = await Promise.all([
        import('../generated/sqlserver/client.ts'),
        import('@prisma/adapter-mssql'),
      ]);
      return new PrismaClient({ adapter: new PrismaMssql(url) }) as unknown as DbClient;
    }
  }
}

/**
 * WAL lets readers run while the job runner writes (ADR-003); busy_timeout waits instead of failing
 * with SQLITE_BUSY; foreign_keys enforces relations like the other databases do.
 */
async function tuneSqlite(client: DbClient): Promise<void> {
  await client.$queryRawUnsafe('PRAGMA journal_mode = WAL');
  await client.$queryRawUnsafe('PRAGMA busy_timeout = 5000');
  await client.$executeRawUnsafe('PRAGMA foreign_keys = ON');
}
