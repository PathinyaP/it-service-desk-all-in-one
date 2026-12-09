// Recurring costs: register, daily renewal job (notice event + owner ticket, auto-renew, end),
// DRAFT expenses per charge (M9c.5, docs/12 §3.4). Runs on all three databases in CI.
import { createDatabase, newId, seedDefaults, type Database } from '@itdesk/db';
import {
  addMonths,
  expenseSchema,
  fiscalPeriodOf,
  inAppListSchema,
  recurringCostSchema,
  renewalAfter,
} from '@itdesk/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { z } from 'zod';
import { buildApp, type AppServices } from '../src/app.ts';
import { Actors, as, type Actor } from './actors.ts';
import { testConfig } from './helpers.ts';

const run = newId().slice(-8);
const DAY = 86_400_000;
const today = new Date().toISOString().slice(0, 10);
const shift = (days: number) => new Date(Date.now() + days * DAY).toISOString().slice(0, 10);
let database: Database;
let app: FastifyInstance;
let services: AppServices;
let manager: Actor;
let reader: Actor;
let owner: Actor;
let categoryId: string;
let departmentId: string;
let lineId: string;

const send = (actor: Actor, method: 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) =>
  app.inject(as(actor, { method, url, ...(payload === undefined ? {} : { payload }) }));
const get = (actor: Actor, url: string) => app.inject(as(actor, { method: 'GET', url }));
const idOf = (res: { statusCode: number; body: string; json: () => unknown }) => {
  expect(res.statusCode, res.body).toBeLessThan(300);
  return z.object({ id: z.string() }).parse(res.json()).id;
};
const costs = async () =>
  z.array(recurringCostSchema).parse((await get(reader, '/api/v1/recurring-costs')).json());
const costOf = async (id: string) => (await costs()).find((c) => c.id === id);
const cost = (body: object) =>
  send(manager, 'POST', '/api/v1/recurring-costs', {
    name: `Cost ${newId()}`,
    categoryId,
    departmentId,
    amount: '1000',
    frequency: 'MONTHLY',
    startDate: shift(-400),
    nextRenewalDate: shift(200),
    ...body,
  }).then(idOf);

beforeAll(async () => {
  database = await createDatabase({ provider: inject('dbProvider'), url: inject('dbUrl') });
  await seedDefaults(database);
  app = await buildApp(testConfig(), {
    database: await createDatabase({ provider: inject('dbProvider'), url: inject('dbUrl') }),
    authRateLimits: { login: 10_000, reset: 10_000 },
  });
  if (!app.services) throw new Error('no services');
  services = app.services;
  const actors = new Actors(app, database);
  manager = await actors.create([
    'org.manage',
    'budget.manage',
    'budget.approve',
    'expense.manage',
  ]);
  reader = await actors.create(['expense.read']);
  owner = await actors.create(['ticket.create', 'ticket.read.own']);
  categoryId = idOf(
    await send(manager, 'POST', '/api/v1/cost-categories', {
      name: 'Subscriptions',
      code: `RC${run}`.toUpperCase(),
      spendType: 'OPEX',
    }),
  );
  departmentId = idOf(
    await send(manager, 'POST', '/api/v1/departments', {
      name: `IT ${run}`,
      costCentreCode: `RC${run}`,
    }),
  );
  const fy = fiscalPeriodOf(new Date(), 4).fiscalYear;
  const planId = idOf(
    await send(manager, 'POST', '/api/v1/budget-plans', { fiscalYear: fy, name: `FY ${run}` }),
  );
  lineId = idOf(
    await send(manager, 'POST', `/api/v1/budget-plans/${planId}/lines`, {
      categoryId,
      departmentId,
      annualAmount: '24000',
    }),
  );
  await send(manager, 'POST', `/api/v1/budget-plans/${planId}/submit`);
  await send(manager, 'POST', `/api/v1/budget-plans/${planId}/approve`);
});

afterAll(async () => {
  await services.settings.reset('budget.renewalTickets', null);
  await services.settings.reset('budget.recurringDrafts', null);
  await app.close();
  await database.disconnect();
});

describe('recurring cost register', () => {
  it('readers list, managers add, change and delete', async () => {
    const body = {
      name: `M365 ${run}`,
      categoryId,
      departmentId,
      amount: '100',
      currency: 'usd',
      fxRate: '35.5',
      frequency: 'YEARLY',
      startDate: '2026-01-01',
      nextRenewalDate: '2027-01-01',
      ownerUserId: owner.id,
    };
    expect((await send(reader, 'POST', '/api/v1/recurring-costs', body)).statusCode).toBe(403);
    const bad = await send(manager, 'POST', '/api/v1/recurring-costs', {
      ...body,
      endDate: '2025-12-31',
    });
    expect(bad.statusCode).toBe(400);
    const id = idOf(await send(manager, 'POST', '/api/v1/recurring-costs', body));
    expect(await costOf(id)).toMatchObject({
      currency: 'USD',
      fxRate: '35.5',
      amountBase: '3550.00',
      noticeDays: 60,
      status: 'ACTIVE',
      owner: { id: owner.id },
      costCentreCode: `RC${run}`,
    });
    const changed = await send(manager, 'PUT', `/api/v1/recurring-costs/${id}`, {
      ...body,
      currency: '',
      status: 'NOTICE_GIVEN',
    });
    expect(changed.statusCode, changed.body).toBe(204);
    expect(await costOf(id)).toMatchObject({ currency: 'THB', fxRate: '1', amountBase: '100.00' });
    expect((await send(manager, 'DELETE', `/api/v1/recurring-costs/${id}`)).statusCode).toBe(204);
    expect(await costOf(id)).toBeUndefined();
  });
});

describe('daily renewal job', () => {
  it('renews, ends, sends one notice with a ticket, and drafts one expense per charge', async () => {
    const autoRenew = await cost({
      autoRenew: true,
      nextRenewalDate: shift(-1),
      startDate: addMonths(today, -2),
      ownerUserId: owner.id,
    });
    const noticeGiven = await cost({ status: 'NOTICE_GIVEN', nextRenewalDate: today });
    const pastEnd = await cost({ endDate: shift(-1) });
    const later = await cost({ ownerUserId: owner.id });
    const events: { recurringCostId: string; renewalDate: string; ticketId: string | null }[] = [];
    const off = services.bus.on('budget.renewal_due', (e) => {
      events.push(e);
    });
    await services.settings.set('budget.renewalTickets', true, null);
    await services.settings.set('budget.recurringDrafts', true, null);
    await services.recurring.runDaily();
    await services.recurring.runDaily(); // a second run changes nothing
    off();

    const next = renewalAfter(shift(-1), 'MONTHLY', today);
    expect(await costOf(autoRenew)).toMatchObject({ status: 'ACTIVE', nextRenewalDate: next });
    expect((await costOf(noticeGiven))?.status).toBe('ENDED');
    expect((await costOf(pastEnd))?.status).toBe('ENDED');
    expect((await costOf(later))?.status).toBe('ACTIVE');

    const mine = events.filter((e) => [autoRenew, later].includes(e.recurringCostId));
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ recurringCostId: autoRenew, renewalDate: next });
    const ticketId = mine[0]?.ticketId ?? '';
    const ticket = await database.client.ticket.findUnique({ where: { id: ticketId } });
    expect(ticket).toMatchObject({ requesterId: owner.id, type: 'SERVICE_REQUEST' });

    const drafts = z
      .array(expenseSchema)
      .parse((await get(reader, `/api/v1/expenses?recurringCostId=${autoRenew}`)).json());
    expect(drafts).toHaveLength(1);
    expect(drafts[0]).toMatchObject({
      status: 'DRAFT',
      expenseDate: addMonths(addMonths(today, -2), 2),
      amountBase: '1000.00',
      budgetLineId: lineId,
      createdBy: null,
    });
    // Ended costs make no drafts.
    const ended = z
      .array(expenseSchema)
      .parse((await get(reader, `/api/v1/expenses?recurringCostId=${pastEnd}`)).json());
    expect(ended).toHaveLength(0);
  });

  it('tells the owner when the notice period starts, even without a ticket (M10)', async () => {
    const name = `Licence ${newId()}`;
    await cost({ name, ownerUserId: owner.id, nextRenewalDate: shift(10), noticeDays: 30 });
    await services.settings.set('budget.renewalTickets', false, null);
    await services.recurring.runDaily();
    const items = inAppListSchema.parse((await get(owner, '/api/v1/notifications')).json()).items;
    const notice = items.find((n) => n.event === 'budget.renewal_due' && n.title.includes(name));
    expect(notice).toMatchObject({ link: '/agent/recurring-costs' });
    expect(notice?.body).toContain(shift(10));
  });

  it('records a period against the cost from the expense form', async () => {
    const id = await cost({});
    const res = await send(manager, 'POST', '/api/v1/expenses', {
      expenseDate: today,
      description: 'This month',
      categoryId,
      departmentId,
      amountNet: '1000',
      recurringCostId: id,
    });
    idOf(res);
    const unknown = await send(manager, 'POST', '/api/v1/expenses', {
      expenseDate: today,
      description: 'Unknown',
      categoryId,
      departmentId,
      amountNet: '1',
      recurringCostId: newId(),
    });
    expect(unknown.statusCode).toBe(400);
  });
});
