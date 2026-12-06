// Prepares the integration-test database once per run and hands its URL to the test files.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { databaseProviderSchema, type DatabaseProvider } from '@itdesk/shared';
import type { TestProject } from 'vitest/node';

declare module 'vitest' {
  export interface ProvidedContext {
    dbProvider: DatabaseProvider;
    dbUrl: string;
  }
}

let tempDir: string | undefined;

export function setup(project: TestProject): void {
  const provider = databaseProviderSchema.parse(process.env.DATABASE_PROVIDER ?? 'sqlite');
  let url: string;
  if (provider === 'sqlite') {
    // Always a fresh file: never touch a developer's real database.
    tempDir = mkdtempSync(join(tmpdir(), 'itdesk-dbtest-'));
    url = `file:${join(tempDir, 'test.db').replaceAll('\\', '/')}`;
  } else {
    // Tests write and delete rows. Only run against a throwaway server (CI service containers).
    if (process.env.ITDESK_DB_TESTS !== '1') {
      throw new Error(
        `Refusing to run DB tests on ${provider} without ITDESK_DB_TESTS=1 (use a throwaway database).`,
      );
    }
    url = process.env.DATABASE_URL ?? '';
    if (url === '') throw new Error('DATABASE_URL is required for DB tests');
  }

  const migrate = fileURLToPath(new URL('../scripts/migrate.ts', import.meta.url));
  const run = spawnSync(process.execPath, [migrate, 'deploy'], {
    env: { ...process.env, DATABASE_PROVIDER: provider, DATABASE_URL: url },
    stdio: 'inherit',
  });
  if (run.status !== 0) throw new Error('migrate deploy failed for the test database');

  project.provide('dbProvider', provider);
  project.provide('dbUrl', url);
}

export function teardown(): void {
  if (tempDir) rmSync(tempDir, { recursive: true, force: true });
}
