// Ticket service end to end: create, scopes, assign, status, convert, merge, link, history.
// Runs on all three databases in CI.
import { createDatabase, newId, seedDefaults, type Database } from '@itdesk/db';
import {
  ticketDetailSchema,
  ticketEventSchema,
  ticketPageSchema,
  ticketStatusSchema,
  type TicketStatus,
} from '@itdesk/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { z } from 'zod';
import { buildApp } from '../src/app.ts';
import { Actors, as, type Actor } from './actors.ts';
import { testConfig } from './helpers.ts';

const run = newId().slice(-8);
let database: Database;
let app: FastifyInstance;
let requester: Actor;
let otherRequester: Actor;
let agent: Actor;
let otherAgent: Actor;
let lead: Actor;
let auditor: Actor;
let teamId: string;
let otherTeamId: string;
let statuses: TicketStatus[];

const AGENT = [
  'ticket.create',
  'ticket.read.own',
  'ticket.read.team',
  'ticket.update.team',
  'ticket.merge',
];

const send = (
  actor: Actor | null,
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  url: string,
  payload?: object,
) => app.inject(as(actor, { method, url, ...(payload === undefined ? {} : { payload }) }));
const get = (actor: Actor | null, url: string) => app.inject(as(actor, { method: 'GET', url }));
const status = (key: string) => {
  const found = statuses.find((s) => s.key === key);
  if (!found) throw new Error(`no status ${key}`);
  return found.id;
};

async function createTicket(actor: Actor, body: object): Promise<{ id: string; number: string }> {
  const res = await send(actor, 'POST', '/api/v1/tickets', body);
  expect(res.statusCode, res.body).toBe(201);
  return z.object({ id: z.string(), number: z.string() }).parse(res.json());
}

async function detail(actor: Actor, id: string) {
  const res = await get(actor, `/api/v1/tickets/${id}`);
  expect(res.statusCode, res.body).toBe(200);
  return ticketDetailSchema.parse(res.json());
}

async function addTeam(name: string, members: readonly string[]): Promise<string> {
  const id = newId();
  await database.client.team.create({ data: { id, name } });
  await database.client.teamMember.createMany({
    data: members.map((userId) => ({ teamId: id, userId })),
  });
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
  otherRequester = await actors.create(['ticket.create', 'ticket.read.own']);
  agent = await actors.create(AGENT);
  otherAgent = await actors.create(AGENT);
  lead = await actors.create([...AGENT, 'ticket.assign.team']);
  auditor = await actors.create(['ticket.read.all']);
  teamId = await addTeam(`Service desk ${run}`, [agent.id, lead.id]);
  otherTeamId = await addTeam(`Network ${run}`, [otherAgent.id]);
  statuses = z
    .array(ticketStatusSchema)
    .parse((await get(requester, '/api/v1/ticket-statuses')).json());
});

afterAll(async () => {
  await app.close();
  await database.disconnect();
});

describe('create', () => {
  it('requester creates a ticket: number, NEW status, matrix priority, sanitised text', async () => {
    const year = new Intl.DateTimeFormat('en', {
      timeZone: 'Asia/Bangkok',
      year: 'numeric',
    }).format(new Date());
    const { id, number } = await createTicket(requester, {
      title: 'Printer jams',
      descriptionHtml: '<p>Floor 3<script>alert(1)</script></p>',
      impact: 'HIGH',
      urgency: 'MEDIUM',
    });
    expect(number).toMatch(new RegExp(`^INC-${year}-\\d{5,}$`));
    const t = await detail(requester, id);
    expect(t).toMatchObject({
      type: 'INCIDENT',
      priority: 'P2',
      source: 'PORTAL',
      status: { category: 'NEW' },
      requester: { id: requester.id },
      descriptionHtml: '<p>Floor 3</p>',
    });

    // Numbers count up per type; requests have their own counter.
    const next = await createTicket(requester, { title: 'Second' });
    expect(Number(next.number.split('-')[2])).toBe(Number(number.split('-')[2]) + 1);
    const request = await createTicket(requester, { title: 'New mouse', type: 'SERVICE_REQUEST' });
    expect(request.number).toMatch(/^REQ-/);
  });

  it('requesters cannot route; agents can, and assigned tickets start OPEN', async () => {
    const routed = await send(requester, 'POST', '/api/v1/tickets', { title: 'x', teamId });
    expect(routed.statusCode).toBe(403);

    const { id } = await createTicket(agent, {
      title: 'VPN down',
      requesterId: requester.id,
      teamId,
      assigneeId: agent.id,
    });
    expect(await detail(agent, id)).toMatchObject({
      source: 'AGENT',
      status: { category: 'OPEN' },
      assignee: { id: agent.id },
    });
  });

  it('refuses unknown references', async () => {
    const res = await send(requester, 'POST', '/api/v1/tickets', {
      title: 'x',
      categoryId: newId(),
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ code: 'unknown_reference', field: 'categoryId' });
  });
});

describe('row scopes', () => {
  it('own, team and all', async () => {
    const mine = await createTicket(requester, { title: `Scoped ${run}` });
    const team = await createTicket(agent, {
      title: `Team ${run}`,
      requesterId: otherRequester.id,
      teamId,
    });

    expect((await get(otherRequester, `/api/v1/tickets/${mine.id}`)).statusCode).toBe(404);
    expect((await get(otherAgent, `/api/v1/tickets/${team.id}`)).statusCode).toBe(404);
    expect((await get(agent, `/api/v1/tickets/${team.id}`)).statusCode).toBe(200);
    expect((await get(auditor, `/api/v1/tickets/${mine.id}`)).statusCode).toBe(200);

    const page = ticketPageSchema.parse(
      (await get(requester, `/api/v1/tickets?search=${run}`)).json(),
    );
    expect(page.items.map((t) => t.id)).toEqual([mine.id]);
    const teamPage = ticketPageSchema.parse(
      (await get(agent, `/api/v1/tickets?search=${run}&statusCategory=NEW`)).json(),
    );
    expect(teamPage.items.map((t) => t.id)).toEqual([team.id]);

    // Visible but read-only: 403, not 404.
    const patch = await send(auditor, 'PATCH', `/api/v1/tickets/${mine.id}`, { title: 'no' });
    expect(patch.statusCode).toBe(403);
  });
});

describe('assign', () => {
  it('take yourself, assign within team with assign.team, refuse non-members', async () => {
    const { id } = await createTicket(agent, { title: 'Assign me', teamId });

    // Plain agents may not hand tickets to others.
    const toLead = await send(agent, 'PUT', `/api/v1/tickets/${id}/assignment`, {
      teamId,
      assigneeId: lead.id,
    });
    expect(toLead.statusCode).toBe(403);

    expect(
      (
        await send(agent, 'PUT', `/api/v1/tickets/${id}/assignment`, {
          teamId,
          assigneeId: agent.id,
        })
      ).statusCode,
    ).toBe(204);
    expect(await detail(agent, id)).toMatchObject({ status: { category: 'OPEN' } });

    expect(
      (await send(lead, 'PUT', `/api/v1/tickets/${id}/assignment`, { teamId, assigneeId: lead.id }))
        .statusCode,
    ).toBe(204);
    const outsider = await send(lead, 'PUT', `/api/v1/tickets/${id}/assignment`, {
      teamId,
      assigneeId: otherAgent.id,
    });
    expect(outsider.statusCode).toBe(400);
    expect(outsider.json()).toMatchObject({ code: 'invalid_assignee' });

    const history = z
      .array(ticketEventSchema)
      .parse((await get(agent, `/api/v1/tickets/${id}/history`)).json());
    expect(history.map((e) => e.kind)).toEqual([
      'CREATED',
      'ASSIGNED',
      'STATUS_CHANGED',
      'ASSIGNED',
    ]);
    expect(history[1]).toMatchObject({ actor: { id: agent.id }, newValue: agent.id });
  });

  it('moving to another team the agent is not in ends their access', async () => {
    const { id } = await createTicket(agent, {
      title: 'Escalate',
      requesterId: requester.id,
      teamId,
    });
    expect(
      (
        await send(agent, 'PUT', `/api/v1/tickets/${id}/assignment`, {
          teamId: otherTeamId,
          assigneeId: null,
        })
      ).statusCode,
    ).toBe(204);
    expect((await get(agent, `/api/v1/tickets/${id}`)).statusCode).toBe(404);
    expect((await get(otherAgent, `/api/v1/tickets/${id}`)).statusCode).toBe(200);
  });
});

describe('fields and priority', () => {
  it('impact/urgency follow the matrix until an override', async () => {
    const { id } = await createTicket(agent, { title: 'Slow PC', teamId });
    await send(agent, 'PATCH', `/api/v1/tickets/${id}`, { impact: 'HIGH', urgency: 'HIGH' });
    expect((await detail(agent, id)).priority).toBe('P1');

    const noReason = await send(agent, 'PUT', `/api/v1/tickets/${id}/priority`, { priority: 'P3' });
    expect(noReason.statusCode).toBe(400);
    await send(agent, 'PUT', `/api/v1/tickets/${id}/priority`, {
      priority: 'P3',
      reason: 'Spare PC given',
    });
    await send(agent, 'PATCH', `/api/v1/tickets/${id}`, { urgency: 'LOW' });
    expect(await detail(agent, id)).toMatchObject({
      priority: 'P3',
      priorityOverrideReason: 'Spare PC given',
    });
    await send(agent, 'PUT', `/api/v1/tickets/${id}/priority`, { priority: null });
    expect(await detail(agent, id)).toMatchObject({ priority: 'P3', priorityOverrideReason: null });
  });
});

describe('status', () => {
  it('resolve needs a code and note; closed is final', async () => {
    const { id } = await createTicket(agent, { title: 'Resolve me', teamId, assigneeId: agent.id });
    const bare = await send(agent, 'PUT', `/api/v1/tickets/${id}/status`, {
      statusId: status('resolved'),
    });
    expect(bare.statusCode).toBe(400);
    expect(bare.json()).toMatchObject({ code: 'resolution_required' });

    expect(
      (
        await send(agent, 'PUT', `/api/v1/tickets/${id}/status`, {
          statusId: status('resolved'),
          resolutionCode: 'FIXED',
          resolutionNote: 'Replaced cable',
        })
      ).statusCode,
    ).toBe(204);
    const resolved = await detail(agent, id);
    expect(resolved).toMatchObject({ resolutionCode: 'FIXED', status: { category: 'RESOLVED' } });
    expect(resolved.resolvedAt).not.toBeNull();

    await send(agent, 'PUT', `/api/v1/tickets/${id}/status`, { statusId: status('closed') });
    expect((await detail(agent, id)).closedAt).not.toBeNull();
    const reopen = await send(agent, 'PUT', `/api/v1/tickets/${id}/status`, {
      statusId: status('open'),
    });
    expect(reopen.statusCode).toBe(409);
    expect(reopen.json()).toMatchObject({ code: 'invalid_status_change' });
    expect((await send(agent, 'PATCH', `/api/v1/tickets/${id}`, { title: 'x' })).statusCode).toBe(
      409,
    );
  });

  it('cannot jump back to NEW', async () => {
    const { id } = await createTicket(agent, { title: 'Open', teamId, assigneeId: agent.id });
    const res = await send(agent, 'PUT', `/api/v1/tickets/${id}/status`, {
      statusId: status('new'),
    });
    expect(res.statusCode).toBe(409);
  });
});

describe('convert, merge, link, parent', () => {
  it('converts incident to request keeping the number', async () => {
    const { id, number } = await createTicket(agent, { title: 'Need software', teamId });
    expect(
      (await send(agent, 'PUT', `/api/v1/tickets/${id}/type`, { type: 'SERVICE_REQUEST' }))
        .statusCode,
    ).toBe(204);
    expect(await detail(agent, id)).toMatchObject({ type: 'SERVICE_REQUEST', number });
  });

  it('merges a duplicate into the open ticket', async () => {
    const target = await createTicket(agent, { title: 'Email down', teamId });
    const source = await createTicket(agent, { title: 'Email down too', teamId });
    expect(
      (await send(agent, 'POST', `/api/v1/tickets/${source.id}/merge`, { targetId: target.id }))
        .statusCode,
    ).toBe(204);
    const merged = await detail(agent, source.id);
    expect(merged).toMatchObject({
      status: { category: 'CLOSED' },
      mergedInto: { id: target.id },
      links: [{ kind: 'DUPLICATE', direction: 'out', ticket: { id: target.id } }],
    });
    const again = await send(agent, 'PATCH', `/api/v1/tickets/${source.id}`, { title: 'x' });
    expect(again.json()).toMatchObject({ code: 'ticket_merged' });
    const self = await send(agent, 'POST', `/api/v1/tickets/${target.id}/merge`, {
      targetId: target.id,
    });
    expect(self.statusCode).toBe(409);
  });

  it('links related tickets once and unlinks', async () => {
    const a = await createTicket(agent, { title: 'A', teamId });
    const b = await createTicket(agent, { title: 'B', teamId });
    const res = await send(agent, 'POST', `/api/v1/tickets/${a.id}/links`, {
      toTicketId: b.id,
      kind: 'RELATED',
    });
    expect(res.statusCode).toBe(201);
    const { id: linkId } = z.object({ id: z.string() }).parse(res.json());
    // RELATED has no direction: B → A is the same link.
    const reverse = await send(agent, 'POST', `/api/v1/tickets/${b.id}/links`, {
      toTicketId: a.id,
      kind: 'RELATED',
    });
    expect(reverse.json()).toMatchObject({ code: 'link_exists' });
    expect((await detail(agent, b.id)).links).toMatchObject([{ id: linkId, direction: 'in' }]);

    // Requesters cannot see the other side, so cannot link to it.
    const hidden = await createTicket(otherRequester, { title: 'Hidden' });
    expect(
      (
        await send(agent, 'POST', `/api/v1/tickets/${a.id}/links`, {
          toTicketId: hidden.id,
          kind: 'RELATED',
        })
      ).statusCode,
    ).toBe(404);

    expect(
      (await send(agent, 'DELETE', `/api/v1/tickets/${b.id}/links/${linkId}`)).statusCode,
    ).toBe(204);
    expect((await detail(agent, a.id)).links).toEqual([]);
  });

  it('sets a parent and refuses loops', async () => {
    const parent = await createTicket(agent, { title: 'Office move', teamId });
    const child = await createTicket(agent, { title: 'Move printers', teamId });
    expect(
      (await send(agent, 'PUT', `/api/v1/tickets/${child.id}/parent`, { parentId: parent.id }))
        .statusCode,
    ).toBe(204);
    expect((await detail(agent, parent.id)).children).toMatchObject([{ id: child.id }]);
    const loop = await send(agent, 'PUT', `/api/v1/tickets/${parent.id}/parent`, {
      parentId: child.id,
    });
    expect(loop.json()).toMatchObject({ code: 'invalid_parent' });
  });
});
