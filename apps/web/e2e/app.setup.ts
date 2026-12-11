import { createHmac } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test as setup, type APIRequestContext } from '@playwright/test';
import { ADMIN_STATE, DATA_DIR, ROWS_FILE } from './app-env.ts';

// First admin through the real setup API, then one row of everything the pages show.

/** RFC 6238 code (SHA-1, 6 digits, 30 s) for a base32 secret. */
function totp(secret: string): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const bits = Array.from(secret, (c) => alphabet.indexOf(c).toString(2).padStart(5, '0')).join('');
  const key = Buffer.from((bits.match(/.{8}/g) ?? []).map((byte) => Number.parseInt(byte, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const mac = createHmac('sha1', key).update(counter).digest();
  const value = mac.readUInt32BE((mac.at(-1) ?? 0) & 15) & 0x7fffffff;
  return String(value % 1_000_000).padStart(6, '0');
}

async function call<T = { id: string }>(
  request: APIRequestContext,
  csrf: string,
  method: 'GET' | 'POST' | 'PUT',
  path: string,
  data?: object,
): Promise<T> {
  const res = await request.fetch(`/api/v1${path}`, {
    method,
    data,
    headers: csrf ? { 'x-csrf-token': csrf } : {},
  });
  expect(res.ok(), `${method} ${path}: ${await res.text()}`).toBe(true);
  return (res.status() === 204 ? undefined : await res.json()) as T;
}

setup('first admin and sample data', async ({ request }) => {
  const admin = await call<{ csrfToken: string; user: { id: string } }>(
    request,
    '',
    'POST',
    '/setup/admin',
    {
      setupCode: readFileSync(join(DATA_DIR, 'files', 'setup-code.txt'), 'utf8').trim(),
      displayName: 'Test Admin',
      email: 'admin@e2e.test',
      password: 'a long e2e passphrase',
    },
  );
  let csrf = admin.csrfToken;
  const post = <T = { id: string }>(path: string, data: object = {}) =>
    call<T>(request, csrf, 'POST', path, data);

  const { secret } = await post<{ secret: string }>('/auth/mfa/setup');
  await post('/auth/mfa/setup/confirm', { code: totp(secret) });
  csrf = (await call<{ csrfToken: string }>(request, '', 'GET', '/auth/session')).csrfToken;

  const adminId = admin.user.id;
  const today = new Date().toISOString().slice(0, 10);
  const department = await post('/departments', { name: 'Finance', costCentreCode: 'CC100' });
  await post('/locations', { name: 'Head office' });
  const team = await post('/teams', { name: 'Service desk' });
  await call(request, csrf, 'PUT', `/teams/${team.id}/members`, {
    members: [{ userId: adminId, isLead: true }],
  });
  const user = await post('/users', {
    email: 'somchai@e2e.test',
    displayName: 'Somchai',
    departmentId: department.id,
    managerId: adminId,
    isVip: true,
  });

  const ticket = await post('/tickets', {
    title: 'Printer on floor 2 is offline',
    descriptionHtml: '<p>It shows error 49.</p>',
    impact: 'MEDIUM',
    urgency: 'HIGH',
    requesterId: user.id,
    teamId: team.id,
    assigneeId: adminId,
  });
  await post(`/tickets/${ticket.id}/comments`, { bodyHtml: '<p>We are on our way.</p>' });
  await post(`/tickets/${ticket.id}/comments`, {
    bodyHtml: '<p>Ordered a fuser.</p>',
    visibility: 'INTERNAL',
  });
  // Identity check (FR-TKT-12): the rule on, and a ticket in a seeded category that asks for it.
  await call(request, csrf, 'PUT', '/settings/security.identityCheck.enabled', { value: true });
  const categories = await call<{ id: string; name: string }[]>(
    request,
    csrf,
    'GET',
    '/categories',
  );
  const identityTicket = await post('/tickets', {
    title: 'Reset my password',
    requesterId: user.id,
    categoryId: categories.find((c) => c.name === 'Password reset')?.id,
  });
  const ownTicket = await post('/tickets', { title: 'My laptop is slow' });
  // Worked on with the keyboard only (keyboard.spec.ts).
  await post('/tickets', { title: 'Keyboard test ticket', assigneeId: adminId });
  await post('/canned-responses', { title: 'Restart', bodyHtml: '<p>Please restart.</p>' });

  const article = await post('/kb-articles', {
    title: 'Connect to the office Wi-Fi',
    bodyHtml: '<h2>Steps</h2><p>Choose <a href="https://example.com">Office</a>.</p>',
    audience: 'PUBLIC',
  });
  await post(`/kb-articles/${article.id}/status`, { status: 'PUBLISHED' });

  const type = await post('/asset-types', {
    key: 'e2e_laptop',
    name: 'Test laptop',
    fields: [{ key: 'ram', label: 'RAM', kind: 'text' }],
  });
  const asset = await post('/assets', {
    assetTag: 'LT-001',
    name: 'Laptop 1',
    typeId: type.id,
    status: 'IN_USE',
    assignedToId: adminId,
    warrantyEnd: today,
  });

  const system = await post('/systems', {
    name: 'SAP',
    code: 'SAP',
    category: 'ERP',
    businessOwnerId: adminId,
  });
  const systemRole = await post(`/systems/${system.id}/roles`, {
    name: 'Accounting',
    isPrivileged: true,
  });
  const account = await post('/system-accounts', {
    systemId: system.id,
    accountName: 'somchai',
    userId: user.id,
  });
  await post('/access-grants', { accountId: account.id, roleId: systemRole.id });
  const review = await post('/access-reviews', { name: 'Yearly review', dueAt: today });
  await post(`/access-reviews/${review.id}/start`);

  const category = await post('/cost-categories', {
    name: 'Software',
    code: 'SW',
    spendType: 'OPEX',
  });
  const money = { categoryId: category.id, departmentId: department.id };
  await post('/vendors', { name: 'Vendor A' });
  const plan = await post('/budget-plans', {
    fiscalYear: new Date().getUTCFullYear(),
    name: 'Budget',
  });
  await post(`/budget-plans/${plan.id}/lines`, { ...money, annualAmount: '120000' });
  await post('/expenses', {
    ...money,
    expenseDate: today,
    description: 'Licence',
    amountNet: '1000',
    vendorName: 'Vendor A',
    status: 'RECORDED',
  });
  await post('/recurring-costs', {
    ...money,
    name: 'Microsoft 365',
    amount: '5000',
    frequency: 'MONTHLY',
    startDate: today,
    nextRenewalDate: today,
  });

  const chain = await post('/approval-chains', {
    name: 'Manager',
    steps: [{ approverType: 'USER', approverRef: adminId }],
  });
  const item = await post('/catalog-items', {
    name: 'Test monitor',
    description: 'A second screen',
    approvalChainId: chain.id,
    form: {
      fields: [
        { key: 'reason', type: 'textarea', label: 'Reason', help: 'Why do you need it?' },
        {
          key: 'size',
          type: 'select',
          label: 'Size',
          options: [
            { value: 'm', label: '24 inch' },
            { value: 'l', label: '27 inch' },
          ],
        },
        { key: 'arm', type: 'checkbox', label: 'With an arm' },
      ],
    },
  });
  await post(`/catalog/items/${item.id}/requests`, { answers: {} });
  await post('/automation-rules', {
    name: 'Tag urgent',
    trigger: 'ticket.created',
    conditions: {
      match: 'ALL',
      groups: [{ match: 'ALL', conditions: [{ field: 'priority', op: 'equals', value: 'P1' }] }],
    },
    actions: [{ type: 'addTag', tag: 'urgent' }],
  });

  const [role] = await call<{ id: string }[]>(request, csrf, 'GET', '/roles');
  writeFileSync(
    ROWS_FILE,
    JSON.stringify({
      ticket: ticket.id,
      ownTicket: ownTicket.id,
      identityTicket: identityTicket.id,
      article: article.id,
      asset: asset.id,
      system: system.id,
      account: account.id,
      review: review.id,
      plan: plan.id,
      item: item.id,
      user: user.id,
      team: team.id,
      role: role?.id,
    }),
  );
  await request.storageState({ path: ADMIN_STATE });
});
