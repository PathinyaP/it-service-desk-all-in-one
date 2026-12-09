// Teams webhooks: admin (URL encrypted, write-only), test post, TEAMS rules → Adaptive Card job.
// The POST is a fake; the real fetch is not reached.
import { createDatabase, newId, seedDefaults, type Database } from '@itdesk/db';
import {
  deliveryLogEntrySchema,
  notificationRuleSchema,
  teamsTestResultSchema,
  teamsWebhookListSchema,
} from '@itdesk/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { z } from 'zod';
import { buildApp } from '../src/app.ts';
import { Actors, as, type Actor } from './actors.ts';
import { testConfig } from './helpers.ts';

const run = newId().slice(-8);
const URL_OK = `https://teams-${run}.example/workflows/abc?sig=secret-${run}`;
let database: Database;
let app: FastifyInstance;
let admin: Actor;
let requester: Actor;
let webhookId: string;
const ruleIds: string[] = [];

const posts: { url: string; body: unknown }[] = [];

const send = (
  actor: Actor,
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  url: string,
  payload?: object,
) => app.inject(as(actor, { method, url, ...(payload ? { payload } : {}) }));

async function addRule(rule: object): Promise<string> {
  const res = await send(admin, 'POST', '/api/v1/notification-rules', rule);
  expect(res.statusCode, res.body).toBe(201);
  const { id } = z.object({ id: z.string() }).parse(res.json());
  ruleIds.push(id);
  return id;
}

async function newTicket(): Promise<{ id: string; number: string }> {
  const res = await send(requester, 'POST', '/api/v1/tickets', {
    title: `Teams ${run}`,
    descriptionHtml: '<p>Broken</p>',
  });
  expect(res.statusCode, res.body).toBe(201);
  const { id } = z.object({ id: z.string() }).parse(res.json());
  const { number } = await database.client.ticket.findUniqueOrThrow({ where: { id } });
  return { id, number };
}

const teamsDeliveries = async () =>
  z
    .array(deliveryLogEntrySchema)
    .parse(
      (
        await send(
          admin,
          'GET',
          '/api/v1/notification-deliveries?channel=TEAMS&event=ticket.created',
        )
      ).json(),
    );

beforeAll(async () => {
  database = await createDatabase({ provider: inject('dbProvider'), url: inject('dbUrl') });
  await seedDefaults(database);
  app = await buildApp(testConfig(), {
    database: await createDatabase({ provider: inject('dbProvider'), url: inject('dbUrl') }),
    authRateLimits: { login: 10_000, reset: 10_000 },
    teamsPost: (url, body) => {
      if (url.includes('fail')) return Promise.reject(new Error('Teams answered 400: bad card'));
      posts.push({ url, body });
      return Promise.resolve();
    },
  });
  const actors = new Actors(app, database);
  admin = await actors.create([
    'settings.read',
    'settings.channels.write',
    'settings.templates.write',
  ]);
  requester = await actors.create(['ticket.create', 'ticket.read.own']);
});

afterAll(async () => {
  // Other test files share the database: leave no rule or webhook that posts.
  for (const id of ruleIds) await send(admin, 'DELETE', `/api/v1/notification-rules/${id}`);
  if (webhookId) await send(admin, 'DELETE', `/api/v1/teams-webhooks/${webhookId}`);
  await app.close();
  await database.disconnect();
});

describe('webhooks', () => {
  it('stores the URL encrypted, never returns it, keeps it when left empty', async () => {
    expect(
      (
        await send(admin, 'POST', '/api/v1/teams-webhooks', {
          name: 'x',
          url: 'http://a.example/x',
        })
      ).statusCode,
    ).toBe(400);
    expect((await send(admin, 'POST', '/api/v1/teams-webhooks', { name: 'x' })).statusCode).toBe(
      400,
    );
    expect(
      (await send(requester, 'POST', '/api/v1/teams-webhooks', { name: 'x', url: URL_OK }))
        .statusCode,
    ).toBe(403);

    const res = await send(admin, 'POST', '/api/v1/teams-webhooks', {
      name: `Desk ${run}`,
      url: URL_OK,
    });
    expect(res.statusCode, res.body).toBe(201);
    webhookId = z.object({ id: z.string() }).parse(res.json()).id;

    const list = await send(admin, 'GET', '/api/v1/teams-webhooks');
    expect(list.body).not.toContain(`secret-${run}`);
    const view = teamsWebhookListSchema.parse(list.json()).items.find((w) => w.id === webhookId);
    expect(view).toMatchObject({ isEnabled: true, host: `teams-${run}.example` });

    const stored = await database.client.channelConfig.findUniqueOrThrow({
      where: { id: webhookId },
    });
    expect(stored).toMatchObject({ kind: 'TEAMS_WORKFLOW', direction: 'OUT' });
    expect(stored.config).not.toContain(`secret-${run}`);

    const put = await send(admin, 'PUT', `/api/v1/teams-webhooks/${webhookId}`, {
      name: `Desk ${run}`,
      url: '',
    });
    expect(put.statusCode, put.body).toBe(204);
    const again = await database.client.channelConfig.findUniqueOrThrow({
      where: { id: webhookId },
    });
    expect(again.config).toBe(stored.config);
  });

  it('posts a test card at once and reports what Teams answered', async () => {
    const ok = await send(admin, 'POST', `/api/v1/teams-webhooks/${webhookId}/test`);
    expect(teamsTestResultSchema.parse(ok.json())).toEqual({ ok: true, error: null });
    expect(posts.at(-1)?.url).toBe(URL_OK);

    const failing = await send(admin, 'POST', '/api/v1/teams-webhooks', {
      name: `Failing ${run}`,
      url: `https://fail-${run}.example/x`,
    });
    const failingId = z.object({ id: z.string() }).parse(failing.json()).id;
    const bad = await send(admin, 'POST', `/api/v1/teams-webhooks/${failingId}/test`);
    expect(teamsTestResultSchema.parse(bad.json())).toEqual({
      ok: false,
      error: 'Teams answered 400: bad card',
    });
    await send(admin, 'DELETE', `/api/v1/teams-webhooks/${failingId}`);
  });
});

describe('rules', () => {
  it('a Teams rule needs a Teams webhook, and a Teams webhook only takes Teams posts', async () => {
    const base = { name: `Teams ${run}`, event: 'ticket.created', isActive: false };
    const bad = [
      { ...base, recipientType: 'REQUESTER', channel: 'TEAMS' },
      { ...base, recipientType: 'TEAMS_CHANNEL', recipientRef: webhookId, channel: 'EMAIL' },
      { ...base, recipientType: 'TEAMS_CHANNEL', recipientRef: newId(), channel: 'TEAMS' },
    ];
    for (const rule of bad) {
      expect((await send(admin, 'POST', '/api/v1/notification-rules', rule)).statusCode).toBe(400);
    }
    const id = await addRule({
      ...base,
      recipientType: 'TEAMS_CHANNEL',
      recipientRef: webhookId,
      channel: 'TEAMS',
    });
    const rules = z
      .array(notificationRuleSchema)
      .parse((await send(admin, 'GET', '/api/v1/notification-rules')).json());
    expect(rules.find((r) => r.id === id)?.recipientName).toBe(`Desk ${run}`);
  });

  it('posts one Adaptive Card per webhook for a new ticket, logged SENT', async () => {
    const rule = {
      name: `Teams live ${run}`,
      event: 'ticket.created',
      recipientType: 'TEAMS_CHANNEL',
      recipientRef: webhookId,
      channel: 'TEAMS',
    };
    // Two rules naming one webhook still make one post.
    const ids = [await addRule(rule), await addRule(rule)];
    posts.length = 0;
    const ticket = await newTicket();
    for (const id of ids) await send(admin, 'DELETE', `/api/v1/notification-rules/${id}`);
    await app.services?.jobs.runOnce();

    const mine = posts.filter((p) => JSON.stringify(p.body).includes(ticket.id));
    expect(mine).toHaveLength(1);
    const body = mine[0]?.body as {
      type: string;
      attachments: {
        contentType: string;
        content: {
          type: string;
          body: { type: string; text?: string; facts?: { title: string; value: string }[] }[];
          actions: { type: string; url: string }[];
        };
      }[];
    };
    expect(body.type).toBe('message');
    const card = body.attachments[0];
    expect(card?.contentType).toBe('application/vnd.microsoft.card.adaptive');
    expect(card?.content.type).toBe('AdaptiveCard');
    expect(card?.content.body[0]?.text).toContain(ticket.number);
    const facts = card?.content.body.find((b) => b.type === 'FactSet')?.facts ?? [];
    expect(facts.map((f) => f.title)).toEqual(expect.arrayContaining(['Ticket', 'Priority']));
    expect(card?.content.actions[0]).toMatchObject({ type: 'Action.OpenUrl' });
    expect(card?.content.actions[0]?.url).toContain(`/agent/tickets?view=all&id=${ticket.id}`);

    const logged = (await teamsDeliveries()).filter((d) => d.recipient === `teams:Desk ${run}`);
    expect(logged.some((d) => d.status === 'SENT')).toBe(true);
  });

  it('logs SKIPPED when the webhook is turned off', async () => {
    await send(admin, 'PUT', `/api/v1/teams-webhooks/${webhookId}`, {
      name: `Desk ${run}`,
      isEnabled: false,
    });
    const id = await addRule({
      name: `Teams off ${run}`,
      event: 'ticket.created',
      recipientType: 'TEAMS_CHANNEL',
      recipientRef: webhookId,
      channel: 'TEAMS',
    });
    await newTicket();
    await send(admin, 'DELETE', `/api/v1/notification-rules/${id}`);
    const skipped = (await teamsDeliveries()).filter(
      (d) => d.recipient === `teams:${webhookId}` && d.status === 'SKIPPED',
    );
    expect(skipped.length).toBeGreaterThan(0);
  });
});
