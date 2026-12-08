// Knowledge base: status flow and permissions, versions, translations, audience, search,
// feedback, create from ticket.
import { createDatabase, newId, seedDefaults, type Database } from '@itdesk/db';
import {
  kbArticleDetailSchema,
  kbReadArticleSchema,
  kbReadSummarySchema,
  kbVersionSchema,
  ticketStatusSchema,
} from '@itdesk/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { z } from 'zod';
import { buildApp } from '../src/app.ts';
import { canChangeStatus, excerptOf } from '../src/modules/kb/service.ts';
import { Actors, as, type Actor } from './actors.ts';
import { testConfig } from './helpers.ts';

const run = newId().slice(-8);
let database: Database;
let app: FastifyInstance;
let writer: Actor;
let publisher: Actor;
let reader: Actor;
let internalReader: Actor;

const send = (actor: Actor, method: 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) =>
  app.inject(as(actor, { method, url, ...(payload ? { payload } : {}) }));
const get = (actor: Actor, url: string) => app.inject(as(actor, { method: 'GET', url }));
const created = (res: { statusCode: number; body: string; json: () => unknown }) => {
  expect(res.statusCode, res.body).toBe(201);
  return z.object({ id: z.string() }).parse(res.json()).id;
};
const detail = async (id: string) => {
  const res = await get(writer, `/api/v1/kb-articles/${id}`);
  expect(res.statusCode, res.body).toBe(200);
  return kbArticleDetailSchema.parse(res.json());
};
const search = async (actor: Actor, query: string) => {
  const res = await get(actor, `/api/v1/kb?${query}`);
  expect(res.statusCode, res.body).toBe(200);
  return z.array(kbReadSummarySchema).parse(res.json());
};
const article = (title: string, extra: object = {}) => ({
  title,
  bodyHtml: '<p>Steps</p><script>x()</script>',
  ...extra,
});
const publish = async (id: string) => {
  const res = await send(publisher, 'POST', `/api/v1/kb-articles/${id}/status`, {
    status: 'PUBLISHED',
  });
  expect(res.statusCode, res.body).toBe(204);
};

beforeAll(async () => {
  database = await createDatabase({ provider: inject('dbProvider'), url: inject('dbUrl') });
  await seedDefaults(database);
  // A second language before the app loads its languages, so translations can be saved.
  await database.client.language.upsert({
    where: { code: 'th' },
    create: { code: 'th', englishName: 'Thai', nativeName: 'ไทย', isEnabled: true },
    update: { isEnabled: true },
  });
  app = await buildApp(testConfig(), {
    database: await createDatabase({ provider: inject('dbProvider'), url: inject('dbUrl') }),
    authRateLimits: { login: 10_000, reset: 10_000 },
  });
  const actors = new Actors(app, database);
  writer = await actors.create([
    'kb.write',
    'kb.read.internal',
    'ticket.create',
    'ticket.read.own',
  ]);
  publisher = await actors.create(['kb.write', 'kb.publish', 'kb.read.internal']);
  reader = await actors.create(['ticket.create']);
  internalReader = await actors.create(['kb.read.internal']);
});

afterAll(async () => {
  await app.close();
  await database.disconnect();
});

describe('helpers', () => {
  it('lets writers move between draft and review only', () => {
    expect(canChangeStatus('DRAFT', 'REVIEW', false)).toBe(true);
    expect(canChangeStatus('REVIEW', 'DRAFT', false)).toBe(true);
    expect(canChangeStatus('REVIEW', 'PUBLISHED', false)).toBe(false);
    expect(canChangeStatus('PUBLISHED', 'DRAFT', false)).toBe(false);
    expect(canChangeStatus('ARCHIVED', 'PUBLISHED', true)).toBe(true);
  });

  it('makes a plain-text excerpt', () => {
    expect(excerptOf('<p>Fish &amp; <b>chips</b></p><p>now</p>')).toBe('Fish & chips now');
    expect(excerptOf(`<p>${'a'.repeat(300)}</p>`, 10)).toBe('aaaaaaaaa…');
  });
});

describe('articles', () => {
  it('drafts, reviews and publishes with versions and audit', async () => {
    const id = created(
      await send(
        writer,
        'POST',
        '/api/v1/kb-articles',
        article(`Printer ${run}`, { tags: ['Print', 'print', 'Floor 3'] }),
      ),
    );
    let a = await detail(id);
    expect(a).toMatchObject({
      status: 'DRAFT',
      version: 1,
      bodyHtml: '<p>Steps</p>',
      locale: 'en',
    });
    expect(a.tags).toEqual(['Floor 3', 'Print']);

    // Not published yet: readers do not see it.
    expect((await get(reader, `/api/v1/kb/${id}`)).statusCode).toBe(404);

    // Edits of a draft by the writer add a version when the text changes.
    let res = await send(writer, 'PUT', `/api/v1/kb-articles/${id}`, {
      ...article(`Printer ${run}`),
      bodyHtml: '<p>Better steps</p>',
      changeNote: 'clearer',
    });
    expect(res.statusCode, res.body).toBe(204);
    a = await detail(id);
    expect(a.version).toBe(2);
    expect(a.tags).toEqual([]);

    res = await send(writer, 'POST', `/api/v1/kb-articles/${id}/status`, { status: 'REVIEW' });
    expect(res.statusCode).toBe(204);
    res = await send(writer, 'POST', `/api/v1/kb-articles/${id}/status`, { status: 'PUBLISHED' });
    expect(res.statusCode).toBe(403);
    await publish(id);
    expect((await detail(id)).status).toBe('PUBLISHED');

    // Published text belongs to publishers.
    res = await send(writer, 'PUT', `/api/v1/kb-articles/${id}`, article(`Printer ${run} v3`));
    expect(res.statusCode).toBe(403);

    const versions = z
      .array(kbVersionSchema)
      .parse((await get(writer, `/api/v1/kb-articles/${id}/versions`)).json());
    expect(versions.map((v) => v.version)).toEqual([2, 1]);
    expect(versions[0]).toMatchObject({ changeNote: 'clearer', bodyHtml: '<p>Better steps</p>' });

    const audit = await database.client.auditLog.findMany({
      where: { entity: 'KbArticle', entityId: id },
    });
    expect(audit.map((r) => r.action)).toContain('kb.article.status');
  });

  it('keeps internal articles from portal readers', async () => {
    const id = created(
      await send(
        writer,
        'POST',
        '/api/v1/kb-articles',
        article(`Internal ${run}`, { audience: 'INTERNAL' }),
      ),
    );
    await publish(id);
    expect((await get(reader, `/api/v1/kb/${id}`)).statusCode).toBe(404);
    expect((await search(reader, `search=Internal ${run}`)).length).toBe(0);
    expect((await get(internalReader, `/api/v1/kb/${id}`)).statusCode).toBe(200);
    expect((await search(internalReader, `search=Internal ${run}`)).map((r) => r.id)).toEqual([id]);
  });

  it('only publishers delete; readers and plain users cannot manage', async () => {
    const id = created(await send(writer, 'POST', '/api/v1/kb-articles', article(`Gone ${run}`)));
    expect((await send(writer, 'DELETE', `/api/v1/kb-articles/${id}`)).statusCode).toBe(403);
    expect((await get(reader, '/api/v1/kb-articles')).statusCode).toBe(403);
    expect((await send(publisher, 'DELETE', `/api/v1/kb-articles/${id}`)).statusCode).toBe(204);
    expect((await get(writer, `/api/v1/kb-articles/${id}`)).statusCode).toBe(404);
  });
});

describe('translations and search', () => {
  it('shows the reader’s language when published, else the base text', async () => {
    const id = created(await send(writer, 'POST', '/api/v1/kb-articles', article(`Wifi ${run}`)));
    await publish(id);
    let res = await send(writer, 'PUT', `/api/v1/kb-articles/${id}/translations/th`, {
      title: `ไวไฟ ${run}`,
      bodyHtml: '<p>ขั้นตอน</p>',
    });
    expect(res.statusCode, res.body).toBe(204);
    // A draft translation is not shown.
    let read = kbReadArticleSchema.parse((await get(reader, `/api/v1/kb/${id}?locale=th`)).json());
    expect(read).toMatchObject({ locale: 'en', title: `Wifi ${run}` });

    res = await send(writer, 'PUT', `/api/v1/kb-articles/${id}/translations/th`, {
      title: `ไวไฟ ${run}`,
      bodyHtml: '<p>ขั้นตอน</p>',
      status: 'PUBLISHED',
    });
    expect(res.statusCode).toBe(403);
    res = await send(publisher, 'PUT', `/api/v1/kb-articles/${id}/translations/th`, {
      title: `ไวไฟ ${run}`,
      bodyHtml: '<p>ขั้นตอนใหม่</p>',
      status: 'PUBLISHED',
    });
    expect(res.statusCode, res.body).toBe(204);
    read = kbReadArticleSchema.parse((await get(reader, `/api/v1/kb/${id}?locale=th`)).json());
    expect(read).toMatchObject({ locale: 'th', title: `ไวไฟ ${run}`, bodyHtml: '<p>ขั้นตอนใหม่</p>' });
    expect((await detail(id)).translations[0]).toMatchObject({ locale: 'th', version: 2 });

    // Thai search finds it (substring), and it is shown in Thai.
    const found = await search(reader, `search=${encodeURIComponent('ไวไฟ')}&locale=th`);
    expect(found.find((r) => r.id === id)).toMatchObject({ locale: 'th', excerpt: 'ขั้นตอนใหม่' });

    // Base language cannot be a translation; unknown languages are refused.
    res = await send(publisher, 'PUT', `/api/v1/kb-articles/${id}/translations/en`, {
      title: 'x',
      bodyHtml: '<p>x</p>',
    });
    expect(res.statusCode).toBe(400);
    res = await send(publisher, 'PUT', `/api/v1/kb-articles/${id}/translations/xx`, {
      title: 'x',
      bodyHtml: '<p>x</p>',
    });
    expect(res.statusCode).toBe(400);
  });

  it('filters by tag and counts views', async () => {
    const tag = `vpn${run}`;
    const id = created(
      await send(writer, 'POST', '/api/v1/kb-articles', article(`VPN ${run}`, { tags: [tag] })),
    );
    await publish(id);
    expect((await search(reader, `tag=${tag.toUpperCase()}`)).map((r) => r.id)).toEqual([id]);
    await get(reader, `/api/v1/kb/${id}`);
    await get(reader, `/api/v1/kb/${id}`);
    expect((await detail(id)).viewCount).toBe(2);
  });
});

describe('feedback', () => {
  it('keeps one vote per user', async () => {
    const id = created(await send(writer, 'POST', '/api/v1/kb-articles', article(`Vote ${run}`)));
    await publish(id);
    for (const helpful of [true, false]) {
      const res = await send(reader, 'POST', `/api/v1/kb/${id}/feedback`, { helpful });
      expect(res.statusCode, res.body).toBe(204);
    }
    await send(internalReader, 'POST', `/api/v1/kb/${id}/feedback`, { helpful: true });
    const read = kbReadArticleSchema.parse((await get(reader, `/api/v1/kb/${id}`)).json());
    expect(read).toMatchObject({ helpfulCount: 1, notHelpfulCount: 1, myFeedback: false });
  });
});

describe('categories', () => {
  it('refuses duplicates and deleting a used one', async () => {
    const id = created(
      await send(publisher, 'POST', '/api/v1/kb-categories', { name: `Cat ${run}` }),
    );
    expect(
      (await send(publisher, 'POST', '/api/v1/kb-categories', { name: `cat ${run}` })).statusCode,
    ).toBe(409);
    expect((await send(writer, 'POST', '/api/v1/kb-categories', { name: 'x' })).statusCode).toBe(
      403,
    );
    created(
      await send(
        writer,
        'POST',
        '/api/v1/kb-articles',
        article(`In cat ${run}`, { categoryId: id }),
      ),
    );
    expect((await send(publisher, 'DELETE', `/api/v1/kb-categories/${id}`)).statusCode).toBe(409);
  });
});

describe('from ticket', () => {
  it('drafts an internal article from a resolved ticket the writer can read', async () => {
    const res = await send(writer, 'POST', '/api/v1/tickets', {
      title: `Outlook crash ${run}`,
      descriptionHtml: '<p>Outlook closes on start</p>',
    });
    expect(res.statusCode, res.body).toBe(201);
    const ticketId = z.object({ id: z.string() }).parse(res.json()).id;

    let draft = await send(writer, 'POST', '/api/v1/kb-articles/from-ticket', { ticketId });
    expect(draft.statusCode).toBe(409);
    expect(draft.json()).toMatchObject({ code: 'ticket_not_resolved' });

    const statuses = z
      .array(ticketStatusSchema)
      .parse((await get(writer, '/api/v1/ticket-statuses')).json());
    const resolved = statuses.find((s) => s.key === 'resolved');
    await database.client.ticket.update({
      where: { id: ticketId },
      data: { statusId: resolved?.id ?? '', resolutionNote: 'Safe mode, then <repair>' },
    });

    // Someone who cannot read the ticket gets 404.
    draft = await send(publisher, 'POST', '/api/v1/kb-articles/from-ticket', { ticketId });
    expect(draft.statusCode).toBe(404);

    const id = created(await send(writer, 'POST', '/api/v1/kb-articles/from-ticket', { ticketId }));
    expect(await detail(id)).toMatchObject({
      title: `Outlook crash ${run}`,
      status: 'DRAFT',
      audience: 'INTERNAL',
      sourceTicketId: ticketId,
      bodyHtml: '<p>Outlook closes on start</p><hr /><p>Safe mode, then &lt;repair&gt;</p>',
    });
  });
});
