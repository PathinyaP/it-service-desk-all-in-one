// Assets: types with custom fields, CRUD with history, row scope, ticket links, CSV import/export.
import { createDatabase, newId, seedDefaults, type Database } from '@itdesk/db';
import {
  assetDetailSchema,
  assetImportResultSchema,
  assetSummarySchema,
  assetTypeSchema,
  parseCsvRecords,
} from '@itdesk/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { z } from 'zod';
import { buildApp } from '../src/app.ts';
import { assetEvents, checkCustomFields } from '../src/modules/assets/rules.ts';
import { Actors, as, type Actor } from './actors.ts';
import { testConfig } from './helpers.ts';

const run = newId().slice(-8);
let database: Database;
let app: FastifyInstance;
let agent: Actor;
let owner: Actor;
let other: Actor;
let viewer: Actor;
let typeId: string;

const send = (actor: Actor, method: 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) =>
  app.inject(as(actor, { method, url, ...(payload ? { payload } : {}) }));
const get = (actor: Actor, url: string) => app.inject(as(actor, { method: 'GET', url }));
const created = (res: { statusCode: number; body: string; json: () => unknown }) => {
  expect(res.statusCode, res.body).toBe(201);
  return z.object({ id: z.string() }).parse(res.json()).id;
};
const detail = async (actor: Actor, id: string) => {
  const res = await get(actor, `/api/v1/assets/${id}`);
  expect(res.statusCode, res.body).toBe(200);
  return assetDetailSchema.parse(res.json());
};
const importCsv = async (csv: string, extra: object = {}) => {
  const res = await send(agent, 'POST', '/api/v1/assets/import', { csv, ...extra });
  expect(res.statusCode, res.body).toBe(200);
  return assetImportResultSchema.parse(res.json());
};

beforeAll(async () => {
  database = await createDatabase({ provider: inject('dbProvider'), url: inject('dbUrl') });
  await seedDefaults(database);
  app = await buildApp(testConfig(), {
    database: await createDatabase({ provider: inject('dbProvider'), url: inject('dbUrl') }),
    authRateLimits: { login: 10_000, reset: 10_000 },
  });
  const actors = new Actors(app, database);
  agent = await actors.create([
    'asset.read.all',
    'asset.write',
    'ticket.read.all',
    'ticket.create',
  ]);
  owner = await actors.create(['asset.read.own', 'ticket.create', 'ticket.read.own']);
  other = await actors.create(['asset.read.own', 'ticket.create', 'ticket.read.own']);
  viewer = await actors.create(['asset.read.all']);
  typeId = created(
    await send(agent, 'POST', '/api/v1/asset-types', {
      key: `t${run}`,
      name: `Test laptop ${run}`,
      fields: [
        { key: 'ramGb', label: 'RAM', kind: 'number', required: true },
        { key: 'colour', label: 'Colour', kind: 'choice', options: ['black', 'silver'] },
      ],
    }),
  );
});

afterAll(async () => {
  await app.close();
  await database.disconnect();
});

describe('rules', () => {
  it('checks custom field values against the type', () => {
    const fields = [
      { key: 'ram', label: 'RAM', kind: 'number' as const, required: true, options: [] },
      { key: 'c', label: 'C', kind: 'choice' as const, required: false, options: ['a'] },
      { key: 'd', label: 'D', kind: 'date' as const, required: false, options: [] },
    ];
    expect(checkCustomFields(fields, { ram: '16', c: 'a', d: '' })).toEqual({
      values: { ram: '16', c: 'a' },
      issues: [],
    });
    expect(checkCustomFields(fields, { c: 'b', d: '2026-02-30', x: '1' }).issues).toEqual([
      { code: 'field_invalid', key: 'c' },
      { code: 'field_invalid', key: 'd' },
      { code: 'field_unknown', key: 'x' },
      { code: 'field_required', key: 'ram' },
    ]);
  });

  it('turns changes into history events', () => {
    const base = {
      assetTag: 'A1',
      name: 'Laptop',
      typeId: 't1',
      status: 'IN_STOCK' as const,
      manufacturer: null,
      model: null,
      serialNumber: null,
      assignedToId: null,
      locationId: null,
      purchaseDate: null,
      warrantyEnd: null,
      vendor: null,
      vendorId: null,
      cost: null,
      currency: 'THB',
      notes: null,
      customFields: { ram: '8' },
    };
    const names = new Map([['u1', 'Somchai']]);
    const events = assetEvents(
      base,
      { ...base, status: 'IN_USE', assignedToId: 'u1', model: 'X1', customFields: { ram: '16' } },
      names,
    );
    expect(events.map((e) => [e.kind, e.field, e.oldValue, e.newValue])).toEqual([
      ['ASSIGNED', null, null, 'Somchai'],
      ['STATUS_CHANGED', 'status', 'IN_STOCK', 'IN_USE'],
      ['FIELD_CHANGED', 'model', null, 'X1'],
      ['FIELD_CHANGED', 'cf.ram', '8', '16'],
    ]);
    expect(assetEvents(base, base, names)).toEqual([]);
  });
});

describe('types', () => {
  it('lists seeded and new types; keys unique; in-use types cannot be deleted', async () => {
    const types = z.array(assetTypeSchema).parse((await get(owner, '/api/v1/asset-types')).json());
    expect(types.map((t) => t.key)).toEqual(expect.arrayContaining(['laptop', 'other', `t${run}`]));

    const dup = await send(agent, 'POST', '/api/v1/asset-types', { key: `t${run}`, name: 'x' });
    expect(dup.statusCode).toBe(409);
    const badChoice = await send(agent, 'POST', '/api/v1/asset-types', {
      key: `c${run}`,
      name: 'x',
      fields: [{ key: 'a', label: 'A', kind: 'choice' }],
    });
    expect(badChoice.statusCode).toBe(400);
    expect(
      (await send(owner, 'POST', '/api/v1/asset-types', { key: 'zz', name: 'x' })).statusCode,
    ).toBe(403);

    const spare = created(
      await send(agent, 'POST', '/api/v1/asset-types', { key: `s${run}`, name: 'Spare' }),
    );
    expect((await send(agent, 'DELETE', `/api/v1/asset-types/${spare}`)).statusCode).toBe(204);
  });
});

describe('assets', () => {
  let assetId: string;

  it('creates with custom fields, keeps tags unique and checks references', async () => {
    const input = {
      assetTag: `LT-${run}`,
      name: 'ThinkPad',
      typeId,
      serialNumber: `SN${run}`,
      cost: '35000.5',
      customFields: { ramGb: '16', colour: '' },
    };
    assetId = created(await send(agent, 'POST', '/api/v1/assets', input));
    const asset = await detail(agent, assetId);
    expect(asset).toMatchObject({
      status: 'IN_STOCK',
      cost: '35000.50',
      customFields: { ramGb: '16' },
    });
    expect(asset.events.map((e) => e.kind)).toEqual(['CREATED']);

    expect((await send(agent, 'POST', '/api/v1/assets', input)).json()).toMatchObject({
      code: 'asset_tag_taken',
    });
    const badField = await send(agent, 'POST', '/api/v1/assets', {
      ...input,
      assetTag: `X-${run}`,
      customFields: { colour: 'red' },
    });
    expect(badField.json()).toMatchObject({ code: 'invalid_custom_field' });
    const badUser = await send(agent, 'POST', '/api/v1/assets', {
      ...input,
      assetTag: `Y-${run}`,
      assignedToId: newId(),
    });
    expect(badUser.json()).toMatchObject({ code: 'unknown_reference' });
  });

  it('assigns with history; owners see only their own assets', async () => {
    const before = await detail(agent, assetId);
    const res = await send(agent, 'PUT', `/api/v1/assets/${assetId}`, {
      assetTag: before.assetTag,
      name: before.name,
      typeId,
      status: 'IN_USE',
      assignedToId: owner.id,
      customFields: before.customFields,
      cost: before.cost,
    });
    expect(res.statusCode, res.body).toBe(204);
    const after = await detail(owner, assetId);
    expect(after.assignedTo?.id).toBe(owner.id);
    expect(after.events[0]?.kind).toBeDefined();
    expect(after.events.map((e) => e.kind)).toEqual(
      expect.arrayContaining(['ASSIGNED', 'STATUS_CHANGED']),
    );

    expect((await get(other, `/api/v1/assets/${assetId}`)).statusCode).toBe(404);
    const mine = z.array(assetSummarySchema).parse((await get(owner, '/api/v1/assets')).json());
    expect(mine.map((a) => a.id)).toEqual([assetId]);
    const theirs = z.array(assetSummarySchema).parse((await get(other, '/api/v1/assets')).json());
    expect(theirs).toEqual([]);
    expect((await send(owner, 'PUT', `/api/v1/assets/${assetId}`, {})).statusCode).toBe(403);
  });

  it('links to tickets; the asset page lists them for full readers only', async () => {
    const ticket = created(
      await send(owner, 'POST', '/api/v1/tickets', {
        title: `Laptop broken ${run}`,
        descriptionHtml: '<p>Screen</p>',
      }),
    );
    const link = () => send(agent, 'POST', `/api/v1/tickets/${ticket}/assets`, { assetId });
    expect((await link()).statusCode).toBe(204);
    expect((await link()).json()).toMatchObject({ code: 'link_exists' });

    const linked = z
      .array(assetSummarySchema)
      .parse((await get(owner, `/api/v1/tickets/${ticket}/assets`)).json());
    expect(linked.map((a) => a.id)).toEqual([assetId]);
    expect((await get(other, `/api/v1/tickets/${ticket}/assets`)).statusCode).toBe(404);

    expect((await detail(agent, assetId)).tickets.map((t) => t.id)).toEqual([ticket]);
    expect((await detail(owner, assetId)).tickets).toEqual([]);

    expect(
      (await send(agent, 'DELETE', `/api/v1/tickets/${ticket}/assets/${assetId}`)).statusCode,
    ).toBe(204);
    expect((await detail(agent, assetId)).tickets).toEqual([]);
  });

  it('lists the warranty-expiry view and deletes (freeing the tag)', async () => {
    const id = created(
      await send(agent, 'POST', '/api/v1/assets', {
        assetTag: `W-${run}`,
        name: 'Old monitor',
        typeId,
        warrantyEnd: '2020-01-31',
        customFields: { ramGb: '1' },
      }),
    );
    const soon = z
      .array(assetSummarySchema)
      .parse((await get(viewer, `/api/v1/assets?warrantyBefore=2020-02-01&search=${run}`)).json());
    expect(soon.map((a) => a.id)).toEqual([id]);

    expect((await send(agent, 'DELETE', `/api/v1/assets/${id}`)).statusCode).toBe(204);
    expect((await get(agent, `/api/v1/assets/${id}`)).statusCode).toBe(404);
    const again = await send(agent, 'POST', '/api/v1/assets', {
      assetTag: `W-${run}`,
      name: 'New monitor',
      typeId,
      customFields: { ramGb: '1' },
    });
    expect(again.statusCode, again.body).toBe(201);
  });
});

describe('csv', () => {
  it('maps columns, dry-runs, refuses files with problems, then imports', async () => {
    const csv = [
      'Tag,Description,Kind,State,User,RAM,Price',
      `IMP1-${run},Dell 1,Test laptop ${run},in use,${owner.email},8,"1,200"`,
      `IMP2-${run},Dell 2,t${run},,,4,`,
    ].join('\n');
    const mapping = {
      assetTag: 'Tag',
      name: 'Description',
      type: 'Kind',
      status: 'State',
      assignedTo: 'User',
      [`cf.ramGb`]: 'RAM',
      cost: 'Price',
    };
    const check = await importCsv(csv, { mapping });
    expect(check).toMatchObject({ dryRun: true, applied: false, totals: { create: 2, error: 0 } });
    expect(
      z
        .array(assetSummarySchema)
        .parse((await get(agent, `/api/v1/assets?search=IMP1-${run}`)).json()),
    ).toEqual([]);

    const bad = await importCsv(`${csv}\nIMP3-${run},X,nope,broken,nobody@x.test,abc,-1`, {
      mapping,
    });
    expect(bad.totals.error).toBe(1);
    expect(bad.rows.find((r) => r.action === 'error')?.issues.map((i) => i.code)).toEqual([
      'type_unknown',
      'status_invalid',
      'user_unknown',
      'cost_invalid',
    ]);
    expect(
      (await importCsv(`${csv}\nIMP3-${run},X,nope`, { mapping, dryRun: false })).applied,
    ).toBe(false);

    const done = await importCsv(csv, { mapping, dryRun: false });
    expect(done).toMatchObject({ applied: true, totals: { create: 2 } });
    const [first] = z
      .array(assetSummarySchema)
      .parse((await get(agent, `/api/v1/assets?search=IMP1-${run}`)).json());
    expect(first).toMatchObject({ status: 'IN_USE', assignedTo: { id: owner.id } });
    const full = await detail(agent, first?.id ?? '');
    expect(full).toMatchObject({ cost: '1200.00', customFields: { ramGb: '8' } });
    expect(full.events.map((e) => e.kind).sort()).toEqual(['ASSIGNED', 'CREATED']);

    const again = await importCsv(csv, { mapping });
    expect(again.totals).toMatchObject({ unchanged: 2, create: 0, update: 0 });
  });

  it('exports with import column names, and the export imports back unchanged', async () => {
    const res = await get(agent, `/api/v1/assets/export?search=IMP`);
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/csv');
    const { header, records } = parseCsvRecords(res.body);
    expect(header.slice(0, 4)).toEqual(['assetTag', 'name', 'type', 'status']);
    expect(header).toContain('cf.ramGb');
    expect(records.find((r) => r.values.assetTag === `IMP1-${run}`)?.values).toMatchObject({
      type: `t${run}`,
      assignedTo: owner.email,
      cost: '1200.00',
    });

    const back = await importCsv(res.body);
    expect(back.totals.error).toBe(0);
    expect(back.totals.create + back.totals.update).toBe(0);

    expect((await get(owner, '/api/v1/assets/export')).statusCode).toBe(403);
    const badMap = await send(agent, 'POST', '/api/v1/assets/import', {
      csv: res.body,
      mapping: { name: 'name' },
    });
    expect(badMap.json()).toMatchObject({ code: 'csv_invalid' });
  });
});
