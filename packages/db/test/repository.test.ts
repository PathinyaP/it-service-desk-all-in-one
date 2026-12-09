// Integration tests for the data layer. Run on SQLite locally and on SQLite, SQL Server and
// PostgreSQL in CI (`pnpm test:db`). Rows use unique keys so reruns on a shared server do not clash.
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import {
  BaseRepository,
  CounterRepository,
  createDatabase,
  isUniqueViolation,
  newId,
  notDeleted,
  pingDatabase,
  withTransaction,
  type Database,
} from '../src/index.ts';
import { seedDefaults, seedHolidays } from '../src/seed.ts';
import { DEFAULT_ROLES, PERMISSION_KEYS } from '@itdesk/shared';

let database: Database;
const run = newId().slice(-12); // unique per test run

class TeamRepository extends BaseRepository {
  create(name: string) {
    return this.db.team.create({ data: { id: this.newId(), name } });
  }
  findByName(term: string) {
    return this.db.team.findMany({
      where: { ...notDeleted, ...this.search(['name'], term) },
      orderBy: { id: 'asc' },
    });
  }
  softDelete(id: string) {
    return this.db.team.update({ where: { id }, data: { deletedAt: new Date() } });
  }
}

beforeAll(async () => {
  database = await createDatabase({ provider: inject('dbProvider'), url: inject('dbUrl') });
});

afterAll(async () => {
  await database.disconnect();
});

describe(`database (${inject('dbProvider')})`, () => {
  it('answers the readiness ping', async () => {
    await expect(pingDatabase(database)).resolves.toBeUndefined();
  });

  it('re-seeding keeps admin edits and adds permissions new in a release', async () => {
    await seedDefaults(database);
    const db = database.client;
    const role = (key: string) => db.role.findUniqueOrThrow({ where: { key } });
    const holds = async (roleKey: string, permissionKey: string) =>
      (await db.rolePermission.count({
        where: { roleId: (await role(roleKey)).id, permissionKey },
      })) === 1;

    // Admin edit: agents may no longer write KB drafts.
    await db.rolePermission.delete({
      where: {
        roleId_permissionKey: { roleId: (await role('agent')).id, permissionKey: 'kb.write' },
      },
    });
    // Simulate a release that introduces kb.publish: remove it everywhere first.
    await db.rolePermission.deleteMany({ where: { permissionKey: 'kb.publish' } });
    await db.permission.delete({ where: { key: 'kb.publish' } });

    const result = await seedDefaults(database);
    expect(result.permissions).toBe(1);
    expect(await holds('agent', 'kb.write')).toBe(false); // edit kept
    expect(await holds('team_lead', 'kb.publish')).toBe(true); // new permission reached its roles
    expect(await holds('admin', 'kb.publish')).toBe(true);
    expect(await holds('agent', 'kb.publish')).toBe(false);

    // Restore for other tests on a shared database.
    await db.rolePermission.create({
      data: { roleId: (await role('agent')).id, permissionKey: 'kb.write' },
    });
  });
  it('seeds defaults once and is idempotent', async () => {
    await seedDefaults(database);
    const second = await seedDefaults(database);
    expect(second).toEqual({
      statuses: 0,
      priorityMatrix: 0,
      languages: 0,
      categories: 0,
      calendars: 0,
      holidays: 0,
      slaPolicies: 0,
      services: 0,
      catalogItems: 0,
      kbCategories: 0,
      kbArticles: 0,
      assetTypes: 0,
      notificationRules: 0,
      permissions: 0,
      roles: 0,
      rolePermissions: 0,
    });

    const db = database.client;
    expect(await db.status.count()).toBeGreaterThanOrEqual(8);
    const p1 = await db.priorityMatrix.findUnique({
      where: { impact_urgency: { impact: 'HIGH', urgency: 'HIGH' } },
    });
    expect(p1?.priority).toBe('P1');
    expect((await db.language.findUnique({ where: { code: 'en' } }))?.isDefault).toBe(true);

    // Thai holidays: a seeded year is left alone (admin deletions stay deleted); next year is added.
    const calendar = await db.businessCalendar.findFirstOrThrow({ where: { isDefault: true } });
    const holidays = (y: number) =>
      db.holiday.count({
        where: {
          calendarId: calendar.id,
          date: { gte: new Date(Date.UTC(y, 0, 1)), lt: new Date(Date.UTC(y + 1, 0, 1)) },
        },
      });
    await db.holiday.deleteMany({ where: { calendarId: calendar.id } });
    const counts = { ...second, holidays: 0 };
    await seedHolidays(database, counts, 2026);
    expect(counts.holidays).toBe(36);
    await db.holiday.delete({
      where: {
        calendarId_date: { calendarId: calendar.id, date: new Date('2026-01-01T00:00:00Z') },
      },
    });
    await seedHolidays(database, counts, 2026);
    expect(await holidays(2026)).toBe(17);
    expect(await holidays(2027)).toBe(18);

    // RBAC: every permission mirrored; system roles with their defaults; admin has everything.
    expect(await db.permission.count()).toBeGreaterThanOrEqual(PERMISSION_KEYS.length);
    for (const key of Object.keys(DEFAULT_ROLES)) {
      expect((await db.role.findUnique({ where: { key } }))?.isSystem).toBe(true);
    }
    const admin = await db.role.findUniqueOrThrow({ where: { key: 'admin' } });
    expect(await db.rolePermission.count({ where: { roleId: admin.id } })).toBe(
      PERMISSION_KEYS.length,
    );
  });
});

describe('CounterRepository', () => {
  it('counts up from 1 per key', async () => {
    const counters = new CounterRepository(database);
    const key = `test:seq:${run}`;
    expect(await counters.next(key)).toBe(1);
    expect(await counters.next(key)).toBe(2);
    expect(await counters.next(key)).toBe(3);
    expect(await counters.current(key)).toBe(3);
  });

  it('never hands out the same number to concurrent callers', async () => {
    const counters = new CounterRepository(database);
    const key = `test:concurrent:${run}`;
    const values = await Promise.all(Array.from({ length: 20 }, () => counters.next(key)));
    expect([...values].sort((a, b) => a - b)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
  });

  it('rolls the number back with the surrounding transaction', async () => {
    const counters = new CounterRepository(database);
    const key = `test:rollback:${run}`;
    await counters.next(key);
    await expect(
      withTransaction(database, async (tx) => {
        await counters.nextInTransaction(tx, key);
        throw new Error('abort');
      }),
    ).rejects.toThrow('abort');
    expect(await counters.current(key)).toBe(1);
  });
});

describe('BaseRepository helpers', () => {
  it('finds text case-insensitively, including Thai and Japanese', async () => {
    const teams = new TeamRepository(database);
    const tag = `x${run}`;
    await teams.create(`Network Support ${tag} ทีมเครือข่าย`);
    await teams.create(`Desktop ${tag} デスクトップ`);

    expect((await teams.findByName(`network support ${tag}`)).length).toBe(1);
    expect((await teams.findByName(`NETWORK SUPPORT ${tag.toUpperCase()}`)).length).toBe(1);
    expect((await teams.findByName(`${tag} ทีมเครือข่าย`)).length).toBe(1);
    expect((await teams.findByName(`${tag} デスクトップ`)).length).toBe(1);
  });

  it('treats % and _ in a search term as plain text (SQLite: superset, see escapeLikeWildcards)', async () => {
    const teams = new TeamRepository(database);
    await teams.create(`Budget 100% ${run}`);
    await teams.create(`Budget 1000 ${run}`);
    const names = (await teams.findByName(`100% ${run}`)).map((t) => t.name);
    expect(names).toContain(`Budget 100% ${run}`);
    if (database.provider !== 'sqlite') expect(names).toEqual([`Budget 100% ${run}`]);
  });

  it('hides soft-deleted rows', async () => {
    const teams = new TeamRepository(database);
    const team = await teams.create(`Soft ${run}`);
    await teams.softDelete(team.id);
    expect(await teams.findByName(`Soft ${run}`)).toEqual([]);
  });

  it('UUIDv7 ids sort in creation order', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 5; i += 1) {
      const row = await database.client.auditLog.create({
        data: { id: newId(), action: `test.order.${run}` },
      });
      ids.push(row.id);
    }
    const rows = await database.client.auditLog.findMany({
      where: { action: `test.order.${run}` },
      orderBy: { id: 'asc' },
    });
    expect(rows.map((r) => r.id)).toEqual(ids);
  });
});

describe('portable column behaviour', () => {
  it('round-trips long Thai/Japanese text and 450-char strings', async () => {
    const body = 'ภาษาไทย 日本語 '.repeat(800); // ~10k chars: needs NVARCHAR(MAX) on SQL Server
    const title = 'ก'.repeat(450);
    const article = await database.client.kbArticle.create({
      data: { id: newId(), slug: `long-${run}`, title, bodyHtml: body },
    });
    const read = await database.client.kbArticle.findUniqueOrThrow({ where: { id: article.id } });
    expect(read.bodyHtml).toBe(body);
    expect(read.title).toBe(title);
  });

  it('stores dates in UTC to the millisecond', async () => {
    const at = new Date('2026-04-13T01:02:03.456Z');
    const row = await database.client.auditLog.create({
      data: { id: newId(), action: `test.date.${run}`, at },
    });
    const read = await database.client.auditLog.findUniqueOrThrow({ where: { id: row.id } });
    expect(read.at.toISOString()).toBe(at.toISOString());
  });

  it('enforces foreign keys', async () => {
    const team = await database.client.team.create({ data: { id: newId(), name: `FK ${run}` } });
    await expect(
      database.client.teamMember.create({ data: { teamId: team.id, userId: newId() } }),
    ).rejects.toThrow();
  });

  it('reports unique violations through isUniqueViolation()', async () => {
    const nameNormalized = `tag-${run}`;
    await database.client.tag.create({
      data: { id: newId(), name: nameNormalized, nameNormalized },
    });
    const error: unknown = await database.client.tag
      .create({ data: { id: newId(), name: nameNormalized, nameNormalized } })
      .catch((e: unknown) => e);
    expect(isUniqueViolation(error)).toBe(true);
  });
});
