// Canned responses: personal vs shared, team scope, sanitising, placeholders.
import { createDatabase, newId, seedDefaults, type Database } from '@itdesk/db';
import { cannedResponseSchema } from '@itdesk/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { z } from 'zod';
import { buildApp } from '../src/app.ts';
import { fillPlaceholders } from '../src/modules/tickets/canned.ts';
import { Actors, as, type Actor } from './actors.ts';
import { testConfig } from './helpers.ts';

const run = newId().slice(-8);
let database: Database;
let app: FastifyInstance;
let agent: Actor;
let colleague: Actor;
let outsider: Actor;
let manager: Actor;
let requester: Actor;
let teamId: string;

const AGENT = ['ticket.read.team', 'ticket.update.team', 'ticket.create'];
const send = (actor: Actor, method: 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) =>
  app.inject(as(actor, { method, url, ...(payload ? { payload } : {}) }));
const list = async (actor: Actor) => {
  const res = await app.inject(as(actor, { method: 'GET', url: '/api/v1/canned-responses' }));
  expect(res.statusCode, res.body).toBe(200);
  return z.array(cannedResponseSchema).parse(res.json());
};
const created = (res: { statusCode: number; body: string; json: () => unknown }) => {
  expect(res.statusCode, res.body).toBe(201);
  return z.object({ id: z.string() }).parse(res.json()).id;
};

beforeAll(async () => {
  database = await createDatabase({ provider: inject('dbProvider'), url: inject('dbUrl') });
  await seedDefaults(database);
  app = await buildApp(testConfig(), {
    database: await createDatabase({ provider: inject('dbProvider'), url: inject('dbUrl') }),
    authRateLimits: { login: 10_000, reset: 10_000 },
  });
  const actors = new Actors(app, database);
  agent = await actors.create(AGENT);
  colleague = await actors.create(AGENT);
  outsider = await actors.create(AGENT);
  manager = await actors.create([...AGENT, 'canned.manage']);
  requester = await actors.create(['ticket.create', 'ticket.read.own']);
  teamId = newId();
  await database.client.team.create({ data: { id: teamId, name: `Canned ${run}` } });
  await database.client.teamMember.createMany({
    data: [agent.id, colleague.id, manager.id].map((userId) => ({ teamId, userId })),
  });
});

afterAll(async () => {
  await app.close();
  await database.disconnect();
});

describe('fillPlaceholders', () => {
  it('escapes values and keeps unknown names', () => {
    expect(
      fillPlaceholders('<p>Hi {{ requester.firstName }}, {{nope}}</p>', {
        'requester.firstName': '<b>Ann</b>',
      }),
    ).toBe('<p>Hi &lt;b&gt;Ann&lt;/b&gt;, {{nope}}</p>');
  });
});

describe('canned responses', () => {
  it('keeps personal ones to their owner', async () => {
    const id = created(
      await send(agent, 'POST', '/api/v1/canned-responses', {
        title: `Mine ${run}`,
        bodyHtml: '<p>Hello</p><script>x()</script>',
      }),
    );
    const own = (await list(agent)).find((c) => c.id === id);
    expect(own).toMatchObject({ canEdit: true, isShared: false, bodyHtml: '<p>Hello</p>' });
    expect((await list(colleague)).some((c) => c.id === id)).toBe(false);
    expect((await send(colleague, 'DELETE', `/api/v1/canned-responses/${id}`)).statusCode).toBe(
      404,
    );
    expect((await send(agent, 'DELETE', `/api/v1/canned-responses/${id}`)).statusCode).toBe(204);
    expect((await list(agent)).some((c) => c.id === id)).toBe(false);
  });

  it('shares with a team only through canned.manage', async () => {
    const denied = await send(agent, 'POST', '/api/v1/canned-responses', {
      title: 'Shared',
      bodyHtml: '<p>x</p>',
      isShared: true,
    });
    expect(denied.statusCode).toBe(403);
    const id = created(
      await send(manager, 'POST', '/api/v1/canned-responses', {
        title: `Team ${run}`,
        bodyHtml: '<p>Team reply</p>',
        isShared: true,
        teamId,
      }),
    );
    const seen = (await list(colleague)).find((c) => c.id === id);
    expect(seen).toMatchObject({ canEdit: false, teamId });
    expect((await list(outsider)).some((c) => c.id === id)).toBe(false);
    const edit = await send(colleague, 'PUT', `/api/v1/canned-responses/${id}`, {
      title: 'Changed',
      bodyHtml: '<p>y</p>',
      isShared: true,
      teamId,
    });
    expect(edit.statusCode).toBe(403);
    expect(
      (await app.inject(as(requester, { method: 'GET', url: '/api/v1/canned-responses' })))
        .statusCode,
    ).toBe(403);
  });

  it('fills placeholders for a ticket', async () => {
    await database.client.user.update({
      where: { id: requester.id },
      data: { firstName: 'Somchai' },
    });
    const ticket = created(
      await app.inject(
        as(requester, {
          method: 'POST',
          url: '/api/v1/tickets',
          payload: { title: 'Mouse broken', descriptionHtml: '' },
        }),
      ),
    );
    await database.client.ticket.update({ where: { id: ticket }, data: { teamId } });
    const id = created(
      await send(agent, 'POST', '/api/v1/canned-responses', {
        title: `Greeting ${run}`,
        bodyHtml: '<p>Hi {{requester.firstName}}, about {{ticket.number}}: {{ticket.title}}</p>',
      }),
    );
    const res = await send(agent, 'POST', `/api/v1/canned-responses/${id}/render`, {
      ticketId: ticket,
    });
    expect(res.statusCode, res.body).toBe(200);
    const { html } = z.object({ html: z.string() }).parse(res.json());
    expect(html).toMatch(/^<p>Hi Somchai, about INC-\d{4}-\d{5}: Mouse broken<\/p>$/);
    // A ticket the agent cannot see is not found.
    const hidden = created(
      await app.inject(
        as(requester, {
          method: 'POST',
          url: '/api/v1/tickets',
          payload: { title: 'Other', descriptionHtml: '' },
        }),
      ),
    );
    const blocked = await send(agent, 'POST', `/api/v1/canned-responses/${id}/render`, {
      ticketId: hidden,
    });
    expect(blocked.statusCode).toBe(404);
  });
});
