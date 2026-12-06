// Departments, locations and teams end to end. Runs on all three databases in CI.
import { createDatabase, newId, seedDefaults, type Database } from '@itdesk/db';
import {
  auditLogPageSchema,
  departmentSchema,
  locationSchema,
  teamDetailSchema,
  teamSchema,
} from '@itdesk/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { z } from 'zod';
import { buildApp } from '../src/app.ts';
import { Actors, as, type Actor } from './actors.ts';
import { testConfig } from './helpers.ts';

const run = newId().slice(-8);
let database: Database;
let app: FastifyInstance;
let admin: Actor;
let reader: Actor;
let nobody: Actor;

const send = (
  actor: Actor | null,
  method: 'POST' | 'PUT' | 'DELETE',
  url: string,
  payload?: object,
) => app.inject(as(actor, { method, url, ...(payload === undefined ? {} : { payload }) }));
const get = (actor: Actor | null, url: string) => app.inject(as(actor, { method: 'GET', url }));

beforeAll(async () => {
  database = await createDatabase({ provider: inject('dbProvider'), url: inject('dbUrl') });
  await seedDefaults(database);
  app = await buildApp(testConfig(), {
    database: await createDatabase({ provider: inject('dbProvider'), url: inject('dbUrl') }),
    authRateLimits: { login: 10_000, reset: 10_000 },
  });
  const actors = new Actors(app, database);
  admin = await actors.create(['org.manage', 'auditlog.read']);
  reader = await actors.create(['user.read']);
  nobody = await actors.create([]);
});

afterAll(async () => {
  await app.close();
  await database.disconnect();
});

describe('departments', () => {
  it('create, list, rename, refuse duplicates and cycles, delete', async () => {
    const name = `Finance ${run}`;
    const res = await send(admin, 'POST', '/api/v1/departments', { name, code: 'FIN' });
    expect(res.statusCode).toBe(201);
    const { id } = z.object({ id: z.string() }).parse(res.json());

    const dup = await send(admin, 'POST', '/api/v1/departments', { name: name.toUpperCase() });
    expect(dup.statusCode).toBe(409);
    expect(dup.json()).toMatchObject({ code: 'name_taken' });

    const child = z
      .object({ id: z.string() })
      .parse(
        (
          await send(admin, 'POST', '/api/v1/departments', { name: `AP ${run}`, parentId: id })
        ).json(),
      );
    // Parent below its own child: cycle.
    const cycle = await send(admin, 'PUT', `/api/v1/departments/${id}`, {
      name,
      parentId: child.id,
    });
    expect(cycle.statusCode).toBe(400);

    const list = z.array(departmentSchema).parse((await get(reader, '/api/v1/departments')).json());
    expect(list.find((d) => d.id === child.id)).toMatchObject({ parentId: id, userCount: 0 });

    // In use while the child exists.
    expect((await send(admin, 'DELETE', `/api/v1/departments/${id}`)).statusCode).toBe(409);
    expect((await send(admin, 'DELETE', `/api/v1/departments/${child.id}`)).statusCode).toBe(204);
    expect(
      (await send(admin, 'PUT', `/api/v1/departments/${id}`, { name: `${name} 2`, code: '' }))
        .statusCode,
    ).toBe(204);
    expect((await send(admin, 'DELETE', `/api/v1/departments/${id}`)).statusCode).toBe(204);
    expect((await send(admin, 'DELETE', `/api/v1/departments/${id}`)).statusCode).toBe(404);

    const audit = auditLogPageSchema.parse(
      (
        await app.inject(
          as(admin, { method: 'GET', url: '/api/v1/audit-log', query: { entityId: id } }),
        )
      ).json(),
    );
    expect(audit.items.map((e) => e.action)).toEqual([
      'org.department.deleted',
      'org.department.updated',
      'org.department.created',
    ]);
    expect(audit.items[1]?.details).toEqual({
      name: { from: name, to: `${name} 2` },
      code: { from: 'FIN', to: null },
    });
  });

  it('a user in the department blocks deleting it', async () => {
    const { id } = z
      .object({ id: z.string() })
      .parse((await send(admin, 'POST', '/api/v1/departments', { name: `HR ${run}` })).json());
    await database.client.user.update({ where: { id: nobody.id }, data: { departmentId: id } });
    expect((await send(admin, 'DELETE', `/api/v1/departments/${id}`)).json()).toMatchObject({
      code: 'in_use',
    });
    await database.client.user.update({ where: { id: nobody.id }, data: { departmentId: null } });
  });

  it('needs org.manage to change, user.read to list', async () => {
    expect((await send(reader, 'POST', '/api/v1/departments', { name: 'x' })).statusCode).toBe(403);
    expect((await get(nobody, '/api/v1/departments')).statusCode).toBe(403);
    expect((await get(null, '/api/v1/departments')).statusCode).toBe(401);
  });
});

describe('locations', () => {
  it('validates the time zone and refuses deleting a location in use', async () => {
    const bad = await send(admin, 'POST', '/api/v1/locations', {
      name: `HQ ${run}`,
      timeZone: 'Mars/Base',
    });
    expect(bad.statusCode).toBe(400);
    const res = await send(admin, 'POST', '/api/v1/locations', {
      name: `HQ ${run}`,
      timeZone: 'Asia/Tokyo',
    });
    const { id } = z.object({ id: z.string() }).parse(res.json());
    const list = z.array(locationSchema).parse((await get(admin, '/api/v1/locations')).json());
    expect(list.find((l) => l.id === id)).toMatchObject({ timeZone: 'Asia/Tokyo', address: null });
    await database.client.user.update({ where: { id: nobody.id }, data: { locationId: id } });
    expect((await send(admin, 'DELETE', `/api/v1/locations/${id}`)).statusCode).toBe(409);
    await database.client.user.update({ where: { id: nobody.id }, data: { locationId: null } });
    expect((await send(admin, 'DELETE', `/api/v1/locations/${id}`)).statusCode).toBe(204);
  });
});

describe('teams', () => {
  it('create, set members with a lead, list, refuse delete while staffed', async () => {
    const { id } = z
      .object({ id: z.string() })
      .parse(
        (
          await send(admin, 'POST', '/api/v1/teams', {
            name: `Service desk ${run}`,
            email: 'Desk@Example.test',
          })
        ).json(),
      );

    const unknown = await send(admin, 'PUT', `/api/v1/teams/${id}/members`, {
      members: [{ userId: 'nope' }],
    });
    expect(unknown.json()).toMatchObject({ code: 'unknown_reference' });

    const set = await send(admin, 'PUT', `/api/v1/teams/${id}/members`, {
      members: [{ userId: reader.id, isLead: true }, { userId: nobody.id }],
    });
    expect(set.statusCode).toBe(200);
    const team = teamDetailSchema.parse(set.json());
    expect(team.email).toBe('desk@example.test');
    expect(team.members.map((m) => [m.userId, m.isLead]).sort()).toEqual(
      [
        [reader.id, true],
        [nobody.id, false],
      ].sort(),
    );

    const list = z.array(teamSchema).parse((await get(reader, '/api/v1/teams')).json());
    expect(list.find((t) => t.id === id)).toMatchObject({
      memberCount: 2,
      leads: [expect.any(String)],
    });

    expect((await send(admin, 'DELETE', `/api/v1/teams/${id}`)).statusCode).toBe(409);
    await send(admin, 'PUT', `/api/v1/teams/${id}/members`, { members: [] });
    expect((await send(admin, 'DELETE', `/api/v1/teams/${id}`)).statusCode).toBe(204);
    expect((await get(admin, `/api/v1/teams/${id}`)).statusCode).toBe(404);
  });
});
