// Service catalogue: services, items with forms, translations, portal view and requests.
// Runs on all three databases in CI.
import { createDatabase, newId, seedDefaults, type Database } from '@itdesk/db';
import {
  catalogItemSchema,
  itemTranslationSchema,
  personSchema,
  portalCatalogItemDetailSchema,
  portalCatalogSchema,
  type CatalogItemInput,
} from '@itdesk/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { z } from 'zod';
import { buildApp } from '../src/app.ts';
import { Actors, as, type Actor } from './actors.ts';
import { testConfig } from './helpers.ts';

const run = newId().slice(-6);
let database: Database;
let app: FastifyInstance;
let admin: Actor;
let requester: Actor;
let teamId: string;

const send = (
  actor: Actor | null,
  method: 'POST' | 'PUT' | 'DELETE',
  url: string,
  payload?: object,
) => app.inject(as(actor, { method, url, ...(payload === undefined ? {} : { payload }) }));
const get = (actor: Actor | null, url: string) => app.inject(as(actor, { method: 'GET', url }));
const idOf = (res: { json: () => unknown }) => z.object({ id: z.string() }).parse(res.json()).id;

const laptop = (serviceId: string): CatalogItemInput => ({
  serviceId,
  name: `Laptop ${run}`,
  description: 'A laptop',
  defaultTeamId: teamId,
  form: {
    fields: [
      { key: 'forUser', type: 'user', label: 'Who is it for?', required: true },
      {
        key: 'model',
        type: 'select',
        label: 'Model',
        required: true,
        options: [
          { value: 'std', label: 'Standard' },
          { value: 'dev', label: 'Developer' },
        ],
      },
      {
        key: 'reason',
        type: 'textarea',
        label: 'Why?',
        required: true,
        showIf: { field: 'model', equals: 'dev' },
      },
    ],
  },
});

beforeAll(async () => {
  database = await createDatabase({ provider: inject('dbProvider'), url: inject('dbUrl') });
  await seedDefaults(database);
  app = await buildApp(testConfig(), {
    database: await createDatabase({ provider: inject('dbProvider'), url: inject('dbUrl') }),
    authRateLimits: { login: 10_000, reset: 10_000 },
  });
  const actors = new Actors(app, database);
  admin = await actors.create(['settings.servicedesk.write', 'org.manage', 'ticket.read.all']);
  requester = await actors.create(['ticket.create', 'ticket.read.own']);
  teamId = idOf(await send(admin, 'POST', '/api/v1/teams', { name: `Desk ${run}` }));
});

afterAll(async () => {
  await app.close();
  await database.disconnect();
});

describe('service catalogue', () => {
  it('admin builds services and items; requesters cannot', async () => {
    const service = await send(admin, 'POST', '/api/v1/services', { name: `Devices ${run}` });
    expect(service.statusCode).toBe(201);
    const serviceId = idOf(service);
    expect(
      (await send(admin, 'POST', '/api/v1/services', { name: `devices ${run}` })).json(),
    ).toMatchObject({
      code: 'name_taken',
    });
    expect((await send(requester, 'POST', '/api/v1/services', { name: 'x' })).statusCode).toBe(403);
    expect((await get(requester, '/api/v1/catalog-items')).statusCode).toBe(403);

    const bad = await send(admin, 'POST', '/api/v1/catalog-items', {
      name: 'Bad',
      form: { fields: [{ key: 'a', type: 'select', label: 'A' }] },
    });
    expect(bad.json()).toMatchObject({ code: 'validation_error' });

    const res = await send(admin, 'POST', '/api/v1/catalog-items', laptop(serviceId));
    expect(res.statusCode).toBe(201);
    const item = catalogItemSchema.parse(
      (await get(admin, `/api/v1/catalog-items/${idOf(res)}`)).json(),
    );
    expect(item.form.fields.map((f) => f.key)).toEqual(['forUser', 'model', 'reason']);
    expect(item.ticketType).toBe('SERVICE_REQUEST');

    // A service with items stays until they go.
    expect((await send(admin, 'DELETE', `/api/v1/services/${serviceId}`)).json()).toMatchObject({
      code: 'in_use',
    });
  });

  it('translations: per available locale, shown in the portal', async () => {
    const serviceId = idOf(
      await send(admin, 'POST', '/api/v1/services', { name: `Software ${run}` }),
    );
    const itemId = idOf(
      await send(admin, 'POST', '/api/v1/catalog-items', {
        ...laptop(serviceId),
        name: `Install ${run}`,
      }),
    );
    const text = {
      name: `Installieren ${run}`,
      formLabels: { model: { label: 'Modell', options: { dev: 'Entwickler' } } },
    };
    expect(
      (await send(admin, 'PUT', `/api/v1/catalog-items/${itemId}/translations/xx`, text)).json(),
    ).toMatchObject({
      code: 'unknown_reference',
    });
    // Only English ships in V1, so the test translates into it.
    expect(
      (await send(admin, 'PUT', `/api/v1/catalog-items/${itemId}/translations/en`, text))
        .statusCode,
    ).toBe(204);
    expect(
      (
        await send(admin, 'PUT', `/api/v1/services/${serviceId}/translations/en`, {
          name: `Programme ${run}`,
        })
      ).statusCode,
    ).toBe(204);
    const stored = z
      .array(itemTranslationSchema)
      .parse((await get(admin, `/api/v1/catalog-items/${itemId}/translations`)).json());
    expect(stored).toMatchObject([{ locale: 'en', name: text.name }]);

    const catalog = portalCatalogSchema.parse(
      (await get(requester, '/api/v1/catalog?locale=en')).json(),
    );
    const group = catalog.find((g) => g.service?.id === serviceId);
    expect(group?.service?.name).toBe(`Programme ${run}`);
    expect(group?.items.map((i) => i.name)).toEqual([text.name]);
    const detail = portalCatalogItemDetailSchema.parse(
      (await get(requester, `/api/v1/catalog/items/${itemId}?locale=en`)).json(),
    );
    expect(detail.form.fields[1]?.label).toBe('Modell');
    expect(detail.form.fields[1]?.options.map((o) => o.label)).toEqual(['Standard', 'Entwickler']);
    // Without a locale: the text as written.
    const plain = portalCatalogItemDetailSchema.parse(
      (await get(requester, `/api/v1/catalog/items/${itemId}`)).json(),
    );
    expect(plain.name).toBe(`Install ${run}`);

    expect(
      (await send(admin, 'DELETE', `/api/v1/catalog-items/${itemId}/translations/en`)).statusCode,
    ).toBe(204);
  });

  it('a request checks the form and raises a ticket routed to the item team', async () => {
    const serviceId = idOf(
      await send(admin, 'POST', '/api/v1/services', { name: `Hardware ${run}` }),
    );
    const itemId = idOf(
      await send(admin, 'POST', '/api/v1/catalog-items', {
        ...laptop(serviceId),
        name: `Dev laptop ${run}`,
      }),
    );
    const url = `/api/v1/catalog/items/${itemId}/requests`;

    const missing = await send(requester, 'POST', url, {
      answers: { forUser: requester.id, model: 'dev' },
    });
    expect(missing.statusCode).toBe(400);
    expect(missing.json()).toMatchObject({
      code: 'validation_error',
      issues: [{ path: 'answers.reason' }],
    });
    const nobody = await send(requester, 'POST', url, {
      answers: { forUser: 'nobody', model: 'std' },
    });
    expect(nobody.json()).toMatchObject({ code: 'unknown_reference' });

    const people = z
      .array(personSchema)
      .parse(
        (
          await get(requester, `/api/v1/catalog/people?search=${encodeURIComponent(admin.email)}`)
        ).json(),
      );
    expect(people).toEqual([{ id: admin.id, displayName: expect.any(String) as string }]);

    const res = await send(requester, 'POST', url, {
      answers: { forUser: admin.id, model: 'dev', reason: 'Builds <fast>', extra: 'dropped' },
    });
    expect(res.statusCode).toBe(201);
    const ticket = await database.client.ticket.findUniqueOrThrow({ where: { id: idOf(res) } });
    expect(ticket).toMatchObject({
      type: 'SERVICE_REQUEST',
      title: `Dev laptop ${run}`,
      teamId,
      serviceId,
      catalogItemId: itemId,
      requesterId: requester.id,
    });
    expect(JSON.parse(ticket.formAnswers ?? '')).toEqual({
      forUser: admin.id,
      model: 'dev',
      reason: 'Builds <fast>',
    });
    expect(ticket.descriptionHtml).toContain('<strong>Model</strong><br />Developer');
    expect(ticket.descriptionHtml).toContain('Builds &lt;fast&gt;');

    // Inactive items are not offered.
    await send(admin, 'PUT', `/api/v1/catalog-items/${itemId}`, {
      ...laptop(serviceId),
      name: `Dev laptop ${run}`,
      isActive: false,
    });
    expect((await send(requester, 'POST', url, { answers: {} })).statusCode).toBe(404);
    const catalog = portalCatalogSchema.parse((await get(requester, '/api/v1/catalog')).json());
    expect(catalog.flatMap((g) => g.items).some((i) => i.id === itemId)).toBe(false);
  });

  it('seeds the sample catalogue', async () => {
    const catalog = portalCatalogSchema.parse((await get(requester, '/api/v1/catalog')).json());
    expect(catalog.flatMap((g) => g.items).map((i) => i.name)).toEqual(
      expect.arrayContaining(['New laptop', 'Password reset', 'Leaver offboarding']),
    );
  });
});
