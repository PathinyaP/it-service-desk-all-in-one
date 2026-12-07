// Ticket conversation end to end: public replies, internal notes, mentions, attachments, status moves.
import { createDatabase, newId, seedDefaults, type Database } from '@itdesk/db';
import {
  commentSchema,
  ticketDetailSchema,
  ticketStatusSchema,
  type FileView,
  type TicketStatus,
} from '@itdesk/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { z } from 'zod';
import { buildApp } from '../src/app.ts';
import { Actors, as, multipart, type Actor } from './actors.ts';
import { testConfig } from './helpers.ts';

const run = newId().slice(-8);
let database: Database;
let app: FastifyInstance;
let requester: Actor;
let stranger: Actor;
let agent: Actor;
let colleague: Actor;
let viewer: Actor;
let teamId: string;
let statuses: TicketStatus[];

const AGENT = [
  'ticket.create',
  'ticket.read.own',
  'ticket.read.team',
  'ticket.update.team',
  'ticket.internal.read',
  'ticket.internal.write',
];

const post = (actor: Actor | null, url: string, payload: object) =>
  app.inject(as(actor, { method: 'POST', url, payload }));
const get = (actor: Actor | null, url: string) => app.inject(as(actor, { method: 'GET', url }));
const statusId = (key: string) => {
  const found = statuses.find((s) => s.key === key);
  if (!found) throw new Error(`no status ${key}`);
  return found.id;
};

async function newTicket(): Promise<string> {
  const res = await post(requester, '/api/v1/tickets', {
    title: `Printer jam ${run}`,
    descriptionHtml: '<p>Paper stuck</p>',
  });
  expect(res.statusCode, res.body).toBe(201);
  const { id } = z.object({ id: z.string() }).parse(res.json());
  // Route it to the agent's team (an admin action, done directly).
  await database.client.ticket.update({ where: { id }, data: { teamId } });
  return id;
}

async function comments(actor: Actor, ticketId: string) {
  const res = await get(actor, `/api/v1/tickets/${ticketId}/comments`);
  expect(res.statusCode, res.body).toBe(200);
  return z.array(commentSchema).parse(res.json());
}

async function detail(actor: Actor, id: string) {
  const res = await get(actor, `/api/v1/tickets/${id}`);
  expect(res.statusCode, res.body).toBe(200);
  return ticketDetailSchema.parse(res.json());
}

async function upload(actor: Actor, name: string, content: string): Promise<FileView> {
  const body = multipart(name, content);
  const res = await app.inject(
    as(actor, {
      method: 'POST',
      url: '/api/v1/files',
      payload: body.payload,
      headers: body.headers,
    }),
  );
  expect(res.statusCode, res.body).toBe(201);
  return res.json<FileView>();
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
  stranger = await actors.create(['ticket.create', 'ticket.read.own']);
  agent = await actors.create(AGENT);
  colleague = await actors.create(AGENT);
  viewer = await actors.create(['ticket.read.all']);
  teamId = newId();
  await database.client.team.create({ data: { id: teamId, name: `Desk ${run}` } });
  await database.client.teamMember.createMany({
    data: [agent.id, colleague.id].map((userId) => ({ teamId, userId })),
  });
  statuses = z
    .array(ticketStatusSchema)
    .parse((await get(requester, '/api/v1/ticket-statuses')).json());
});

afterAll(async () => {
  await app.close();
  await database.disconnect();
});

describe('comments', () => {
  it('first public reply sets the first response and opens a NEW ticket', async () => {
    const id = await newTicket();
    const res = await post(agent, `/api/v1/tickets/${id}/comments`, {
      bodyHtml: '<p>Looking at it <script>alert(1)</script></p>',
    });
    expect(res.statusCode, res.body).toBe(201);
    const ticket = await detail(agent, id);
    expect(ticket.status.category).toBe('OPEN');
    expect(ticket.firstRespondedAt).not.toBeNull();
    const [reply] = await comments(requester, id);
    expect(reply).toMatchObject({ visibility: 'PUBLIC', fromRequester: false, channel: 'AGENT' });
    expect(reply?.bodyHtml).not.toContain('script');
  });

  it('hides internal notes from the requester and needs internal.write', async () => {
    const id = await newTicket();
    const note = await post(agent, `/api/v1/tickets/${id}/comments`, {
      bodyHtml: '<p>Vendor case 123</p>',
      visibility: 'INTERNAL',
    });
    expect(note.statusCode, note.body).toBe(201);
    // An internal note is not a response: the ticket stays NEW.
    expect((await detail(agent, id)).status.category).toBe('NEW');
    expect(await comments(requester, id)).toHaveLength(0);
    expect(await comments(viewer, id)).toHaveLength(0);
    expect(await comments(colleague, id)).toHaveLength(1);
    const denied = await post(requester, `/api/v1/tickets/${id}/comments`, {
      bodyHtml: '<p>me too</p>',
      visibility: 'INTERNAL',
    });
    expect(denied.statusCode).toBe(403);
  });

  it('lets the requester reply, and reopens a PENDING ticket', async () => {
    const id = await newTicket();
    await database.client.ticket.update({
      where: { id },
      data: { statusId: statusId('waiting_on_user'), statusCategory: 'PENDING' },
    });
    const res = await post(requester, `/api/v1/tickets/${id}/comments`, {
      bodyHtml: '<p>Still broken</p>',
    });
    expect(res.statusCode, res.body).toBe(201);
    expect((await detail(agent, id)).status.category).toBe('OPEN');
    const [reply] = await comments(agent, id);
    expect(reply).toMatchObject({ fromRequester: true, channel: 'PORTAL' });
    // A requester's reply is not the desk's first response.
    expect((await detail(agent, id)).firstRespondedAt).toBeNull();
  });

  it('refuses others, empty bodies and closed tickets', async () => {
    const id = await newTicket();
    expect(
      (await post(stranger, `/api/v1/tickets/${id}/comments`, { bodyHtml: '<p>hi</p>' }))
        .statusCode,
    ).toBe(404);
    expect(
      (await post(viewer, `/api/v1/tickets/${id}/comments`, { bodyHtml: '<p>hi</p>' })).statusCode,
    ).toBe(403);
    const empty = await post(agent, `/api/v1/tickets/${id}/comments`, { bodyHtml: '<p> </p>' });
    expect(empty.statusCode).toBe(400);
    await database.client.ticket.update({
      where: { id },
      data: { statusId: statusId('cancelled'), statusCategory: 'CANCELLED' },
    });
    const closed = await post(agent, `/api/v1/tickets/${id}/comments`, { bodyHtml: '<p>x</p>' });
    expect(closed.json()).toMatchObject({ code: 'invalid_status_change' });
  });

  it('adds mentioned users as watchers', async () => {
    const id = await newTicket();
    const res = await post(agent, `/api/v1/tickets/${id}/comments`, {
      visibility: 'INTERNAL',
      bodyHtml:
        `<p>Can you check, <span data-type="mention" data-id="${colleague.id}" ` +
        `data-label="Colleague">@Colleague</span>?</p>`,
    });
    expect(res.statusCode, res.body).toBe(201);
    expect((await detail(agent, id)).watcherIds).toContain(colleague.id);
    const [note] = await comments(colleague, id);
    expect(note?.bodyHtml).toContain('data-type="mention"');
  });

  it('attaches own uploads and guards their download', async () => {
    const id = await newTicket();
    const publicFile = await upload(agent, 'steps.txt', 'restart spooler');
    const internalFile = await upload(agent, 'vendor.txt', 'case 123');
    const strangerFile = await upload(stranger, 'other.txt', 'x');
    const stolen = await post(agent, `/api/v1/tickets/${id}/comments`, {
      bodyHtml: '<p>x</p>',
      attachmentIds: [strangerFile.id],
    });
    expect(stolen.statusCode).toBe(400);

    expect(
      (
        await post(agent, `/api/v1/tickets/${id}/comments`, {
          bodyHtml: '',
          attachmentIds: [publicFile.id],
        })
      ).statusCode,
    ).toBe(201);
    expect(
      (
        await post(agent, `/api/v1/tickets/${id}/comments`, {
          bodyHtml: '<p>see file</p>',
          visibility: 'INTERNAL',
          attachmentIds: [internalFile.id],
        })
      ).statusCode,
    ).toBe(201);

    const seen = await comments(requester, id);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.attachments.map((a) => a.id)).toEqual([publicFile.id]);

    const download = (actor: Actor, fileId: string) => get(actor, `/api/v1/files/${fileId}`);
    expect((await download(requester, publicFile.id)).statusCode).toBe(200);
    expect((await download(requester, internalFile.id)).statusCode).toBe(404);
    expect((await download(colleague, internalFile.id)).statusCode).toBe(200);
    expect((await download(stranger, publicFile.id)).statusCode).toBe(404);
  });

  it('attaches files to a new ticket', async () => {
    const file = await upload(requester, 'error.txt', 'E42');
    const res = await post(requester, '/api/v1/tickets', {
      title: `With file ${run}`,
      descriptionHtml: '<p>see file</p>',
      attachmentIds: [file.id],
    });
    expect(res.statusCode, res.body).toBe(201);
    const { id } = z.object({ id: z.string() }).parse(res.json());
    expect((await detail(requester, id)).attachments.map((a) => a.id)).toEqual([file.id]);
    expect((await get(stranger, `/api/v1/files/${file.id}`)).statusCode).toBe(404);
  });
});
