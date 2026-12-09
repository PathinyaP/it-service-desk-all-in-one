// Email channels: channel admin (secrets), email out (queue → send), email in (ticket, reply,
// loops, unknown senders). Transports are fakes; the real SMTP/IMAP/Graph code is not reached.
import { createDatabase, newId, seedDefaults, type Database } from '@itdesk/db';
import { inboundListSchema, mailChannelListSchema, mailTestResultSchema } from '@itdesk/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { z } from 'zod';
import { buildApp } from '../src/app.ts';
import type { OutgoingRaw, TransportFactory } from '../src/modules/mail/transport.ts';
import { Actors, as, type Actor } from './actors.ts';
import { testConfig } from './helpers.ts';

const run = newId().slice(-8);
const SUPPORT = `it-${run}@desk.test`;
let database: Database;
let app: FastifyInstance;
let admin: Actor;
let requester: Actor;
let stranger: Actor;
let teamId: string;
const channelIds: string[] = [];

const sent: OutgoingRaw[] = [];
const waiting: Buffer[] = [];
const transports: TransportFactory = (_kind, config) => ({
  verify: () =>
    config.host === 'bad.example'
      ? Promise.reject(new Error('Connection refused'))
      : Promise.resolve(),
  send: (mail) => {
    sent.push(mail);
    return Promise.resolve();
  },
  receive: async (handle) => {
    for (const raw of waiting.splice(0)) await handle(raw);
  },
});

const send = (
  actor: Actor,
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  url: string,
  payload?: object,
) => app.inject(as(actor, { method, url, ...(payload ? { payload } : {}) }));

let counter = 0;
function eml(options: {
  from: string;
  subject: string;
  body: string;
  inReplyTo?: string;
  headers?: string[];
}): Buffer {
  counter += 1;
  return Buffer.from(
    [
      `From: Someone <${options.from}>`,
      `To: ${SUPPORT}`,
      `Subject: ${options.subject}`,
      `Message-ID: <m${counter}.${run}@client.test>`,
      ...(options.inReplyTo ? [`In-Reply-To: ${options.inReplyTo}`] : []),
      ...(options.headers ?? []),
      'Content-Type: text/plain; charset=utf-8',
      '',
      options.body,
      '',
    ].join('\r\n'),
  );
}

/** Poll the mailbox with these messages, then run queued jobs (the outgoing mail). */
async function deliver(...messages: Buffer[]): Promise<void> {
  waiting.push(...messages);
  await app.services?.mail.inbox.poll();
  await app.services?.jobs.runOnce();
}

async function received() {
  const res = await send(admin, 'GET', '/api/v1/mail-inbound');
  expect(res.statusCode, res.body).toBe(200);
  return inboundListSchema.parse(res.json()).items;
}

const sentTo = (address: string) => sent.filter((m) => m.to === address);
/** The first message sent to an address; fails the test when there is none. */
function firstTo(address: string): OutgoingRaw {
  const [mail] = sentTo(address);
  if (!mail) throw new Error(`nothing sent to ${address}`);
  return mail;
}
/** A header of a sent message, folded lines joined. */
const header = (mail: OutgoingRaw, name: string) =>
  new RegExp(`^${name}: (.*)$`, 'mi')
    .exec(mail.raw.toString('utf8').replace(/\r?\n[ \t]+/g, ' '))?.[1]
    ?.trim();

async function addChannel(payload: object): Promise<string> {
  const res = await send(admin, 'POST', '/api/v1/mail-channels', payload);
  expect(res.statusCode, res.body).toBe(201);
  const { id } = z.object({ id: z.string() }).parse(res.json());
  channelIds.push(id);
  return id;
}

beforeAll(async () => {
  database = await createDatabase({ provider: inject('dbProvider'), url: inject('dbUrl') });
  await seedDefaults(database);
  app = await buildApp(testConfig(), {
    database: await createDatabase({ provider: inject('dbProvider'), url: inject('dbUrl') }),
    authRateLimits: { login: 10_000, reset: 10_000 },
    mailTransports: transports,
  });
  const actors = new Actors(app, database);
  admin = await actors.create(['settings.read', 'settings.channels.write', 'ticket.update.all']);
  requester = await actors.create(['ticket.create', 'ticket.read.own']);
  stranger = await actors.create(['ticket.create', 'ticket.read.own']);
  teamId = newId();
  await database.client.team.create({ data: { id: teamId, name: `Mail ${run}` } });
});

afterAll(async () => {
  // Other test files expect no enabled email channel.
  for (const id of channelIds) await send(admin, 'DELETE', `/api/v1/mail-channels/${id}`);
  await app.close();
  await database.disconnect();
});

describe('channels', () => {
  it('stores the secret encrypted, never returns it, keeps it when left empty', async () => {
    const smtp = {
      kind: 'SMTP',
      name: `SMTP ${run}`,
      isEnabled: true,
      config: {
        host: 'smtp.desk.test',
        port: 587,
        security: 'STARTTLS',
        username: 'desk',
        password: `smtp-secret-${run}`,
        fromAddress: SUPPORT,
      },
    };
    const id = await addChannel(smtp);
    const list = await send(admin, 'GET', '/api/v1/mail-channels');
    expect(list.body).not.toContain(`smtp-secret-${run}`);
    const view = mailChannelListSchema.parse(list.json()).items.find((c) => c.id === id);
    expect(view).toMatchObject({ direction: 'OUT', secretSet: true, isEnabled: true });
    expect(view?.config).not.toHaveProperty('password');

    const stored = await database.client.channelConfig.findUniqueOrThrow({ where: { id } });
    expect(stored.config).not.toContain(`smtp-secret-${run}`);

    const update = { ...smtp, config: { ...smtp.config, password: '' } };
    expect((await send(admin, 'PUT', `/api/v1/mail-channels/${id}`, update)).statusCode).toBe(204);
    const again = await database.client.channelConfig.findUniqueOrThrow({ where: { id } });
    const secretOf = (config: string) => (JSON.parse(config) as { password?: string }).password;
    expect(secretOf(again.config)).toBe(secretOf(stored.config));
  });

  it('tests a connection and sends a test message', async () => {
    const [id] = channelIds;
    const ok = await send(admin, 'POST', `/api/v1/mail-channels/${id}/test`, {
      to: 'check@desk.test',
    });
    expect(mailTestResultSchema.parse(ok.json())).toEqual({ ok: true, error: null });
    expect(sentTo('check@desk.test')).toHaveLength(1);

    const bad = await addChannel({
      kind: 'SMTP',
      name: `Bad ${run}`,
      config: { host: 'bad.example', port: 25, security: 'NONE', fromAddress: SUPPORT },
    });
    const failed = await send(admin, 'POST', `/api/v1/mail-channels/${bad}/test`, {});
    expect(mailTestResultSchema.parse(failed.json())).toEqual({
      ok: false,
      error: 'Connection refused',
    });
  });

  it('adds the incoming mailbox routed to a team', async () => {
    await addChannel({
      kind: 'IMAP',
      name: `IMAP ${run}`,
      isEnabled: true,
      config: {
        host: 'imap.desk.test',
        port: 993,
        tls: true,
        username: 'desk',
        password: 'imap-secret',
        address: SUPPORT,
        teamId,
      },
    });
  });
});

describe('email in', () => {
  let ticketId = '';
  let ourMessageId = '';

  it('opens a ticket from a known sender and answers with its number', async () => {
    await deliver(eml({ from: requester.email, subject: `Printer ${run}`, body: 'Paper jam' }));
    const [row] = (await received()).filter((r) => r.subject === `Printer ${run}`);
    expect(row).toMatchObject({ status: 'PROCESSED', fromAddress: requester.email });
    ticketId = row?.ticketId ?? '';
    const ticket = await database.client.ticket.findUniqueOrThrow({ where: { id: ticketId } });
    expect(ticket).toMatchObject({ source: 'EMAIL', teamId, requesterId: requester.id });
    expect(ticket.emailThreadKey).toMatch(/^<m\d+\./);

    const answer = firstTo(requester.email);
    expect(header(answer, 'Subject')).toContain(`[${ticket.number}]`);
    expect(header(answer, 'Auto-Submitted')).toBe('auto-generated');
    expect(header(answer, 'Reply-To')).toBe(SUPPORT);
    expect(header(answer, 'In-Reply-To')).toBe(ticket.emailThreadKey);
    ourMessageId = header(answer, 'Message-ID') ?? '';
    expect(ourMessageId).toContain(`itdesk.${ticketId}.`);
    const log = await database.client.deliveryLog.findFirst({
      where: { recipient: requester.email, event: 'ticket.created', status: 'SENT' },
    });
    expect(log?.providerMessageId).toBe(ourMessageId);
  });

  it('adds a reply as a public comment without the quoted text', async () => {
    await deliver(
      eml({
        from: requester.email,
        subject: 'Re: anything',
        body: 'Fixed now, thanks.\r\n\r\nOn Mon, IT Desk wrote:\r\n> old text',
        inReplyTo: ourMessageId,
      }),
    );
    const comments = await database.client.ticketComment.findMany({ where: { ticketId } });
    expect(comments).toHaveLength(1);
    expect(comments[0]).toMatchObject({
      channel: 'EMAIL',
      visibility: 'PUBLIC',
      authorId: requester.id,
    });
    expect(comments[0]?.bodyHtml).toBe('<p>Fixed now, thanks.</p>');
  });

  it("never writes into someone else's ticket: a stranger's reply opens a new one", async () => {
    await deliver(
      eml({
        from: stranger.email,
        subject: `Hijack ${run}`,
        body: 'Me too',
        inReplyTo: ourMessageId,
      }),
    );
    const [row] = (await received()).filter((r) => r.subject === `Hijack ${run}`);
    expect(row?.status).toBe('PROCESSED');
    expect(row?.ticketId).not.toBe(ticketId);
    expect(await database.client.ticketComment.count({ where: { ticketId } })).toBe(1);
  });

  it('ignores auto-replies, its own mail and duplicates', async () => {
    const before = sent.length;
    const oof = eml({
      from: requester.email,
      subject: `OOF ${run}`,
      body: 'Away',
      headers: ['Auto-Submitted: auto-replied'],
    });
    await deliver(oof, oof, eml({ from: SUPPORT, subject: `Self ${run}`, body: 'Loop' }));
    const rows = await received();
    expect(rows.filter((r) => r.subject === `OOF ${run}`)).toEqual([
      expect.objectContaining({ status: 'IGNORED', error: 'Auto-Submitted: auto-replied' }),
    ]);
    expect(rows.find((r) => r.subject === `Self ${run}`)).toMatchObject({
      status: 'IGNORED',
      error: 'Sent by the desk itself',
    });
    expect(sent.length).toBe(before);
  });

  it('holds mail from unknown senders until an agent accepts it', async () => {
    const address = `newcomer-${run}@client.test`;
    await deliver(eml({ from: address, subject: `Hello ${run}`, body: 'New here' }));
    const [held] = (await received()).filter((r) => r.subject === `Hello ${run}`);
    expect(held).toMatchObject({ status: 'HELD', error: 'Unknown sender', ticketId: null });
    expect(await database.client.user.count({ where: { emailNormalized: address } })).toBe(0);

    const res = await send(admin, 'POST', `/api/v1/mail-inbound/${held?.id}/accept`);
    expect(res.statusCode, res.body).toBe(204);
    const [done] = (await received()).filter((r) => r.subject === `Hello ${run}`);
    expect(done?.status).toBe('PROCESSED');
    const user = await database.client.user.findFirstOrThrow({
      where: { emailNormalized: address },
      include: { roles: { include: { role: true } } },
    });
    expect(user.roles.map((r) => r.role.key)).toEqual(['requester']);
    expect((await send(requester, 'GET', '/api/v1/mail-inbound')).statusCode).toBe(403);
  });

  it('bounces unknown senders when the rule says reject', async () => {
    const setRule = (value: string) =>
      send(admin, 'PUT', '/api/v1/settings/mail.unknownSender', { value });
    expect((await setRule('REJECT')).statusCode).toBe(204);
    const address = `spam-${run}@client.test`;
    await deliver(eml({ from: address, subject: `Buy ${run}`, body: 'Offer' }));
    await setRule('HOLD');
    expect((await received()).find((r) => r.subject === `Buy ${run}`)?.status).toBe('IGNORED');
    expect(header(firstTo(address), 'Subject')).toContain('We could not accept your message');
  });
});

describe('email out', () => {
  it('sends the password reset link through the channel', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/password/forgot',
      payload: { email: requester.email },
    });
    expect(res.statusCode, res.body).toBe(202);
    await new Promise((resolve) => setTimeout(resolve, 50)); // the mailer is not awaited
    await app.services?.jobs.runOnce();
    const mail = sentTo(requester.email).at(-1);
    expect(mail?.raw.toString('utf8')).toContain('/reset-password#token=');
    const job = await database.client.job.findFirst({
      where: { type: 'mail.send' },
      orderBy: { createdAt: 'desc' },
    });
    expect(job?.payload).not.toContain('reset-password');
  });
});
