// Test-only helper (export "@itdesk/db/testing"): prepares a migrated throwaway database for a
// Vitest globalSetup. Not used by the app at runtime.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { databaseProviderSchema, type DatabaseProvider } from '@itdesk/shared';

export interface TestDatabase {
  provider: DatabaseProvider;
  url: string;
  cleanup(): void;
}

/**
 * SQLite: always a fresh temp file (never a developer's real database). SQL Server/PostgreSQL:
 * `DATABASE_URL`, only when `ITDESK_DB_TESTS=1` marks it as throwaway (CI service containers).
 * Applies every migration of the provider.
 */
export function setupTestDatabase(env: NodeJS.ProcessEnv = process.env): TestDatabase {
  const provider = databaseProviderSchema.parse(env.DATABASE_PROVIDER ?? 'sqlite');
  let url: string;
  let tempDir: string | undefined;
  if (provider === 'sqlite') {
    tempDir = mkdtempSync(join(tmpdir(), 'itdesk-dbtest-'));
    url = `file:${join(tempDir, 'test.db').replaceAll('\\', '/')}`;
  } else {
    if (env.ITDESK_DB_TESTS !== '1') {
      throw new Error(
        `Refusing to run DB tests on ${provider} without ITDESK_DB_TESTS=1 (use a throwaway database).`,
      );
    }
    url = env.DATABASE_URL ?? '';
    if (url === '') throw new Error('DATABASE_URL is required for DB tests');
  }

  const migrate = fileURLToPath(new URL('../scripts/migrate.ts', import.meta.url));
  const run = spawnSync(process.execPath, [migrate, 'deploy'], {
    env: { ...env, DATABASE_PROVIDER: provider, DATABASE_URL: url },
    stdio: 'inherit',
  });
  if (run.status !== 0) throw new Error('migrate deploy failed for the test database');

  return {
    provider,
    url,
    cleanup: () => {
      if (tempDir) rmSync(tempDir, { recursive: true, force: true });
    },
  };
}
