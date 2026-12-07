// Agent workspace API: bulk actions and the live (SSE) feed.
import { createDatabase, newId, seedDefaults, type Database } from '@itdesk/db';
import { ticketBulkResultSchema, ticketDetailSchema, ticketStatusSchema } from '@itdesk/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { z } from 'zod';
import { buildApp } from '../src/app.ts';
import { SESSION_COOKIE } from '../src/modules/identity/routes.ts';
import { Actors, as, type Actor } from './actors.ts';
import { testConfig } from './helpers.ts';

const run = newId().slice(-8);
let database: Database;
let app: FastifyInstance;
let baseUrl: string;
let requester: Actor;
let agent: Actor;
let outsider: Actor;
let teamId: string;
let otherTeamId: string;

const AGENT = ['ticket.create', 'ticket.read.team', 'ticket.update.team', 'ticket.internal.read'];

async function newTicket(team: string): Promise<string> {
  const res = await app.inject(
    as(requester, {
      method: 'POST',
      url: '/api/v1/tickets',
      payload: { title: `Bulk ${run}`, descriptionHtml: '<p>x</p>' },
    }),
  );
  expect(res.statusCode, res.body).toBe(201);
  const { id } = z.object({ id: z.string() }).parse(res.json());
  await database.client.ticket.update({ where: { id }, data: { teamId: team } });
  return id;
}

beforeAll(async () => {
  database = await createDatabase({ provider: inject('dbProvider'), url: inject('dbUrl') });
  await seedDefaults(database);
  app = await buildApp(testConfig(), {
    database: await createDatabase({ provider: inject('dbProvider'), url: inject('dbUrl') }),
    authRateLimits: { login: 10_000, reset: 10_000 },
  });
  const actors = new Actors(app, database);
  requester = await actors.create(['ticket.create', 'ticket.read.own']);
  agent = await actors.create(AGENT);
  outsider = await actors.create(AGENT);
  teamId = newId();
  otherTeamId = newId();
  await database.client.team.createMany({
    data: [
      { id: teamId, name: `Desk ${run}` },
      { id: otherTeamId, name: `Other ${run}` },
    ],
  });
  await database.client.teamMember.createMany({
    data: [
      { teamId, userId: agent.id },
      { teamId: otherTeamId, userId: outsider.id },
    ],
  });
  await app.listen({ port: 0, host: '127.0.0.1' });
  const address = app.server.address();
  if (!address || typeof address === 'string') throw new Error('no port');
  baseUrl = `http://127.0.0.1:${String(address.port)}`;
});

afterAll(async () => {
  await app.close();
  await database.disconnect();
});

describe('bulk', () => {
  it('changes what it may and reports the rest per ticket', async () => {
    const mine = await newTicket(teamId);
    const theirs = await newTicket(otherTeamId);
    const res = await app.inject(
      as(agent, {
        method: 'POST',
        url: '/api/v1/tickets/bulk',
        payload: {
          ids: [mine, theirs],
          action: { kind: 'assign', teamId, assigneeId: agent.id },
        },
      }),
    );
    expect(res.statusCode, res.body).toBe(200);
    expect(ticketBulkResultSchema.parse(res.json()).results).toEqual([
      { id: mine, ok: true, code: null },
      { id: theirs, ok: false, code: 'not_found' },
    ]);
    const detail = ticketDetailSchema.parse(
      (await app.inject(as(agent, { method: 'GET', url: `/api/v1/tickets/${mine}` }))).json(),
    );
    expect(detail.assignee?.id).toBe(agent.id);
    expect(detail.status.category).toBe('OPEN');
  });

  it('sets priority and status in bulk', async () => {
    const a = await newTicket(teamId);
    const b = await newTicket(teamId);
    const priority = await app.inject(
      as(agent, {
        method: 'POST',
        url: '/api/v1/tickets/bulk',
        payload: { ids: [a, b], action: { kind: 'priority', priority: 'P1', reason: 'Outage' } },
      }),
    );
    expect(ticketBulkResultSchema.parse(priority.json()).results.every((r) => r.ok)).toBe(true);
    const statuses = z
      .array(ticketStatusSchema)
      .parse(
        (await app.inject(as(agent, { method: 'GET', url: '/api/v1/ticket-statuses' }))).json(),
      );
    const cancelled = statuses.find((s) => s.key === 'cancelled');
    const status = await app.inject(
      as(agent, {
        method: 'POST',
        url: '/api/v1/tickets/bulk',
        payload: { ids: [a], action: { kind: 'status', statusId: cancelled?.id } },
      }),
    );
    expect(ticketBulkResultSchema.parse(status.json()).results[0]?.ok).toBe(true);
  });

  it('keeps each ticket team when taking without a team', async () => {
    const id = await newTicket(teamId);
    const res = await app.inject(
      as(agent, {
        method: 'POST',
        url: '/api/v1/tickets/bulk',
        payload: { ids: [id], action: { kind: 'assign', assigneeId: agent.id } },
      }),
    );
    expect(ticketBulkResultSchema.parse(res.json()).results[0]?.ok).toBe(true);
    const detail = ticketDetailSchema.parse(
      (await app.inject(as(agent, { method: 'GET', url: `/api/v1/tickets/${id}` }))).json(),
    );
    expect(detail.teamId).toBe(teamId);
    expect(detail.assignee?.id).toBe(agent.id);
  });

  it('needs work permission', async () => {
    const res = await app.inject(
      as(requester, {
        method: 'POST',
        url: '/api/v1/tickets/bulk',
        payload: { ids: [newId()], action: { kind: 'priority', priority: 'P1', reason: 'x' } },
      }),
    );
    expect(res.statusCode).toBe(403);
  });
});

/** Open the stream as `actor` and collect `ticket` events until `stop()`. */
async function listen(actor: Actor) {
  const controller = new AbortController();
  const res = await fetch(`${baseUrl}/api/v1/tickets/live`, {
    headers: { cookie: `${SESSION_COOKIE}=${actor.cookie}` },
    signal: controller.signal,
  });
  expect(res.status).toBe(200);
  expect(res.headers.get('content-type')).toContain('text/event-stream');
  const reader = (res.body as ReadableStream<Uint8Array>).getReader();
  const decoder = new TextDecoder();
  const seen: { ticketId: string; kind: string }[] = [];
  let buffer = '';
  const pump = (async () => {
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) return;
        buffer += decoder.decode(value, { stream: true });
        let cut = buffer.indexOf('\n\n');
        while (cut >= 0) {
          const block = buffer.slice(0, cut);
          buffer = buffer.slice(cut + 2);
          const data = /^data: (.*)$/m.exec(block)?.[1];
          if (block.startsWith('event: ticket') && data) {
            seen.push(z.object({ ticketId: z.string(), kind: z.string() }).parse(JSON.parse(data)));
          }
          cut = buffer.indexOf('\n\n');
        }
      }
    } catch {
      // aborted
    }
  })();
  return {
    seen,
    stop: async () => {
      controller.abort();
      await pump;
    },
  };
}

async function waitFor(check: () => boolean, ms = 3000): Promise<void> {
  const until = Date.now() + ms;
  while (!check()) {
    if (Date.now() > until) throw new Error('timed out');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

describe('live feed', () => {
  it('tells listeners about tickets they may see, without content', async () => {
    const mine = await listen(agent);
    const other = await listen(outsider);
    try {
      const id = await newTicket(teamId);
      const comment = await app.inject(
        as(agent, {
          method: 'POST',
          url: `/api/v1/tickets/${id}/comments`,
          payload: { bodyHtml: '<p>on it</p>' },
        }),
      );
      expect(comment.statusCode, comment.body).toBe(201);
      await waitFor(() => mine.seen.some((m) => m.ticketId === id && m.kind === 'commented'));
      expect(Object.keys(mine.seen[0] ?? {}).sort()).toEqual(['kind', 'ticketId']);
      // Give the other listener the same chance, then check it heard nothing of this ticket.
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(other.seen.filter((m) => m.ticketId === id)).toEqual([]);
    } finally {
      await mine.stop();
      await other.stop();
    }
  });

  it('is for the desk only', async () => {
    const res = await app.inject(as(requester, { method: 'GET', url: '/api/v1/tickets/live' }));
    expect(res.statusCode).toBe(403);
  });
});
