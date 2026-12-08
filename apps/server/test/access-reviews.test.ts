// Access review campaigns: snapshot, reviewers, decisions, follow-up tickets, close, evidence.
import { createDatabase, newId, seedDefaults, type Database } from '@itdesk/db';
import {
  accessReviewDetailSchema,
  accessReviewItemSchema,
  accessReviewSummarySchema,
} from '@itdesk/shared';
import ExcelJS from 'exceljs';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { z } from 'zod';
import { buildApp } from '../src/app.ts';
import { Actors, as, type Actor } from './actors.ts';
import { testConfig } from './helpers.ts';

const run = newId().slice(-8);
let database: Database;
let app: FastifyInstance;
let admin: Actor;
let owner: Actor;
let boss: Actor;
let staff: Actor;
let systemId: string;

const send = (actor: Actor, method: 'POST' | 'PUT', url: string, payload?: object) =>
  app.inject(as(actor, { method, url, ...(payload ? { payload } : {}) }));
const get = (actor: Actor, url: string) => app.inject(as(actor, { method: 'GET', url }));
const created = (res: { statusCode: number; body: string; json: () => unknown }) => {
  expect(res.statusCode, res.body).toBe(201);
  return z.object({ id: z.string() }).parse(res.json()).id;
};
const ok = (res: { statusCode: number; body: string }) => {
  expect(res.statusCode, res.body).toBe(204);
};
const campaign = async (id: string) => {
  const res = await get(admin, `/api/v1/access-reviews/${id}`);
  expect(res.statusCode, res.body).toBe(200);
  return accessReviewDetailSchema.parse(res.json());
};
const mine = async (actor: Actor) => {
  const res = await get(actor, '/api/v1/my-access-reviews');
  expect(res.statusCode, res.body).toBe(200);
  return z.array(accessReviewItemSchema).parse(res.json());
};
const newCampaign = (body: object) =>
  send(admin, 'POST', '/api/v1/access-reviews', {
    name: `Review ${run}`,
    dueAt: '2027-01-31',
    ...body,
  });

beforeAll(async () => {
  database = await createDatabase({ provider: inject('dbProvider'), url: inject('dbUrl') });
  await seedDefaults(database);
  app = await buildApp(testConfig(), {
    database: await createDatabase({ provider: inject('dbProvider'), url: inject('dbUrl') }),
    authRateLimits: { login: 10_000, reset: 10_000 },
  });
  const actors = new Actors(app, database);
  admin = await actors.create([
    'audit.review.manage',
    'audit.system.write',
    'audit.system.read',
    'audit.access.write',
    'audit.access.read',
    'ticket.read.all',
  ]);
  owner = await actors.create(['audit.review.decide', 'ticket.create']);
  boss = await actors.create(['audit.review.decide', 'ticket.create']);
  staff = await actors.create([]);

  systemId = created(
    await send(admin, 'POST', '/api/v1/systems', {
      name: `Payroll ${run}`,
      code: `PAY${run}`,
      category: 'IN_HOUSE',
      businessOwnerId: owner.id,
    }),
  );
  const role = async (name: string, isPrivileged: boolean) =>
    created(await send(admin, 'POST', `/api/v1/systems/${systemId}/roles`, { name, isPrivileged }));
  const adminRole = await role('Admin', true);
  const userRole = await role('User', false);
  const accountId = created(
    await send(admin, 'POST', '/api/v1/system-accounts', {
      systemId,
      accountName: 'staff',
      userId: staff.id,
    }),
  );
  for (const roleId of [adminRole, userRole]) {
    created(await send(admin, 'POST', '/api/v1/access-grants', { accountId, roleId }));
  }
});

afterAll(async () => {
  await app.close();
  await database.disconnect();
});

describe('access review campaigns', () => {
  it('runs a campaign from snapshot to evidence', async () => {
    const id = created(await newCampaign({ scope: { systemIds: [systemId] } }));
    expect((await campaign(id)).status).toBe('DRAFT');
    ok(await send(admin, 'POST', `/api/v1/access-reviews/${id}/start`));
    const started = await campaign(id);
    expect(started.status).toBe('OPEN');
    expect(started.items.map((i) => [i.roleName, i.reviewer.id])).toEqual([
      ['Admin', owner.id],
      ['User', owner.id],
    ]);
    expect(
      (
        await send(admin, 'PUT', `/api/v1/access-reviews/${id}`, { name: 'x', dueAt: '2027-01-31' })
      ).json(),
    ).toMatchObject({ code: 'review_state' });

    const items = (await mine(owner)).filter((i) => i.campaignId === id);
    const [privileged, plain] = items;
    if (!privileged || !plain) throw new Error('items missing');
    const decide = (actor: Actor, body: object) =>
      send(actor, 'POST', '/api/v1/access-review-decisions', body);
    expect((await decide(boss, { itemIds: [plain.id], decision: 'KEEP' })).statusCode).toBe(400);
    ok(await decide(owner, { itemIds: [plain.id], decision: 'KEEP' }));
    expect((await decide(owner, { itemIds: [privileged.id], decision: 'REMOVE' })).statusCode).toBe(
      400,
    );
    ok(
      await decide(owner, { itemIds: [privileged.id], decision: 'REMOVE', comment: 'Moved team' }),
    );
    expect(
      (await decide(owner, { itemIds: [plain.id], decision: 'REMOVE', comment: 'x' })).json(),
    ).toMatchObject({ code: 'review_decided' });

    const decided = await campaign(id);
    const ticket = decided.items.find((i) => i.id === privileged.id)?.followUpTicket;
    expect(ticket?.number).toBeTruthy();
    expect(decided.totals).toEqual({ items: 2, decided: 2, removals: 1, openFollowUps: 1 });
    const title = await database.client.ticket.findUnique({
      where: { id: ticket?.id ?? '' },
      select: { title: true, requesterId: true },
    });
    expect(title).toMatchObject({ requesterId: owner.id });
    expect(title?.title).toContain('Remove Admin');

    expect((await send(admin, 'POST', `/api/v1/access-reviews/${id}/close`)).json()).toMatchObject({
      code: 'review_open_items',
      openTickets: 1,
    });
    await database.client.ticket.update({
      where: { id: ticket?.id ?? '' },
      data: { statusCategory: 'RESOLVED', resolvedAt: new Date() },
    });
    ok(await send(admin, 'POST', `/api/v1/access-reviews/${id}/close`));
    expect((await campaign(id)).status).toBe('CLOSED');
    expect((await mine(owner)).filter((i) => i.campaignId === id)).toEqual([]);

    const evidence = await get(admin, `/api/v1/access-reviews/${id}/evidence`);
    expect(evidence.statusCode).toBe(200);
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(evidence.rawPayload as unknown as ArrayBuffer);
    const sheet = book.getWorksheet('Items');
    expect(sheet?.getRow(2).getCell(7).value).toBe('REMOVE');
    expect(sheet?.getRow(2).getCell(10).value).toBe(ticket?.number);

    const list = z
      .array(accessReviewSummarySchema)
      .parse((await get(admin, '/api/v1/access-reviews')).json());
    expect(list.find((c) => c.id === id)?.status).toBe('CLOSED');
  });

  it('uses the manager rule, the fallback reviewer and refuses empty scopes', async () => {
    const id = created(
      await newCampaign({
        scope: { systemIds: [systemId], privilegedOnly: true },
        reviewerRule: 'USER_MANAGER',
      }),
    );
    expect((await send(admin, 'POST', `/api/v1/access-reviews/${id}/start`)).json()).toMatchObject({
      code: 'review_no_reviewer',
      missing: 1,
    });
    await database.client.user.update({ where: { id: staff.id }, data: { managerId: boss.id } });
    ok(await send(admin, 'POST', `/api/v1/access-reviews/${id}/start`));
    expect((await campaign(id)).items.map((i) => [i.roleName, i.reviewer.id])).toEqual([
      ['Admin', boss.id],
    ]);
    ok(await send(admin, 'POST', `/api/v1/access-reviews/${id}/cancel`));
    expect((await mine(boss)).filter((i) => i.campaignId === id)).toEqual([]);

    const fallback = created(
      await newCampaign({
        scope: { systemIds: [systemId] },
        reviewerRule: 'USER_MANAGER',
        reviewerId: owner.id,
      }),
    );
    await database.client.user.update({ where: { id: staff.id }, data: { managerId: null } });
    ok(await send(admin, 'POST', `/api/v1/access-reviews/${fallback}/start`));
    expect(new Set((await campaign(fallback)).items.map((i) => i.reviewer.id))).toEqual(
      new Set([owner.id]),
    );

    const empty = created(
      await send(admin, 'POST', '/api/v1/systems', {
        name: `Empty ${run}`,
        code: `EM${run}`,
        category: 'SAAS',
      }),
    );
    const none = created(await newCampaign({ scope: { systemIds: [empty] } }));
    expect(
      (await send(admin, 'POST', `/api/v1/access-reviews/${none}/start`)).json(),
    ).toMatchObject({
      code: 'review_empty',
    });
    expect((await newCampaign({ reviewerRule: 'NAMED' })).statusCode).toBe(400);
    expect(
      (await send(owner, 'POST', '/api/v1/access-reviews', { name: 'x', dueAt: '2027-01-31' }))
        .statusCode,
    ).toBe(403);
  });
});
