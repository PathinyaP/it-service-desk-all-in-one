import { expect, test, type Locator, type Page } from '@playwright/test';

// docs/05-ui-ux.md §6: the main paths with the keyboard only. No clicks, and no focus() calls:
// every control must be reachable with Tab.

async function tabTo(page: Page, target: Locator): Promise<void> {
  await expect(target).toBeVisible();
  for (let i = 0; i < 120; i += 1) {
    if (await target.evaluate((el) => el === document.activeElement)) return;
    await page.keyboard.press('Tab');
  }
  throw new Error('Not reachable with Tab');
}

async function press(page: Page, target: Locator, key: string): Promise<void> {
  await expect(target).toBeEnabled();
  await tabTo(page, target);
  await page.keyboard.press(key);
}

async function type(page: Page, target: Locator, text: string): Promise<void> {
  await tabTo(page, target);
  await page.keyboard.type(text);
}

test.describe('signed out', () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test('sign in', async ({ page }) => {
    await page.goto('/login');
    await type(page, page.getByLabel('Email'), 'admin@e2e.test');
    await type(page, page.getByLabel('Password'), 'a long e2e passphrase');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/login\/mfa/);
    await expect(page.getByLabel('Code')).toBeFocused();
  });
});

test('report a problem in the portal, with formatted text', async ({ page }) => {
  await page.goto('/portal/new');
  await type(page, page.getByLabel('What is the problem?'), 'Keyboard report');
  await press(page, page.getByRole('button', { name: 'Bold' }), 'Enter');
  await expect(page.getByRole('textbox', { name: 'Details' })).toBeFocused();
  await page.keyboard.type('Nothing prints.');
  await press(page, page.getByRole('button', { name: 'Send', exact: true }), 'Enter');
  await expect(page.getByRole('heading', { name: 'Keyboard report' })).toBeVisible();
  await expect(page.locator('strong', { hasText: 'Nothing prints.' })).toBeVisible();
});

test('agent: open, reply, assign and resolve a ticket', async ({ page }) => {
  await page.goto('/agent/tickets?view=all');
  await press(page, page.getByRole('button', { name: /Keyboard test ticket/ }), 'Enter');
  await expect(page.getByRole('heading', { name: 'Keyboard test ticket' })).toBeVisible();

  await type(page, page.getByRole('textbox', { name: 'Message' }), 'Looking into it.');
  await press(page, page.getByRole('button', { name: 'Send', exact: true }), 'Space');
  await expect(page.getByText('Looking into it.')).toBeVisible();

  const assignee = page.getByLabel('Assignee');
  await press(page, assignee, 'u'); // "Unassigned"
  await expect(assignee).toHaveValue('');
  await press(page, page.getByRole('button', { name: 'Take it' }), 'Enter');
  await expect(assignee.locator('option:checked')).toHaveText('Test Admin');

  const status = page.getByLabel('Status', { exact: true });
  await press(page, status, 'r'); // "Resolved"
  const dialog = page.getByRole('dialog');
  await type(page, dialog.getByLabel('Resolution code'), 'FIXED');
  await type(page, dialog.getByLabel('Resolution note'), 'Restarted it.');
  await press(page, dialog.getByRole('button', { name: 'Resolve' }), 'Enter');
  await expect(dialog).toHaveCount(0);
  await expect(status.locator('option:checked')).toHaveText(/^Resolved/);
});

test('admin: add a location, and focus returns to the button', async ({ page }) => {
  await page.goto('/admin/locations');
  const add = page.getByRole('button', { name: 'New location' });
  await press(page, add, 'Enter');
  const dialog = page.getByRole('dialog');
  await type(page, dialog.getByLabel('Name'), 'Warehouse');
  await press(page, dialog.getByRole('button', { name: 'Save' }), 'Enter');
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('cell', { name: 'Warehouse', exact: true })).toBeVisible();
  await expect(add).toBeFocused();
});

test('every focused control shows it', async ({ page }) => {
  await page.goto('/agent/tickets?view=all');
  await expect(page.getByRole('button', { name: /My laptop is slow/ })).toBeVisible();
  for (let i = 0; i < 40; i += 1) {
    await page.keyboard.press('Tab');
    const hidden = await page.evaluate(() => {
      const el = document.activeElement;
      if (!el || el === document.body) return null;
      const style = getComputedStyle(el);
      const ring = style.boxShadow !== 'none' || style.outlineStyle !== 'none';
      return ring ? null : el.outerHTML.slice(0, 200);
    });
    expect.soft(hidden).toBeNull();
  }
});
