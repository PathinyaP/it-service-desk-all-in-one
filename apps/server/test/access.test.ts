// IT audit: system register, roles, accounts, grants and revokes, history in the audit log.
import { createDatabase, newId, seedDefaults, type Database } from '@itdesk/db';
import {
  catalogSystemSchema,
  leaverCheckSchema,
  systemAccountDetailSchema,
  systemAccountSummarySchema,
  systemDetailSchema,
  systemSummarySchema,
  ticketAccessGrantSchema,
} from '@itdesk/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { z } from 'zod';
import { buildApp } from '../src/app.ts';
import { changes } from '../src/modules/access/service.ts';
import { Actors, as, type Actor } from './actors.ts';
import { testConfig } from './helpers.ts';

const run = newId().slice(-8);
let database: Database;
let app: FastifyInstance;
let admin: Actor;
let reader: Actor;
let user: Actor;
let actors: Actors;

const send = (actor: Actor, method: 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) =>
  app.inject(as(actor, { method, url, ...(payload ? { payload } : {}) }));
const get = (actor: Actor, url: string) => app.inject(as(actor, { method: 'GET', url }));
const created = (res: { statusCode: number; body: string; json: () => unknown }) => {
  expect(res.statusCode, res.body).toBe(201);
  return z.object({ id: z.string() }).parse(res.json()).id;
};
const system = async (id: string) => {
  const res = await get(reader, `/api/v1/systems/${id}`);
  expect(res.statusCode, res.body).toBe(200);
  return systemDetailSchema.parse(res.json());
};
const account = async (id: string) => {
  const res = await get(reader, `/api/v1/system-accounts/${id}`);
  expect(res.statusCode, res.body).toBe(200);
  return systemAccountDetailSchema.parse(res.json());
};
const newSystem = (code: string) =>
  send(admin, 'POST', '/api/v1/systems', { name: `ERP ${code}`, code, category: 'ERP' });

beforeAll(async () => {
  database = await createDatabase({ provider: inject('dbProvider'), url: inject('dbUrl') });
  await seedDefaults(database);
  app = await buildApp(testConfig(), {
    database: await createDatabase({ provider: inject('dbProvider'), url: inject('dbUrl') }),
    authRateLimits: { login: 10_000, reset: 10_000 },
  });
  actors = new Actors(app, database);
  admin = await actors.create([
    'audit.system.read',
    'audit.system.write',
    'audit.access.read',
    'audit.access.write',
    'ticket.create',
    'ticket.read.own',
    'settings.servicedesk.write',
    'ticket.read.all',
    'ticket.update.all',
  ]);
  reader = await actors.create(['audit.system.read', 'audit.access.read']);
  user = await actors.create([]);
});

afterAll(async () => {
  await app.close();
  await database.disconnect();
});

describe('changes', () => {
  it('lists changed fields only, null and undefined alike', () => {
    expect(changes({ a: 1, b: null, c: 'x' }, { a: 2, b: undefined, c: 'x' })).toEqual({
      a: [1, 2],
    });
  });
});

describe('systems and roles', () => {
  it('creates, lists, changes and keeps codes unique', async () => {
    const code = `SAP${run}`;
    const id = created(await newSystem(code));
    expect((await newSystem(code)).json()).toMatchObject({ code: 'name_taken' });
    const list = await get(reader, `/api/v1/systems?search=${code}`);
    expect(
      z
        .array(systemSummarySchema)
        .parse(list.json())
        .map((s) => s.id),
    ).toEqual([id]);

    const update = await send(admin, 'PUT', `/api/v1/systems/${id}`, {
      name: 'SAP S/4',
      code,
      category: 'ERP',
      criticality: 'HIGH',
      businessOwnerId: admin.id,
    });
    expect(update.statusCode, update.body).toBe(204);
    const detail = await system(id);
    expect(detail).toMatchObject({ name: 'SAP S/4', criticality: 'HIGH' });
    expect(detail.businessOwner?.id).toBe(admin.id);
    expect(detail.history.map((h) => h.action)).toEqual([
      'access.system.updated',
      'access.system.created',
    ]);
    expect(detail.history[0]?.details).toMatchObject({
      changes: { name: [`ERP ${code}`, 'SAP S/4'], criticality: ['MEDIUM', 'HIGH'] },
    });
  });

  it('rejects unknown owners and needs write permission', async () => {
    const bad = await send(admin, 'POST', '/api/v1/systems', {
      name: 'X',
      code: `X${run}`,
      category: 'SAAS',
      technicalTeamId: newId(),
    });
    expect(bad.json()).toMatchObject({ code: 'unknown_reference' });
    expect(
      (await send(reader, 'POST', '/api/v1/systems', { name: 'X', code: 'X', category: 'SAAS' }))
        .statusCode,
    ).toBe(403);
    expect((await get(user, '/api/v1/systems')).statusCode).toBe(403);
  });

  it('manages roles with unique names per system', async () => {
    const id = created(await newSystem(`R${run}`));
    const role = created(
      await send(admin, 'POST', `/api/v1/systems/${id}/roles`, {
        name: 'FI Display',
        isPrivileged: false,
      }),
    );
    expect(
      (await send(admin, 'POST', `/api/v1/systems/${id}/roles`, { name: 'FI Display' })).json(),
    ).toMatchObject({ code: 'name_taken' });
    const put = await send(admin, 'PUT', `/api/v1/system-roles/${role}`, {
      name: 'FI Admin',
      isPrivileged: true,
      riskLevel: 'HIGH',
    });
    expect(put.statusCode, put.body).toBe(204);
    expect((await system(id)).roles).toMatchObject([
      { id: role, name: 'FI Admin', isPrivileged: true, riskLevel: 'HIGH', activeGrantCount: 0 },
    ]);
    expect((await send(admin, 'DELETE', `/api/v1/system-roles/${role}`)).statusCode).toBe(204);
    expect((await system(id)).roles).toEqual([]);
  });
});

describe('accounts and grants', () => {
  let systemId: string;
  let roleId: string;
  let otherRoleId: string;

  beforeAll(async () => {
    systemId = created(await newSystem(`G${run}`));
    roleId = created(
      await send(admin, 'POST', `/api/v1/systems/${systemId}/roles`, {
        name: 'Domain Admin',
        isPrivileged: true,
      }),
    );
    const other = created(await newSystem(`O${run}`));
    otherRoleId = created(
      await send(admin, 'POST', `/api/v1/systems/${other}/roles`, { name: 'User' }),
    );
  });

  it('needs a user for personal and an owner for other accounts', async () => {
    const personal = await send(admin, 'POST', '/api/v1/system-accounts', {
      systemId,
      accountName: 'nobody',
      type: 'PERSONAL',
    });
    expect(personal.statusCode).toBe(400);
    const shared = await send(admin, 'POST', '/api/v1/system-accounts', {
      systemId,
      accountName: 'shared-ops',
      type: 'SHARED',
      ownerUserId: admin.id,
    });
    created(shared);
    const again = await send(admin, 'POST', '/api/v1/system-accounts', {
      systemId,
      accountName: 'shared-ops',
      type: 'SHARED',
      ownerUserId: admin.id,
    });
    expect(again.json()).toMatchObject({ code: 'name_taken' });
  });

  it('grants with evidence, refuses duplicates and foreign roles, revokes once', async () => {
    const accountId = created(
      await send(admin, 'POST', '/api/v1/system-accounts', {
        systemId,
        accountName: `u${run}`,
        type: 'PERSONAL',
        userId: user.id,
        expiresAt: '2027-03-31',
      }),
    );
    const ticket = created(
      await send(admin, 'POST', '/api/v1/tickets', {
        title: `Access request ${run}`,
        descriptionHtml: '<p>Need admin</p>',
      }),
    );
    const grant = (body: object) =>
      send(admin, 'POST', '/api/v1/access-grants', { accountId, ...body });

    expect((await grant({ roleId: otherRoleId })).json()).toMatchObject({
      code: 'unknown_reference',
    });
    expect((await grant({ roleId, requestTicketId: newId() })).json()).toMatchObject({
      code: 'unknown_reference',
    });
    const grantId = created(
      await grant({ roleId, requestTicketId: ticket, validUntil: '2027-01-31', reason: 'Project' }),
    );
    expect((await grant({ roleId })).json()).toMatchObject({ code: 'grant_exists' });

    let detail = await account(accountId);
    expect(detail).toMatchObject({ activeGrantCount: 1, expiresAt: '2027-03-31' });
    expect(detail.user?.id).toBe(user.id);
    expect(detail.grants[0]).toMatchObject({
      id: grantId,
      roleName: 'Domain Admin',
      isPrivileged: true,
      validUntil: '2027-01-31',
      reason: 'Project',
      revokedAt: null,
    });
    expect(detail.grants[0]?.requestTicket?.id).toBe(ticket);
    expect(detail.grants[0]?.grantedBy?.id).toBe(admin.id);

    // Grants keep the role and account in use.
    expect((await send(admin, 'DELETE', `/api/v1/system-roles/${roleId}`)).json()).toMatchObject({
      code: 'in_use',
    });
    expect(
      (await send(admin, 'DELETE', `/api/v1/system-accounts/${accountId}`)).json(),
    ).toMatchObject({ code: 'in_use' });
    expect((await send(admin, 'DELETE', `/api/v1/systems/${systemId}`)).json()).toMatchObject({
      code: 'in_use',
    });

    const revoke = () =>
      send(admin, 'POST', `/api/v1/access-grants/${grantId}/revoke`, { reason: 'Left project' });
    expect((await revoke()).statusCode).toBe(204);
    expect((await revoke()).json()).toMatchObject({ code: 'grant_revoked' });
    detail = await account(accountId);
    expect(detail.activeGrantCount).toBe(0);
    expect(detail.grants[0]?.revokedBy?.id).toBe(admin.id);

    // A new grant of the same role is fine once the old one is revoked.
    created(await grant({ roleId }));

    const history = (await system(systemId)).history;
    expect(history.slice(0, 3).map((h) => h.action)).toEqual([
      'access.grant.created',
      'access.grant.revoked',
      'access.grant.created',
    ]);
    expect(history[1]?.details).toMatchObject({ grantId, reason: 'Left project' });
    expect(history[1]?.actor?.id).toBe(admin.id);
  });

  it('lists access given and removed under a ticket', async () => {
    const accountId = created(
      await send(admin, 'POST', '/api/v1/system-accounts', {
        systemId,
        accountName: `t${run}`,
        type: 'PERSONAL',
        userId: admin.id,
      }),
    );
    const ticket = async (title: string) =>
      created(await send(admin, 'POST', '/api/v1/tickets', { title, descriptionHtml: '<p>x</p>' }));
    const joiner = await ticket(`Onboarding ${run}`);
    const leaver = await ticket(`Offboarding ${run}`);
    const grantId = created(
      await send(admin, 'POST', '/api/v1/access-grants', {
        accountId,
        roleId,
        requestTicketId: joiner,
      }),
    );
    const revoke = await send(admin, 'POST', `/api/v1/access-grants/${grantId}/revoke`, {
      revokeTicketId: leaver,
    });
    expect(revoke.statusCode, revoke.body).toBe(204);

    const linked = async (ticketId: string) => {
      const res = await get(reader, `/api/v1/tickets/${ticketId}/access-grants`);
      expect(res.statusCode, res.body).toBe(200);
      return z.array(ticketAccessGrantSchema).parse(res.json());
    };
    for (const ticketId of [joiner, leaver]) {
      const rows = await linked(ticketId);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        id: grantId,
        systemId,
        accountName: `t${run}`,
        roleName: 'Domain Admin',
      });
      expect(rows[0]?.user?.id).toBe(admin.id);
      expect(rows[0]?.revokeTicket?.id).toBe(leaver);
    }
    expect((await get(user, `/api/v1/tickets/${joiner}/access-grants`)).statusCode).toBe(403);
  });

  it('offers systems and roles as a catalogue question', async () => {
    const choices = await get(admin, '/api/v1/catalog/systems');
    expect(choices.statusCode, choices.body).toBe(200);
    const systems = z.array(catalogSystemSchema).parse(choices.json());
    expect(systems.find((s) => s.id === systemId)?.roles.map((r) => r.id)).toContain(roleId);

    const itemId = created(
      await send(admin, 'POST', '/api/v1/catalog-items', {
        name: `Onboarding ${run}`,
        form: { fields: [{ key: 'access', type: 'systems', label: 'Systems', required: true }] },
      }),
    );
    const request = (answers: object) =>
      send(admin, 'POST', `/api/v1/catalog/items/${itemId}/requests`, { answers });
    expect((await request({ access: [roleId, newId()] })).json()).toMatchObject({
      code: 'unknown_reference',
    });
    const ticketId = created(await request({ access: [roleId, otherRoleId] }));
    const ticket = await get(admin, `/api/v1/tickets/${ticketId}`);
    const html = z.object({ descriptionHtml: z.string() }).parse(ticket.json()).descriptionHtml;
    expect(html).toContain(`ERP G${run}: Domain Admin`);
    expect(html).toContain(`ERP O${run}: User`);
  });

  it('lists accounts by user and keeps accounts on their system', async () => {
    const list = await get(reader, `/api/v1/system-accounts?userId=${user.id}`);
    const rows = z.array(systemAccountSummarySchema).parse(list.json());
    expect(rows.map((r) => r.accountName)).toEqual([`u${run}`]);
    const row = rows[0];
    if (!row) throw new Error('no account');
    const move = await send(admin, 'PUT', `/api/v1/system-accounts/${row.id}`, {
      systemId: created(await newSystem(`M${run}`)),
      accountName: row.accountName,
      type: 'PERSONAL',
      userId: user.id,
    });
    expect(move.json()).toMatchObject({ code: 'unknown_reference' });
    expect(
      (await send(reader, 'POST', `/api/v1/access-grants/${newId()}/revoke`, {})).statusCode,
    ).toBe(403);
  });
});

describe('leaver check', () => {
  it('lists what the leaver still has and blocks resolving until it is gone', async () => {
    const leaver = await actors.create([]);
    const systemId = created(await newSystem(`L${run}`));
    const roleId = created(
      await send(admin, 'POST', `/api/v1/systems/${systemId}/roles`, { name: 'Viewer' }),
    );
    const accountId = created(
      await send(admin, 'POST', '/api/v1/system-accounts', {
        systemId,
        accountName: `leaver${run}`,
        type: 'PERSONAL',
        userId: leaver.id,
      }),
    );
    const grantId = created(
      await send(admin, 'POST', '/api/v1/access-grants', { accountId, roleId }),
    );
    const db = database.client;
    const type = await db.assetType.findFirst({ select: { id: true } });
    if (!type) throw new Error('no asset type');
    const assetId = newId();
    await db.asset.create({
      data: {
        id: assetId,
        assetTag: `LV-${run}`,
        name: 'Laptop',
        typeId: type.id,
        status: 'IN_USE',
        assignedToId: leaver.id,
      },
    });

    const itemId = created(
      await send(admin, 'POST', '/api/v1/catalog-items', {
        name: `Offboarding ${run}`,
        form: {
          fields: [{ key: 'person', type: 'leaver', label: 'Who is leaving', required: true }],
        },
      }),
    );
    // The person leaving may already be deactivated.
    await db.user.update({ where: { id: leaver.id }, data: { isActive: false } });
    const ticketId = created(
      await send(admin, 'POST', `/api/v1/catalog/items/${itemId}/requests`, {
        answers: { person: leaver.id },
      }),
    );

    const check = async () => {
      const res = await get(reader, `/api/v1/tickets/${ticketId}/leaver-check`);
      expect(res.statusCode, res.body).toBe(200);
      return leaverCheckSchema.parse(res.json());
    };
    let result = await check();
    expect(result.leaver?.id).toBe(leaver.id);
    expect(result.mode).toBe('BLOCK');
    expect(result.grants.map((g) => g.id)).toEqual([grantId]);
    expect(result.assets).toEqual([{ id: assetId, assetTag: `LV-${run}`, name: 'Laptop' }]);

    const statuses = z
      .array(z.object({ id: z.string(), category: z.string() }))
      .parse((await get(admin, '/api/v1/ticket-statuses')).json());
    const resolved = statuses.find((s) => s.category === 'RESOLVED');
    const resolve = () =>
      send(admin, 'PUT', `/api/v1/tickets/${ticketId}/status`, {
        statusId: resolved?.id,
        resolutionCode: 'FIXED',
        resolutionNote: 'Done',
      });
    expect((await resolve()).json()).toMatchObject({ code: 'leaver_open_items' });

    const revoke = await send(admin, 'POST', `/api/v1/access-grants/${grantId}/revoke`, {
      revokeTicketId: ticketId,
    });
    expect(revoke.statusCode, revoke.body).toBe(204);
    expect((await resolve()).json()).toMatchObject({ code: 'leaver_open_items' });
    await db.asset.update({ where: { id: assetId }, data: { assignedToId: null } });
    result = await check();
    expect([result.grants.length, result.assets.length]).toEqual([0, 0]);
    expect((await resolve()).statusCode).toBe(204);

    // Other tickets have no leaver; readers without access permission get 403.
    const plain = created(
      await send(admin, 'POST', '/api/v1/tickets', { title: 'x', descriptionHtml: '<p>x</p>' }),
    );
    const other = await get(reader, `/api/v1/tickets/${plain}/leaver-check`);
    expect(leaverCheckSchema.parse(other.json()).leaver).toBeNull();
    expect((await get(user, `/api/v1/tickets/${plain}/leaver-check`)).statusCode).toBe(403);
  });

  it('only one person-leaving question per form', async () => {
    const res = await send(admin, 'POST', '/api/v1/catalog-items', {
      name: `Two leavers ${run}`,
      form: {
        fields: [
          { key: 'a', type: 'leaver', label: 'A' },
          { key: 'b', type: 'leaver', label: 'B' },
        ],
      },
    });
    expect(res.statusCode).toBe(400);
  });
});
