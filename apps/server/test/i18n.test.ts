// Error titles in the caller's language, with an admin-added language and UI text from the DB
// (Language + UiMessage). Runs on all three databases in CI.
import { createDatabase, newId, seedDefaults, type Database } from '@itdesk/db';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import { Actors, as, type Actor } from './actors.ts';
import { testConfig } from './helpers.ts';

const TH_UNAUTHENTICATED = 'กรุณาเข้าสู่ระบบก่อน';
const TH_FORBIDDEN = 'คุณไม่มีสิทธิ์ทำรายการนี้';

let database: Database;
let app: FastifyInstance;
let nobody: Actor;

function getSettings(actor: Actor | null, acceptLanguage?: string) {
  return app.inject(
    as(actor, {
      method: 'GET',
      url: '/api/v1/settings',
      ...(acceptLanguage ? { headers: { 'accept-language': acceptLanguage } } : {}),
    }),
  );
}

async function cleanUp() {
  await database.client.uiMessage.deleteMany({ where: { locale: 'th' } });
  await database.client.language.deleteMany({ where: { code: 'th' } });
}

beforeAll(async () => {
  database = await createDatabase({ provider: inject('dbProvider'), url: inject('dbUrl') });
  await seedDefaults(database);
  await cleanUp();
  await database.client.language.create({
    data: { code: 'th', nativeName: 'ไทย', englishName: 'Thai', isEnabled: true },
  });
  await database.client.uiMessage.createMany({
    data: [
      {
        id: newId(),
        locale: 'th',
        namespace: 'errors',
        key: 'unauthenticated',
        value: TH_UNAUTHENTICATED,
      },
      { id: newId(), locale: 'th', namespace: 'errors', key: 'forbidden', value: TH_FORBIDDEN },
    ],
  });
  app = await buildApp(testConfig(), {
    database: await createDatabase({ provider: inject('dbProvider'), url: inject('dbUrl') }),
    authRateLimits: { login: 10_000, reset: 10_000 },
  });
  nobody = await new Actors(app, database).create([]);
});

afterAll(async () => {
  await cleanUp();
  await app.close();
  await database.disconnect();
});

describe('error titles', () => {
  it('English by default, with the original message as detail', async () => {
    const res = await getSettings(null);
    expect(res.statusCode).toBe(401);
    expect(res.json()).toMatchObject({
      code: 'unauthenticated',
      title: 'Please sign in to continue.',
      detail: 'Sign in required',
    });
  });

  it('follows Accept-Language when the language is enabled', async () => {
    expect((await getSettings(null, 'th-TH,th;q=0.9,en;q=0.5')).json()).toMatchObject({
      code: 'unauthenticated',
      title: TH_UNAUTHENTICATED,
    });
    expect((await getSettings(null, 'fr-FR,fr')).json()).toMatchObject({
      title: 'Please sign in to continue.',
    });
  });

  it("the signed-in user's language wins over the browser's", async () => {
    await database.client.user.update({ where: { id: nobody.id }, data: { locale: 'th' } });
    const res = await getSettings(nobody, 'en');
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ code: 'forbidden', title: TH_FORBIDDEN });
  });

  it('keys without a Thai text fall back to English; unknown plugin codes use client_error', async () => {
    const notFound = await app.inject({
      method: 'GET',
      url: '/api/v1/files/does-not-exist',
      headers: { 'accept-language': 'th' },
      cookies: as(nobody, { url: '/' }).cookies ?? {},
    });
    expect(notFound.json()).toMatchObject({
      code: 'not_found',
      title: 'We could not find what you were looking for.',
    });

    const badJson = await app.inject(
      as(nobody, {
        method: 'PUT',
        url: '/api/v1/settings/general.orgName',
        payload: '{ not json',
        headers: { 'content-type': 'application/json' },
      }),
    );
    expect(badJson.statusCode).toBe(400);
    const body = badJson.json<{ code: string; title: string; detail: string }>();
    expect(body.title).toBe('The request could not be processed.');
    expect(body.detail).toBeTruthy();
  });
});
