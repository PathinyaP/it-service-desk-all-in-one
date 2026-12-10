// Automation rules end to end: admin API, triggers, actions, loop guard, schedule, run log.
// Other test files share the database: every rule here only matches tickets with this run's word.
import { createDatabase, newId, seedDefaults, type Database } from '@itdesk/db';
import { automationRunSchema } from '@itdesk/shared';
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
let requester: Actor;
let agent: Actor;
let outsider: Actor;
let teamId: string;
const ruleIds: string[] = [];

const send = (
  actor: Actor,
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  url: string,
  payload?: object,
) => app.inject(as(actor, { method, url, ...(payload ? { payload } : {}) }));

/** Matches only tickets whose text has `word`. */
const onWord = (word: string) => ({
  groups: [{ match: 'ALL', conditions: [{ field: 'text', op: 'contains', value: word }] }],
});

async function addRule(rule: object): Promise<string> {
  const res = await send(admin, 'POST', '/api/v1/automation-rules', rule);
  expect(res.statusCode, res.body).toBe(201);
  const { id } = z.object({ id: z.string() }).parse(res.json());
  ruleIds.push(id);
  return id;
}

async function newTicket(title: string): Promise<string> {
  const res = await send(requester, 'POST', '/api/v1/tickets', {
    title,
    descriptionHtml: '<p>Help</p>',
  });
  expect(res.statusCode, res.body).toBe(201);
  return z.object({ id: z.string() }).parse(res.json()).id;
}

const runsOf = async (ruleId: string) =>
  z
    .array(automationRunSchema)
    .parse((await send(admin, 'GET', `/api/v1/automation-runs?ruleId=${ruleId}`)).json());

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
  admin = await actors.create(['settings.read', 'settings.automation.write']);
  requester = await actors.create(['ticket.create', 'ticket.read.own']);
  agent = await actors.create(['ticket.read.all', 'ticket.update.all']);
  outsider = await actors.create(['ticket.read.all']);
  teamId = newId();
  await database.client.team.create({ data: { id: teamId, name: `Auto ${run}` } });
  await database.client.teamMember.create({ data: { teamId, userId: agent.id } });
});

afterAll(async () => {
  for (const id of ruleIds) await send(admin, 'DELETE', `/api/v1/automation-rules/${id}`);
  await app.close();
  await database.disconnect();
});

describe('admin', () => {
  it('needs settings.automation.write and checks the rule', async () => {
    const rule = {
      name: 'x',
      trigger: 'ticket.created',
      conditions: onWord(`nothing-${run}`),
      actions: [{ type: 'setPriority', priority: 'P1' }],
    };
    expect((await send(requester, 'POST', '/api/v1/automation-rules', rule)).statusCode).toBe(403);
    const schedule = { ...rule, trigger: 'schedule' };
    expect((await send(admin, 'POST', '/api/v1/automation-rules', schedule)).statusCode).toBe(400);
    const tooMany = { ...rule, actions: Array.from({ length: 11 }, () => rule.actions[0]) };
    expect((await send(admin, 'POST', '/api/v1/automation-rules', tooMany)).statusCode).toBe(400);
    const badTeam = { ...rule, actions: [{ type: 'setTeam', teamId: newId() }] };
    const res = await send(admin, 'POST', '/api/v1/automation-rules', badTeam);
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ code: 'unknown_reference' });

    const id = await addRule(rule);
    const list = z
      .array(z.object({ id: z.string() }))
      .parse((await send(admin, 'GET', '/api/v1/automation-rules')).json());
    expect(list.some((r) => r.id === id)).toBe(true);
    expect(
      (await send(admin, 'PUT', `/api/v1/automation-rules/${id}`, { ...rule, isActive: false }))
        .statusCode,
    ).toBe(204);
    const audit = await database.client.auditLog.findMany({
      where: { entity: 'AutomationRule', entityId: id },
    });
    expect(audit.map((a) => a.action).sort()).toEqual([
      'automation.rule_created',
      'automation.rule_updated',
    ]);
  });
});

describe('ticket.created', () => {
  it('runs every action in order and logs the run', async () => {
    const word = `route-${run}`;
    const ruleId = await addRule({
      name: `Route ${run}`,
      trigger: 'ticket.created',
      conditions: onWord(word),
      actions: [
        { type: 'setTeam', teamId },
        { type: 'setAssignee', userId: agent.id },
        { type: 'setPriority', priority: 'P1' },
        { type: 'addTag', tag: `Tag ${run}` },
        { type: 'addWatcher', userId: outsider.id },
        { type: 'addNote', bodyHtml: '<p>Routed <script>x</script></p>' },
        { type: 'notify', recipient: 'REQUESTER', channel: 'IN_APP' },
      ],
    });
    const other = await newTicket(`Unrelated ${run}`);
    const id = await newTicket(`Printer ${word}`);

    const ticket = await database.client.ticket.findUniqueOrThrow({ where: { id } });
    expect(ticket).toMatchObject({ teamId, assigneeId: agent.id, priority: 'P1' });
    expect(ticket.statusCategory).toBe('OPEN'); // assigned: NEW → OPEN
    const untouched = await database.client.ticket.findUniqueOrThrow({ where: { id: other } });
    expect(untouched.teamId).toBeNull();

    const tags = await database.client.ticketTag.findMany({
      where: { ticketId: id },
      include: { tag: true },
    });
    expect(tags.map((t) => t.tag.name)).toEqual([`Tag ${run}`]);
    expect(
      await database.client.ticketWatcher.count({ where: { ticketId: id, userId: outsider.id } }),
    ).toBe(1);
    const note = await database.client.ticketComment.findFirstOrThrow({ where: { ticketId: id } });
    expect(note).toMatchObject({ authorId: null, visibility: 'INTERNAL' });
    expect(note.bodyHtml).not.toContain('script');
    const inApp = await database.client.notification.findMany({
      where: { userId: requester.id, entityId: id, kind: 'automation.notify' },
    });
    expect(inApp).toHaveLength(1);
    expect(inApp[0]?.body).toBe(`Route ${run}`);

    const runs = await runsOf(ruleId);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ status: 'DONE', ticketId: id, trigger: 'ticket.created' });
    expect(runs[0]?.log.map((l) => l.action)).toEqual([
      'setTeam',
      'setAssignee',
      'setPriority',
      'addTag',
      'addWatcher',
      'addNote',
      'notify',
    ]);
  });
});

describe('ticket.updated', () => {
  it('does not fire on its own changes, and logs a failing action', async () => {
    const word = `loop-${run}`;
    const ruleId = await addRule({
      name: `Loop ${run}`,
      trigger: 'ticket.updated',
      conditions: onWord(word),
      actions: [
        { type: 'setPriority', priority: 'P1' },
        // The agent is in no team of this ticket: refused, the rest still ran.
        { type: 'setAssignee', userId: agent.id },
      ],
    });
    const id = await newTicket(`VPN ${word}`);
    const res = await send(agent, 'PATCH', `/api/v1/tickets/${id}`, { impact: 'HIGH' });
    expect(res.statusCode, res.body).toBe(204);

    const ticket = await database.client.ticket.findUniqueOrThrow({ where: { id } });
    expect(ticket.priority).toBe('P1');
    const runs = await runsOf(ruleId);
    expect(runs.map((r) => r.status).sort()).toEqual(['FAILED', 'SKIPPED']);
    const failed = runs.find((r) => r.status === 'FAILED');
    expect(failed?.log).toEqual([
      { action: 'setPriority', ok: true },
      { action: 'setAssignee', ok: false, error: expect.any(String) as string },
    ]);
  });
});

describe('schedule', () => {
  it('runs over open tickets that match when the cron matches', async () => {
    const word = `idle-${run}`;
    const ruleId = await addRule({
      name: `Idle ${run}`,
      trigger: 'schedule',
      cron: '* * * * *',
      conditions: onWord(word),
      actions: [{ type: 'addTag', tag: `idle-${run}` }],
    });
    const id = await newTicket(`Old ${word}`);
    await services.automation.scheduled();
    await services.automation.scheduled(); // same minute: not again
    expect(await database.client.ticketTag.count({ where: { ticketId: id } })).toBe(1);
    const runs = await runsOf(ruleId);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ status: 'DONE', ticketId: id, trigger: 'schedule' });
  });
});
