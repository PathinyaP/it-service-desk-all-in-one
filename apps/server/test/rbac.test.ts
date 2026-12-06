// RBAC end to end: route declarations, an allow and a deny test for every permission,
// seeded roles, and row scopes. Runs on all three databases in CI.
import { createDatabase, newId, seedDefaults, type Database } from '@itdesk/db';
import { PERMISSION_KEYS, sessionInfoSchema, type Permission } from '@itdesk/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import type { RouteDocs } from '../src/core/openapi/docs.ts';
import { buildApp } from '../src/app.ts';
import { NotFoundError } from '../src/core/errors.ts';
import { hashPassword } from '../src/modules/identity/password.ts';
import { SESSION_COOKIE } from '../src/modules/identity/routes.ts';
import { loadPrincipal } from '../src/modules/rbac/principal.ts';
import { RbacRepository } from '../src/modules/rbac/repo.ts';
import { testConfig } from './helpers.ts';

const PASSWORD = 'a long enough test passphrase';
const run = newId().slice(-10);
let seq = 0;
let passwordHash: string;
let database: Database;
let app: FastifyInstance;

async function makeApp(register?: (app: FastifyInstance) => void) {
  const built = await buildApp(testConfig(), {
    database: await createDatabase({ provider: inject('dbProvider'), url: inject('dbUrl') }),
    onAuthEvent: () => undefined,
    authRateLimits: { login: 10_000, reset: 10_000 },
  });
  register?.(built);
  return built;
}

async function createRole(permissions: readonly string[], deleted = false) {
  seq += 1;
  const id = newId();
  await database.client.role.create({
    data: {
      id,
      key: `zz_${run}_${String(seq)}`,
      name: 'Test role',
      ...(deleted ? { deletedAt: new Date() } : {}),
    },
  });
  if (permissions.length > 0) {
    await database.client.rolePermission.createMany({
      data: permissions.map((permissionKey) => ({ roleId: id, permissionKey })),
    });
  }
  return id;
}

async function createUser(roleIds: readonly string[]) {
  seq += 1;
  const id = newId();
  const email = `rbac${String(seq)}-${run}@example.test`;
  await database.client.user.create({
    data: { id, email, emailNormalized: email, displayName: `RBAC ${String(seq)}`, passwordHash },
  });
  for (const roleId of roleIds) {
    await database.client.userRole.create({ data: { userId: id, roleId } });
  }
  return { id, email };
}

async function loginAs(email: string) {
  const res = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    payload: { email, password: PASSWORD },
  });
  const info = sessionInfoSchema.parse(res.json());
  expect(info.status).toBe('ok');
  return res.cookies.find((c) => c.name === SESSION_COOKIE)?.value ?? '';
}

function get(url: string, cookie?: string) {
  return app.inject({
    method: 'GET',
    url,
    ...(cookie ? { cookies: { [SESSION_COOKIE]: cookie } } : {}),
  });
}

const permUrl = (key: string) => `/api/v1/zztest/perm/${key}`;
// Test-only routes still need docs (the server refuses undocumented /api/v1 routes).
const docs: RouteDocs = { summary: 'Test route', tags: ['health'], responses: {} };

beforeAll(async () => {
  database = await createDatabase({ provider: inject('dbProvider'), url: inject('dbUrl') });
  await seedDefaults(database);
  passwordHash = await hashPassword(PASSWORD);
  app = await makeApp((built) => {
    for (const key of PERMISSION_KEYS) {
      built.get(permUrl(key), { config: { access: key, docs } }, () => ({ ok: true }));
    }
    built.get(
      '/api/v1/zztest/any',
      { config: { access: { anyOf: ['report.read.team', 'report.read.all'] }, docs } },
      () => ({ ok: true }),
    );
    built.get(
      '/api/v1/zztest/authenticated',
      { config: { access: 'authenticated', docs } },
      () => ({
        ok: true,
      }),
    );
  });
});

afterAll(async () => {
  await app.close();
  await database.disconnect();
});

describe('route declarations', () => {
  it('the app refuses to start with an API route that declares no access', async () => {
    await expect(
      makeApp((built) => {
        // Documented, so only the missing access is wrong.
        built.get('/api/v1/zztest/undeclared', { config: { docs } }, () => ({ open: true }));
      }),
    ).rejects.toThrow(/must declare config\.access/);
  });

  it('protected routes need a session (401) and a full sign-in', async () => {
    expect((await get(permUrl('ticket.read.all'))).statusCode).toBe(401);
    expect((await get('/api/v1/zztest/authenticated')).statusCode).toBe(401);
  });

  it('"authenticated" routes need no permission', async () => {
    const user = await createUser([]);
    expect((await get('/api/v1/zztest/authenticated', await loginAs(user.email))).statusCode).toBe(
      200,
    );
  });

  it('anyOf allows any one of the listed permissions', async () => {
    const yes = await createUser([await createRole(['report.read.team'])]);
    const no = await createUser([await createRole(['report.export'])]);
    expect((await get('/api/v1/zztest/any', await loginAs(yes.email))).statusCode).toBe(200);
    expect((await get('/api/v1/zztest/any', await loginAs(no.email))).statusCode).toBe(403);
  });

  it('a deleted role grants nothing', async () => {
    const user = await createUser([await createRole(['ticket.read.all'], true)]);
    expect((await get(permUrl('ticket.read.all'), await loginAs(user.email))).statusCode).toBe(403);
  });
});

describe('every permission has an allow and a deny test', () => {
  // Allow: a role with only this permission. Deny: a role with every permission except it.
  it.each(PERMISSION_KEYS)('%s', async (key: Permission) => {
    const allowed = await createUser([await createRole([key])]);
    const denied = await createUser([
      await createRole(PERMISSION_KEYS.filter((other) => other !== key)),
    ]);
    const allow = await get(permUrl(key), await loginAs(allowed.email));
    expect(allow.statusCode).toBe(200);
    const deny = await get(permUrl(key), await loginAs(denied.email));
    expect(deny.statusCode).toBe(403);
    expect(deny.json()).toMatchObject({ code: 'forbidden' });
  });
});

describe('session info lists effective permissions', () => {
  it('unions the roles and skips deleted roles', async () => {
    const user = await createUser([
      await createRole(['ticket.create', 'kb.write']),
      await createRole(['kb.write', 'settings.read']),
      await createRole(['user.manage'], true),
    ]);
    const res = await get('/api/v1/auth/session', await loginAs(user.email));
    expect(sessionInfoSchema.parse(res.json()).permissions).toEqual([
      'kb.write',
      'settings.read',
      'ticket.create',
    ]);
  });
});

describe('seeded roles and row scopes', () => {
  async function roleId(key: string) {
    return (await database.client.role.findUniqueOrThrow({ where: { key } })).id;
  }

  it('end users only reach their own rows; agents their teams; auditors read all', async () => {
    const repo = new RbacRepository(database);
    const teamId = newId();
    await database.client.team.create({ data: { id: teamId, name: `Team ${run}` } });

    const requester = await createUser([await roleId('requester')]);
    const agent = await createUser([await roleId('agent')]);
    await database.client.teamMember.create({ data: { teamId, userId: agent.id } });
    const auditor = await createUser([await roleId('auditor')]);

    const ownRow = { userIds: [requester.id], teamIds: [null] };
    const teamRow = { userIds: ['someone-else'], teamIds: [teamId] };

    const asRequester = await loadPrincipal(repo, requester.id);
    expect(asRequester.scope('ticket.read')).toBe('own');
    expect(asRequester.canReach('ticket.read', ownRow)).toBe(true);
    expect(() => {
      asRequester.assertCanReach('ticket.read', teamRow);
    }).toThrow(NotFoundError);
    expect(asRequester.has('settings.read')).toBe(false);

    const asAgent = await loadPrincipal(repo, agent.id);
    expect(asAgent.scope('ticket.update')).toBe('team');
    expect(asAgent.teamIds).toEqual([teamId]);
    expect(asAgent.canReach('ticket.read', teamRow)).toBe(true);
    expect(asAgent.canReach('ticket.read', ownRow)).toBe(false);

    const asAuditor = await loadPrincipal(repo, auditor.id);
    expect(asAuditor.canReach('ticket.read', teamRow)).toBe(true);
    expect(asAuditor.scope('ticket.update')).toBeNull();
  });

  it('permissions combine across roles', async () => {
    const user = await createUser([await roleId('requester'), await createRole(['kb.publish'])]);
    const principal = await loadPrincipal(new RbacRepository(database), user.id);
    expect(principal.has('ticket.create')).toBe(true);
    expect(principal.has('kb.publish')).toBe(true);
  });
});
