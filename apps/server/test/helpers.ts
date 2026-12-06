import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig, type AppConfig } from '../src/config/env.ts';

/** Test config: silent logs, temp storage, no SPA. DATABASE_* come from the CI matrix env. */
export function testConfig(overrides: Record<string, string> = {}): AppConfig {
  const dir = mkdtempSync(join(tmpdir(), 'itdesk-test-'));
  return loadConfig({
    ...process.env,
    NODE_ENV: 'test',
    APP_SECRET: 'test-secret-'.padEnd(48, 'x'),
    LOG_LEVEL: 'silent',
    FILE_STORAGE_PATH: join(dir, 'files'),
    WEB_DIST_PATH: join(dir, 'no-web'),
    ...overrides,
  });
}
