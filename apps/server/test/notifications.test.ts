// Notifications: rules → recipients → profile switches → templates → in-app rows + delivery log.
import { createDatabase, newId, seedDefaults, type Database } from '@itdesk/db';
import {
  deliveryLogEntrySchema,
  inAppListSchema,
  notificationPreferencesSchema,
  notificationPreviewSchema,
  notificationRuleSchema,
  notificationTemplateSchema,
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
let agent: Actor;
let colleague: Actor;
let admin: Actor;
let teamId: string;

const AGENT = [
  'ticket.create',
  'ticket.read.own',
  'ticket.read.team',
  'ticket.update.team',
  'ticket.assign.team',
  'ticket.internal.read',
  'ticket.internal.write',
];

const send = (
  actor: Actor,
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  url: string,
  payload?: object,
) => app.inject(as(actor, { method, url, ...(payload ? { payload } : {}) }));

async function inbox(actor: Actor) {
  const res = await send(actor, 'GET', '/api/v1/notifications');
  expect(res.statusCode, res.body).toBe(200);
  return inAppListSchema.parse(res.json());
}

async function newTicket(): Promise<string> {
  const res = await send(requester, 'POST', '/api/v1/tickets', {
    title: `Notify ${run}`,
    descriptionHtml: '<p>Broken</p>',
  });
  expect(res.statusCode, res.body).toBe(201);
  const { id } = z.object({ id: z.string() }).parse(res.json());
  await database.client.ticket.update({ where: { id }, data: { teamId } });
  return id;
}

const reply = (actor: Actor, ticketId: string, bodyHtml: string, visibility = 'PUBLIC') =>
  send(actor, 'POST', `/api/v1/tickets/${ticketId}/comments`, { bodyHtml, visibility });

const ofTicket = async (actor: Actor, ticketId: string) =>
  (await inbox(actor)).items.filter((n) => n.link?.includes(ticketId));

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
  colleague = await actors.create(AGENT);
  admin = await actors.create(['settings.read', 'settings.templates.write']);
  teamId = newId();
  await database.client.team.create({ data: { id: teamId, name: `Notify ${run}` } });
  await database.client.teamMember.createMany({
    data: [agent.id, colleague.id].map((userId) => ({ teamId, userId })),
  });
});

afterAll(async () => {
  await app.close();
  await database.disconnect();
});

describe('dispatch', () => {
  it('tells the assignee, never the actor, and logs the email as skipped', async () => {
    const id = await newTicket();
    const res = await send(agent, 'PUT', `/api/v1/tickets/${id}/assignment`, {
      teamId,
      assigneeId: colleague.id,
    });
    expect(res.statusCode, res.body).toBe(204);
    const [note] = await ofTicket(colleague, id);
    expect(note).toMatchObject({ event: 'ticket.assigned', readAt: null });
    expect(note?.title).toContain(`Notify ${run}`);
    expect(note?.link).toBe(`/agent/tickets?view=all&id=${id}`);
    expect(await ofTicket(agent, id)).toHaveLength(0);

    const log = z
      .array(deliveryLogEntrySchema)
      .parse(
        (await send(admin, 'GET', '/api/v1/notification-deliveries?event=ticket.assigned')).json(),
      );
    expect(log.find((l) => l.recipient === colleague.email)).toMatchObject({
      channel: 'EMAIL',
      status: 'SKIPPED',
      error: 'No email channel configured',
    });
  });

  it('tells the requester about a public reply, with the text, unless switched off', async () => {
    const id = await newTicket();
    expect((await reply(agent, id, '<p>Try <b>restarting</b></p>')).statusCode).toBe(201);
    const [note] = await ofTicket(requester, id);
    expect(note).toMatchObject({ event: 'ticket.commented', link: `/portal/tickets/${id}` });
    expect(note?.body).toContain('Try restarting');

    const prefs = notificationPreferencesSchema.parse(
      (await send(requester, 'GET', '/api/v1/me/notifications')).json(),
    );
    const off = { ...prefs, inApp: { ...prefs.inApp, agentReplied: false } };
    expect((await send(requester, 'PUT', '/api/v1/me/notifications', off)).statusCode).toBe(200);
    expect((await reply(agent, id, '<p>Second</p>')).statusCode).toBe(201);
    expect(await ofTicket(requester, id)).toHaveLength(1);
    const skipped = await database.client.deliveryLog.findFirst({
      where: { recipient: `user:${requester.id}`, status: 'SKIPPED' },
    });
    expect(skipped?.error).toBe('Turned off in the profile');
    await send(requester, 'PUT', '/api/v1/me/notifications', prefs);
  });

  it('sends an @mention in an internal note only to people who may read internal notes', async () => {
    const id = await newTicket();
    const mention = (who: Actor) =>
      `<span data-type="mention" data-id="${who.id}" data-label="x">@x</span>`;
    const res = await reply(
      agent,
      id,
      `<p>Secret ${mention(colleague)} ${mention(requester)}</p>`,
      'INTERNAL',
    );
    expect(res.statusCode, res.body).toBe(201);
    expect((await ofTicket(colleague, id)).map((n) => n.event)).toEqual(['ticket.mentioned']);
    expect(await ofTicket(requester, id)).toHaveLength(0);
  });
});

describe('in-app centre', () => {
  it('marks one or all read, and only my own', async () => {
    const id = await newTicket();
    await reply(agent, id, '<p>One</p>');
    await reply(agent, id, '<p>Two</p>');
    const [first] = await ofTicket(requester, id);
    if (!first) throw new Error('no notification');
    expect(
      (await send(colleague, 'POST', `/api/v1/notifications/${first.id}/read`)).statusCode,
    ).toBe(404);
    expect(
      (await send(requester, 'POST', `/api/v1/notifications/${first.id}/read`)).statusCode,
    ).toBe(204);
    expect((await ofTicket(requester, id)).filter((n) => n.readAt === null)).toHaveLength(1);
    expect((await send(requester, 'POST', '/api/v1/notifications/read-all')).statusCode).toBe(204);
    expect((await inbox(requester)).unread).toBe(0);
  });
});

describe('admin', () => {
  it('manages rules with settings.templates.write only', async () => {
    const rule = {
      name: `Resolved to me ${run}`,
      event: 'ticket.resolved',
      recipientType: 'USER',
      recipientRef: admin.id,
      channel: 'IN_APP',
    };
    expect((await send(agent, 'POST', '/api/v1/notification-rules', rule)).statusCode).toBe(403);
    expect(
      (await send(admin, 'POST', '/api/v1/notification-rules', { ...rule, recipientRef: null }))
        .statusCode,
    ).toBe(400);
    const created = await send(admin, 'POST', '/api/v1/notification-rules', rule);
    expect(created.statusCode, created.body).toBe(201);
    const { id } = z.object({ id: z.string() }).parse(created.json());
    const rules = z
      .array(notificationRuleSchema)
      .parse((await send(admin, 'GET', '/api/v1/notification-rules')).json());
    expect(rules.find((r) => r.id === id)?.recipientName).toBeTypeOf('string');
    expect(rules.some((r) => r.event === 'ticket.created' && r.recipientType === 'REQUESTER')).toBe(
      true,
    );
    expect((await send(admin, 'DELETE', `/api/v1/notification-rules/${id}`)).statusCode).toBe(204);
  });

  it('saves, previews and resets templates', async () => {
    const url = '/api/v1/notification-templates/ticket.assigned/IN_APP/en';
    const saved = await send(admin, 'PUT', url, {
      subject: 'Yours now: {{ticket.number}}',
      body: 'From {{actor.name}}',
    });
    expect(saved.statusCode, saved.body).toBe(204);
    const id = await newTicket();
    await send(agent, 'PUT', `/api/v1/tickets/${id}/assignment`, {
      teamId,
      assigneeId: colleague.id,
    });
    const [note] = await ofTicket(colleague, id);
    expect(note?.title).toMatch(/^Yours now: /);

    const list = z
      .array(notificationTemplateSchema)
      .parse((await send(admin, 'GET', '/api/v1/notification-templates')).json());
    expect(
      list.find((t) => t.event === 'ticket.assigned' && t.channel === 'IN_APP')?.isCustom,
    ).toBe(true);
    expect((await send(admin, 'DELETE', url)).statusCode).toBe(204);
    expect((await send(admin, 'DELETE', url)).statusCode).toBe(404);

    const preview = notificationPreviewSchema.parse(
      (
        await send(admin, 'POST', '/api/v1/notification-templates/preview', {
          event: 'ticket.commented',
          channel: 'EMAIL',
          locale: 'en',
          subject: 'Re {{ticket.number}}\r\nBcc: x',
          body: '<p>{{comment.text}}</p><script>x()</script><a href="{{ticket.url}}">Open</a>',
        })
      ).json(),
    );
    expect(preview.subject).toBe('Re INC-2026-00042 Bcc: x');
    expect(preview.body).toContain('Could you restart the printer');
    expect(preview.body).toContain('/portal/tickets/sample');
    expect(preview.body).not.toContain('<script');
  });
});
