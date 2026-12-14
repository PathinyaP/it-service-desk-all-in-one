import { readFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { ROWS_FILE } from '../app-env.ts';

// docs/05-ui-ux.md §6: no serious or critical axe finding (WCAG 2.2 A and AA), light and dark.

const SIGNED_OUT = ['/login', '/forgot-password', '/reset-password#token=x', '/no-such-page'];

// `:name` is a row made by app.setup.ts.
const PAGES = [
  '/profile',
  '/help',
  '/setup/organisation',
  '/portal',
  '/portal/new',
  '/portal/tickets',
  '/portal/tickets/:ownTicket',
  '/portal/catalog',
  '/portal/catalog/:item',
  '/portal/kb',
  '/portal/kb/:article',
  '/portal/assets',
  '/portal/approvals',
  '/portal/access-reviews',
  '/agent/tickets?view=all',
  '/agent/tickets?view=all&id=:ticket',
  '/agent/canned',
  '/agent/kb',
  '/agent/kb/new',
  '/agent/kb/:article',
  '/agent/assets',
  '/agent/assets/types',
  '/agent/assets/import',
  '/agent/assets/:asset',
  '/agent/systems',
  '/agent/systems/:system',
  '/agent/systems/:system/import',
  '/agent/system-accounts/:account',
  '/agent/access-reports',
  '/agent/access-reviews',
  '/agent/access-reviews/:review',
  '/agent/budget',
  '/agent/budget/:plan',
  '/agent/expenses',
  '/agent/recurring-costs',
  '/agent/budget-reports',
  '/agent/dashboard',
  '/agent/inbound-mail',
  '/admin',
  '/admin/users',
  '/admin/users/new',
  '/admin/users/import',
  '/admin/users/:user',
  '/admin/roles',
  '/admin/roles/:role',
  '/admin/departments',
  '/admin/locations',
  '/admin/teams',
  '/admin/teams/:team',
  '/admin/statuses',
  '/admin/categories',
  '/admin/ticket-settings',
  '/admin/catalog',
  '/admin/catalog/:item',
  '/admin/approval-chains',
  '/admin/business-hours',
  '/admin/sla-policies',
  '/admin/cost-categories',
  '/admin/vendors',
  '/admin/budget-settings',
  '/admin/notification-rules',
  '/admin/notification-templates',
  '/admin/notification-log',
  '/admin/mail-channels',
  '/admin/teams-webhooks',
  '/admin/automation-rules',
  '/admin/automation-log',
  '/admin/security',
  '/admin/languages',
];

async function expectNoViolations(page: Page, theme: string): Promise<void> {
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  const found = violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .flatMap((v) =>
      v.nodes.map((n) => `${v.id}: ${n.html.slice(0, 200)} | ${n.any[0]?.message ?? ''}`),
    );
  expect.soft(found, theme).toEqual([]);
}

async function bothThemes(page: Page): Promise<void> {
  // The live feed (SSE) keeps the network busy, so there is no "idle" to wait for.
  await expect(page.getByText('Loading…')).toHaveCount(0);
  await page.waitForTimeout(500);
  await expectNoViolations(page, 'light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('html')).toHaveClass(/dark/);
  await page.waitForTimeout(200); // colour transitions
  await expectNoViolations(page, 'dark');
}

async function open(page: Page, path: string): Promise<string> {
  const rows = JSON.parse(readFileSync(ROWS_FILE, 'utf8')) as Record<string, string>;
  const real = path.replace(/:(\w+)/g, (_, name: string) => rows[name] ?? name);
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  await page.goto(real);
  await expect(page.locator('h1').first()).toBeVisible();
  return real;
}

test.describe('signed out', () => {
  test.use({ storageState: { cookies: [], origins: [] } });
  for (const path of SIGNED_OUT) {
    test(path, async ({ page }) => {
      await open(page, path);
      await bothThemes(page);
    });
  }
});

for (const path of PAGES) {
  test(path, async ({ page }) => {
    const real = await open(page, path);
    await bothThemes(page);
    // Not redirected to another page (missing permission, wrong path).
    expect(new URL(page.url()).pathname).toBe(real.split('?')[0]);
  });
}

// Parts that only show after an action.
const OPENED: [name: string, path: string, act: (page: Page) => Promise<void>][] = [
  ['command palette', '/agent/dashboard', (page) => page.keyboard.press('Control+k')],
  [
    'notifications',
    '/agent/dashboard',
    (page) => page.getByRole('button', { name: /^Notifications/ }).click(),
  ],
  [
    'new ticket dialog',
    '/agent/tickets?view=all',
    (page) => page.getByRole('button', { name: 'New ticket' }).click(),
  ],
  ['bulk actions', '/agent/tickets?view=all', (page) => page.getByRole('checkbox').first().check()],
  [
    'ticket history',
    '/agent/tickets?view=all&id=:ticket',
    (page) => page.getByRole('tab', { name: 'History' }).click(),
  ],
  [
    'form dialog',
    '/admin/departments',
    (page) => page.getByRole('button', { name: 'New department' }).click(),
  ],
  [
    'form error',
    '/admin/security',
    async (page) => {
      await page.getByLabel('Addresses that may use administration').fill('10.0.0.0/8');
      await page.getByRole('button', { name: 'Save' }).click();
      await expect(page.getByRole('alert')).toBeVisible();
    },
  ],
];
for (const [name, path, act] of OPENED) {
  test(name, async ({ page }) => {
    await open(page, path);
    await act(page);
    await bothThemes(page);
  });
}

test('identity check: banner, then verified', async ({ page }) => {
  await open(page, '/agent/tickets?view=all&id=:identityTicket');
  const banner = page.getByRole('form', { name: 'Identity check required' });
  await expect(banner).toBeVisible();
  await bothThemes(page);
  const save = banner.getByRole('button', { name: 'Save' });
  await banner.getByLabel('How did you verify it?').selectOption('Callback');
  await expect(save).toBeDisabled();
  await banner.getByLabel('Identity verified').check();
  await save.click();
  await expect(page.getByText(/^Identity verified by Test Admin \(Callback\)/)).toBeVisible();
  await bothThemes(page);
});
