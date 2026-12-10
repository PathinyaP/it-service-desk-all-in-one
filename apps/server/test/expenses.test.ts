// Expense register: record, budget line, FX, duplicates, void, attachments, import (M9c.3).
// Runs on all three databases in CI.
import { createDatabase, newId, seedDefaults, type Database } from '@itdesk/db';
import {
  expenseDetailSchema,
  expenseImportResultSchema,
  expenseLineOptionSchema,
  expenseSchema,
  type FileView,
} from '@itdesk/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { z } from 'zod';
import { buildApp } from '../src/app.ts';
import { Actors, as, multipart, type Actor } from './actors.ts';
import { testConfig } from './helpers.ts';

const run = newId().slice(-8);
// 2000-2024 (FY starts in April by default): not the years of the other budget tests, random for reruns.
const fy = 2000 + (Number.parseInt(run, 16) % 25);
const april = `${String(fy - 1)}-04-15`;
const created = z.object({ id: z.string() });
let database: Database;
let app: FastifyInstance;
let manager: Actor;
let reader: Actor;
let stranger: Actor;
let categoryId: string;
let otherCategoryId: string;
let departmentId: string;
let vendorId: string;
let lineId: string;
const costCentre = `EC${run}`;
const categoryCode = `EX${run}`.toUpperCase();

const send = (actor: Actor, method: 'POST' | 'PUT', url: string, payload?: object) =>
  app.inject(as(actor, { method, url, ...(payload === undefined ? {} : { payload }) }));
const get = (actor: Actor, url: string) => app.inject(as(actor, { method: 'GET', url }));
const createId = async (actor: Actor, url: string, payload: object) => {
  const res = await send(actor, 'POST', url, payload);
  expect(res.statusCode, res.body).toBe(201);
  return created.parse(res.json()).id;
};
const expense = async (id: string) =>
  expenseDetailSchema.parse((await get(reader, `/api/v1/expenses/${id}`)).json());
const lineOptions = async () =>
  z
    .array(expenseLineOptionSchema)
    .parse(
      (
        await get(
          manager,
          `/api/v1/expense-budget-lines?categoryId=${categoryId}&departmentId=${departmentId}&fiscalYear=${String(fy)}`,
        )
      ).json(),
    );

beforeAll(async () => {
  database = await createDatabase({ provider: inject('dbProvider'), url: inject('dbUrl') });
  await seedDefaults(database);
  app = await buildApp(testConfig(), {
    database: await createDatabase({ provider: inject('dbProvider'), url: inject('dbUrl') }),
    authRateLimits: { login: 10_000, reset: 10_000 },
  });
  const actors = new Actors(app, database);
  manager = await actors.create([
    'expense.manage',
    'budget.manage',
    'budget.approve',
    'org.manage',
  ]);
  reader = await actors.create(['expense.read']);
  stranger = await actors.create(['ticket.read.own']);
  categoryId = await createId(manager, '/api/v1/cost-categories', {
    name: 'Licences',
    code: categoryCode,
    spendType: 'OPEX',
  });
  otherCategoryId = await createId(manager, '/api/v1/cost-categories', {
    name: 'Hardware',
    code: `${categoryCode}H`,
    spendType: 'CAPEX',
  });
  departmentId = await createId(manager, '/api/v1/departments', {
    name: `IT ${run}`,
    costCentreCode: costCentre,
  });
  vendorId = await createId(manager, '/api/v1/vendors', {
    name: `Vendor ${run}`,
    taxId: `TX${run}`,
  });
  const planId = await createId(manager, '/api/v1/budget-plans', { fiscalYear: fy, name: 'FY' });
  lineId = await createId(manager, `/api/v1/budget-plans/${planId}/lines`, {
    categoryId,
    departmentId,
    annualAmount: '12000',
  });
  await send(manager, 'POST', `/api/v1/budget-plans/${planId}/submit`);
  await send(manager, 'POST', `/api/v1/budget-plans/${planId}/approve`);
});

afterAll(async () => {
  await app.close();
  await database.disconnect();
});

describe('expenses', () => {
  let firstId: string;
  const base = () => ({
    expenseDate: april,
    description: 'Annual licence',
    categoryId,
    departmentId,
    amountNet: '1000',
  });

  it('records against a budget line, with period, vendor snapshot and attachment', async () => {
    const body = multipart('invoice.txt', 'INV-1');
    const uploaded = await app.inject(
      as(manager, {
        method: 'POST',
        url: '/api/v1/files',
        payload: body.payload,
        headers: body.headers,
      }),
    );
    expect(uploaded.statusCode, uploaded.body).toBe(201);
    const file = uploaded.json<FileView>();

    firstId = await createId(manager, '/api/v1/expenses', {
      ...base(),
      vendorId,
      invoiceNo: `INV-${run}`,
      vatAmount: '70',
      budgetLineId: lineId,
      attachmentIds: [file.id],
    });
    const saved = await expense(firstId);
    expect(saved).toMatchObject({
      fiscalYear: fy,
      period: 1,
      vendorName: `Vendor ${run}`,
      currency: 'THB',
      fxRate: '1',
      amountBase: '1000.00',
      vatAmount: '70.00',
      status: 'RECORDED',
      costCentreCode: costCentre,
    });
    expect(saved.attachments.map((a) => a.fileName)).toEqual(['invoice.txt']);
    expect((await get(reader, `/api/v1/files/${file.id}`)).statusCode).toBe(200);
    expect((await get(stranger, `/api/v1/files/${file.id}`)).statusCode).toBe(404);

    expect(await lineOptions()).toEqual([
      {
        id: lineId,
        description: null,
        currentAmount: '12000.00',
        actualAmount: '1000.00',
        committedAmount: '0.00',
        availableAmount: '11000.00',
      },
    ]);
  });

  it('refuses duplicates, wrong lines and unknown references', async () => {
    const dup = await send(manager, 'POST', '/api/v1/expenses', {
      ...base(),
      vendorId,
      invoiceNo: `inv-${run}`,
    });
    expect(dup.json()).toMatchObject({ code: 'expense_duplicate' });
    const wrongLine = await send(manager, 'POST', '/api/v1/expenses', {
      ...base(),
      categoryId: otherCategoryId,
      budgetLineId: lineId,
    });
    expect(wrongLine.statusCode).toBe(400);
    expect((await send(reader, 'POST', '/api/v1/expenses', base())).statusCode).toBe(403);
  });

  it('converts foreign currency and keeps drafts out of actuals until recorded', async () => {
    const id = await createId(manager, '/api/v1/expenses', {
      ...base(),
      currency: 'usd',
      fxRate: '35.5',
      amountNet: '100',
      budgetLineId: lineId,
      status: 'DRAFT',
    });
    expect(await expense(id)).toMatchObject({ currency: 'USD', amountBase: '3550.00' });
    expect((await lineOptions())[0]?.actualAmount).toBe('1000.00');
    expect((await send(manager, 'POST', `/api/v1/expenses/${id}/record`)).statusCode).toBe(204);
    expect((await lineOptions())[0]?.actualAmount).toBe('4550.00');
  });

  it('voids instead of deleting; a void invoice can be recorded again', async () => {
    const url = `/api/v1/expenses/${firstId}`;
    expect(
      (await send(manager, 'POST', `${url}/void`, { reason: 'Wrong vendor' })).statusCode,
    ).toBe(204);
    expect(await expense(firstId)).toMatchObject({ status: 'VOID', voidReason: 'Wrong vendor' });
    const again = await send(manager, 'POST', `${url}/void`, { reason: 'x' });
    expect(again.json()).toMatchObject({ code: 'expense_status' });
    expect((await send(manager, 'PUT', url, base())).json()).toMatchObject({
      code: 'expense_status',
    });
    await createId(manager, '/api/v1/expenses', { ...base(), vendorId, invoiceNo: `INV-${run}` });

    const list = z
      .array(expenseSchema)
      .parse((await get(reader, `/api/v1/expenses?q=INV-${run}`)).json());
    expect(list.map((e) => e.status).sort()).toEqual(['RECORDED', 'VOID']);
  });

  it('imports with a dry run, skips duplicates and blocks on errors', async () => {
    const csv = [
      'Date,Vendor,Invoice,Text,Cost element,Cost centre,Net,Currency,Rate',
      `01/05/${String(fy - 1)},TX${run},A-${run},Support,${categoryCode},${costCentre},"2,000",,`,
      `02/05/${String(fy - 1)},Vendor ${run},INV-${run},Again,${categoryCode},${costCentre},10,,`,
      `03/05/${String(fy - 1)},New vendor,B-${run},Cloud,${categoryCode},${costCentre},10,USD,36`,
      `04/05/${String(fy - 1)},New vendor,B-${run},Same row twice,${categoryCode},${costCentre},10,USD,36`,
      `31/02/${String(fy - 1)},,,Bad,NOPE,${costCentre},x,,`,
    ].join('\n');
    const mapping = {
      expenseDate: 'Date',
      vendor: 'Vendor',
      invoiceNo: 'Invoice',
      description: 'Text',
      category: 'Cost element',
      department: 'Cost centre',
      amountNet: 'Net',
      currency: 'Currency',
      fxRate: 'Rate',
    };
    const url = '/api/v1/expenses/import';
    const dry = expenseImportResultSchema.parse(
      (await send(manager, 'POST', url, { content: csv, mapping })).json(),
    );
    expect(dry.rows.map((r) => r.action)).toEqual(['create', 'skip', 'create', 'skip', 'error']);
    expect(dry.rows[0]).toMatchObject({ amountBase: '2000.00', budgetLineId: lineId });
    expect(dry.rows[2]?.amountBase).toBe('360.00');
    expect(dry.rows[4]?.issues.map((i) => i.code)).toEqual([
      'date_invalid',
      'category_unknown',
      'amount_invalid',
    ]);

    const blocked = expenseImportResultSchema.parse(
      (await send(manager, 'POST', url, { content: csv, mapping, dryRun: false })).json(),
    );
    expect(blocked.applied).toBe(false);

    const good = csv.split('\n').slice(0, 5).join('\n');
    const done = expenseImportResultSchema.parse(
      (await send(manager, 'POST', url, { content: good, mapping, dryRun: false })).json(),
    );
    expect(done).toMatchObject({ applied: true, totals: { create: 2, skip: 2, error: 0 } });
    const imported = z
      .array(expenseSchema)
      .parse((await get(reader, `/api/v1/expenses?q=A-${run}`)).json());
    expect(imported[0]).toMatchObject({ vendorId, period: 2, status: 'RECORDED' });
  });
});
