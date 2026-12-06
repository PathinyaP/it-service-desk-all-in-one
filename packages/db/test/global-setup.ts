// Prepares the integration-test database once per run and hands its URL to the test files.
import type { DatabaseProvider } from '@itdesk/shared';
import type { TestProject } from 'vitest/node';
import { setupTestDatabase, type TestDatabase } from '../src/testing.ts';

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
