// Identity check before Resolve (FR-TKT-12, ADR-012). Runs on all three databases in CI.
import { createDatabase, newId, seedDefaults, type Database } from '@itdesk/db';
import {
  auditLogPageSchema,
  categorySchema,
  ticketBulkResultSchema,
  ticketDetailSchema,
  ticketStatusSchema,
} from '@itdesk/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import { z } from 'zod';
import { buildApp, type AppServices } from '../src/app.ts';
import { Actors, as, type Actor } from './actors.ts';
import { testConfig } from './helpers.ts';

const ENABLED = 'security.identityCheck.enabled';
const run = newId().slice(-8);
let database: Database;
let app: FastifyInstance;
let services: AppServices;
let agent: Actor;
let otherAgent: Actor;
let requester: Actor;
let admin: Actor;
let teamId: string;
let checked: string;
let unchecked: string;
let resolvedId: string;
let openId: string;

const send = (actor: Actor, method: 'POST' | 'PUT' | 'PATCH', url: string, payload: object) =>
  app.inject(as(actor, { method, url, payload }));
const get = (actor: Actor, url: string) => app.inject(as(actor, { method: 'GET', url }));
const idOf = (res: { json: () => unknown }) => z.object({ id: z.string() }).parse(res.json()).id;

const newTicket = async (categoryId: string | null) =>
  idOf(
    await send(agent, 'POST', '/api/v1/tickets', {
      title: 'Reset my password',
      requesterId: requester.id,
      categoryId,
      teamId,
      assigneeId: agent.id,
    }),
  );
const detail = async (actor: Actor, id: string) =>
  ticketDetailSchema.parse((await get(actor, `/api/v1/tickets/${id}`)).json());
const resolution = () => ({
  statusId: resolvedId,
  resolutionCode: 'FIXED',
  resolutionNote: 'New password set',
});
const resolve = (id: string) => send(agent, 'PUT', `/api/v1/tickets/${id}/status`, resolution());
const verify = (actor: Actor, id: string, method = 'Callback') =>
  send(actor, 'PUT', `/api/v1/tickets/${id}/identity`, { method });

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
  const work = ['ticket.create', 'ticket.read.team', 'ticket.update.team'];
  agent = await actors.create(work);
  otherAgent = await actors.create(work);
  requester = await actors.create(['ticket.create', 'ticket.read.own']);
  admin = await actors.create(['settings.servicedesk.write', 'auditlog.read']);
  teamId = newId();
  await database.client.team.create({ data: { id: teamId, name: `Identity ${run}` } });
  await database.client.teamMember.create({ data: { teamId, userId: agent.id } });
  const category = async (name: string, identityCheckRequired: boolean) =>
    idOf(
      await send(admin, 'POST', '/api/v1/categories', {
        name: `${name} ${run}`,
        identityCheckRequired,
      }),
    );
  checked = await category('Checked', true);
  unchecked = await category('Unchecked', false);
  const statuses = z
    .array(ticketStatusSchema)
    .parse((await get(agent, '/api/v1/ticket-statuses')).json());
  resolvedId = statuses.find((s) => s.key === 'resolved')?.id ?? '';
  openId = statuses.find((s) => s.key === 'open')?.id ?? '';
});

beforeEach(() => services.settings.set(ENABLED, true, null));

afterAll(async () => {
  await services.settings.reset(ENABLED, null);
  await app.close();
  await database.disconnect();
});

describe('identity check', () => {
  it('seeds two ticked sub-categories and points the catalogue items at them', async () => {
    const all = z.array(categorySchema).parse((await get(admin, '/api/v1/categories')).json());
    const parent = all.find((c) => c.name === 'Account & Access');
    expect(parent?.identityCheckRequired).toBe(false);
    for (const name of ['Password reset', 'Access request']) {
      const child = all.find((c) => c.name === name);
      expect(child).toMatchObject({ parentId: parent?.id, identityCheckRequired: true });
      const item = await database.client.catalogItem.findFirst({ where: { name } });
      expect(item?.categoryId).toBe(child?.id);
    }
    const leaver = await database.client.catalogItem.findFirst({
      where: { name: 'Leaver offboarding' },
    });
    expect(leaver?.categoryId).toBe(parent?.id);
  });

  it('asks only when the rule is on and the category is ticked', async () => {
    const plain = await newTicket(unchecked);
    expect((await detail(agent, plain)).identityCheck).toBeNull();
    expect((await resolve(plain)).statusCode).toBe(204);
    expect((await resolve(await newTicket(null))).statusCode).toBe(204);

    const id = await newTicket(checked);
    expect((await detail(agent, id)).identityCheck).toEqual({
      methods: ['Callback', 'Teams/video', 'In person', 'Manager approval'],
      verified: null,
    });
    // The requester does not see the desk's check.
    expect((await detail(requester, id)).identityCheck).toBeNull();

    await services.settings.set(ENABLED, false, null);
    expect((await detail(agent, id)).identityCheck).toBeNull();
    expect((await resolve(id)).statusCode).toBe(204);
  });

  it('refuses Resolve, one by one and in bulk, until verified; logs who, how and when', async () => {
    const id = await newTicket(checked);
    const refused = await resolve(id);
    expect(refused.statusCode).toBe(409);
    expect(refused.json()).toMatchObject({ code: 'identity_check_required' });
    const bulk = async () =>
      ticketBulkResultSchema.parse(
        (
          await send(agent, 'POST', '/api/v1/tickets/bulk', {
            ids: [id],
            action: { kind: 'status', ...resolution() },
          })
        ).json(),
      ).results;
    expect(await bulk()).toEqual([{ id, ok: false, code: 'identity_check_required' }]);

    const wrong = await verify(agent, id, 'Guess');
    expect(wrong.statusCode).toBe(400);
    expect(wrong.json()).toMatchObject({ code: 'invalid_identity_method' });
    expect((await verify(requester, id)).statusCode).toBe(403);
    expect((await verify(otherAgent, id)).statusCode).toBe(404);

    expect((await verify(agent, id)).statusCode).toBe(204);
    expect((await detail(agent, id)).identityCheck?.verified).toMatchObject({
      method: 'Callback',
      by: { id: agent.id },
    });
    const log = auditLogPageSchema.parse(
      (await get(admin, `/api/v1/audit-log?action=ticket.identity_verified&entityId=${id}`)).json(),
    );
    expect(log.items).toHaveLength(1);
    expect(log.items[0]).toMatchObject({
      actorId: agent.id,
      entity: 'Ticket',
      details: { method: 'Callback' },
    });
    expect(await bulk()).toEqual([{ id, ok: true, code: null }]);
  });

  it('follows a category set later (phone, email)', async () => {
    const id = await newTicket(null);
    await send(agent, 'PATCH', `/api/v1/tickets/${id}`, { categoryId: checked });
    expect((await resolve(id)).json()).toMatchObject({ code: 'identity_check_required' });
  });

  it('needs a new check after a reopen or a change of person', async () => {
    const id = await newTicket(checked);
    await verify(agent, id);
    await send(agent, 'PATCH', `/api/v1/tickets/${id}`, { onBehalfOfId: otherAgent.id });
    expect((await resolve(id)).statusCode).toBe(409);

    await verify(agent, id);
    expect((await resolve(id)).statusCode).toBe(204);
    await send(agent, 'PUT', `/api/v1/tickets/${id}/status`, { statusId: openId });
    expect((await resolve(id)).statusCode).toBe(409);

    await verify(agent, id);
    expect((await resolve(id)).statusCode).toBe(204);
    const reopened = await send(requester, 'POST', `/api/v1/tickets/${id}/reopen`, {
      bodyHtml: '<p>Still locked out</p>',
    });
    expect(reopened.statusCode, reopened.body).toBeLessThan(300);
    expect((await resolve(id)).statusCode).toBe(409);
  });
});
