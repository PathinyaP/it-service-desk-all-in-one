// Shared helpers for the db CLI scripts. Scripts run with Node's type stripping (ADR-001).
import { spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DATABASE_PROVIDERS, databaseProviderSchema, type DatabaseProvider } from '@itdesk/shared';
import { DB_PACKAGE_DIR, MODELS_DIR, findWorkspaceRoot } from '../src/paths.ts';
import type { SchemaFile } from '../src/schema-tools/parse.ts';
import { resolveDatabaseUrl, sqliteFilePath } from '../src/url.ts';

export const PROVIDERS: readonly DatabaseProvider[] = DATABASE_PROVIDERS;

export function readModelFiles(): SchemaFile[] {
  return readdirSync(MODELS_DIR)
    .filter((name) => name.endsWith('.prisma'))
    .sort()
    .map((name) => ({ name, content: readFileSync(join(MODELS_DIR, name), 'utf8') }));
}

const PRISMA_ENTRY = join(DB_PACKAGE_DIR, 'node_modules', 'prisma', 'build', 'index.js');

/** Run the pinned Prisma CLI; returns the exit code. */
export function runPrisma(
  args: readonly string[],
  options: { env?: NodeJS.ProcessEnv; capture?: boolean } = {},
): { status: number; stdout: string } {
  const result = spawnSync(process.execPath, [PRISMA_ENTRY, ...args], {
    cwd: DB_PACKAGE_DIR,
    // No update checks or telemetry: installs may be offline and must not call home.
    env: {
      ...process.env,
      PRISMA_HIDE_UPDATE_MESSAGE: '1',
      CHECKPOINT_DISABLE: '1',
      ...options.env,
    },
    stdio: options.capture ? ['ignore', 'pipe', 'inherit'] : 'inherit',
    encoding: 'utf8',
  });
  if (result.error) throw result.error;
  return { status: result.status ?? 1, stdout: result.stdout };
}

export interface DatabaseTarget {
  provider: DatabaseProvider;
  url: string;
}

/** DATABASE_PROVIDER / DATABASE_URL from the environment, SQLite paths made absolute. */
export function databaseTargetFromEnv(env: NodeJS.ProcessEnv = process.env): DatabaseTarget {
  const provider = databaseProviderSchema.parse(env.DATABASE_PROVIDER ?? 'sqlite');
  const rawUrl = env.DATABASE_URL ?? 'file:./data/itdesk.db';
  const url = resolveDatabaseUrl(provider, rawUrl, findWorkspaceRoot());
  if (provider === 'sqlite') mkdirSync(dirname(sqliteFilePath(url)), { recursive: true });
  return { provider, url };
}

export function fail(message: string): never {
  console.error(message);
  process.exit(1);
}
