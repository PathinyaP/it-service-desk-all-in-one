// Users admin and CSV import end to end. Runs on all three databases in CI.
import { createDatabase, newId, seedDefaults, type Database } from '@itdesk/db';
import {
  auditLogPageSchema,
  PERMISSION_KEYS,
  roleSchema,
  sessionInfoSchema,
  userDetailSchema,
  userImportResultSchema,
  userPageSchema,
} from '@itdesk/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { z } from 'zod';
import { buildApp } from '../src/app.ts';
import { SESSION_COOKIE } from '../src/modules/identity/routes.ts';
import { Actors, as, type Actor } from './actors.ts';
import { testConfig } from './helpers.ts';

const run = newId().slice(-8);
const STRONG = 'correct horse battery staple';
let database: Database;
let app: FastifyInstance;
let superAdmin: Actor; // every permission (custom role, not "admin")
let manager: Actor; // user.manage only
let reader: Actor;
let roles: Map<string, z.infer<typeof roleSchema>>;

const call = (
  actor: Actor | null,
  method: 'GET' | 'POST' | 'PATCH',
  url: string,
  payload?: object,
) => app.inject(as(actor, { method, url, ...(payload === undefined ? {} : { payload }) }));
const mail = (name: string) => `${name}.${run}@example.test`;

async function createUser(actor: Actor, body: object) {
  const res = await call(actor, 'POST', '/api/v1/users', body);
  expect(res.statusCode, res.body).toBe(201);
  return userDetailSchema.parse(res.json());
}

async function login(email: string, password: string) {
  return app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { email, password } });
}

beforeAll(async () => {
  database = await createDatabase({ provider: inject('dbProvider'), url: inject('dbUrl') });
  await seedDefaults(database);
  app = await buildApp(testConfig(), {
    database: await createDatabase({ provider: inject('dbProvider'), url: inject('dbUrl') }),
    authRateLimits: { login: 10_000, reset: 10_000 },
  });
  const actors = new Actors(app, database);
  superAdmin = await actors.create(PERMISSION_KEYS);
  manager = await actors.create([
    'user.manage',
    'ticket.create',
    'ticket.read.own',
    'asset.read.own',
    'audit.review.decide',
  ]);
  reader = await actors.create(['user.read']);
  const list = z.array(roleSchema).parse((await call(superAdmin, 'GET', '/api/v1/roles')).json());
  roles = new Map(list.map((r) => [r.key, r]));
});

afterAll(async () => {
  await app.close();
  await database.disconnect();
});

function roleId(key: string): string {
  const role = roles.get(key);
  if (!role) throw new Error(`no role ${key}`);
  return role.id;
}

describe('users CRUD', () => {
  it('creates a user with a password who can sign in; email is unique', async () => {
    const user = await createUser(superAdmin, {
      email: mail('Somchai'),
      displayName: 'สมชาย ใจดี',
      jobTitle: 'Accountant',
      roleIds: [roleId('requester')],
      password: STRONG,
    });
    expect(user).toMatchObject({
      email: mail('somchai'),
      isActive: true,
      hasPassword: true,
      roleKeys: ['requester'],
      locale: 'en',
    });
    expect(sessionInfoSchema.parse((await login(mail('somchai'), STRONG)).json()).status).toBe(
      'ok',
    );

    const dup = await call(superAdmin, 'POST', '/api/v1/users', {
      email: mail('SOMCHAI'),
      displayName: 'Twin',
    });
    expect(dup.json()).toMatchObject({ code: 'email_taken' });
  });

  it('refuses weak passwords, unknown references and languages', async () => {
    const weak = await call(superAdmin, 'POST', '/api/v1/users', {
      email: mail('weak'),
      displayName: 'Weak',
      password: 'short',
    });
    expect(weak.json()).toMatchObject({ code: 'weak_password' });
    const dept = await call(superAdmin, 'POST', '/api/v1/users', {
      email: mail('dept'),
      displayName: 'Dept',
      departmentId: 'missing',
    });
    expect(dept.json()).toMatchObject({ code: 'unknown_reference', field: 'departmentId' });
    const lang = await call(superAdmin, 'POST', '/api/v1/users', {
      email: mail('lang'),
      displayName: 'Lang',
      locale: 'xx',
    });
    expect(lang.json()).toMatchObject({ code: 'locale_unavailable' });
  });

  it('updates fields, lists with search and filters, audits changes', async () => {
    const user = await createUser(superAdmin, { email: mail('niran'), displayName: 'Niran' });
    const res = await call(superAdmin, 'PATCH', `/api/v1/users/${user.id}`, {
      jobTitle: 'Engineer',
      isVip: true,
      managerId: superAdmin.id,
    });
    expect(userDetailSchema.parse(res.json())).toMatchObject({ jobTitle: 'Engineer', isVip: true });

    const page = userPageSchema.parse(
      (
        await app.inject(
          as(reader, { method: 'GET', url: '/api/v1/users', query: { search: `niran.${run}` } }),
        )
      ).json(),
    );
    expect(page.items.map((u) => u.id)).toEqual([user.id]);
    expect(page.total).toBe(1);

    // Manager cycle: superAdmin cannot report to Niran, who reports to superAdmin.
    const cycle = await call(superAdmin, 'PATCH', `/api/v1/users/${superAdmin.id}`, {
      managerId: user.id,
    });
    expect(cycle.statusCode).toBe(400);

    const audit = auditLogPageSchema.parse(
      (
        await app.inject(
          as(superAdmin, { method: 'GET', url: '/api/v1/audit-log', query: { entityId: user.id } }),
        )
      ).json(),
    );
    expect(audit.items.map((e) => e.action)).toEqual(['user.updated', 'user.created']);
    expect(audit.items[0]?.details).toMatchObject({ jobTitle: { from: null, to: 'Engineer' } });
  });

  it('reader may look users up but not change them', async () => {
    expect(
      (await call(reader, 'POST', '/api/v1/users', { email: mail('x'), displayName: 'x' }))
        .statusCode,
    ).toBe(403);
    expect((await call(reader, 'GET', `/api/v1/users/${superAdmin.id}`)).statusCode).toBe(200);
    expect((await call(reader, 'GET', '/api/v1/users/nope')).statusCode).toBe(404);
  });
});

describe('roles on users', () => {
  it('a user manager cannot give roles with permissions they lack', async () => {
    const res = await call(manager, 'POST', '/api/v1/users', {
      email: mail('escalate'),
      displayName: 'Escalate',
      roleIds: [roleId('admin')],
    });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ code: 'role_escalation' });
    // The requester role is within the manager's own permissions.
    await createUser(manager, {
      email: mail('fine'),
      displayName: 'Fine',
      roleIds: [roleId('requester')],
    });
  });

  it('keeps the last active administrator', async () => {
    const admin = await createUser(superAdmin, {
      email: mail('lastadmin'),
      displayName: 'Last admin',
      roleIds: [roleId('admin')],
    });
    // Other admins may exist in a shared database: deactivate them for this check only.
    const others = await database.client.user.findMany({
      where: {
        id: { not: admin.id },
        isActive: true,
        roles: { some: { roleId: roleId('admin') } },
      },
      select: { id: true },
    });
    await database.client.user.updateMany({
      where: { id: { in: others.map((o) => o.id) } },
      data: { isActive: false },
    });
    try {
      const deactivate = await call(superAdmin, 'POST', `/api/v1/users/${admin.id}/deactivate`);
      expect(deactivate.json()).toMatchObject({ code: 'last_admin' });
      const demote = await call(superAdmin, 'PATCH', `/api/v1/users/${admin.id}`, { roleIds: [] });
      expect(demote.json()).toMatchObject({ code: 'last_admin' });
    } finally {
      await database.client.user.updateMany({
        where: { id: { in: others.map((o) => o.id) } },
        data: { isActive: true },
      });
    }
    await call(superAdmin, 'PATCH', `/api/v1/users/${admin.id}`, { roleIds: [] });
  });
});

describe('deactivate, unlock, set password', () => {
  it('deactivating ends sessions and blocks sign-in; activating allows it again', async () => {
    const user = await createUser(superAdmin, {
      email: mail('leaver'),
      displayName: 'Leaver',
      password: STRONG,
    });
    const signIn = await login(user.email ?? '', STRONG);
    const cookie = signIn.cookies.find((c) => c.name === SESSION_COOKIE)?.value ?? '';

    expect(
      (await call(superAdmin, 'POST', `/api/v1/users/${superAdmin.id}/deactivate`)).json(),
    ).toMatchObject({
      code: 'cannot_deactivate_self',
    });
    const res = await call(manager, 'POST', `/api/v1/users/${user.id}/deactivate`);
    expect(userDetailSchema.parse(res.json()).isActive).toBe(false);
    const session = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/session',
      cookies: { [SESSION_COOKIE]: cookie },
    });
    expect(session.statusCode).toBe(401);
    expect((await login(user.email ?? '', STRONG)).statusCode).toBe(401);

    await call(manager, 'POST', `/api/v1/users/${user.id}/activate`);
    expect((await login(user.email ?? '', STRONG)).statusCode).toBe(200);
  });

  it('a past access-until day ends sessions and blocks sign-in', async () => {
    const day = (offset: number) =>
      new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
    const user = await createUser(superAdmin, {
      email: mail('auditor'),
      displayName: 'External auditor',
      password: STRONG,
      accessUntil: day(0),
    });
    expect(user.accessUntil).toBe(day(0));
    const signIn = await login(user.email ?? '', STRONG);
    expect(signIn.statusCode).toBe(200);
    const cookie = signIn.cookies.find((c) => c.name === SESSION_COOKIE)?.value ?? '';

    const res = await call(manager, 'PATCH', `/api/v1/users/${user.id}`, {
      accessUntil: day(-1),
    });
    expect(userDetailSchema.parse(res.json()).accessUntil).toBe(day(-1));
    const session = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/session',
      cookies: { [SESSION_COOKIE]: cookie },
    });
    expect(session.statusCode).toBe(401);
    expect((await login(user.email ?? '', STRONG)).statusCode).toBe(401);

    await call(manager, 'PATCH', `/api/v1/users/${user.id}`, { accessUntil: '' });
    expect((await login(user.email ?? '', STRONG)).statusCode).toBe(200);
  });

  it('unlock clears a lockout; set password enforces the policy', async () => {
    const user = await createUser(superAdmin, { email: mail('locked'), displayName: 'Locked' });
    await database.client.user.update({
      where: { id: user.id },
      data: { lockedUntil: new Date(Date.now() + 3_600_000), failedLogins: 3 },
    });
    expect(
      userDetailSchema.parse((await call(manager, 'GET', `/api/v1/users/${user.id}`)).json())
        .lockedUntil,
    ).not.toBeNull();
    const unlocked = userDetailSchema.parse(
      (await call(manager, 'POST', `/api/v1/users/${user.id}/unlock`)).json(),
    );
    expect(unlocked.lockedUntil).toBeNull();

    expect(
      (
        await call(manager, 'POST', `/api/v1/users/${user.id}/password`, { password: 'short' })
      ).json(),
    ).toMatchObject({
      code: 'weak_password',
    });
    expect(
      (await call(manager, 'POST', `/api/v1/users/${user.id}/password`, { password: STRONG }))
        .statusCode,
    ).toBe(204);
    expect((await login(user.email ?? '', STRONG)).statusCode).toBe(200);
  });
});

describe('CSV import', () => {
  const importCsv = async (actor: Actor, csv: string, dryRun: boolean) => {
    const res = await call(actor, 'POST', '/api/v1/users/import', { csv, dryRun });
    expect(res.statusCode, res.body).toBe(200);
    return userImportResultSchema.parse(res.json());
  };

  it('dry run reports per row; a file with errors saves nothing; a clean file saves', async () => {
    const dept = z.object({ id: z.string() }).parse(
      (
        await call(superAdmin, 'POST', '/api/v1/departments', {
          name: `Sales ${run}`,
          code: `S${run}`,
        })
      ).json(),
    );
    const bossEmail = mail('boss');
    const csv = [
      'email,displayName,department,manager,roles,timeZone,active',
      `${bossEmail},"Boss, The",S${run},,team_lead,Asia/Tokyo,yes`,
      `${mail('worker')},Worker,Sales ${run},${bossEmail},requester,,`,
      `${mail('broken')},,Nowhere,${mail('ghost')},wizard,Mars/Base,maybe`,
    ].join('\r\n');

    const dry = await importCsv(superAdmin, csv, true);
    expect(dry).toMatchObject({ dryRun: true, applied: false, totals: { create: 2, error: 1 } });
    expect(dry.rows[2]?.issues.map((i) => i.code).sort()).toEqual(
      [
        'active_invalid',
        'department_unknown',
        'manager_unknown',
        'name_missing',
        'role_unknown',
        'time_zone_unknown',
      ].sort(),
    );

    const blocked = await importCsv(superAdmin, csv, false);
    expect(blocked.applied).toBe(false);
    expect(await database.client.user.count({ where: { emailNormalized: bossEmail } })).toBe(0);

    const clean = csv.split('\r\n').slice(0, 3).join('\n');
    const done = await importCsv(superAdmin, clean, false);
    expect(done).toMatchObject({ applied: true, totals: { create: 2, error: 0 } });
    const page = userPageSchema.parse(
      (
        await app.inject(
          as(superAdmin, { method: 'GET', url: '/api/v1/users', query: { departmentId: dept.id } }),
        )
      ).json(),
    );
    expect(page.items.map((u) => u.displayName).sort()).toEqual(['Boss, The', 'Worker']);
    const worker = page.items.find((u) => u.displayName === 'Worker');
    const detail = userDetailSchema.parse(
      (await call(superAdmin, 'GET', `/api/v1/users/${worker?.id ?? ''}`)).json(),
    );
    expect(detail).toMatchObject({
      managerName: 'Boss, The',
      roleKeys: ['requester'],
      hasPassword: false,
    });

    // Same file again: nothing to change. Then an update of one column.
    expect((await importCsv(superAdmin, clean, true)).totals).toMatchObject({ unchanged: 2 });
    const update = await importCsv(superAdmin, `email;jobTitle\n${mail('worker')};Clerk`, false);
    expect(update.totals).toMatchObject({ update: 1 });
    const audit = auditLogPageSchema.parse(
      (
        await app.inject(
          as(superAdmin, {
            method: 'GET',
            url: '/api/v1/audit-log',
            query: { action: 'user.import' },
          }),
        )
      ).json(),
    );
    expect(audit.items[0]?.details).toMatchObject({ applied: true, update: 1 });
  });

  it('rejects broken files and roles the caller cannot give', async () => {
    const bad = await call(superAdmin, 'POST', '/api/v1/users/import', {
      csv: 'name,shoe\nx,y',
      dryRun: true,
    });
    expect(bad.json()).toMatchObject({ code: 'csv_invalid', unknownColumns: ['name', 'shoe'] });
    const quote = await call(superAdmin, 'POST', '/api/v1/users/import', {
      csv: 'email\n"open',
      dryRun: true,
    });
    expect(quote.json()).toMatchObject({ code: 'csv_invalid', line: 2 });
    const escalate = await importCsv(
      manager,
      `email,displayName,roles\n${mail('esc2')},Esc,admin`,
      true,
    );
    expect(escalate.rows[0]?.issues).toEqual([{ code: 'role_not_allowed', column: 'roles' }]);
  });
});
