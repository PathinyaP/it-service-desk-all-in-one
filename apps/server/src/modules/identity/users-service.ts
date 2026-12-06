import { CsvError, parseCsvRecords, USER_IMPORT_MAX_ROWS } from '@itdesk/shared';
import type {
  UserDetail,
  UserImportResult,
  UserPage,
  userCreateSchema,
  userListQuerySchema,
  userUpdateSchema,
} from '@itdesk/shared';
import type { z } from 'zod';
import {
  AppError,
  ConflictError,
  NotFoundError,
  UnknownReferenceError,
} from '../../core/errors.ts';
import type { SettingsService } from '../../core/settings/service.ts';
import type { AuditActor, AuditService } from '../audit/service.ts';
import type { OrgService } from '../org/service.ts';
import { changes } from '../org/service.ts';
import type { Principal } from '../rbac/principal.ts';
import { ADMIN_ROLE_KEY, assertCanGrant, type RoleService } from '../rbac/roles-service.ts';
import { checkPassword, hashPassword } from './password.ts';
import type { IdentityRepository } from './repo.ts';
import { WeakPasswordError } from './service.ts';
import { planImport, unknownColumns, type ImportContext } from './users-import.ts';
import { EmailTakenError, type UserAdminRepository, type UserData } from './users-repo.ts';

export interface UserAdminServiceOptions {
  repo: UserAdminRepository;
  identity: IdentityRepository;
  roles: RoleService;
  org: OrgService;
  settings: SettingsService;
  audit: AuditService;
  /** Languages users may choose (`I18nService.available()`). */
  locales: () => readonly string[];
  now?: () => Date;
}

const emailTaken = () => new ConflictError('email_taken', 'Another user has this email address');

/** Users admin (FR-ADM-2): create, change, deactivate, unlock, set password, CSV import. */
export class UserAdminService {
  private readonly repo: UserAdminRepository;
  private readonly identity: IdentityRepository;
  private readonly roles: RoleService;
  private readonly org: OrgService;
  private readonly settings: SettingsService;
  private readonly audit: AuditService;
  private readonly locales: () => readonly string[];
  private readonly now: () => Date;

  constructor(options: UserAdminServiceOptions) {
    this.repo = options.repo;
    this.identity = options.identity;
    this.roles = options.roles;
    this.org = options.org;
    this.settings = options.settings;
    this.audit = options.audit;
    this.locales = options.locales;
    this.now = options.now ?? (() => new Date());
  }

  async list(query: z.infer<typeof userListQuerySchema>): Promise<UserPage> {
    const { items, total } = await this.repo.list({
      search: query.search,
      active: query.active === undefined ? undefined : query.active === 'true',
      departmentId: query.departmentId,
      locationId: query.locationId,
      roleId: query.roleId,
      teamId: query.teamId,
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    });
    return { items, total, page: query.page, pageSize: query.pageSize };
  }

  async get(id: string): Promise<UserDetail> {
    const user = await this.repo.detail(id);
    if (!user) throw new NotFoundError();
    return { ...user, mfaEnrolled: (await this.identity.findConfirmedMfa(id)) !== null };
  }

  async create(
    input: z.infer<typeof userCreateSchema>,
    principal: Principal,
    actor: AuditActor,
  ): Promise<UserDetail> {
    const { password, roleIds, ...fields } = input;
    const data: UserData = {
      ...fields,
      locale: fields.locale ?? (await this.settings.get('general.defaultLocale')),
      timeZone: fields.timeZone ?? (await this.settings.get('general.timeZone')),
      isActive: true,
    };
    await this.checkReferences(data, null);
    await this.checkRoleChange([], roleIds, principal);
    let passwordHash: string | null = null;
    if (password !== undefined) {
      await this.assertStrong(password, data);
      passwordHash = await hashPassword(password);
    }
    let id: string;
    try {
      id = await this.repo.create({ ...data, roleIds: [...new Set(roleIds)], passwordHash });
    } catch (error) {
      if (error instanceof EmailTakenError) throw emailTaken();
      throw error;
    }
    await this.record(actor, 'user.created', id, {
      email: data.email,
      displayName: data.displayName,
      roleIds,
      passwordSet: password !== undefined,
    });
    return this.get(id);
  }

  async update(
    id: string,
    input: z.infer<typeof userUpdateSchema>,
    principal: Principal,
    actor: AuditActor,
  ): Promise<UserDetail> {
    const before = await this.repo.editable(id);
    if (!before) throw new NotFoundError();
    const { roleIds: wantedRoles, ...fields } = input;
    const next = { ...before, ...stripUndefined(fields) };
    await this.checkReferences(next, id);
    if (fields.managerId && (await this.reportsTo(fields.managerId, id))) {
      throw new AppError(400, 'validation_error', 'A user cannot report to their own report', {
        issues: [{ path: 'managerId', message: 'Creates a cycle' }],
      });
    }
    let roleIds: string[] | undefined;
    if (wantedRoles) {
      roleIds = [...new Set(wantedRoles)].sort();
      if (sameList(roleIds, before.roleIds)) roleIds = undefined;
      else await this.checkRoleChange(before.roleIds, roleIds, principal, id);
    }
    const diff = changes(before, stripUndefined(fields));
    try {
      await this.repo.update(id, stripUndefined(fields), roleIds);
    } catch (error) {
      if (error instanceof EmailTakenError) throw emailTaken();
      throw error;
    }
    if (Object.keys(diff).length > 0) await this.record(actor, 'user.updated', id, diff);
    if (roleIds) {
      const after = roleIds;
      await this.record(actor, 'user.roles_changed', id, {
        added: after.filter((r) => !before.roleIds.includes(r)),
        removed: before.roleIds.filter((r) => !after.includes(r)),
      });
    }
    return this.get(id);
  }

  async setActive(id: string, active: boolean, actor: AuditActor): Promise<UserDetail> {
    const before = await this.repo.editable(id);
    if (!before) throw new NotFoundError();
    if (before.isActive === active) return this.get(id);
    if (!active) {
      if (id === actor.id) {
        throw new ConflictError('cannot_deactivate_self', 'You cannot deactivate yourself');
      }
      await this.assertNotLastAdmin(id, before.roleIds);
    }
    await this.repo.update(id, { isActive: active }, undefined);
    // Deactivated users are signed out everywhere at once.
    if (!active) await this.identity.revokeUserSessions(id, this.now());
    await this.record(actor, active ? 'user.activated' : 'user.deactivated', id, {});
    return this.get(id);
  }

  async unlock(id: string, actor: AuditActor): Promise<UserDetail> {
    if (!(await this.repo.editable(id))) throw new NotFoundError();
    await this.repo.unlock(id);
    await this.record(actor, 'user.unlocked', id, {});
    return this.get(id);
  }

  /** Admin sets a password (no email channel until M10). Other sessions of the user end. */
  async setPassword(id: string, password: string, actor: AuditActor): Promise<void> {
    const user = await this.repo.editable(id);
    if (!user) throw new NotFoundError();
    await this.assertStrong(password, user);
    await this.identity.setPasswordHash(id, await hashPassword(password));
    await this.identity.invalidateResetTokens(id, this.now());
    if (id !== actor.id) await this.identity.revokeUserSessions(id, this.now());
    await this.record(actor, 'user.password_set', id, {});
  }

  /** CSV import (dry run by default). All-or-nothing: any row with an issue stops the import. */
  async importCsv(
    csv: string,
    dryRun: boolean,
    principal: Principal,
    actor: AuditActor,
  ): Promise<UserImportResult> {
    let parsed: ReturnType<typeof parseCsvRecords>;
    try {
      parsed = parseCsvRecords(csv);
    } catch (error) {
      if (error instanceof CsvError) {
        throw new AppError(400, 'csv_invalid', error.message, { line: error.line });
      }
      throw error;
    }
    const unknown = unknownColumns(parsed.header);
    if (!parsed.header.includes('email') || unknown.length > 0) {
      throw new AppError(400, 'csv_invalid', 'The header row is not valid', {
        unknownColumns: unknown,
        required: ['email'],
      });
    }
    if (parsed.records.length > USER_IMPORT_MAX_ROWS) {
      throw new AppError(400, 'csv_invalid', `At most ${String(USER_IMPORT_MAX_ROWS)} rows`, {
        maxRows: USER_IMPORT_MAX_ROWS,
      });
    }

    const ctx = await this.importContext(parsed.records, principal);
    const rows = planImport(parsed.header, parsed.records, ctx);
    await this.markLastAdminRows(rows, ctx);
    const totals = { create: 0, update: 0, unchanged: 0, error: 0 };
    for (const row of rows) totals[row.action] += 1;
    const applied = !dryRun && totals.error === 0 && totals.create + totals.update > 0;
    if (applied) await this.applyImport(rows, ctx);
    if (!dryRun) await this.record(actor, 'user.import', null, { applied, ...totals });
    return {
      dryRun,
      applied,
      totals,
      rows: rows.map(({ line, email, action, issues }) => ({ line, email, action, issues })),
    };
  }

  // --- helpers ---

  private async importContext(
    records: readonly { values: Record<string, string> }[],
    principal: Principal,
  ): Promise<ImportContext> {
    const emails = new Set<string>();
    for (const { values } of records) {
      for (const value of [values.email, values.manager]) {
        if (value) emails.add(value.trim().toLowerCase());
      }
    }
    const [users, departments, locations, roles] = await Promise.all([
      this.repo.byEmails([...emails]),
      this.org.listDepartments(),
      this.org.listLocations(),
      this.roles.list(),
    ]);
    const byCodeAndName = (rows: readonly { id: string; name: string; code: string | null }[]) => {
      const map = new Map<string, string>();
      for (const row of rows) map.set(row.name.toLowerCase(), row.id);
      // A code wins over another row's name.
      for (const row of rows) if (row.code) map.set(row.code.toLowerCase(), row.id);
      return map;
    };
    const held = principal.permissions as ReadonlySet<string>;
    return {
      users,
      departments: byCodeAndName(departments),
      locations: byCodeAndName(locations),
      roles: new Map(roles.map((r) => [r.key, { id: r.id, permissions: r.permissions }])),
      grantableRoleIds: new Set(
        roles.filter((r) => r.permissions.every((p) => held.has(p))).map((r) => r.id),
      ),
      locales: this.locales(),
      defaultLocale: await this.settings.get('general.defaultLocale'),
      defaultTimeZone: await this.settings.get('general.timeZone'),
    };
  }

  /** Rows that would leave no active admin get an issue (`role_not_allowed` on `roles`/`active`). */
  private async markLastAdminRows(
    rows: Awaited<ReturnType<typeof planImport>>,
    ctx: ImportContext,
  ): Promise<void> {
    const adminRoleId = ctx.roles.get(ADMIN_ROLE_KEY)?.id;
    if (!adminRoleId) return;
    const touched = new Set(
      rows.map((r) => r.existingId).filter((id): id is string => id !== null),
    );
    // Active admins the file does not touch at all.
    let remaining = 0;
    const admins = await this.repo.list({ roleId: adminRoleId, active: true, skip: 0, take: 1000 });
    for (const admin of admins.items) if (!touched.has(admin.id)) remaining += 1;
    const losing: typeof rows = [];
    for (const row of rows) {
      if (row.action === 'error') continue;
      const before = row.existingId
        ? [...ctx.users.values()].find((u) => u.id === row.existingId)
        : undefined;
      const roleIds = row.roleIds ?? before?.roleIds ?? [];
      const active = row.data.isActive ?? before?.isActive ?? true;
      if (roleIds.includes(adminRoleId) && active) remaining += 1;
      else if (before?.isActive && before.roleIds.includes(adminRoleId)) losing.push(row);
    }
    if (remaining > 0) return;
    for (const row of losing) {
      row.action = 'error';
      row.issues.push({ code: 'role_not_allowed', column: row.roleIds ? 'roles' : 'active' });
    }
  }

  private async applyImport(
    rows: Awaited<ReturnType<typeof planImport>>,
    ctx: ImportContext,
  ): Promise<void> {
    await this.repo.inTransaction(async (tx) => {
      const ids = new Map<string, string>();
      for (const [email, user] of ctx.users) ids.set(email, user.id);
      for (const row of rows) {
        if (row.action === 'create') {
          const id = await this.repo.create(
            { ...(row.data as UserData), roleIds: row.roleIds ?? [], passwordHash: null },
            tx,
          );
          ids.set(row.email, id);
        } else if (row.action === 'update' && row.existingId) {
          await this.repo.update(row.existingId, row.data, row.roleIds, tx);
          // Deactivated by the file: signed out (checked again on every request anyway).
          if (row.data.isActive === false) {
            await this.repo.revokeSessions(row.existingId, this.now(), tx);
          }
        }
      }
      // Managers last: a manager may be created by the same file.
      for (const row of rows) {
        if (row.managerEmail === undefined || row.action === 'unchanged') continue;
        const id = ids.get(row.email);
        if (!id) continue;
        const managerId = row.managerEmail === null ? null : (ids.get(row.managerEmail) ?? null);
        await this.repo.update(id, { managerId }, undefined, tx);
      }
    });
  }

  private async checkReferences(
    data: Pick<UserData, 'departmentId' | 'locationId' | 'managerId' | 'locale'>,
    selfId: string | null,
  ): Promise<void> {
    if (data.departmentId) {
      const all = await this.org.listDepartments();
      if (!all.some((d) => d.id === data.departmentId))
        throw new UnknownReferenceError('departmentId');
    }
    if (data.locationId) {
      const all = await this.org.listLocations();
      if (!all.some((l) => l.id === data.locationId)) throw new UnknownReferenceError('locationId');
    }
    if (data.managerId) {
      if (data.managerId === selfId || !(await this.repo.existingIds([data.managerId])).size) {
        throw new UnknownReferenceError('managerId');
      }
    }
    if (!this.locales().includes(data.locale)) {
      throw new AppError(400, 'locale_unavailable', 'This language is not available');
    }
  }

  /** True when `managerId` is `userId` or reports (directly or not) to `userId`. */
  private async reportsTo(managerId: string, userId: string): Promise<boolean> {
    let current: string | null = managerId;
    for (let depth = 0; current && depth < 50; depth++) {
      if (current === userId) return true;
      current = (await this.repo.editable(current))?.managerId ?? null;
    }
    return false;
  }

  /** Roles must exist, the caller must hold all their permissions, and an admin must remain. */
  private async checkRoleChange(
    before: readonly string[],
    after: readonly string[],
    principal: Principal,
    userId?: string,
  ): Promise<void> {
    const changed = [
      ...after.filter((id) => !before.includes(id)),
      ...before.filter((id) => !after.includes(id)),
    ];
    if (changed.length === 0) return;
    const all = await this.roles.list();
    const byId = new Map(all.map((r) => [r.id, r]));
    for (const id of after) if (!byId.has(id)) throw new UnknownReferenceError('roleIds');
    for (const id of changed) {
      const role = byId.get(id);
      if (role) assertCanGrant(principal, role.permissions);
    }
    const admin = all.find((r) => r.key === ADMIN_ROLE_KEY);
    if (userId && admin && before.includes(admin.id) && !after.includes(admin.id)) {
      await this.assertNotLastAdmin(userId, before);
    }
  }

  private async assertNotLastAdmin(userId: string, roleIds: readonly string[]): Promise<void> {
    const admin = (await this.roles.list()).find((r) => r.key === ADMIN_ROLE_KEY);
    if (!admin || !roleIds.includes(admin.id)) return;
    if ((await this.repo.countActiveWithRole(ADMIN_ROLE_KEY, userId)) === 0) {
      throw new ConflictError('last_admin', 'This is the last active administrator');
    }
  }

  private async assertStrong(
    password: string,
    user: { email: string; displayName: string },
  ): Promise<void> {
    const minLength = await this.settings.get('security.password.minLength');
    const issues = checkPassword(password, minLength, user);
    if (issues.length > 0) throw new WeakPasswordError(issues);
  }

  private record(
    actor: AuditActor,
    action: string,
    entityId: string | null,
    details: Record<string, unknown>,
  ): Promise<void> {
    return this.audit.record({
      action,
      actorId: actor.id,
      actorIp: actor.ip,
      entity: 'User',
      entityId,
      details,
    });
  }
}

function stripUndefined<T extends object>(value: T): { [K in keyof T]: Exclude<T[K], undefined> } {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as {
    [K in keyof T]: Exclude<T[K], undefined>;
  };
}

function sameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}
