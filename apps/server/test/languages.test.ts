// Admin → Languages: add from English, import JSON / language-pack ZIP, export, missing keys,
// turn on, make default, delete. Runs on all three databases in CI.
import { createDatabase, seedDefaults, type Database } from '@itdesk/db';
import {
  adminLanguageListSchema,
  languageImportResultSchema,
  languageListSchema,
  missingKeyListSchema,
} from '@itdesk/shared';
import type { FastifyInstance } from 'fastify';
import JSZip from 'jszip';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import { Actors, as, type Actor } from './actors.ts';
import { testConfig } from './helpers.ts';

const CODE = 'vi';
let database: Database;
let app: FastifyInstance;
let admin: Actor;
let reader: Actor;

const send = (
  actor: Actor | null,
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  url: string,
  payload?: object,
) => app.inject(as(actor, { method, url, ...(payload ? { payload } : {}) }));

async function cleanUp() {
  await database.client.uiMessage.deleteMany({ where: { locale: CODE } });
  await database.client.language.deleteMany({ where: { code: CODE } });
}

const vi = async () =>
  adminLanguageListSchema
    .parse((await send(admin, 'GET', '/api/v1/languages')).json())
    .items.find((l) => l.code === CODE);

const importFile = (body: object) => send(admin, 'POST', `/api/v1/languages/${CODE}/import`, body);

beforeAll(async () => {
  database = await createDatabase({ provider: inject('dbProvider'), url: inject('dbUrl') });
  await seedDefaults(database);
  await cleanUp();
  app = await buildApp(testConfig(), {
    database: await createDatabase({ provider: inject('dbProvider'), url: inject('dbUrl') }),
    authRateLimits: { login: 10_000, reset: 10_000 },
  });
  const actors = new Actors(app, database);
  admin = await actors.create(['settings.read', 'settings.languages.write']);
  reader = await actors.create(['settings.read']);
});

afterAll(async () => {
  await database.client.setting.deleteMany({ where: { key: 'general.defaultLocale' } });
  await cleanUp();
  await app.close();
  await database.disconnect();
});

describe('languages', () => {
  it('adds a language from English, turned off; codes are unique', async () => {
    const body = { code: CODE, nativeName: 'Tiếng Việt', englishName: 'Vietnamese' };
    expect((await send(reader, 'POST', '/api/v1/languages', body)).statusCode).toBe(403);
    expect((await send(admin, 'POST', '/api/v1/languages', body)).statusCode).toBe(204);
    const dup = await send(admin, 'POST', '/api/v1/languages', body);
    expect(dup.statusCode).toBe(409);
    expect(dup.json()).toMatchObject({ code: 'language_exists' });
    expect(
      (await send(admin, 'POST', '/api/v1/languages', { ...body, code: 'en' })).json(),
    ).toMatchObject({ code: 'language_exists' });

    const row = await vi();
    expect(row).toMatchObject({ source: 'DB', isEnabled: false, isDefault: false, translated: 0 });
    expect(row?.total).toBeGreaterThan(100);
    const en = adminLanguageListSchema
      .parse((await send(reader, 'GET', '/api/v1/languages')).json())
      .items.find((l) => l.code === 'en');
    expect(en).toMatchObject({ source: 'FILE', isDefault: true });
    expect(en?.translated).toBe(en?.total);
  });

  it('imports JSON: stores translations, skips English copies, unknown keys and bad variables', async () => {
    const res = await importFile({
      format: 'JSON',
      content: JSON.stringify({
        common: { action: { close: 'Đóng', save: 'Save' }, noSuchKey: 'x' },
        admin: { languages: { progress: '{{done}} trên {{total}}' } },
      }),
    });
    expect(res.statusCode, res.body).toBe(200);
    expect(languageImportResultSchema.parse(res.json())).toEqual({
      imported: 1,
      unchanged: 1,
      unknownKeys: ['common:noSuchKey'],
      placeholderMismatch: ['admin:languages.progress'],
    });
    expect((await vi())?.translated).toBe(1);

    for (const content of ['{not json', JSON.stringify({ nope: {} }), '[]']) {
      const bad = await importFile({ format: 'JSON', content });
      expect(bad.statusCode).toBe(400);
      expect(bad.json()).toMatchObject({ code: 'language_pack_invalid' });
    }
  });

  it('imports a language-pack ZIP (files at the root or in one folder)', async () => {
    const zip = new JSZip();
    zip.file('vi/errors.json', JSON.stringify({ not_found: 'Không tìm thấy.' }));
    zip.file('vi/_meta.json', '{}');
    const content = await zip.generateAsync({ type: 'base64' });
    const res = await importFile({ format: 'ZIP', content });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toMatchObject({ imported: 1 });

    const bad = await importFile({
      format: 'ZIP',
      content: Buffer.from('nope').toString('base64'),
    });
    expect(bad.json()).toMatchObject({ code: 'language_pack_invalid' });
  });

  it('exports every namespace (translation over English) and lists missing keys', async () => {
    const res = await send(reader, 'GET', `/api/v1/languages/${CODE}/export`);
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-disposition']).toContain('itdesk-vi.json');
    const body = res.json<Record<string, Record<string, Record<string, string>>>>();
    expect(body.common?.action).toMatchObject({ close: 'Đóng', save: 'Save' });
    expect(Object.keys(body)).toContain('validation');

    const missing = missingKeyListSchema.parse(
      (await send(reader, 'GET', `/api/v1/languages/${CODE}/missing`)).json(),
    ).items;
    expect(missing).toContainEqual({ namespace: 'common', key: 'action.save', english: 'Save' });
    expect(missing.some((m) => m.key === 'action.close')).toBe(false);
    const row = await vi();
    expect(missing.length).toBe((row?.total ?? 0) - (row?.translated ?? 0));
  });

  it('serves the text once turned on; the default cannot be turned off or deleted', async () => {
    expect((await send(null, 'GET', `/api/v1/i18n/${CODE}/common`)).statusCode).toBe(404);
    const makeDefault = await send(admin, 'POST', `/api/v1/languages/${CODE}/default`);
    expect(makeDefault.json()).toMatchObject({ code: 'locale_unavailable' });

    const update = { nativeName: 'Tiếng Việt', englishName: 'Vietnamese', direction: 'ltr' };
    expect(
      (await send(admin, 'PUT', `/api/v1/languages/${CODE}`, { ...update, isEnabled: true }))
        .statusCode,
    ).toBe(204);
    const bundle = await send(null, 'GET', `/api/v1/i18n/${CODE}/common`);
    expect(bundle.json()).toMatchObject({ action: { close: 'Đóng' } });

    expect((await send(admin, 'POST', `/api/v1/languages/${CODE}/default`)).statusCode).toBe(204);
    const list = languageListSchema.parse(
      (await send(null, 'GET', '/api/v1/i18n/languages')).json(),
    );
    expect(list.defaultLocale).toBe(CODE);
    expect(
      (
        await send(admin, 'PUT', `/api/v1/languages/${CODE}`, { ...update, isEnabled: false })
      ).json(),
    ).toMatchObject({ code: 'in_use' });
    expect((await send(admin, 'DELETE', `/api/v1/languages/${CODE}`)).json()).toMatchObject({
      code: 'in_use',
    });
    expect((await send(admin, 'POST', '/api/v1/languages/en/default')).statusCode).toBe(204);
  });

  it('deletes the language and its text; shipped languages are read-only', async () => {
    expect((await send(admin, 'DELETE', '/api/v1/languages/en')).statusCode).toBe(404);
    expect((await importFile({ format: 'JSON', content: '{}' })).statusCode).toBe(200);
    expect((await send(admin, 'DELETE', `/api/v1/languages/${CODE}`)).statusCode).toBe(204);
    expect(await database.client.uiMessage.count({ where: { locale: CODE } })).toBe(0);
    expect((await send(null, 'GET', `/api/v1/i18n/${CODE}/common`)).statusCode).toBe(404);
    const audit = await database.client.auditLog.count({
      where: { entity: 'Language', entityId: CODE },
    });
    expect(audit).toBeGreaterThanOrEqual(4);
  });
});
