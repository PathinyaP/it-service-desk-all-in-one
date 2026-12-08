import { BaseRepository, notDeleted, parseJsonText, toJsonText } from '@itdesk/db';
import {
  formSchemaSchema,
  type SystemAccountStatus,
  type SystemAccountType,
  type SystemCategory,
  type SystemCriticality,
  type SystemRoleRisk,
  type SystemStatus,
} from '@itdesk/shared';
import { z } from 'zod';
import type { ImportAccount, ImportUser } from './import.ts';

/** What a system stores (docs/11-it-audit.md §2). */
export interface SystemData {
  name: string;
  code: string;
  category: SystemCategory;
  businessOwnerId: string | null;
  technicalTeamId: string | null;
  criticality: SystemCriticality;
  dataClassification: string | null;
  hosting: string | null;
  authentication: string | null;
  reviewFrequencyMonths: number;
  privilegedReviewFrequencyMonths: number;
  status: SystemStatus;
  notes: string | null;
}

export interface SystemRow extends SystemData {
  id: string;
  businessOwnerName: string | null;
  technicalTeamName: string | null;
  roleCount: number;
  accountCount: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface RoleData {
  name: string;
  description: string | null;
  isPrivileged: boolean;
  riskLevel: SystemRoleRisk;
}

export interface RoleRow extends RoleData {
  id: string;
  systemId: string;
  activeGrantCount: number;
}

export interface AccountData {
  systemId: string;
  accountName: string;
  type: SystemAccountType;
  userId: string | null;
  ownerUserId: string | null;
  status: SystemAccountStatus;
  lastLoginAt: Date | null;
  expiresAt: Date | null;
}

export interface AccountRow extends AccountData {
  id: string;
  systemName: string;
  userName: string | null;
  ownerName: string | null;
  activeGrantCount: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface GrantData {
  accountId: string;
  roleId: string;
  grantedAt: Date;
  grantedById: string | null;
  requestTicketId: string | null;
  validUntil: Date | null;
  reason: string | null;
}

export interface GrantRow extends GrantData {
  id: string;
  roleName: string;
  isPrivileged: boolean;
  revokedAt: Date | null;
  revokedById: string | null;
  revokeTicketId: string | null;
}

export interface TicketGrantRow extends GrantRow {
  accountName: string;
  userId: string | null;
  systemId: string;
  systemName: string;
}

export interface SystemFilter {
  search?: string | undefined;
  category?: SystemCategory | undefined;
  criticality?: SystemCriticality | undefined;
  status?: SystemStatus | undefined;
}

export interface AccountFilter {
  search?: string | undefined;
  systemId?: string | undefined;
  userId?: string | undefined;
  type?: SystemAccountType | undefined;
  status?: SystemAccountStatus | undefined;
}

export interface ReportGrantFilter {
  systemId?: string | undefined;
  /** Accounts of these users only. */
  userIds?: readonly string[] | undefined;
  /** Accounts that have a user. */
  withUser?: boolean;
  privileged?: boolean;
  withoutApproval?: boolean;
  includeRevoked?: boolean;
  from?: string | undefined;
  to?: string | undefined;
}

const active = { revokedAt: null };

const systemSelect = {
  id: true,
  name: true,
  code: true,
  category: true,
  businessOwnerId: true,
  technicalTeamId: true,
  criticality: true,
  dataClassification: true,
  hosting: true,
  authentication: true,
  reviewFrequencyMonths: true,
  privilegedReviewFrequencyMonths: true,
  status: true,
  notes: true,
  createdAt: true,
  updatedAt: true,
  _count: {
    select: { roles: { where: notDeleted }, accounts: { where: notDeleted } },
  },
} as const;

const accountSelect = {
  id: true,
  systemId: true,
  accountName: true,
  type: true,
  userId: true,
  ownerUserId: true,
  status: true,
  lastLoginAt: true,
  expiresAt: true,
  createdAt: true,
  updatedAt: true,
  system: { select: { name: true } },
  _count: { select: { grants: { where: active } } },
} as const;

/** System register, system roles, accounts and access grants. */
export class AccessRepository extends BaseRepository {
  // --- systems ---

  async listSystems(filter: SystemFilter, limit = 500): Promise<SystemRow[]> {
    const rows = await this.db.system.findMany({
      where: {
        ...notDeleted,
        ...(filter.category ? { category: filter.category } : {}),
        ...(filter.criticality ? { criticality: filter.criticality } : {}),
        ...(filter.status ? { status: filter.status } : {}),
        ...(filter.search ? this.search(['name', 'code'], filter.search) : {}),
      },
      orderBy: { name: 'asc' },
      take: limit,
      select: systemSelect,
    });
    return this.systemsWithNames(rows);
  }

  async findSystem(id: string): Promise<SystemRow | null> {
    const row = await this.db.system.findFirst({
      where: { id, ...notDeleted },
      select: systemSelect,
    });
    return row ? ((await this.systemsWithNames([row]))[0] ?? null) : null;
  }

  /** Code in use, deleted systems excluded (their codes carry a suffix). */
  async codeTaken(code: string, self?: string): Promise<boolean> {
    const found = await this.db.system.findFirst({ where: { code }, select: { id: true } });
    return found !== null && found.id !== self;
  }

  async createSystem(data: SystemData): Promise<string> {
    const id = this.newId();
    await this.db.system.create({ data: { id, ...data } });
    return id;
  }

  async updateSystem(id: string, data: SystemData): Promise<void> {
    await this.db.system.update({ where: { id }, data });
  }

  /** Soft delete; the code gets a suffix so it can be used again (it is unique). */
  async deleteSystem(id: string, code: string, at: Date): Promise<void> {
    await this.db.system.update({
      where: { id },
      data: { deletedAt: at, code: `${code}~deleted~${id}` },
    });
  }

  // --- roles ---

  async roles(systemId: string): Promise<RoleRow[]> {
    const rows = await this.db.systemRole.findMany({
      where: { systemId, ...notDeleted },
      orderBy: { name: 'asc' },
      select: {
        id: true,
        systemId: true,
        name: true,
        description: true,
        isPrivileged: true,
        riskLevel: true,
        _count: { select: { grants: { where: active } } },
      },
    });
    return rows.map(({ _count, ...r }) => ({
      ...r,
      riskLevel: r.riskLevel as SystemRoleRisk,
      activeGrantCount: _count.grants,
    }));
  }

  async findRole(id: string): Promise<RoleRow | null> {
    const row = await this.db.systemRole.findFirst({
      where: { id, ...notDeleted },
      select: { systemId: true },
    });
    return row ? ((await this.roles(row.systemId)).find((r) => r.id === id) ?? null) : null;
  }

  async roleNameTaken(systemId: string, name: string, self?: string): Promise<boolean> {
    const found = await this.db.systemRole.findFirst({
      where: { systemId, name, ...notDeleted },
      select: { id: true },
    });
    return found !== null && found.id !== self;
  }

  async createRole(systemId: string, data: RoleData): Promise<string> {
    const id = this.newId();
    await this.db.systemRole.create({ data: { id, systemId, ...data } });
    return id;
  }

  async updateRole(id: string, data: RoleData): Promise<void> {
    await this.db.systemRole.update({ where: { id }, data });
  }

  /** Soft delete: revoked grants keep pointing at the role. */
  async deleteRole(id: string, at: Date): Promise<void> {
    await this.db.systemRole.update({ where: { id }, data: { deletedAt: at } });
  }

  // --- accounts ---

  async listAccounts(filter: AccountFilter, limit = 500): Promise<AccountRow[]> {
    const rows = await this.db.systemAccount.findMany({
      where: {
        ...notDeleted,
        system: notDeleted,
        ...(filter.systemId ? { systemId: filter.systemId } : {}),
        ...(filter.userId
          ? { OR: [{ userId: filter.userId }, { ownerUserId: filter.userId }] }
          : {}),
        ...(filter.type ? { type: filter.type } : {}),
        ...(filter.status ? { status: filter.status } : {}),
        ...(filter.search ? this.search(['accountName'], filter.search) : {}),
      },
      orderBy: [{ accountName: 'asc' }],
      take: limit,
      select: accountSelect,
    });
    return this.accountsWithNames(rows);
  }

  async findAccount(id: string): Promise<AccountRow | null> {
    const row = await this.db.systemAccount.findFirst({
      where: { id, ...notDeleted, system: notDeleted },
      select: accountSelect,
    });
    return row ? ((await this.accountsWithNames([row]))[0] ?? null) : null;
  }

  async accountNameTaken(systemId: string, accountName: string, self?: string): Promise<boolean> {
    const found = await this.db.systemAccount.findFirst({
      where: { systemId, accountName, ...notDeleted },
      select: { id: true },
    });
    return found !== null && found.id !== self;
  }

  async createAccount(data: AccountData): Promise<string> {
    const id = this.newId();
    await this.db.systemAccount.create({ data: { id, ...data } });
    return id;
  }

  async updateAccount(id: string, data: AccountData): Promise<void> {
    await this.db.systemAccount.update({ where: { id }, data });
  }

  async deleteAccount(id: string, at: Date): Promise<void> {
    await this.db.systemAccount.update({ where: { id }, data: { deletedAt: at } });
  }

  // --- grants (never deleted: revoke sets revokedAt) ---

  async grantsOf(accountId: string): Promise<GrantRow[]> {
    const rows = await this.db.accessGrant.findMany({
      where: { accountId },
      orderBy: [{ grantedAt: 'desc' }, { id: 'desc' }],
      take: 1000,
      include: { role: { select: { name: true, isPrivileged: true } } },
    });
    const list = rows.map(({ role, ...r }) => ({
      ...r,
      roleName: role.name,
      isPrivileged: role.isPrivileged,
    }));
    return [...list.filter((g) => !g.revokedAt), ...list.filter((g) => g.revokedAt)];
  }

  async findGrant(id: string): Promise<GrantRow | null> {
    const row = await this.db.accessGrant.findFirst({
      where: { id },
      include: { role: { select: { name: true, isPrivileged: true } } },
    });
    if (!row) return null;
    const { role, ...rest } = row;
    return { ...rest, roleName: role.name, isPrivileged: role.isPrivileged };
  }

  /** Grants given or revoked under a ticket, newest first, with their account and system. */
  grantsOfTicket(ticketId: string): Promise<TicketGrantRow[]> {
    return this.grantsWithAccount({ ticketId });
  }

  /** Active grants on the user's accounts (leaver check). */
  activeGrantsOfUser(userId: string): Promise<TicketGrantRow[]> {
    return this.grantsWithAccount({ userId });
  }

  /** Live assets still assigned to the user (leaver check). */
  assetsOfUser(userId: string): Promise<{ id: string; assetTag: string; name: string }[]> {
    return this.db.asset.findMany({
      where: { assignedToId: userId, ...notDeleted },
      orderBy: { assetTag: 'asc' },
      take: 200,
      select: { id: true, assetTag: true, name: true },
    });
  }

  /** The person-leaving answer of a ticket raised from a catalogue form, or null. */
  async ticketLeaverId(ticketId: string): Promise<string | null> {
    const ticket = await this.db.ticket.findFirst({
      where: { id: ticketId, ...notDeleted },
      select: { formAnswers: true, catalogItemId: true },
    });
    if (!ticket?.formAnswers || !ticket.catalogItemId) return null;
    const item = await this.db.catalogItem.findFirst({
      where: { id: ticket.catalogItemId },
      select: { formSchema: true },
    });
    if (!item?.formSchema) return null;
    const field = parseJsonText(item.formSchema, formSchemaSchema).fields.find(
      (f) => f.type === 'leaver',
    );
    const answers = parseJsonText(ticket.formAnswers, z.record(z.string(), z.unknown()));
    const answer = field ? answers[field.key] : undefined;
    return typeof answer === 'string' ? answer : null;
  }

  private async grantsWithAccount(
    by: { ticketId: string } | { userId: string },
  ): Promise<TicketGrantRow[]> {
    const rows = await this.db.accessGrant.findMany({
      where:
        'ticketId' in by
          ? { OR: [{ requestTicketId: by.ticketId }, { revokeTicketId: by.ticketId }] }
          : { ...active, account: { userId: by.userId, ...notDeleted } },
      orderBy: [{ grantedAt: 'desc' }, { id: 'desc' }],
      take: 200,
      include: {
        role: { select: { name: true, isPrivileged: true } },
        account: {
          select: {
            accountName: true,
            userId: true,
            systemId: true,
            system: { select: { name: true } },
          },
        },
      },
    });
    return rows.map(({ role, account, ...r }) => ({
      ...r,
      roleName: role.name,
      isPrivileged: role.isPrivileged,
      accountName: account.accountName,
      userId: account.userId,
      systemId: account.systemId,
      systemName: account.system.name,
    }));
  }

  async activeGrantExists(accountId: string, roleId: string): Promise<boolean> {
    return (await this.db.accessGrant.count({ where: { accountId, roleId, ...active } })) > 0;
  }

  async createGrant(data: GrantData): Promise<string> {
    const id = this.newId();
    await this.db.accessGrant.create({ data: { id, ...data } });
    return id;
  }

  /** Only an active grant is revoked; false when it already was (a parallel revoke). */
  async revokeGrant(
    id: string,
    revokedAt: Date,
    revokedById: string | null,
    revokeTicketId: string | null,
  ): Promise<boolean> {
    const { count } = await this.db.accessGrant.updateMany({
      where: { id, ...active },
      data: { revokedAt, revokedById, revokeTicketId },
    });
    return count === 1;
  }

  // --- import (docs/11 §3.3) ---

  /** Live accounts of a system with their active role ids, and the system's live roles. */
  async importState(systemId: string): Promise<{
    accounts: ImportAccount[];
    roles: { id: string; name: string }[];
  }> {
    const [accounts, roles] = await Promise.all([
      this.db.systemAccount.findMany({
        where: { systemId, ...notDeleted },
        select: {
          id: true,
          accountName: true,
          userId: true,
          status: true,
          lastLoginAt: true,
          grants: { where: active, select: { roleId: true } },
        },
      }),
      this.db.systemRole.findMany({
        where: { systemId, ...notDeleted },
        select: { id: true, name: true },
      }),
    ]);
    return {
      accounts: accounts.map(({ grants, ...a }) => ({
        ...a,
        status: a.status as SystemAccountStatus,
        activeRoleIds: new Set(grants.map((g) => g.roleId)),
      })),
      roles,
    };
  }

  /** Users on record (active or not) by id, lower-case email or employee ID. */
  async importUsers(
    ids: readonly string[],
    emails: readonly string[],
    employeeIds: readonly string[],
  ): Promise<(ImportUser & { emailNormalized: string; employeeId: string | null })[]> {
    if (ids.length + emails.length + employeeIds.length === 0) return [];
    return this.db.user.findMany({
      where: {
        ...notDeleted,
        OR: [
          { id: { in: [...ids] } },
          { emailNormalized: { in: [...emails] } },
          { employeeId: { in: [...employeeIds] } },
        ],
      },
      select: {
        id: true,
        displayName: true,
        isActive: true,
        emailNormalized: true,
        employeeId: true,
      },
    });
  }

  /** Apply an import in one transaction; returns the new `AccessImport` id and account ids. */
  async applyImport(input: {
    systemId: string;
    source: string;
    fileName: string | null;
    actorId: string | null;
    at: Date;
    reason: string;
    creates: readonly { key: string; data: AccountData; roleIds: readonly string[] }[];
    updates: readonly {
      id: string;
      status?: SystemAccountStatus;
      lastLoginAt?: Date;
      roleIds: readonly string[];
    }[];
    stats: unknown;
    findings: unknown;
  }): Promise<{ importId: string; created: Map<string, string> }> {
    return this.transaction(async (tx) => {
      const created = new Map<string, string>();
      const grant = (accountId: string, roleId: string) =>
        tx.accessGrant.create({
          data: {
            id: this.newId(),
            accountId,
            roleId,
            grantedAt: input.at,
            grantedById: input.actorId,
            reason: input.reason,
          },
        });
      for (const row of input.creates) {
        const id = this.newId();
        await tx.systemAccount.create({ data: { id, ...row.data } });
        created.set(row.key, id);
        for (const roleId of row.roleIds) await grant(id, roleId);
      }
      for (const row of input.updates) {
        const data = {
          ...(row.status ? { status: row.status } : {}),
          ...(row.lastLoginAt ? { lastLoginAt: row.lastLoginAt } : {}),
        };
        if (Object.keys(data).length > 0) {
          await tx.systemAccount.update({ where: { id: row.id }, data });
        }
        for (const roleId of row.roleIds) await grant(row.id, roleId);
      }
      const importId = this.newId();
      await tx.accessImport.create({
        data: {
          id: importId,
          systemId: input.systemId,
          source: input.source,
          fileName: input.fileName,
          importedById: input.actorId,
          importedAt: input.at,
          stats: toJsonText(input.stats),
          diff: toJsonText(input.findings),
          status: 'APPLIED',
        },
      });
      return { importId, created };
    });
  }

  // --- lookups ---

  async activeUserExists(id: string): Promise<boolean> {
    return (await this.db.user.count({ where: { id, isActive: true, ...notDeleted } })) > 0;
  }

  async teamExists(id: string): Promise<boolean> {
    return (await this.db.team.count({ where: { id, ...notDeleted } })) > 0;
  }

  /** Ticket numbers by id (live tickets only). */
  async ticketNumbers(ids: readonly (string | null)[]): Promise<Map<string, string>> {
    const wanted = [...new Set(ids.flatMap((id) => (id ? [id] : [])))];
    if (wanted.length === 0) return new Map();
    const rows = await this.db.ticket.findMany({
      where: { id: { in: wanted }, ...notDeleted },
      select: { id: true, number: true },
    });
    return new Map(rows.map((r) => [r.id, r.number]));
  }

  /** Display names by user id. */
  async userNames(ids: readonly (string | null)[]): Promise<Map<string, string>> {
    const wanted = [...new Set(ids.flatMap((id) => (id ? [id] : [])))];
    if (wanted.length === 0) return new Map();
    const users = await this.db.user.findMany({
      where: { id: { in: wanted } },
      select: { id: true, displayName: true },
    });
    return new Map(users.map((u) => [u.id, u.displayName]));
  }

  // --- reports (docs/11 §4) ---

  /** Grants with account, system and role; `take` rows at most, ordered by system and account. */
  reportGrants(filter: ReportGrantFilter, take: number) {
    const day = 86_400_000;
    return this.db.accessGrant.findMany({
      where: {
        ...(filter.includeRevoked ? {} : active),
        ...(filter.withoutApproval ? { requestTicketId: null } : {}),
        ...(filter.from || filter.to
          ? {
              grantedAt: {
                ...(filter.from ? { gte: new Date(`${filter.from}T00:00:00.000Z`) } : {}),
                ...(filter.to
                  ? { lt: new Date(new Date(`${filter.to}T00:00:00.000Z`).getTime() + day) }
                  : {}),
              },
            }
          : {}),
        ...(filter.privileged ? { role: { isPrivileged: true } } : {}),
        account: {
          // History keeps grants of accounts deleted after their access was removed.
          ...(filter.includeRevoked ? {} : notDeleted),
          system: notDeleted,
          ...(filter.systemId ? { systemId: filter.systemId } : {}),
          ...(filter.userIds
            ? { userId: { in: [...filter.userIds] } }
            : filter.withUser
              ? { userId: { not: null } }
              : {}),
        },
      },
      orderBy: [
        { account: { system: { name: 'asc' } } },
        { account: { accountName: 'asc' } },
        { grantedAt: 'asc' },
        { id: 'asc' },
      ],
      take,
      include: {
        role: { select: { name: true, isPrivileged: true } },
        account: {
          select: {
            id: true,
            accountName: true,
            type: true,
            status: true,
            userId: true,
            systemId: true,
            system: { select: { code: true, name: true } },
          },
        },
      },
    });
  }

  /** Non-personal accounts with their active roles. */
  reportAccounts(
    filter: { systemId?: string | undefined; type?: string | undefined },
    take: number,
  ) {
    return this.db.systemAccount.findMany({
      where: {
        ...notDeleted,
        system: notDeleted,
        type: filter.type ?? { not: 'PERSONAL' },
        ...(filter.systemId ? { systemId: filter.systemId } : {}),
      },
      orderBy: [{ system: { name: 'asc' } }, { accountName: 'asc' }],
      take,
      select: {
        id: true,
        accountName: true,
        type: true,
        status: true,
        ownerUserId: true,
        expiresAt: true,
        lastLoginAt: true,
        system: { select: { code: true, name: true } },
        grants: {
          where: active,
          orderBy: { grantedAt: 'asc' },
          select: { role: { select: { name: true, isPrivileged: true } } },
        },
      },
    });
  }

  /** Users for report columns, any status (leavers are inactive). */
  async reportUsers(ids: readonly string[]) {
    if (ids.length === 0) return [];
    return this.db.user.findMany({
      where: { id: { in: [...new Set(ids)] } },
      select: {
        id: true,
        displayName: true,
        email: true,
        isActive: true,
        department: { select: { name: true } },
      },
    });
  }

  async departmentUserIds(departmentId: string): Promise<string[]> {
    const users = await this.db.user.findMany({ where: { departmentId }, select: { id: true } });
    return users.map((u) => u.id);
  }

  /** Offboarding tickets (form with a `leaver` question) raised in the range, oldest first. */
  async leaverTickets(
    range: { from?: Date | undefined; before?: Date | undefined },
    take: number,
  ): Promise<{ id: string; number: string; createdAt: Date; leaverId: string | null }[]> {
    const items = await this.db.catalogItem.findMany({
      where: { formSchema: { contains: '"leaver"' } },
      select: { id: true, formSchema: true },
    });
    const keys = new Map<string, string>();
    for (const item of items) {
      if (!item.formSchema) continue;
      const field = parseJsonText(item.formSchema, formSchemaSchema).fields.find(
        (f) => f.type === 'leaver',
      );
      if (field) keys.set(item.id, field.key);
    }
    if (keys.size === 0) return [];
    const tickets = await this.db.ticket.findMany({
      where: {
        ...notDeleted,
        catalogItemId: { in: [...keys.keys()] },
        ...(range.from || range.before
          ? {
              createdAt: {
                ...(range.from ? { gte: range.from } : {}),
                ...(range.before ? { lt: range.before } : {}),
              },
            }
          : {}),
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take,
      select: { id: true, number: true, createdAt: true, catalogItemId: true, formAnswers: true },
    });
    return tickets.map(({ catalogItemId, formAnswers, ...t }) => {
      const key = catalogItemId ? keys.get(catalogItemId) : undefined;
      const answer =
        key && formAnswers
          ? parseJsonText(formAnswers, z.record(z.string(), z.unknown()))[key]
          : undefined;
      return { ...t, leaverId: typeof answer === 'string' ? answer : null };
    });
  }

  // --- helpers ---

  private async systemsWithNames(
    rows: readonly (Omit<
      SystemRow,
      | 'businessOwnerName'
      | 'technicalTeamName'
      | 'roleCount'
      | 'accountCount'
      | 'category'
      | 'criticality'
      | 'status'
    > & {
      category: string;
      criticality: string;
      status: string;
      _count: { roles: number; accounts: number };
    })[],
  ): Promise<SystemRow[]> {
    const teamIds = [
      ...new Set(rows.flatMap((r) => (r.technicalTeamId ? [r.technicalTeamId] : []))),
    ];
    const [names, teams] = await Promise.all([
      this.userNames(rows.map((r) => r.businessOwnerId)),
      teamIds.length > 0
        ? this.db.team.findMany({
            where: { id: { in: teamIds } },
            select: { id: true, name: true },
          })
        : Promise.resolve([]),
    ]);
    const teamNames = new Map(teams.map((t) => [t.id, t.name]));
    return rows.map(({ _count, ...r }) => ({
      ...r,
      category: r.category as SystemCategory,
      criticality: r.criticality as SystemCriticality,
      status: r.status as SystemStatus,
      businessOwnerName: r.businessOwnerId ? (names.get(r.businessOwnerId) ?? null) : null,
      technicalTeamName: r.technicalTeamId ? (teamNames.get(r.technicalTeamId) ?? null) : null,
      roleCount: _count.roles,
      accountCount: _count.accounts,
    }));
  }

  private async accountsWithNames(
    rows: readonly (Omit<
      AccountRow,
      'systemName' | 'userName' | 'ownerName' | 'activeGrantCount' | 'type' | 'status'
    > & {
      type: string;
      status: string;
      system: { name: string };
      _count: { grants: number };
    })[],
  ): Promise<AccountRow[]> {
    const names = await this.userNames(rows.flatMap((r) => [r.userId, r.ownerUserId]));
    return rows.map(({ system, _count, ...r }) => ({
      ...r,
      type: r.type as SystemAccountType,
      status: r.status as SystemAccountStatus,
      systemName: system.name,
      userName: r.userId ? (names.get(r.userId) ?? null) : null,
      ownerName: r.ownerUserId ? (names.get(r.ownerUserId) ?? null) : null,
      activeGrantCount: _count.grants,
    }));
  }
}
