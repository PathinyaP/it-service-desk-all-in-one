// Portal actions on own tickets: cancel, accept, reopen (with window), CSAT.
import { createDatabase, newId, seedDefaults, type Database } from '@itdesk/db';
import { ticketDetailSchema, ticketStatusSchema, type TicketStatus } from '@itdesk/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { z } from 'zod';
import { buildApp, type AppServices } from '../src/app.ts';
import { Actors, as, type Actor } from './actors.ts';
import { testConfig } from './helpers.ts';

const run = newId().slice(-8);
let database: Database;
let app: FastifyInstance;
let services: AppServices;
let requester: Actor;
let other: Actor;
let agent: Actor;
let statuses: TicketStatus[];

const post = (actor: Actor, url: string, payload: object = {}) =>
  app.inject(as(actor, { method: 'POST', url, payload }));

async function newTicket(): Promise<string> {
  const res = await post(requester, '/api/v1/tickets', {
    title: `Portal ${run}`,
    descriptionHtml: '<p>VPN down</p>',
  });
  expect(res.statusCode, res.body).toBe(201);
  return z.object({ id: z.string() }).parse(res.json()).id;
}

async function setCategory(id: string, key: string, resolvedAt: Date | null = null) {
  const status = statuses.find((s) => s.key === key);
  if (!status) throw new Error(`no status ${key}`);
  await database.client.ticket.update({
    where: { id },
    data: { statusId: status.id, statusCategory: status.category, resolvedAt },
  });
}

async function detail(id: string) {
  const res = await app.inject(as(requester, { method: 'GET', url: `/api/v1/tickets/${id}` }));
  expect(res.statusCode, res.body).toBe(200);
  return ticketDetailSchema.parse(res.json());
}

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
  requester = await actors.create(['ticket.create', 'ticket.read.own']);
  other = await actors.create(['ticket.create', 'ticket.read.own']);
  agent = await actors.create(['ticket.read.all', 'ticket.update.all']);
  statuses = z
    .array(ticketStatusSchema)
    .parse(
      (await app.inject(as(requester, { method: 'GET', url: '/api/v1/ticket-statuses' }))).json(),
    );
});

afterAll(async () => {
  await services.settings.reset('tickets.reopenDays', null);
  await app.close();
  await database.disconnect();
});

describe('requester actions', () => {
  it('cancels an open ticket, only its own', async () => {
    const id = await newTicket();
    expect((await post(other, `/api/v1/tickets/${id}/cancel`)).statusCode).toBe(404);
    expect((await post(agent, `/api/v1/tickets/${id}/cancel`)).statusCode).toBe(403);
    expect((await post(requester, `/api/v1/tickets/${id}/cancel`)).statusCode).toBe(204);
    const ticket = await detail(id);
    expect(ticket.status.category).toBe('CANCELLED');
    expect(ticket.closedAt).not.toBeNull();
    const again = await post(requester, `/api/v1/tickets/${id}/cancel`);
    expect(again.json()).toMatchObject({ code: 'invalid_status_change' });
  });

  it('accepts a resolved ticket', async () => {
    const id = await newTicket();
    expect((await post(requester, `/api/v1/tickets/${id}/accept`)).statusCode).toBe(409);
    await setCategory(id, 'resolved', new Date());
    expect((await post(requester, `/api/v1/tickets/${id}/accept`)).statusCode).toBe(204);
    expect((await detail(id)).status.category).toBe('CLOSED');
  });

  it('reopens within the window, with a reason', async () => {
    const id = await newTicket();
    await setCategory(id, 'resolved', new Date());
    const blank = await post(requester, `/api/v1/tickets/${id}/reopen`, { bodyHtml: '<p> </p>' });
    expect(blank.statusCode).toBe(400);
    const res = await post(requester, `/api/v1/tickets/${id}/reopen`, {
      bodyHtml: '<p>Still broken</p>',
    });
    expect(res.statusCode, res.body).toBe(204);
    const ticket = await detail(id);
    expect(ticket.status.category).toBe('OPEN');
    expect(ticket.resolvedAt).toBeNull();
    const comments = await app.inject(
      as(requester, { method: 'GET', url: `/api/v1/tickets/${id}/comments` }),
    );
    expect(comments.json()).toHaveLength(1);
  });

  it('refuses to reopen after the window', async () => {
    await services.settings.set('tickets.reopenDays', 2, null);
    const id = await newTicket();
    await setCategory(id, 'resolved', new Date(Date.now() - 3 * 86_400_000));
    const res = await post(requester, `/api/v1/tickets/${id}/reopen`, { bodyHtml: '<p>x</p>' });
    expect(res.json()).toMatchObject({ code: 'reopen_expired' });
    expect((await detail(id)).status.category).toBe('RESOLVED');
    await services.settings.reset('tickets.reopenDays', null);
  });

  it('takes one CSAT answer after resolving', async () => {
    const id = await newTicket();
    const put = (actor: Actor, payload: object) =>
      app.inject(as(actor, { method: 'PUT', url: `/api/v1/tickets/${id}/survey`, payload }));
    expect((await put(requester, { rating: 5 })).statusCode).toBe(409);
    await setCategory(id, 'resolved', new Date());
    expect((await put(requester, { rating: 6 })).statusCode).toBe(400);
    expect((await put(other, { rating: 1 })).statusCode).toBe(404);
    expect((await put(requester, { rating: 4, comment: 'Quick, thanks' })).statusCode).toBe(204);
    expect((await detail(id)).survey).toMatchObject({ rating: 4, comment: 'Quick, thanks' });
    expect((await put(requester, { rating: 1 })).json()).toMatchObject({ code: 'survey_done' });
  });
});
