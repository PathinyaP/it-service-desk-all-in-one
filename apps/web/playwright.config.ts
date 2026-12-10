import { defineConfig, devices } from '@playwright/test';
import { ADMIN_STATE, APP_URL } from './e2e/app-env.ts';

// Two sets of tests:
// - smoke: Vite dev server, API answers mocked;
// - app: the built web app on the real server with a fresh SQLite database (run `pnpm build` first).
// Browser: `pnpm --filter @itdesk/web exec playwright install chromium`, or an installed one with
// E2E_CHANNEL=msedge (or chrome).
const browser = { ...devices['Desktop Chrome'], channel: process.env.E2E_CHANNEL };

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI ? 'github' : 'list',
  use: { trace: 'on-first-retry' },
  projects: [
    {
      name: 'smoke',
      testMatch: 'smoke.spec.ts',
      use: { ...browser, baseURL: 'http://localhost:5173' },
    },
    { name: 'app-setup', testMatch: 'app.setup.ts', use: { baseURL: APP_URL } },
    {
      name: 'app',
      testMatch: 'app/*.spec.ts',
      dependencies: ['app-setup'],
      use: { ...browser, baseURL: APP_URL, storageState: ADMIN_STATE },
    },
  ],
  webServer: [
    {
      command: 'pnpm dev',
      url: 'http://localhost:5173',
      reuseExistingServer: !process.env.CI,
    },
    // Never reused: the setup creates the first admin.
    { command: 'node e2e/app-server.ts', url: `${APP_URL}/ready`, reuseExistingServer: false },
  ],
});
