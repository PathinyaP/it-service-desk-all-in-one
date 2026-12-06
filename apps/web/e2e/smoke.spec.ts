import { expect, test } from '@playwright/test';

test('root opens the portal inside the shell', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveURL(/\/portal$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Portal');
  await expect(page.getByRole('navigation', { name: 'Workspaces' })).toBeVisible();
});

test('theme toggle switches to dark mode and remembers it', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/portal');
  const html = page.locator('html');
  await expect(html).not.toHaveClass(/dark/);
  await page.getByRole('button', { name: /^Theme: System/ }).click(); // system → light
  await page.getByRole('button', { name: /^Theme: Light/ }).click(); // light → dark
  await expect(html).toHaveClass(/dark/);
  await page.reload();
  await expect(html).toHaveClass(/dark/);
});

test('unknown pages show a not-found message', async ({ page }) => {
  await page.goto('/no-such-page');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Page not found');
});
