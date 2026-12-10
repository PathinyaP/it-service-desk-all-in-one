// Service desk lists: statuses, categories, priority matrix. Runs on all three databases in CI.
import { createDatabase, newId, seedDefaults, type Database } from '@itdesk/db';
import {
  categorySchema,
  priorityMatrixSchema,
  ticketStatusSchema,
  type PriorityMatrix,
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
let agent: Actor;
let requester: Actor;
let originalMatrix: PriorityMatrix;

const send = (
  actor: Actor | null,
  method: 'POST' | 'PUT' | 'DELETE',
  url: string,
  payload?: object,
) => app.inject(as(actor, { method, url, ...(payload === undefined ? {} : { payload }) }));
const get = (actor: Actor | null, url: string) => app.inject(as(actor, { method: 'GET', url }));
const idOf = (res: { json: () => unknown }) => z.object({ id: z.string() }).parse(res.json()).id;

async function statuses() {
  return z.array(ticketStatusSchema).parse((await get(admin, '/api/v1/ticket-statuses')).json());
}

beforeAll(async () => {
  database = await createDatabase({ provider: inject('dbProvider'), url: inject('dbUrl') });
  await seedDefaults(database);
  app = await buildApp(testConfig(), {
    database: await createDatabase({ provider: inject('dbProvider'), url: inject('dbUrl') }),
    authRateLimits: { login: 10_000, reset: 10_000 },
  });
  const actors = new Actors(app, database);
  admin = await actors.create(['settings.servicedesk.write', 'ticket.create', 'ticket.read.own']);
  agent = await actors.create(['ticket.create', 'ticket.read.team', 'ticket.update.team']);
  requester = await actors.create(['ticket.create', 'ticket.read.own']);
  originalMatrix = priorityMatrixSchema.parse((await get(admin, '/api/v1/priority-matrix')).json());
});

afterAll(async () => {
  await send(admin, 'PUT', '/api/v1/priority-matrix', originalMatrix);
  await app.close();
  await database.disconnect();
});

describe('statuses', () => {
  it('create, rename, reorder, refuse breaking changes, delete', async () => {
    const res = await send(admin, 'POST', '/api/v1/ticket-statuses', {
      key: `waiting_${run}`,
      label: 'Waiting on parts',
      category: 'PENDING',
    });
    expect(res.statusCode).toBe(201);
    const id = idOf(res);
    expect(
      (
        await send(requester, 'POST', '/api/v1/ticket-statuses', {
          key: 'x_y',
          label: 'x',
          category: 'OPEN',
        })
      ).statusCode,
    ).toBe(403);

    const dup = await send(admin, 'POST', '/api/v1/ticket-statuses', {
      key: `waiting_${run}`,
      label: 'Again',
      category: 'PENDING',
    });
    expect(dup.json()).toMatchObject({ code: 'name_taken' });

    expect(
      (
        await send(admin, 'PUT', `/api/v1/ticket-statuses/${id}`, {
          label: 'Waiting for parts',
          category: 'PENDING',
        })
      ).statusCode,
    ).toBe(204);

    const list = await statuses();
    const reversed = list.map((s) => s.id).reverse();
    expect(
      (await send(admin, 'PUT', '/api/v1/ticket-statuses/order', { ids: reversed })).statusCode,
    ).toBe(204);
    expect((await statuses()).map((s) => s.id)).toEqual(reversed);
    // Partial lists are refused.
    expect(
      (await send(admin, 'PUT', '/api/v1/ticket-statuses/order', { ids: [id] })).statusCode,
    ).toBe(400);
    await send(admin, 'PUT', '/api/v1/ticket-statuses/order', { ids: list.map((s) => s.id) });

    // The only CLOSED status cannot go.
    const closed = list.filter((s) => s.category === 'CLOSED');
    expect(closed).toHaveLength(1);
    const lastClosed = await send(admin, 'PUT', `/api/v1/ticket-statuses/${closed[0]?.id ?? ''}`, {
      label: 'Closed',
      category: 'CLOSED',
      isActive: false,
    });
    expect(lastClosed.json()).toMatchObject({ code: 'status_required' });

    // The default cannot be unset directly; making another NEW status default moves it.
    const def = list.find((s) => s.isDefault);
    expect(def?.category).toBe('NEW');
    const triage = idOf(
      await send(admin, 'POST', '/api/v1/ticket-statuses', {
        key: `triage_${run}`,
        label: 'Triage',
        category: 'NEW',
        isDefault: true,
      }),
    );
    expect((await statuses()).filter((s) => s.isDefault).map((s) => s.id)).toEqual([triage]);
    const created = await send(requester, 'POST', '/api/v1/tickets', { title: 'Default status' });
    const ticketId = idOf(created);
    expect((await get(requester, `/api/v1/tickets/${ticketId}`)).json()).toMatchObject({
      status: { id: triage },
    });

    // The default cannot be switched off by editing it.
    const unset = await send(admin, 'PUT', `/api/v1/ticket-statuses/${triage}`, {
      label: 'Triage',
      category: 'NEW',
    });
    expect(unset.json()).toMatchObject({ code: 'status_required' });
    // Back to the seeded default; then, in use: no category change and no delete.
    if (def) {
      await send(admin, 'PUT', `/api/v1/ticket-statuses/${def.id}`, {
        label: def.label,
        category: 'NEW',
        isDefault: true,
      });
    }
    const recategorise = await send(admin, 'PUT', `/api/v1/ticket-statuses/${triage}`, {
      label: 'Triage',
      category: 'OPEN',
    });
    expect(recategorise.json()).toMatchObject({ code: 'in_use' });
    expect((await send(admin, 'DELETE', `/api/v1/ticket-statuses/${triage}`)).json()).toMatchObject(
      {
        code: 'in_use',
      },
    );
    expect((await send(admin, 'DELETE', `/api/v1/ticket-statuses/${id}`)).statusCode).toBe(204);
  });
});

describe('categories', () => {
  it('three levels, unique among siblings, no cycles, in-use protection', async () => {
    const top = idOf(
      await send(admin, 'POST', '/api/v1/categories', { name: `Hardware ${run}`, icon: 'monitor' }),
    );
    const mid = idOf(
      await send(admin, 'POST', '/api/v1/categories', { name: 'Laptop', parentId: top }),
    );
    const leaf = idOf(
      await send(admin, 'POST', '/api/v1/categories', { name: 'Battery', parentId: mid }),
    );

    const tooDeep = await send(admin, 'POST', '/api/v1/categories', {
      name: 'Cell',
      parentId: leaf,
    });
    expect(tooDeep.json()).toMatchObject({ code: 'category_too_deep' });
    const dup = await send(admin, 'POST', '/api/v1/categories', { name: 'LAPTOP', parentId: top });
    expect(dup.json()).toMatchObject({ code: 'name_taken' });
    const cycle = await send(admin, 'PUT', `/api/v1/categories/${top}`, {
      name: `Hardware ${run}`,
      parentId: leaf,
    });
    expect(cycle.statusCode).toBe(400);

    const list = z.array(categorySchema).parse((await get(requester, '/api/v1/categories')).json());
    const mine = list.filter((c) => [top, mid, leaf].includes(c.id));
    expect(mine.map((c) => c.depth)).toEqual([1, 2, 3]);

    // Tickets use the leaf: no delete.
    await send(requester, 'POST', '/api/v1/tickets', { title: 'Battery dead', categoryId: leaf });
    expect((await send(admin, 'DELETE', `/api/v1/categories/${leaf}`)).json()).toMatchObject({
      code: 'in_use',
    });
    expect((await send(admin, 'DELETE', `/api/v1/categories/${top}`)).json()).toMatchObject({
      code: 'in_use',
    });

    // Deactivated categories cannot be chosen for new tickets.
    await send(admin, 'PUT', `/api/v1/categories/${leaf}`, {
      name: 'Battery',
      parentId: mid,
      isActive: false,
    });
    const inactive = await send(requester, 'POST', '/api/v1/tickets', {
      title: 'x',
      categoryId: leaf,
    });
    expect(inactive.json()).toMatchObject({ code: 'unknown_reference' });
  });
});

describe('priority matrix', () => {
  it('admin edits the matrix; new tickets follow it', async () => {
    expect(originalMatrix.cells).toHaveLength(9);
    const res = await send(admin, 'PUT', '/api/v1/priority-matrix', {
      cells: [{ impact: 'LOW', urgency: 'LOW', priority: 'P2' }],
    });
    expect(res.statusCode).toBe(200);
    expect(priorityMatrixSchema.parse(res.json()).cells).toContainEqual({
      impact: 'LOW',
      urgency: 'LOW',
      priority: 'P2',
    });
    const t = idOf(await send(requester, 'POST', '/api/v1/tickets', { title: 'Matrix' }));
    expect((await get(requester, `/api/v1/tickets/${t}`)).json()).toMatchObject({ priority: 'P2' });

    expect((await get(agent, '/api/v1/priority-matrix')).statusCode).toBe(200);
    expect((await send(agent, 'PUT', '/api/v1/priority-matrix', { cells: [] })).statusCode).toBe(
      403,
    );
  });
});
