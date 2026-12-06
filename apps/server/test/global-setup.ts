// One migrated throwaway database per test run (SQLite temp file locally; CI DB containers).
import type { DatabaseProvider } from '@itdesk/shared';
import { setupTestDatabase, type TestDatabase } from '@itdesk/db/testing';
import type { TestProject } from 'vitest/node';

declare module 'vitest' {
  export interface ProvidedContext {
    dbProvider: DatabaseProvider;
    dbUrl: string;
  }
}

let testDb: TestDatabase | undefined;

export function setup(project: TestProject): void {
  testDb = setupTestDatabase();
  project.provide('dbProvider', testDb.provider);
  project.provide('dbUrl', testDb.url);
}

export function teardown(): void {
  testDb?.cleanup();
}
