// Budget check on catalogue requests, conditional and budget approval steps, approval snapshots,
// commitments open/release/cancel (M9c.4, docs/12 §3.2). Runs on all three databases in CI.
import { createDatabase, newId, seedDefaults, type Database } from '@itdesk/db';
import {
  approvalDetailSchema,
  approvalSchema,
  commitmentSchema,
  expenseLineOptionSchema,
  fiscalPeriodOf,
  inAppListSchema,
} from '@itdesk/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { z } from 'zod';
import { buildApp } from '../src/app.ts';
import { Actors, as, type Actor } from './actors.ts';
import { testConfig } from './helpers.ts';

const run = newId().slice(-8);
// The check uses the current fiscal year (April start by default).
const fy = fiscalPeriodOf(new Date(), 4).fiscalYear;
const today = new Date().toISOString().slice(0, 10);
let database: Database;
let app: FastifyInstance;
let admin: Actor;
let requester: Actor;
let approver: Actor;
let owner: Actor;
let categoryId: string;
let departmentId: string;
let lineId: string;

const send = (actor: Actor, method: 'POST' | 'PUT', url: string, payload?: object) =>
  app.inject(as(actor, { method, url, ...(payload === undefined ? {} : { payload }) }));
const get = (actor: Actor, url: string) => app.inject(as(actor, { method: 'GET', url }));
const idOf = (res: { statusCode: number; body: string; json: () => unknown }) => {
  expect(res.statusCode, res.body).toBeLessThan(300);
  return z.object({ id: z.string() }).parse(res.json()).id;
};
const item = async (body: object) =>
  idOf(await send(admin, 'POST', '/api/v1/catalog-items', { name: `Item ${newId()}`, ...body }));
const request = async (itemId: string) =>
  idOf(await send(requester, 'POST', `/api/v1/catalog/items/${itemId}/requests`, { answers: {} }));
const commitments = async (ticketId: string) =>
  z
    .array(commitmentSchema)
    .parse((await get(admin, `/api/v1/commitments?ticketId=${ticketId}`)).json());
const pendingFor = async (actor: Actor, ticketId: string) => {
  const list = z
    .array(approvalSchema)
    .parse((await get(actor, '/api/v1/approvals?status=PENDING')).json());
  const found = list.find((a) => a.ticket.id === ticketId);
  if (!found) throw new Error('no pending approval');
  return found;
};
const approve = async (actor: Actor, id: string) => {
  const res = await send(actor, 'POST', `/api/v1/approvals/${id}/decision`, {
    decision: 'APPROVED',
  });
  expect(res.statusCode, res.body).toBe(204);
};
const committedOnLine = async () => {
  const lines = z
    .array(expenseLineOptionSchema)
    .parse(
      (
        await get(
          admin,
          `/api/v1/expense-budget-lines?categoryId=${categoryId}&departmentId=${departmentId}&fiscalYear=${String(fy)}`,
        )
      ).json(),
    );
  return lines[0];
};

beforeAll(async () => {
  database = await createDatabase({ provider: inject('dbProvider'), url: inject('dbUrl') });
  await seedDefaults(database);
  app = await buildApp(testConfig(), {
    database: await createDatabase({ provider: inject('dbProvider'), url: inject('dbUrl') }),
    authRateLimits: { login: 10_000, reset: 10_000 },
  });
  const actors = new Actors(app, database);
  admin = await actors.create([
    'settings.servicedesk.write',
    'settings.read',
    'org.manage',
    'budget.manage',
    'budget.approve',
    'expense.manage',
  ]);
  const portal = ['ticket.create', 'ticket.read.own'];
  requester = await actors.create(portal);
  approver = await actors.create(portal);
  owner = await actors.create(portal);
  categoryId = idOf(
    await send(admin, 'POST', '/api/v1/cost-categories', {
      name: 'Laptops',
      code: `CM${run}`.toUpperCase(),
      spendType: 'CAPEX',
    }),
  );
  departmentId = idOf(
    await send(admin, 'POST', '/api/v1/departments', {
      name: `Sales ${run}`,
      costCentreCode: `CC${run}`,
    }),
  );
  await database.client.user.update({ where: { id: requester.id }, data: { departmentId } });
  const planId = idOf(
    await send(admin, 'POST', '/api/v1/budget-plans', { fiscalYear: fy, name: `FY ${run}` }),
  );
  lineId = idOf(
    await send(admin, 'POST', `/api/v1/budget-plans/${planId}/lines`, {
      categoryId,
      departmentId,
      annualAmount: '12000',
      ownerUserId: owner.id,
    }),
  );
  await send(admin, 'POST', `/api/v1/budget-plans/${planId}/submit`);
  await send(admin, 'POST', `/api/v1/budget-plans/${planId}/approve`);
});

afterAll(async () => {
  await app.close();
  await database.disconnect();
});

describe('budget check', () => {
  it('needs a cost category for a check', async () => {
    const res = await send(admin, 'POST', '/api/v1/catalog-items', {
      name: 'X',
      budgetCheck: 'WARN',
    });
    expect(res.statusCode).toBe(400);
  });

  it('WARN within budget: no approval, commitment opens at once, released by its expense', async () => {
    const itemId = await item({
      costCategoryId: categoryId,
      defaultEstimatedCost: '300',
      budgetCheck: 'WARN',
    });
    const ticketId = await request(itemId);
    const [c] = await commitments(ticketId);
    expect(c).toMatchObject({
      budgetLineId: lineId,
      amountBase: '300.00',
      outstanding: '300.00',
      status: 'OPEN',
    });
    expect(await committedOnLine()).toMatchObject({
      committedAmount: '300.00',
      availableAmount: '11700.00',
    });

    // A part payment lowers what is held; the rest releases it.
    const expense = async (amountNet: string) =>
      idOf(
        await send(admin, 'POST', '/api/v1/expenses', {
          expenseDate: today,
          description: 'Laptop',
          categoryId,
          departmentId,
          budgetLineId: lineId,
          amountNet,
          ticketId,
        }),
      );
    await expense('100');
    expect((await commitments(ticketId))[0]).toMatchObject({
      status: 'OPEN',
      outstanding: '200.00',
    });
    expect(await committedOnLine()).toMatchObject({
      actualAmount: '100.00',
      committedAmount: '200.00',
      availableAmount: '11700.00',
    });
    await expense('200');
    expect((await commitments(ticketId))[0]).toMatchObject({
      status: 'RELEASED',
      outstanding: '0.00',
    });
    expect(await committedOnLine()).toMatchObject({
      committedAmount: '0.00',
      availableAmount: '11700.00',
    });
  });

  it('ENFORCE over budget: conditions pick steps, the line owner approves last, snapshots kept', async () => {
    const noAmount = await send(admin, 'POST', '/api/v1/approval-chains', {
      name: `Chain ${run}`,
      steps: [{ approverType: 'USER', approverRef: admin.id, condition: 'COST_OVER' }],
    });
    expect(noAmount.statusCode).toBe(400);
    const okChain = idOf(
      await send(admin, 'POST', '/api/v1/approval-chains', {
        name: `Chain ${run}`,
        steps: [
          { approverType: 'USER', approverRef: approver.id },
          {
            approverType: 'USER',
            approverRef: admin.id,
            condition: 'COST_OVER',
            conditionAmount: '50000',
          },
        ],
      }),
    );
    const itemId = await item({
      costCategoryId: categoryId,
      defaultEstimatedCost: '20000',
      budgetCheck: 'ENFORCE',
      approvalChainId: okChain,
    });
    const ticketId = await request(itemId);
    expect(await commitments(ticketId)).toEqual([]);

    const first = await pendingFor(approver, ticketId);
    const detail = approvalDetailSchema.parse(
      (await get(approver, `/api/v1/approvals/${first.id}`)).json(),
    );
    expect(detail.budget).toMatchObject({
      mode: 'ENFORCE',
      estimatedCost: '20000.00',
      lineId,
      budget: '12000.00',
      overBudget: true,
    });
    expect(detail.budgetSnapshot).toBeNull();
    await approve(approver, first.id);
    const decided = approvalDetailSchema.parse(
      (await get(approver, `/api/v1/approvals/${first.id}`)).json(),
    );
    expect(decided.budgetSnapshot).toMatchObject({ estimatedCost: '20000.00', overBudget: true });

    // The 50000 step is skipped; the budget step goes to the line owner.
    await expect(pendingFor(admin, ticketId)).rejects.toThrow();
    const budgetStep = await pendingFor(owner, ticketId);
    expect(budgetStep.stepOrder).toBe(1000);
    // The budget step has its own notice (M10), with the figures.
    const notices = async (actor: Actor) =>
      inAppListSchema
        .parse((await get(actor, '/api/v1/notifications')).json())
        .items.filter((n) => n.link?.includes(ticketId) || n.link?.includes(budgetStep.id));
    const [overNotice] = (await notices(owner)).filter((n) => n.event === 'approval.over_budget');
    expect(overNotice?.link).toBe(`/portal/approvals/${budgetStep.id}`);
    expect(overNotice?.body).toContain('Over by');
    await approve(owner, budgetStep.id);
    const [c] = await commitments(ticketId);
    expect(c).toMatchObject({ amountBase: '20000.00', status: 'OPEN' });

    // The agent corrects the estimate; the commitment follows. Then cancels it by hand.
    const put = await send(admin, 'PUT', `/api/v1/tickets/${ticketId}/estimated-cost`, {
      estimatedCost: '15000',
    });
    expect(put.statusCode, put.body).toBe(204);
    expect((await commitments(ticketId))[0]?.amountBase).toBe('15000.00');
    const cancel = () => send(admin, 'POST', `/api/v1/commitments/${c?.id ?? ''}/cancel`);
    expect((await cancel()).statusCode).toBe(204);
    expect((await commitments(ticketId))[0]).toMatchObject({ status: 'CANCELLED' });
    expect((await cancel()).json()).toMatchObject({ code: 'commitment_status' });
    expect(
      (await send(requester, 'POST', `/api/v1/commitments/${c?.id ?? ''}/release`)).statusCode,
    ).toBe(403);
  });

  it('OFF: no check, no commitment, no budget facts', async () => {
    const itemId = await item({ costCategoryId: categoryId, defaultEstimatedCost: '999999' });
    const ticketId = await request(itemId);
    expect(await commitments(ticketId)).toEqual([]);
  });
});
