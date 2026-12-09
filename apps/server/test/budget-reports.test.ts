// Budget reports, expense export and the seeded budget roles (M9c.6, docs/12 §4–5). Uses its own
// far fiscal year so plans of other test files do not mix in. Runs on all three databases in CI.
import { createDatabase, newId, seedDefaults, type Database } from '@itdesk/db';
import {
  budgetPlanDetailSchema,
  budgetReportSchema,
  chargesBetween,
  fiscalYearRange,
  fromCents,
} from '@itdesk/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { z } from 'zod';
import { buildApp } from '../src/app.ts';
import { Actors, as, type Actor } from './actors.ts';
import { testConfig } from './helpers.ts';

const run = newId().slice(-8);
const FY = 2061; // April start: 2060-04-01 … 2061-03-31
let database: Database;
let app: FastifyInstance;
let manager: Actor;
let viewer: Actor;
let spender: Actor;
let categoryId: string;
let departmentId: string;
let lineId: string;
const costCentre = () => `RP${run} · Ops ${run}`;

const send = (actor: Actor, method: 'POST' | 'PUT', url: string, payload?: object) =>
  app.inject(as(actor, { method, url, ...(payload === undefined ? {} : { payload }) }));
const get = (actor: Actor, url: string) => app.inject(as(actor, { method: 'GET', url }));
const idOf = (res: { statusCode: number; body: string; json: () => unknown }) => {
  expect(res.statusCode, res.body).toBeLessThan(300);
  return z.object({ id: z.string() }).parse(res.json()).id;
};
const report = async (name: string, query = '') => {
  const res = await get(viewer, `/api/v1/budget-reports/${name}?fiscalYear=${String(FY)}${query}`);
  expect(res.statusCode, res.body).toBe(200);
  return budgetReportSchema.parse(res.json());
};
const mine = (r: { rows: Record<string, unknown>[] }) =>
  r.rows.filter((row) => row.costCentre === costCentre());

beforeAll(async () => {
  database = await createDatabase({ provider: inject('dbProvider'), url: inject('dbUrl') });
  await seedDefaults(database);
  app = await buildApp(testConfig(), {
    database: await createDatabase({ provider: inject('dbProvider'), url: inject('dbUrl') }),
    authRateLimits: { login: 10_000, reset: 10_000 },
  });
  const actors = new Actors(app, database);
  manager = await actors.create([
    'org.manage',
    'budget.manage',
    'budget.approve',
    'expense.manage',
  ]);
  viewer = await actors.create(['budget.read', 'expense.read']);
  spender = await actors.create(['expense.read']);
  categoryId = idOf(
    await send(manager, 'POST', '/api/v1/cost-categories', {
      name: 'Cloud',
      code: `RP${run}`.toUpperCase(),
      spendType: 'OPEX',
    }),
  );
  departmentId = idOf(
    await send(manager, 'POST', '/api/v1/departments', {
      name: `Ops ${run}`,
      costCentreCode: `RP${run}`,
    }),
  );
  // v1 = original (12 000), v2 = active (18 000).
  const v1 = idOf(
    await send(manager, 'POST', '/api/v1/budget-plans', { fiscalYear: FY, name: 'v1' }),
  );
  idOf(
    await send(manager, 'POST', `/api/v1/budget-plans/${v1}/lines`, {
      categoryId,
      departmentId,
      description: 'Hosting',
      annualAmount: '12000',
    }),
  );
  await send(manager, 'POST', `/api/v1/budget-plans/${v1}/submit`);
  await send(manager, 'POST', `/api/v1/budget-plans/${v1}/approve`);
  const v2 = idOf(
    await send(manager, 'POST', '/api/v1/budget-plans', {
      fiscalYear: FY,
      name: 'v2',
      source: 'ACTIVE',
    }),
  );
  const plan = budgetPlanDetailSchema.parse(
    (await get(manager, `/api/v1/budget-plans/${v2}`)).json(),
  );
  lineId = plan.lines[0]?.id ?? '';
  const changed = await send(manager, 'PUT', `/api/v1/budget-lines/${lineId}`, {
    categoryId,
    departmentId,
    description: 'Hosting',
    annualAmount: '18000',
  });
  expect(changed.statusCode, changed.body).toBe(204);
  await send(manager, 'POST', `/api/v1/budget-plans/${v2}/submit`);
  await send(manager, 'POST', `/api/v1/budget-plans/${v2}/approve`);

  const expense = (body: object) =>
    send(manager, 'POST', '/api/v1/expenses', {
      expenseDate: '2060-06-15', // FY2061 period 3
      categoryId,
      departmentId,
      ...body,
    }).then(idOf);
  await expense({
    description: 'June hosting',
    amountNet: '500',
    budgetLineId: lineId,
    vendorName: `Acme ${run}`,
  });
  await expense({ description: 'Unplanned', amountNet: '200', vendorName: `Other ${run}` });
  await expense({ description: 'Draft', amountNet: '999', status: 'DRAFT' });
});

afterAll(async () => {
  await app.close();
  await database.disconnect();
});

describe('budget reports', () => {
  it('budget vs actual by line and by month', async () => {
    const byLine = mine(await report('budget-vs-actual'));
    expect(byLine).toContainEqual(
      expect.objectContaining({
        line: 'Hosting',
        spendType: 'OPEX',
        budget: '18000.00',
        actual: '500.00',
        committed: '0.00',
        available: '17500.00',
        usedPercent: 2.8,
      }),
    );
    expect(byLine).toContainEqual(
      expect.objectContaining({ line: null, budget: '0.00', actual: '200.00' }),
    );
    const capex = mine(await report('budget-vs-actual', '&spendType=CAPEX'));
    expect(capex).toHaveLength(0);
    const byMonth = await report('budget-vs-actual', '&groupBy=month');
    expect(byMonth.columns[0]).toBe('period');
    expect(byMonth.rows).toHaveLength(12);
    expect(byMonth.rows[2]).toMatchObject({ budget: '1500.00', actual: '700.00' });
  });

  it('variance against the original version', async () => {
    expect(mine(await report('variance'))).toEqual([
      expect.objectContaining({ original: '12000.00', current: '18000.00', change: '6000.00' }),
    ]);
  });

  it('forecast adds future recurring charges', async () => {
    const start = '2060-05-10';
    const id = idOf(
      await send(manager, 'POST', '/api/v1/recurring-costs', {
        name: `Backup ${run}`,
        categoryId,
        departmentId,
        amount: '100',
        frequency: 'MONTHLY',
        startDate: start,
        nextRenewalDate: '2061-05-10',
      }),
    );
    expect(id).toBeTruthy();
    const today = new Date().toISOString().slice(0, 10);
    const [fyStart, fyEnd] = fiscalYearRange(FY, 4);
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    const from = tomorrow > fyStart ? tomorrow : fyStart;
    const charges = chargesBetween(start, 'MONTHLY', from, fyEnd, null).length;
    expect(today < fyStart).toBe(true); // the whole year is still ahead
    expect(mine(await report('forecast'))).toEqual([
      expect.objectContaining({
        budget: '18000.00',
        actual: '700.00',
        recurring: fromCents(charges * 10_000),
        forecast: fromCents(70_000 + charges * 10_000),
      }),
    ]);
  });

  it('top vendors of the year', async () => {
    const vendors = (await report('top-vendors')).rows.filter((r) =>
      String(r.vendor).endsWith(run),
    );
    expect(vendors).toEqual([
      { vendor: `Acme ${run}`, fySpend: '500.00', last12Months: '500.00' },
      { vendor: `Other ${run}`, fySpend: '200.00', last12Months: '200.00' },
    ]);
  });

  it('renewals within the chosen days', async () => {
    const soon = new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10);
    await send(manager, 'POST', '/api/v1/recurring-costs', {
      name: `Renew ${run}`,
      categoryId,
      departmentId,
      amount: '50',
      frequency: 'YEARLY',
      startDate: '2026-01-01',
      nextRenewalDate: soon,
    });
    const names = async (days: number) =>
      (await report('renewals', `&days=${String(days)}`)).rows.map((r) => r.name);
    expect(await names(30)).toContain(`Renew ${run}`);
    expect(await names(10)).not.toContain(`Renew ${run}`);
  });

  it('CSV downloads and permissions', async () => {
    const csv = await get(
      viewer,
      `/api/v1/budget-reports/variance?fiscalYear=${String(FY)}&format=csv`,
    );
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.body.split('\n')[0]).toContain('category,costCentre,line,original');
    expect((await get(spender, '/api/v1/budget-reports/variance')).statusCode).toBe(403);
    expect((await get(spender, '/api/v1/budget-reports/renewals')).statusCode).toBe(200);
    expect((await get(spender, '/api/v1/budget-reports/cost-per-asset')).statusCode).toBe(200);
    expect((await get(viewer, '/api/v1/budget-reports/cost-per-system')).statusCode).toBe(200);

    const register = await get(spender, `/api/v1/expenses/export?fiscalYear=${String(FY)}`);
    expect(register.headers['content-type']).toContain('text/csv');
    expect(register.body).toContain('June hosting');
  });

  it('seeds the Budget admin and Finance viewer roles', async () => {
    const roles = await database.client.role.findMany({
      where: { key: { in: ['budget_admin', 'finance_viewer'] } },
      select: { key: true, permissions: { select: { permissionKey: true } } },
    });
    const perms = Object.fromEntries(
      roles.map((r) => [r.key, r.permissions.map((p) => p.permissionKey).sort()]),
    );
    expect(perms).toEqual({
      budget_admin: [
        'budget.approve',
        'budget.manage',
        'budget.read',
        'expense.manage',
        'expense.read',
      ],
      finance_viewer: ['budget.read', 'expense.read'],
    });
  });
});
