// IT audit: system register, roles, accounts, grants and revokes, history in the audit log.
import { createDatabase, newId, seedDefaults, type Database } from '@itdesk/db';
import {
  accessAccountReportSchema,
  accessGrantReportSchema,
  accessImportResultSchema,
  accessLeaverReportSchema,
  accessMatrixSchema,
  catalogSystemSchema,
  leaverCheckSchema,
  systemAccountDetailSchema,
  systemAccountSummarySchema,
  systemDetailSchema,
  systemSummarySchema,
  ticketAccessGrantSchema,
} from '@itdesk/shared';
import ExcelJS from 'exceljs';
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
    'audit.reports.read',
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

describe('access import', () => {
  let systemId: string;
  let keptId: string;
  let alice: Actor;
  let gone: Actor;
  const employeeNo = `EMP${run}`;
  const importFile = (body: object) =>
    send(admin, 'POST', '/api/v1/access-imports', { systemId, ...body });
  const result = (res: { statusCode: number; body: string; json: () => unknown }) => {
    expect(res.statusCode, res.body).toBe(200);
    return accessImportResultSchema.parse(res.json());
  };
  const csv = () =>
    [
      'Login,E-mail,Employee No,Roles,Status,Last logon',
      'kept,,,Viewer;Editor,enabled,2020-01-01',
      `alice1,${alice.email.toUpperCase()},,Viewer,active,`,
      `bob1,,${employeeNo},,disabled,never`,
      `gone1,${gone.email},,,active,`,
      'stranger,nobody@example.test,,,active,',
      'held,,,,active,',
    ].join('\n');

  beforeAll(async () => {
    systemId = created(await newSystem(`I${run}`));
    const role = async (name: string) =>
      created(await send(admin, 'POST', `/api/v1/systems/${systemId}/roles`, { name }));
    const viewer = await role('Viewer');
    const editor = await role('Editor');
    alice = await actors.create([]);
    const bob = await actors.create([]);
    gone = await actors.create([]);
    await database.client.user.update({ where: { id: bob.id }, data: { employeeId: employeeNo } });
    await database.client.user.update({ where: { id: gone.id }, data: { isActive: false } });
    const newAccount = async (accountName: string, userId: string, roleId: string) => {
      const id = created(
        await send(admin, 'POST', '/api/v1/system-accounts', {
          systemId,
          accountName,
          userId,
          lastLoginAt: '2020-01-01T00:00:00.000Z',
        }),
      );
      created(await send(admin, 'POST', '/api/v1/access-grants', { accountId: id, roleId }));
      return id;
    };
    keptId = await newAccount('kept', admin.id, viewer);
    await newAccount('held', reader.id, editor);
    await newAccount('absent', user.id, viewer);
  });

  it('plans without writing, then applies creates, updates and grants', async () => {
    const plan = result(await importFile({ content: csv(), fileName: 'users.csv' }));
    expect(plan).toMatchObject({ dryRun: true, applied: false, importId: null });
    expect(plan.mapping).toEqual({
      accountName: 'Login',
      email: 'E-mail',
      employeeId: 'Employee No',
      roles: 'Roles',
      status: 'Status',
      lastLogin: 'Last logon',
    });
    expect(plan.totals).toEqual({ create: 3, update: 1, unchanged: 1, skip: 1, error: 0 });
    expect(plan.rows.map((r) => [r.accountName, r.action, r.addRoles])).toEqual([
      ['kept', 'update', ['Editor']],
      ['alice1', 'create', ['Viewer']],
      ['bob1', 'create', []],
      ['gone1', 'create', []],
      ['stranger', 'skip', []],
      ['held', 'unchanged', []],
    ]);
    expect(plan.rows[1]?.user?.id).toBe(alice.id);
    expect(plan.findings.map((f) => [f.kind, f.accountName, f.detail])).toEqual([
      ['dormant', 'kept', '2020-01-01'],
      ['orphan', 'gone1', expect.any(String)],
      ['not_in_register', 'stranger', null],
      ['role_not_in_file', 'held', 'Editor'],
      ['dormant', 'held', '2020-01-01'],
      ['not_in_file', 'absent', null],
    ]);
    expect((await account(keptId)).activeGrantCount).toBe(1);

    const done = result(await importFile({ content: csv(), fileName: 'users.csv', dryRun: false }));
    expect(done.applied).toBe(true);
    expect(done.importId).toEqual(expect.any(String));
    expect((await account(keptId)).activeGrantCount).toBe(2);
    const list = await get(reader, `/api/v1/system-accounts?systemId=${systemId}`);
    const accounts = z.array(systemAccountSummarySchema).parse(list.json());
    expect(accounts.find((a) => a.accountName === 'bob1')).toMatchObject({ status: 'DISABLED' });
    expect(accounts.map((a) => a.accountName).sort()).toEqual([
      'absent',
      'alice1',
      'bob1',
      'gone1',
      'held',
      'kept',
    ]);
    const history = (await system(systemId)).history.map((h) => h.action);
    expect(history[0]).toBe('access.import');
    expect(history).toContain('access.account.created');

    const again = result(await importFile({ content: csv() }));
    expect(again.totals).toEqual({ create: 0, update: 0, unchanged: 5, skip: 1, error: 0 });
  });

  it('applies nothing when a row has an issue', async () => {
    const content = 'Account,Roles,Status\nkept,Nope,active\nnew1,,maybe\n,,';
    const res = result(await importFile({ content, dryRun: false }));
    expect(res).toMatchObject({ applied: false, importId: null });
    expect(res.rows.map((r) => r.issues.map((i) => i.code))).toEqual([
      ['role_unknown'],
      ['status_invalid'],
      ['account_missing'],
    ]);
    expect(res.totals.error).toBe(3);
  });

  it('checks the mapping, the file and the permission', async () => {
    const content = 'Name,Mail\nkept,x@example.test';
    expect((await importFile({ content })).json()).toMatchObject({ code: 'csv_invalid' });
    const mapped = result(await importFile({ content, mapping: { accountName: 'Name' } }));
    expect(mapped.rows[0]).toMatchObject({ accountName: 'kept', action: 'unchanged' });
    const missing = await importFile({ content, mapping: { accountName: 'Name', email: 'Email' } });
    expect(missing.json()).toMatchObject({
      code: 'csv_invalid',
      missingHeaders: ['Email'],
    });
    const broken = await importFile({ format: 'XLSX', content: 'bm90IGEgd29ya2Jvb2s=' });
    expect(broken.statusCode).toBe(400);
    const denied = await app.inject(
      as(reader, { method: 'POST', url: '/api/v1/access-imports', payload: { systemId, content } }),
    );
    expect(denied.statusCode).toBe(403);
  });

  it('reads the first sheet of an XLSX file', async () => {
    const book = new ExcelJS.Workbook();
    const sheet = book.addWorksheet('Users');
    sheet.addRow([]);
    sheet.addRow(['Account', 'Roles', 'Last login']);
    sheet.addRow(['kept', 'Viewer; Editor', new Date('2026-11-30T10:00:00.000Z')]);
    const content = Buffer.from(await book.xlsx.writeBuffer()).toString('base64');
    const res = result(await importFile({ format: 'XLSX', content }));
    expect(res.header).toEqual(['Account', 'Roles', 'Last login']);
    expect(res.rows).toEqual([
      expect.objectContaining({ line: 3, accountName: 'kept', action: 'update', addRoles: [] }),
    ]);
  });
});

describe('access reports', () => {
  let systemId: string;
  let staff: Actor;
  let leaver: Actor;
  let owner: Actor;
  let ticketId: string;
  let departmentId: string;
  const report = async <T>(url: string, schema: z.ZodType<T>) => {
    const res = await get(admin, url);
    expect(res.statusCode, res.body).toBe(200);
    return schema.parse(res.json());
  };

  beforeAll(async () => {
    systemId = created(await newSystem(`RP${run}`));
    const role = async (name: string, isPrivileged = false) =>
      created(
        await send(admin, 'POST', `/api/v1/systems/${systemId}/roles`, { name, isPrivileged }),
      );
    const adminRole = await role('Admin', true);
    const userRole = await role('User');
    staff = await actors.create([]);
    leaver = await actors.create([]);
    owner = await actors.create([]);
    departmentId = newId();
    await database.client.department.create({
      data: { id: departmentId, name: `Finance ${run}` },
    });
    await database.client.user.update({ where: { id: staff.id }, data: { departmentId } });
    await database.client.user.update({ where: { id: owner.id }, data: { isActive: false } });
    const account = async (body: object) =>
      created(await send(admin, 'POST', '/api/v1/system-accounts', { systemId, ...body }));
    const grant = (accountId: string, roleId: string, body: object = {}) =>
      send(admin, 'POST', '/api/v1/access-grants', { accountId, roleId, ...body });
    const staffAccount = await account({ accountName: 'staff', userId: staff.id });
    ticketId = created(
      await send(admin, 'POST', '/api/v1/tickets', {
        title: `Access ${run}`,
        descriptionHtml: '<p>x</p>',
      }),
    );
    created(
      await grant(staffAccount, adminRole, {
        requestTicketId: ticketId,
        grantedAt: '2026-01-15T08:00:00.000Z',
      }),
    );
    created(await grant(staffAccount, userRole));
    const leaverAccount = await account({ accountName: 'leaver', userId: leaver.id });
    const leaverGrant = created(await grant(leaverAccount, userRole));
    const service = await account({
      accountName: 'svc-backup',
      type: 'SERVICE',
      ownerUserId: owner.id,
      expiresAt: '2027-06-30',
    });
    created(await grant(service, adminRole));

    const itemId = created(
      await send(admin, 'POST', '/api/v1/catalog-items', {
        name: `Offboarding report ${run}`,
        form: { fields: [{ key: 'who', type: 'leaver', label: 'Who', required: true }] },
      }),
    );
    const offboarding = created(
      await send(admin, 'POST', `/api/v1/catalog/items/${itemId}/requests`, {
        answers: { who: leaver.id },
      }),
    );
    const revoke = await send(admin, 'POST', `/api/v1/access-grants/${leaverGrant}/revoke`, {
      revokeTicketId: offboarding,
    });
    expect(revoke.statusCode, revoke.body).toBe(204);
  });

  it('lists grants with filters and as CSV', async () => {
    const all = await report(
      `/api/v1/access-reports/grants?systemId=${systemId}`,
      accessGrantReportSchema,
    );
    expect(all.rows.map((r) => [r.accountName, r.roleName])).toEqual([
      ['staff', 'Admin'],
      ['staff', 'User'],
      ['svc-backup', 'Admin'],
    ]);
    expect(all.rows[0]).toMatchObject({
      department: `Finance ${run}`,
      isPrivileged: true,
      requestTicket: { id: ticketId },
    });
    const q = (extra: string) =>
      report(
        `/api/v1/access-reports/grants?systemId=${systemId}&${extra}`,
        accessGrantReportSchema,
      );
    expect((await q('privileged=true')).rows).toHaveLength(2);
    expect((await q('withoutApproval=true')).rows.map((r) => r.accountName)).toEqual([
      'staff',
      'svc-backup',
    ]);
    expect((await q('to=2026-01-15')).rows.map((r) => r.roleName)).toEqual(['Admin']);
    expect((await q(`departmentId=${departmentId}`)).rows).toHaveLength(2);
    const profile = await q(`userId=${leaver.id}&includeRevoked=true`);
    expect(profile.rows).toEqual([
      expect.objectContaining({ accountName: 'leaver', revokedAt: expect.any(String) as unknown }),
    ]);

    const csv = await get(admin, `/api/v1/access-reports/grants?systemId=${systemId}&format=csv`);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.body.split(/\r?\n/)[0]).toContain('System code');
    expect(csv.body).toContain('svc-backup');
    expect((await get(reader, '/api/v1/access-reports/grants')).statusCode).toBe(403);
  });

  it('builds the users by systems matrix', async () => {
    const matrix = await report(
      `/api/v1/access-reports/matrix?systemId=${systemId}`,
      accessMatrixSchema,
    );
    expect(matrix.systems.map((s) => s.code)).toEqual([`RP${run}`]);
    expect(matrix.rows.map((r) => [r.user.id, r.cells[systemId]])).toEqual([
      [staff.id, ['Admin', 'User']],
    ]);
    const privileged = await report(
      `/api/v1/access-reports/matrix?systemId=${systemId}&privileged=true`,
      accessMatrixSchema,
    );
    expect(privileged.rows[0]?.cells[systemId]).toEqual(['Admin']);
    const csv = await get(admin, `/api/v1/access-reports/matrix?systemId=${systemId}&format=csv`);
    expect(csv.body.split(/\r?\n/)[1]).toContain('Admin; User');
  });

  it('lists non-personal accounts with owners', async () => {
    const accounts = await report(
      `/api/v1/access-reports/accounts?systemId=${systemId}`,
      accessAccountReportSchema,
    );
    expect(accounts.rows).toEqual([
      expect.objectContaining({
        accountName: 'svc-backup',
        type: 'SERVICE',
        owner: { id: owner.id, displayName: expect.any(String) as unknown },
        ownerActive: false,
        expiresAt: '2027-06-30',
        roles: ['Admin'],
        isPrivileged: true,
      }),
    ]);
  });

  it('shows when leavers lost their access', async () => {
    const leavers = await report('/api/v1/access-reports/leavers', accessLeaverReportSchema);
    const mine = leavers.tickets.find((t) => t.leaver?.id === leaver.id);
    expect(mine?.grants).toEqual([
      expect.objectContaining({
        accountName: 'leaver',
        roleName: 'User',
        revokedAt: expect.any(String) as unknown,
        days: 0,
      }),
    ]);
    expect(mine?.grants[0]?.revokeTicket?.id).toBe(mine?.ticket.id);
    const none = await report(
      '/api/v1/access-reports/leavers?to=2020-01-01',
      accessLeaverReportSchema,
    );
    expect(none.tickets).toEqual([]);
  });
});
