// SLA policies and clocks end to end (M6). Runs on all three databases in CI.
import { createDatabase, newId, seedDefaults, type Database } from '@itdesk/db';
import {
  slaPolicySchema,
  ticketDetailSchema,
  ticketEventSchema,
  ticketStatusSchema,
  type SlaPolicyInput,
  type TicketStatus,
} from '@itdesk/shared';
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
let admin: Actor;
let reader: Actor;
let agent: Actor;
let auditor: Actor;
let teamId: string;
let escalationTeamId: string;
let categoryId: string;
let calendarId: string;
let policyId: string;
let originalOrder: string[] = [];
let statuses: TicketStatus[];

const MINUTE = 60_000;
const send = (
  actor: Actor,
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  url: string,
  payload?: object,
) => app.inject(as(actor, { method, url, ...(payload === undefined ? {} : { payload }) }));
const get = (actor: Actor, url: string) => app.inject(as(actor, { method: 'GET', url }));
const idOf = (res: { json: () => unknown }) => z.object({ id: z.string() }).parse(res.json()).id;
const status = (key: string) => {
  const found = statuses.find((s) => s.key === key);
  if (!found) throw new Error(`no status ${key}`);
  return found.id;
};
const policyList = async () =>
  z.array(slaPolicySchema).parse((await get(admin, '/api/v1/sla-policies')).json());
async function detail(id: string) {
  // Read as an auditor: the breach moves the ticket out of the agent's team.
  const res = await get(auditor, `/api/v1/tickets/${id}`);
  expect(res.statusCode, res.body).toBe(200);
  return ticketDetailSchema.parse(res.json());
}
const clock = async (id: string, metric: 'FIRST_RESPONSE' | 'RESOLUTION') => {
  const found = (await detail(id)).sla.find((c) => c.metric === metric);
  if (!found) throw new Error(`no ${metric} clock`);
  return found;
};
async function addTeam(name: string, members: readonly string[]): Promise<string> {
  const id = newId();
  await database.client.team.create({ data: { id, name } });
  await database.client.teamMember.createMany({
    data: members.map((userId) => ({ teamId: id, userId })),
  });
  return id;
}

const allDay = [{ start: '00:00', end: '24:00' }];
const policyInput = (): SlaPolicyInput => ({
  name: `Network ${run}`,
  calendarId,
  conditions: { categoryIds: [categoryId] },
  targets: [
    { priority: 'P2', metric: 'FIRST_RESPONSE', targetMinutes: 60 },
    { priority: 'P2', metric: 'RESOLUTION', targetMinutes: 480, warnPercent: 50 },
    { priority: 'P1', metric: 'RESOLUTION', targetMinutes: 240 },
  ],
  escalations: {
    warning: { raisePriority: false, reassignTeamId: null },
    breach: { raisePriority: true, reassignTeamId: escalationTeamId },
  },
});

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
  admin = await actors.create(['settings.sla.write']);
  reader = await actors.create(['settings.read']);
  agent = await actors.create([
    'ticket.create',
    'ticket.read.own',
    'ticket.read.team',
    'ticket.update.team',
  ]);
  auditor = await actors.create(['ticket.read.all']);
  teamId = await addTeam(`Desk ${run}`, [agent.id]);
  escalationTeamId = await addTeam(`Escalation ${run}`, []);
  categoryId = newId();
  await database.client.category.create({
    data: { id: categoryId, name: `SLA ${run}`, sortOrder: 0 },
  });
  // A 24x7 UTC calendar: due times are plain clock arithmetic whenever the test runs.
  const cal = await send(admin, 'POST', '/api/v1/business-calendars', {
    name: `Always ${run}`,
    timeZone: 'UTC',
    workingHours: {
      mon: allDay,
      tue: allDay,
      wed: allDay,
      thu: allDay,
      fri: allDay,
      sat: allDay,
      sun: allDay,
    },
  });
  calendarId = idOf(cal);
  statuses = z
    .array(ticketStatusSchema)
    .parse((await get(agent, '/api/v1/ticket-statuses')).json());
});

afterAll(async () => {
  if (originalOrder.length > 0) {
    await send(admin, 'DELETE', `/api/v1/sla-policies/${policyId}`);
  }
  await app.close();
  await database.disconnect();
});

describe('SLA policies', () => {
  it('seeded Standard policy has the default targets', async () => {
    const standard = (await policyList()).find((p) => p.name === 'Standard');
    expect(standard?.targets).toContainEqual({
      priority: 'P1',
      metric: 'FIRST_RESPONSE',
      targetMinutes: 30,
      warnPercent: 75,
    });
    expect(standard?.conditions.types).toEqual([]);
  });

  it('create, validate, reorder', async () => {
    originalOrder = (await policyList()).map((p) => p.id);
    const res = await send(admin, 'POST', '/api/v1/sla-policies', policyInput());
    expect(res.statusCode, res.body).toBe(201);
    policyId = idOf(res);
    expect((await send(admin, 'POST', '/api/v1/sla-policies', policyInput())).json()).toMatchObject(
      { code: 'name_taken' },
    );
    const noCalendar = await send(admin, 'POST', '/api/v1/sla-policies', {
      ...policyInput(),
      name: `x ${run}`,
      calendarId: newId(),
    });
    expect(noCalendar.json()).toMatchObject({ code: 'unknown_reference' });
    const twice = await send(admin, 'POST', '/api/v1/sla-policies', {
      ...policyInput(),
      name: `y ${run}`,
      targets: [
        { priority: 'P2', metric: 'RESOLUTION', targetMinutes: 1 },
        { priority: 'P2', metric: 'RESOLUTION', targetMinutes: 2 },
      ],
    });
    expect(twice.statusCode).toBe(400);
    expect((await send(reader, 'POST', '/api/v1/sla-policies', policyInput())).statusCode).toBe(
      403,
    );

    // Put the new policy first so it wins over the catch-all Standard policy.
    const order = [policyId, ...originalOrder];
    expect(
      (await send(admin, 'PUT', '/api/v1/sla-policies/order', { ids: order })).statusCode,
    ).toBe(204);
    expect((await policyList())[0]?.id).toBe(policyId);
  });
});

describe('SLA clocks', () => {
  it('start, first response, pause, resume, breach with escalation', async () => {
    const created = await send(agent, 'POST', '/api/v1/tickets', {
      title: `Link down ${run}`,
      impact: 'HIGH',
      urgency: 'MEDIUM',
      categoryId,
      teamId,
      assigneeId: agent.id,
    });
    expect(created.statusCode, created.body).toBe(201);
    const id = idOf(created);
    const start = new Date((await detail(id)).createdAt).getTime();

    const first = await clock(id, 'FIRST_RESPONSE');
    expect(new Date(first.dueAt).getTime() - start).toBe(60 * MINUTE);
    const resolution = await clock(id, 'RESOLUTION');
    expect(new Date(resolution.dueAt).getTime() - start).toBe(480 * MINUTE);

    // A public desk reply meets the first response.
    const reply = await send(agent, 'POST', `/api/v1/tickets/${id}/comments`, {
      bodyHtml: '<p>On it</p>',
    });
    expect(reply.statusCode, reply.body).toBe(201);
    expect((await clock(id, 'FIRST_RESPONSE')).stoppedAt).not.toBeNull();

    // Waiting on the user pauses the resolution clock; back to open resumes it.
    await send(agent, 'PUT', `/api/v1/tickets/${id}/status`, {
      statusId: status('waiting_on_user'),
    });
    expect((await clock(id, 'RESOLUTION')).pausedAt).not.toBeNull();
    await send(agent, 'PUT', `/api/v1/tickets/${id}/status`, { statusId: status('in_progress') });
    const resumed = await clock(id, 'RESOLUTION');
    expect(resumed.pausedAt).toBeNull();
    expect(new Date(resumed.dueAt).getTime()).toBeGreaterThanOrEqual(start + 480 * MINUTE);

    // Overdue: the check job breaches it once and runs the breach actions.
    await database.client.slaClock.updateMany({
      where: { ticketId: id, metric: 'RESOLUTION' },
      data: { dueAt: new Date(Date.now() - MINUTE) },
    });
    await services.sla.check();
    await services.sla.check();
    const after = await detail(id);
    expect(after.priority).toBe('P1');
    expect(after.teamId).toBe(escalationTeamId);
    expect(after.assignee).toBeNull();
    const breachedClock = after.sla.find((c) => c.metric === 'RESOLUTION');
    expect(breachedClock?.breached).toBe(true);
    // The priority rise moved the clock to the P1 target.
    expect(new Date(breachedClock?.dueAt ?? 0).getTime() - start).toBe(240 * MINUTE);

    const history = z
      .array(ticketEventSchema)
      .parse((await get(auditor, `/api/v1/tickets/${id}/history`)).json());
    const breaches = history.filter((e) => e.kind === 'SLA_BREACHED');
    expect(breaches).toHaveLength(1);
    expect(breaches[0]).toMatchObject({ actor: null, newValue: 'RESOLUTION' });
  });
});
