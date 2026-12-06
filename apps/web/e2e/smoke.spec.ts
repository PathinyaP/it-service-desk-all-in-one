import { expect, test, type Page } from '@playwright/test';

// Runs against the Vite dev server only: API answers are mocked with page.route().
// Full-stack E2E (server + databases) is added in M12.

const branding = {
  orgName: 'IT Desk',
  primaryColor: '#2563eb',
  accentColor: '#f59e0b',
  defaultLocale: 'en',
};

function sessionInfo(permissions: string[]) {
  return {
    status: 'ok',
    user: {
      id: 'u1',
      email: 'somchai@example.test',
      displayName: 'Somchai',
      locale: 'en',
      timeZone: 'Asia/Bangkok',
      roles: ['requester'],
    },
    mfaEnrolled: false,
    permissions,
    expiresAt: '2099-01-01T00:00:00.000Z',
    csrfToken: 'csrf-test',
  };
}

async function mockApi(page: Page, options: { signedIn: boolean }) {
  let signedIn = options.signedIn;
  await page.route('**/api/v1/branding', (route) => route.fulfill({ json: branding }));
  await page.route('**/api/v1/auth/session', (route) =>
    signedIn
      ? route.fulfill({ json: sessionInfo(['ticket.create', 'ticket.read.own']) })
      : route.fulfill({ status: 401, json: { code: 'unauthenticated', title: 'Sign in' } }),
  );
  await page.route('**/api/v1/auth/login', (route) => {
    signedIn = true;
    return route.fulfill({ json: sessionInfo(['ticket.create', 'ticket.read.own']) });
  });
}

test('signed-out visit goes to sign-in and back to the page after sign-in', async ({ page }) => {
  await mockApi(page, { signedIn: false });
  await page.goto('/portal');
  await expect(page).toHaveURL(/\/login\?redirect=%2Fportal$/);
  await page.getByLabel('Email').fill('somchai@example.test');
  await page.getByLabel('Password').fill('a long test passphrase');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/portal$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Portal');
});

test('an end user asking for the agent workspace lands on the portal', async ({ page }) => {
  await mockApi(page, { signedIn: true });
  await page.goto('/agent');
  await expect(page).toHaveURL(/\/portal$/);
  // One workspace only: no switcher, no command palette button.
  await expect(page.getByRole('navigation', { name: 'Workspaces' })).toHaveCount(0);
});

test('theme toggle switches to dark mode and remembers it', async ({ page }) => {
  await mockApi(page, { signedIn: false });
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/login');
  const html = page.locator('html');
  await expect(html).not.toHaveClass(/dark/);
  await page.getByRole('button', { name: /^Theme: System/ }).click(); // system → light
  await page.getByRole('button', { name: /^Theme: Light/ }).click(); // light → dark
  await expect(html).toHaveClass(/dark/);
  await page.reload();
  await expect(html).toHaveClass(/dark/);
});

test('unknown pages show a not-found message', async ({ page }) => {
  await mockApi(page, { signedIn: false });
  await page.goto('/no-such-page');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Page not found');
});
