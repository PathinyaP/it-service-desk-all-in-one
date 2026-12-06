// Roles & permissions admin end to end. Runs on all three databases in CI.
import { createDatabase, seedDefaults, type Database } from '@itdesk/db';
import { auditLogPageSchema, PERMISSION_KEYS, roleSchema } from '@itdesk/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { z } from 'zod';
import { buildApp } from '../src/app.ts';
import { Actors, as, type Actor } from './actors.ts';
import { testConfig } from './helpers.ts';

let database: Database;
let app: FastifyInstance;
let superAdmin: Actor;
let limited: Actor;

const call = (
  actor: Actor | null,
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  url: string,
  payload?: object,
) => app.inject(as(actor, { method, url, ...(payload === undefined ? {} : { payload }) }));

beforeAll(async () => {
  database = await createDatabase({ provider: inject('dbProvider'), url: inject('dbUrl') });
  await seedDefaults(database);
  app = await buildApp(testConfig(), {
    database: await createDatabase({ provider: inject('dbProvider'), url: inject('dbUrl') }),
    authRateLimits: { login: 10_000, reset: 10_000 },
  });
  const actors = new Actors(app, database);
  superAdmin = await actors.create([...PERMISSION_KEYS]);
  limited = await actors.create(['role.manage', 'ticket.create']);
});

afterAll(async () => {
  await app.close();
  await database.disconnect();
});

describe('roles', () => {
  it('lists the seeded roles; admin is locked and holds everything', async () => {
    const roles = z.array(roleSchema).parse((await call(limited, 'GET', '/api/v1/roles')).json());
    const admin = roles.find((r) => r.key === 'admin');
    expect(admin).toMatchObject({ isSystem: true, isLocked: true });
    expect(admin?.permissions).toHaveLength(PERMISSION_KEYS.length);
    const change = await call(superAdmin, 'PATCH', `/api/v1/roles/${admin?.id ?? ''}`, {
      permissions: [],
    });
    expect(change.json()).toMatchObject({ code: 'role_locked' });
    expect(
      (await call(superAdmin, 'DELETE', `/api/v1/roles/${admin?.id ?? ''}`)).json(),
    ).toMatchObject({
      code: 'role_locked',
    });
    // Renaming without touching permissions is fine.
    const renamed = await call(superAdmin, 'PATCH', `/api/v1/roles/${admin?.id ?? ''}`, {
      name: admin?.name,
      permissions: admin?.permissions,
    });
    expect(renamed.statusCode).toBe(200);
  });

  it('create, edit permissions, audit, delete', async () => {
    const res = await call(superAdmin, 'POST', '/api/v1/roles', {
      name: 'Service desk L2',
      permissions: ['ticket.read.all', 'ticket.create', 'ticket.create'],
    });
    expect(res.statusCode).toBe(201);
    const role = roleSchema.parse(res.json());
    expect(role.key).toMatch(/^custom_service_desk_l2_/);
    expect(role.permissions).toEqual(['ticket.create', 'ticket.read.all']);

    const bad = await call(superAdmin, 'PATCH', `/api/v1/roles/${role.id}`, {
      permissions: ['no.such'],
    });
    expect(bad.statusCode).toBe(400);

    const edited = roleSchema.parse(
      (
        await call(superAdmin, 'PATCH', `/api/v1/roles/${role.id}`, {
          permissions: ['ticket.create', 'kb.write'],
        })
      ).json(),
    );
    expect(edited.permissions).toEqual(['kb.write', 'ticket.create']);

    const audit = auditLogPageSchema.parse(
      (
        await app.inject(
          as(superAdmin, { method: 'GET', url: '/api/v1/audit-log', query: { entityId: role.id } }),
        )
      ).json(),
    );
    expect(audit.items[0]).toMatchObject({
      action: 'role.updated',
      details: { added: ['kb.write'], removed: ['ticket.read.all'] },
    });

    expect((await call(superAdmin, 'DELETE', `/api/v1/roles/${role.id}`)).statusCode).toBe(204);
    expect((await call(superAdmin, 'GET', `/api/v1/roles/${role.id}`)).statusCode).toBe(404);
  });

  it('refuses to delete a role in use and to grant permissions the caller lacks', async () => {
    const role = roleSchema.parse(
      (
        await call(limited, 'POST', '/api/v1/roles', {
          name: 'Submitters',
          permissions: ['ticket.create'],
        })
      ).json(),
    );
    await database.client.userRole.create({ data: { userId: limited.id, roleId: role.id } });
    expect((await call(limited, 'DELETE', `/api/v1/roles/${role.id}`)).json()).toMatchObject({
      code: 'in_use',
    });

    const escalate = await call(limited, 'PATCH', `/api/v1/roles/${role.id}`, {
      permissions: ['ticket.create', 'settings.write'],
    });
    expect(escalate.json()).toMatchObject({ code: 'role_escalation' });
    const create = await call(limited, 'POST', '/api/v1/roles', {
      name: 'Sneaky',
      permissions: ['user.manage'],
    });
    expect(create.statusCode).toBe(403);
  });
});
