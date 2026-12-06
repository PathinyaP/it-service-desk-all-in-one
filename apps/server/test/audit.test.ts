// Audit log end to end: settings and auth events land in the log, the log API filters and pages,
// and only `auditlog.read` may read it. Runs on all three databases in CI.
import { createDatabase, seedDefaults, type Database } from '@itdesk/db';
import { auditLogPageSchema, publicBrandingSchema } from '@itdesk/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { buildApp, type AppServices } from '../src/app.ts';
import { Actors, as, type Actor } from './actors.ts';
import { testConfig } from './helpers.ts';

let database: Database;
let app: FastifyInstance;
let services: AppServices;
let actors: Actors;
let auditor: Actor;
let generalAdmin: Actor;
let securityAdmin: Actor;
let nobody: Actor;

async function auditPage(actor: Actor | null, query: Record<string, string>) {
  const res = await app.inject(as(actor, { method: 'GET', url: '/api/v1/audit-log', query }));
  return {
    status: res.statusCode,
    page: res.statusCode === 200 ? auditLogPageSchema.parse(res.json()) : null,
  };
}

function putSetting(actor: Actor | null, key: string, value: unknown) {
  return app.inject(
    as(actor, { method: 'PUT', url: `/api/v1/settings/${key}`, payload: { value } }),
  );
}

beforeAll(async () => {
  database = await createDatabase({ provider: inject('dbProvider'), url: inject('dbUrl') });
  await seedDefaults(database);
  app = await buildApp(testConfig(), {
    database: await createDatabase({ provider: inject('dbProvider'), url: inject('dbUrl') }),
    authRateLimits: { login: 10_000, reset: 10_000 },
  });
  if (!app.services) throw new Error('no services');
  services = app.services;
  actors = new Actors(app, database);
  auditor = await actors.create(['auditlog.read']);
  generalAdmin = await actors.create(['settings.write']);
  securityAdmin = await actors.create(['settings.security.write']);
  nobody = await actors.create([]);
});

afterAll(async () => {
  await services.settings.reset('general.orgName', null);
  await services.settings.reset('security.password.minLength', null);
  await app.close();
  await database.disconnect();
});

describe('settings API', () => {
  it('serves public branding without a session', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/branding' });
    expect(res.statusCode).toBe(200);
    const body = publicBrandingSchema.parse(res.json());
    expect(body.primaryColor).toMatch(/^#[0-9a-fA-F]{6}$/);
    expect(Object.keys(body).sort()).toEqual([
      'accentColor',
      'defaultLocale',
      'orgName',
      'primaryColor',
    ]);
  });

  it('lists settings for settings readers only', async () => {
    const ok = await app.inject(as(generalAdmin, { method: 'GET', url: '/api/v1/settings' }));
    expect(ok.statusCode).toBe(200);
    expect(JSON.stringify(ok.json())).toContain('general.orgName');
    const denied = await app.inject(as(nobody, { method: 'GET', url: '/api/v1/settings' }));
    expect(denied.statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: '/api/v1/settings' })).statusCode).toBe(401);
  });

  it('the key area decides the permission: general vs security', async () => {
    expect((await putSetting(generalAdmin, 'general.orgName', 'ฝ่ายไอที')).statusCode).toBe(204);
    expect((await putSetting(generalAdmin, 'security.password.minLength', 14)).statusCode).toBe(
      403,
    );
    expect((await putSetting(securityAdmin, 'security.password.minLength', 14)).statusCode).toBe(
      204,
    );
    expect((await putSetting(securityAdmin, 'general.orgName', 'x')).statusCode).toBe(403);
    expect((await putSetting(nobody, 'general.orgName', 'x')).statusCode).toBe(403);
    expect(await services.settings.get('general.orgName')).toBe('ฝ่ายไอที');
    expect(await services.settings.get('security.password.minLength')).toBe(14);
  });

  it('rejects invalid values and unknown keys with 400', async () => {
    const invalid = await putSetting(securityAdmin, 'security.password.minLength', 3);
    expect(invalid.statusCode).toBe(400);
    const unknown = await putSetting(securityAdmin, 'security.nope', 1);
    expect(unknown.statusCode).toBe(400);
  });

  it('records each change with actor, IP, old and new value', async () => {
    await putSetting(generalAdmin, 'general.orgName', 'Helpdesk A');
    const reset = await app.inject(
      as(generalAdmin, { method: 'DELETE', url: '/api/v1/settings/general.orgName' }),
    );
    expect(reset.statusCode).toBe(204);

    const { page } = await auditPage(auditor, {
      entityId: 'general.orgName',
      actorId: generalAdmin.id,
    });
    const [resetEntry, updateEntry] = page?.items ?? [];
    expect(resetEntry).toMatchObject({
      action: 'settings.reset',
      actorId: generalAdmin.id,
      entity: 'Setting',
      details: { oldValue: 'Helpdesk A', newValue: 'IT Desk', secret: false },
    });
    expect(resetEntry?.actorIp).toBeTruthy();
    expect(updateEntry).toMatchObject({
      action: 'settings.update',
      details: { oldValue: 'ฝ่ายไอที', newValue: 'Helpdesk A' },
    });
  });
});

describe('audit log API', () => {
  it('needs auditlog.read', async () => {
    expect((await auditPage(null, {})).status).toBe(401);
    expect((await auditPage(nobody, {})).status).toBe(403);
    expect((await auditPage(securityAdmin, {})).status).toBe(403);
    expect((await auditPage(auditor, {})).status).toBe(200);
  });

  it('records sign-ins and failures', async () => {
    await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: nobody.email, password: 'wrong password entirely' },
    });
    const { page } = await auditPage(auditor, { actorId: nobody.id, action: 'auth.' });
    const actions = page?.items.map((item) => item.action) ?? [];
    expect(actions).toContain('auth.login.succeeded');
    expect(actions).toContain('auth.login.failed');
    expect(actions.every((action) => action.startsWith('auth.'))).toBe(true);
    const failed = page?.items.find((item) => item.action === 'auth.login.failed');
    expect(failed).toMatchObject({
      entity: 'User',
      entityId: nobody.id,
      details: { reason: 'bad_secret' },
    });
  });

  it('filters by exact action and pages newest first with a cursor', async () => {
    const extra = await actors.create([]);
    for (let i = 0; i < 4; i += 1) {
      await services.audit.record({
        action: 'zztest.paged',
        actorId: extra.id,
        entity: 'Test',
        entityId: String(i),
        details: { i, apiKey: 'must-not-be-stored' },
      });
    }
    const first = await auditPage(auditor, {
      actorId: extra.id,
      action: 'zztest.paged',
      limit: '3',
    });
    expect(first.page?.items.map((item) => item.entityId)).toEqual(['3', '2', '1']);
    expect(first.page?.items[0]?.details).toEqual({ i: 3, apiKey: '********' });
    const cursor = first.page?.nextCursor;
    expect(cursor).toBeTruthy();
    const second = await auditPage(auditor, {
      actorId: extra.id,
      action: 'zztest.paged',
      limit: '3',
      cursor: cursor ?? '',
    });
    expect(second.page?.items.map((item) => item.entityId)).toEqual(['0']);
    expect(second.page?.nextCursor).toBeNull();
  });

  it('rejects a bad query with 400', async () => {
    expect((await auditPage(auditor, { limit: '500' })).status).toBe(400);
    expect((await auditPage(auditor, { from: 'yesterday' })).status).toBe(400);
  });
});
