// Budget plans: lifecycle, versions, copy, lines, transfers and import (M9c.2). Runs on all three
// databases in CI.
import { createDatabase, newId, seedDefaults, type Database } from '@itdesk/db';
import {
  budgetImportResultSchema,
  budgetPlanDetailSchema,
  budgetPlanSummarySchema,
} from '@itdesk/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { z } from 'zod';
import { buildApp } from '../src/app.ts';
import { Actors, as, type Actor } from './actors.ts';
import { testConfig } from './helpers.ts';

const run = newId().slice(-8);
// 2062-2099: not the years of the other budget tests (same database), random for reruns.
const fy = 2062 + (Number.parseInt(run, 16) % 38);
const created = z.object({ id: z.string() });
let database: Database;
let app: FastifyInstance;
let manager: Actor;
let approver: Actor;
let reader: Actor;
let categoryId: string;
let departmentId: string;
const costCentre = `CC${run}`;
const categoryCode = `PL${run}`.toUpperCase();

const send = (
  actor: Actor | null,
  method: 'POST' | 'PUT' | 'DELETE',
  url: string,
  payload?: object,
) => app.inject(as(actor, { method, url, ...(payload === undefined ? {} : { payload }) }));
const get = (actor: Actor | null, url: string) => app.inject(as(actor, { method: 'GET', url }));
const createId = async (actor: Actor, url: string, payload: object) => {
  const res = await send(actor, 'POST', url, payload);
  expect(res.statusCode, res.body).toBe(201);
  return created.parse(res.json()).id;
};
const detail = async (id: string) =>
  budgetPlanDetailSchema.parse((await get(reader, `/api/v1/budget-plans/${id}`)).json());
const act = (actor: Actor, id: string, action: string) =>
  send(actor, 'POST', `/api/v1/budget-plans/${id}/${action}`);

beforeAll(async () => {
  database = await createDatabase({ provider: inject('dbProvider'), url: inject('dbUrl') });
  await seedDefaults(database);
  app = await buildApp(testConfig(), {
    database: await createDatabase({ provider: inject('dbProvider'), url: inject('dbUrl') }),
    authRateLimits: { login: 10_000, reset: 10_000 },
  });
  const actors = new Actors(app, database);
  manager = await actors.create(['budget.manage', 'org.manage']);
  approver = await actors.create(['budget.approve']);
  reader = await actors.create(['budget.read']);
  categoryId = await createId(manager, '/api/v1/cost-categories', {
    name: 'Software',
    code: categoryCode,
    spendType: 'OPEX',
  });
  departmentId = await createId(manager, '/api/v1/departments', {
    name: `IT ${run}`,
    costCentreCode: costCentre,
  });
});

afterAll(async () => {
  await app.close();
  await database.disconnect();
});

describe('budget plans', () => {
  let planId: string;
  let lineA: string;
  let lineB: string;

  it('draft, lines with phasing, submit, return, approve', async () => {
    planId = await createId(manager, '/api/v1/budget-plans', { fiscalYear: fy, name: 'Original' });
    const again = await send(manager, 'POST', '/api/v1/budget-plans', {
      fiscalYear: fy,
      name: 'x',
    });
    expect(again.json()).toMatchObject({ code: 'budget_draft_exists' });

    const line = { categoryId, departmentId, annualAmount: '1200' };
    lineA = await createId(manager, `/api/v1/budget-plans/${planId}/lines`, line);
    lineB = await createId(manager, `/api/v1/budget-plans/${planId}/lines`, {
      ...line,
      description: 'Licences',
      periods: ['1200', ...Array.from({ length: 11 }, () => '0')],
    });
    const mismatch = await send(manager, 'POST', `/api/v1/budget-plans/${planId}/lines`, {
      ...line,
      periods: Array.from({ length: 12 }, () => '1'),
    });
    expect(mismatch.statusCode).toBe(400);

    const plan = await detail(planId);
    expect(plan).toMatchObject({ status: 'DRAFT', version: 1, totalAmount: '2400.00' });
    expect(plan.lines.find((l) => l.id === lineA)).toMatchObject({
      costCentreCode: costCentre,
      categoryCode,
    });
    expect(plan.lines.find((l) => l.id === lineA)?.periods).toEqual(
      Array.from({ length: 12 }, () => '100.00'),
    );

    expect((await act(manager, planId, 'submit')).statusCode).toBe(204);
    const locked = await send(manager, 'POST', `/api/v1/budget-plans/${planId}/lines`, line);
    expect(locked.json()).toMatchObject({ code: 'budget_status' });
    expect((await act(manager, planId, 'approve')).statusCode).toBe(403);
    expect((await act(approver, planId, 'return')).statusCode).toBe(204);
    expect((await act(manager, planId, 'submit')).statusCode).toBe(204);
    expect((await act(approver, planId, 'approve')).statusCode).toBe(204);

    const list = z
      .array(budgetPlanSummarySchema)
      .parse((await get(reader, `/api/v1/budget-plans?fiscalYear=${String(fy)}`)).json());
    expect(list).toEqual([expect.objectContaining({ id: planId, isActive: true, lineCount: 2 })]);
  });

  it('transfers move budget in one period on the active plan', async () => {
    const url = `/api/v1/budget-plans/${planId}/transfers`;
    const transferId = await createId(manager, url, {
      fromLineId: lineA,
      toLineId: lineB,
      period: 1,
      amount: '60',
    });
    // 100 in period 1, 60 already pending.
    const over = await send(manager, 'POST', url, {
      fromLineId: lineA,
      toLineId: lineB,
      period: 1,
      amount: '50',
    });
    expect(over.json()).toMatchObject({ code: 'budget_transfer_exceeds', available: '40.00' });

    expect(
      (await send(approver, 'POST', `/api/v1/budget-transfers/${transferId}/approve`)).statusCode,
    ).toBe(204);
    const twice = await send(approver, 'POST', `/api/v1/budget-transfers/${transferId}/reject`);
    expect(twice.json()).toMatchObject({ code: 'budget_status' });

    const plan = await detail(planId);
    const a = plan.lines.find((l) => l.id === lineA);
    expect(a?.currentPeriods[0]).toBe('40.00');
    expect(a).toMatchObject({ annualAmount: '1200.00', currentAmount: '1140.00' });
    expect(plan.lines.find((l) => l.id === lineB)?.currentAmount).toBe('1260.00');
    expect(plan.transfers[0]).toMatchObject({ status: 'APPROVED', amount: '60.00' });
  });

  it('a new version copies current amounts and becomes active when approved', async () => {
    const v2 = await createId(manager, '/api/v1/budget-plans', {
      fiscalYear: fy,
      name: 'Revised',
      source: 'ACTIVE',
    });
    const plan = await detail(v2);
    expect(plan).toMatchObject({
      version: 2,
      status: 'DRAFT',
      isActive: false,
      totalAmount: '2400.00',
    });
    expect(plan.lines.map((l) => l.annualAmount).sort()).toEqual(['1140.00', '1260.00']);

    await act(manager, v2, 'submit');
    await act(approver, v2, 'approve');
    expect((await detail(v2)).isActive).toBe(true);
    // Transfers only on the active plan.
    const old = await send(manager, 'POST', `/api/v1/budget-plans/${planId}/transfers`, {
      fromLineId: lineA,
      toLineId: lineB,
      period: 2,
      amount: '1',
    });
    expect(old.json()).toMatchObject({ code: 'budget_status' });

    expect((await act(approver, v2, 'lock')).statusCode).toBe(204);
    expect((await detail(planId)).status).toBe('LOCKED');
    expect((await detail(v2)).status).toBe('LOCKED');
  });

  it('next year starts from last year without amounts; lines import with a dry run', async () => {
    const next = await createId(manager, '/api/v1/budget-plans', {
      fiscalYear: fy + 1,
      name: 'Next',
      source: 'PREVIOUS_YEAR',
      copyAmounts: false,
    });
    const plan = await detail(next);
    expect(plan.lines.map((l) => l.annualAmount)).toEqual(['0.00', '0.00']);

    const url = `/api/v1/budget-plans/${next}/import`;
    const csv = [
      'category,department,annualAmount,p1,p2,p3,p4,p5,p6,p7,p8,p9,p10,p11,p12',
      `${categoryCode},${costCentre},2400,,,,,,,,,,,,`,
      `${categoryCode},IT ${run},,"1,000",,,,,,,,,,,`,
      `NOPE,${costCentre},100,,,,,,,,,,,,`,
    ].join('\n');
    const dry = budgetImportResultSchema.parse(
      (await send(manager, 'POST', url, { content: csv })).json(),
    );
    expect(dry.rows.map((r) => r.action)).toEqual(['create', 'create', 'error']);
    expect(dry.rows[1]?.annualAmount).toBe('1000.00');
    expect(dry.rows[2]?.issues).toEqual([{ code: 'category_unknown', column: 'category' }]);

    const good = csv.split('\n').slice(0, 3).join('\n');
    const res = budgetImportResultSchema.parse(
      (await send(manager, 'POST', url, { content: good, dryRun: false })).json(),
    );
    expect(res.applied).toBe(true);
    expect((await detail(next)).lineCount).toBe(4);

    expect((await send(reader, 'POST', url, { content: good })).statusCode).toBe(403);
    expect((await send(manager, 'DELETE', `/api/v1/budget-plans/${next}`)).statusCode).toBe(204);
  });
});
