// First-run setup: the first administrator, protected by the one-time setup code. Needs an
// empty database, so it uses its own fresh SQLite file (the shared test database has users).
import { existsSync, readFileSync } from 'node:fs';
import { createDatabase, seedDefaults, type Database } from '@itdesk/db';
import { setupTestDatabase, type TestDatabase } from '@itdesk/db/testing';
import { sessionInfoSchema, setupStatusSchema } from '@itdesk/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import type { AppConfig } from '../src/config/env.ts';
import { setupCodePath } from '../src/modules/identity/setup-code.ts';
import { testConfig } from './helpers.ts';

const CODE = 'ABCDE-FGHJK-MNPQR-STVWX-YZ234';
const admin = {
  displayName: 'Somchai Admin',
  email: 'Somchai.Admin@Example.test',
  password: 'a long enough setup passphrase',
};

let testDb: TestDatabase;
let database: Database;
let config: AppConfig;
let app: FastifyInstance;

const status = async (target = app) =>
  setupStatusSchema.parse((await target.inject({ method: 'GET', url: '/api/v1/setup' })).json());
const createAdmin = (body: Record<string, unknown>) =>
  app.inject({ method: 'POST', url: '/api/v1/setup/admin', payload: body });

beforeAll(async () => {
  testDb = setupTestDatabase({ ...process.env, DATABASE_PROVIDER: 'sqlite' });
  database = await createDatabase({ provider: 'sqlite', url: testDb.url });
  await seedDefaults(database);
  config = testConfig({ DATABASE_PROVIDER: 'sqlite', DATABASE_URL: testDb.url });
  app = await buildApp(config, {
    database: await createDatabase({ provider: 'sqlite', url: testDb.url }),
    authRateLimits: { login: 10_000, reset: 10_000 },
    setupCode: CODE,
  });
});

afterAll(async () => {
  await app.close();
  await database.disconnect();
  testDb.cleanup();
});

describe('first-run setup', () => {
  it('is required on an empty database; the code is in setup-code.txt, not the log', async () => {
    expect(await status()).toEqual({ required: true });
    const file = setupCodePath(config.FILE_STORAGE_PATH);
    expect(readFileSync(file, 'utf8').trim()).toBe(CODE);
  });

  it('refuses a wrong setup code and creates nobody', async () => {
    const res = await createAdmin({ ...admin, setupCode: 'WRONG-CODE' });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ code: 'invalid_setup_code' });
    expect(await database.client.user.count()).toBe(0);
  });

  it('checks the password policy', async () => {
    const res = await createAdmin({ ...admin, password: 'short', setupCode: CODE });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ code: 'weak_password' });
    expect(await database.client.user.count()).toBe(0);
  });

  it('creates the admin, signs them in (MFA enrolment next) and closes setup', async () => {
    // Case, spaces and dashes in the code do not matter.
    const res = await createAdmin({
      ...admin,
      setupCode: ` ${CODE.toLowerCase().replaceAll('-', ' ')} `,
    });
    expect(res.statusCode).toBe(200);
    const info = sessionInfoSchema.parse(res.json());
    expect(info.status).toBe('mfa_setup_required');
    expect(info.user).toMatchObject({
      email: 'somchai.admin@example.test',
      displayName: 'Somchai Admin',
      roles: ['admin'],
    });
    expect(res.cookies.some((c) => c.name === 'itdesk_session')).toBe(true);

    expect(await status()).toEqual({ required: false });
    expect(existsSync(setupCodePath(config.FILE_STORAGE_PATH))).toBe(false);
    const audit = await database.client.auditLog.findMany({
      where: { action: 'auth.setup.admin_created' },
    });
    expect(audit).toHaveLength(1);
    expect(audit[0]?.actorId).toBe(info.user.id);
  });

  it('cannot run twice, even with the old code', async () => {
    const res = await createAdmin({ ...admin, email: 'second@example.test', setupCode: CODE });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ code: 'setup_done' });
    expect(await database.client.user.count()).toBe(1);
  });

  it('a restart with users writes no code file and keeps setup closed', async () => {
    const restarted = await buildApp(config, {
      database: await createDatabase({ provider: 'sqlite', url: testDb.url }),
    });
    try {
      expect(await status(restarted)).toEqual({ required: false });
      expect(existsSync(setupCodePath(config.FILE_STORAGE_PATH))).toBe(false);
    } finally {
      await restarted.close();
    }
  });
});
