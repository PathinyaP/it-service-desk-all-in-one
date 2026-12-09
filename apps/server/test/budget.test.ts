// Cost categories, vendors, budget settings, cost centres and asset vendors (M9c.1). Runs on all
// three databases in CI.
import { createDatabase, newId, seedDefaults, type Database } from '@itdesk/db';
import {
  assetDetailSchema,
  costCategorySchema,
  departmentSchema,
  settingViewSchema,
  vendorSchema,
} from '@itdesk/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { z } from 'zod';
import { buildApp } from '../src/app.ts';
import { Actors, as, type Actor } from './actors.ts';
import { testConfig } from './helpers.ts';

const run = newId().slice(-8);
const created = z.object({ id: z.string() });
let database: Database;
let app: FastifyInstance;
let budgetAdmin: Actor;
let finance: Actor;
let agent: Actor;
let nobody: Actor;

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

beforeAll(async () => {
  database = await createDatabase({ provider: inject('dbProvider'), url: inject('dbUrl') });
  await seedDefaults(database);
  app = await buildApp(testConfig(), {
    database: await createDatabase({ provider: inject('dbProvider'), url: inject('dbUrl') }),
    authRateLimits: { login: 10_000, reset: 10_000 },
  });
  const actors = new Actors(app, database);
  budgetAdmin = await actors.create(['budget.manage', 'expense.manage', 'org.manage']);
  finance = await actors.create(['budget.read', 'expense.read']);
  agent = await actors.create(['asset.read.all', 'asset.write']);
  nobody = await actors.create([]);
});

afterAll(async () => {
  await app.close();
  await database.disconnect();
});

describe('cost categories', () => {
  it('create, read, refuse a taken code and a second level, delete', async () => {
    const code = `HW${run}`.toUpperCase();
    const top = await createId(budgetAdmin, '/api/v1/cost-categories', {
      name: 'Hardware',
      code: code.toLowerCase(), // stored upper-case
      spendType: 'CAPEX',
      glCode: '1520',
    });
    const dup = await send(budgetAdmin, 'POST', '/api/v1/cost-categories', {
      name: 'Other',
      code,
      spendType: 'OPEX',
    });
    expect(dup.json()).toMatchObject({ code: 'name_taken' });

    const sub = await createId(budgetAdmin, '/api/v1/cost-categories', {
      name: 'Laptops',
      code: `${code}-LT`,
      spendType: 'CAPEX',
      parentId: top,
    });
    const third = await send(budgetAdmin, 'POST', '/api/v1/cost-categories', {
      name: 'Too deep',
      code: `${code}-X`,
      spendType: 'CAPEX',
      parentId: sub,
    });
    expect(third.statusCode).toBe(400);
    // A parent with children cannot move below another category.
    const moveTop = await send(budgetAdmin, 'PUT', `/api/v1/cost-categories/${top}`, {
      name: 'Hardware',
      code,
      spendType: 'CAPEX',
      parentId: sub,
    });
    expect(moveTop.statusCode).toBe(400);

    const list = z
      .array(costCategorySchema)
      .parse((await get(finance, '/api/v1/cost-categories')).json());
    expect(list.find((c) => c.id === top)).toMatchObject({ code, glCode: '1520', parentId: null });

    expect((await send(budgetAdmin, 'DELETE', `/api/v1/cost-categories/${top}`)).statusCode).toBe(
      409,
    );
    expect((await send(budgetAdmin, 'DELETE', `/api/v1/cost-categories/${sub}`)).statusCode).toBe(
      204,
    );
    expect((await send(budgetAdmin, 'DELETE', `/api/v1/cost-categories/${top}`)).statusCode).toBe(
      204,
    );
  });

  it('readers cannot change categories; others cannot read them', async () => {
    const body = { name: 'x', code: `R${run}`, spendType: 'OPEX' };
    expect((await send(finance, 'POST', '/api/v1/cost-categories', body)).statusCode).toBe(403);
    expect((await get(nobody, '/api/v1/cost-categories')).statusCode).toBe(403);
  });
});

describe('vendors', () => {
  it('create, refuse a duplicate name, link to assets, refuse delete while linked', async () => {
    const taxId = `0105${run}`;
    const name = `Acme ${run}`;
    const vendor = await createId(budgetAdmin, '/api/v1/vendors', {
      name,
      taxId,
      branch: '00000',
      contactEmail: 'Sales@Acme.example',
    });
    const dup = await send(budgetAdmin, 'POST', '/api/v1/vendors', { name: name.toUpperCase() });
    expect(dup.json()).toMatchObject({ code: 'name_taken' });
    // Budget managers alone do not edit vendors.
    expect((await send(finance, 'POST', '/api/v1/vendors', { name: 'x' })).statusCode).toBe(403);

    // Asset editors read the list for the picker.
    const list = z.array(vendorSchema).parse((await get(agent, '/api/v1/vendors')).json());
    expect(list.find((v) => v.id === vendor)).toMatchObject({
      contactEmail: 'sales@acme.example',
    });

    const typeId = await createId(agent, '/api/v1/asset-types', {
      key: `v${run}`,
      name: `Vendor test ${run}`,
    });
    const unknown = await send(agent, 'POST', '/api/v1/assets', {
      assetTag: `VT-${run}-0`,
      name: 'x',
      typeId,
      vendorId: newId(),
    });
    expect(unknown.json()).toMatchObject({ code: 'unknown_reference' });

    const assetId = await createId(agent, '/api/v1/assets', {
      assetTag: `VT-${run}-1`,
      name: 'Laptop',
      typeId,
      vendor: name,
      vendorId: vendor,
    });
    const detail = assetDetailSchema.parse((await get(agent, `/api/v1/assets/${assetId}`)).json());
    expect(detail.vendorId).toBe(vendor);

    // The import links a vendor by tax ID and keeps the text as given.
    const csv = `assetTag,name,type,vendor\nVT-${run}-2,Monitor,v${run},${taxId}\n`;
    const imported = await send(agent, 'POST', '/api/v1/assets/import', { csv, dryRun: false });
    expect(imported.statusCode, imported.body).toBe(200);
    const assets = z
      .array(z.object({ id: z.string() }))
      .parse((await get(agent, `/api/v1/assets?search=VT-${run}-2`)).json());
    const second = assetDetailSchema.parse(
      (await get(agent, `/api/v1/assets/${assets[0]?.id ?? ''}`)).json(),
    );
    expect(second).toMatchObject({ vendor: taxId, vendorId: vendor });

    expect((await send(budgetAdmin, 'DELETE', `/api/v1/vendors/${vendor}`)).statusCode).toBe(409);
  });
});

describe('budget settings and cost centres', () => {
  it('budget managers change budget.* settings only', async () => {
    const ok = await send(budgetAdmin, 'PUT', '/api/v1/settings/budget.fiscalYearStartMonth', {
      value: 1,
    });
    expect(ok.statusCode).toBe(204);
    const bad = await send(budgetAdmin, 'PUT', '/api/v1/settings/budget.vatRates', {
      value: [7.005],
    });
    expect(bad.statusCode).toBe(400);
    const other = await send(budgetAdmin, 'PUT', '/api/v1/settings/general.orgName', {
      value: 'x',
    });
    expect(other.statusCode).toBe(403);
    const list = z
      .array(settingViewSchema)
      .parse((await get(budgetAdmin, '/api/v1/settings')).json());
    expect(list.find((s) => s.key === 'budget.fiscalYearStartMonth')?.value).toBe(1);
    expect(list.find((s) => s.key === 'budget.whtRates')?.value).toEqual([0, 1, 2, 3, 5]);
    await send(budgetAdmin, 'DELETE', '/api/v1/settings/budget.fiscalYearStartMonth');
  });

  it('departments keep a cost centre code', async () => {
    const id = await createId(budgetAdmin, '/api/v1/departments', {
      name: `Cost centre ${run}`,
      costCentreCode: 'CC-100',
    });
    const list = z
      .array(departmentSchema)
      .parse((await get(budgetAdmin, '/api/v1/departments')).json());
    expect(list.find((d) => d.id === id)?.costCentreCode).toBe('CC-100');
  });
});
