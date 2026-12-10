// The real server for the `app` project: fresh SQLite database, defaults seeded, built web app.
// Started by playwright.config.ts; needs `pnpm build` first.
import { spawn, spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP_PORT, APP_URL, DATA_DIR } from './app-env.ts';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const env = {
  ...process.env,
  NODE_ENV: 'development',
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${join(DATA_DIR, 'itdesk.db').replaceAll('\\', '/')}`,
  FILE_STORAGE_PATH: join(DATA_DIR, 'files'),
  APP_BASE_URL: APP_URL,
  APP_SECRET: 'e2e-only-secret-e2e-only-secret-e2e-only-secret',
  HOST: '127.0.0.1',
  PORT: String(APP_PORT),
  LOG_LEVEL: 'warn',
};

rmSync(DATA_DIR, { recursive: true, force: true });
for (const args of [['scripts/migrate.ts', 'deploy'], ['scripts/seed.ts']]) {
  const step = spawnSync(process.execPath, args, {
    cwd: join(repo, 'packages/db'),
    env,
    stdio: 'inherit',
  });
  if (step.status !== 0) process.exit(1);
}
spawn(process.execPath, ['src/main.ts'], {
  cwd: join(repo, 'apps/server'),
  env,
  stdio: 'inherit',
}).on('exit', (code) => process.exit(code ?? 1));
