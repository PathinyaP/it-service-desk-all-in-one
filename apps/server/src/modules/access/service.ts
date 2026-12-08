import {
  ACCESS_IMPORT_MAX_ROWS,
  CsvError,
  parseCsvRecords,
  type AccessGrant,
  type accessGrantInputSchema,
  type AccessImportResult,
  type accessImportRequestSchema,
  type accessRevokeInputSchema,
  type LeaverCheck,
  type SystemAccountDetail,
  type systemAccountInputSchema,
  type systemAccountListQuerySchema,
  type SystemAccountSummary,
  type SystemDetail,
  type systemInputSchema,
  type systemListQuerySchema,
  type systemRoleInputSchema,
  type SystemSummary,
  type TicketAccessGrant,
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
import type {
  AccessRepository,
  AccountRow,
  GrantRow,
  RoleRow,
  SystemRow,
  TicketGrantRow,
} from './repo.ts';
import { defaultMapping, planAccessImport } from './import.ts';
import { readXlsxRecords, type SheetRecords } from './sheet.ts';

type SystemInput = z.infer<typeof systemInputSchema>;
type RoleInput = z.infer<typeof systemRoleInputSchema>;
type AccountInput = z.infer<typeof systemAccountInputSchema>;
type GrantInput = z.infer<typeof accessGrantInputSchema>;
type RevokeInput = z.infer<typeof accessRevokeInputSchema>;
type SystemQuery = z.infer<typeof systemListQuerySchema>;
type AccountQuery = z.infer<typeof systemAccountListQuerySchema>;
type ImportInput = z.infer<typeof accessImportRequestSchema>;

/** Audit rows of every access change carry this entity and the system id: the system history. */
const ENTITY = 'System';
const HISTORY_LIMIT = 100;

const day = (value: string | null): Date | null =>
  value === null ? null : new Date(`${value}T00:00:00.000Z`);
const dayText = (value: Date | null): string | null => value?.toISOString().slice(0, 10) ?? null;
const person = (id: string | null, names: Map<string, string>) =>
  id ? { id, displayName: names.get(id) ?? '' } : null;

/**
 * System register and access records (docs/11-it-audit.md §2). `audit.system.write` manages
 * systems and roles; `audit.access.write` records accounts, grants and revokes. Grants are never
 * deleted or edited: a revoke closes them. Every change is written to the audit log.
 */
export class AccessService {
  private readonly repo: AccessRepository;
  private readonly audit: AuditService;
  private readonly settings: SettingsService;
  private readonly now: () => Date;

  constructor(options: {
    repo: AccessRepository;
    audit: AuditService;
    settings: SettingsService;
    now?: () => Date;
  }) {
    this.repo = options.repo;
    this.audit = options.audit;
    this.settings = options.settings;
    this.now = options.now ?? (() => new Date());
  }

  // --- systems ---

  async listSystems(query: SystemQuery): Promise<SystemSummary[]> {
    return (await this.repo.listSystems(query)).map(systemSummary);
  }

  async getSystem(id: string): Promise<SystemDetail> {
    const row = await this.system(id);
    const [roles, history] = await Promise.all([
      this.repo.roles(id),
      this.audit.list({ entity: ENTITY, entityId: id, limit: HISTORY_LIMIT }),
    ]);
    const names = await this.repo.userNames(history.items.map((h) => h.actorId));
    return {
      ...systemSummary(row),
      dataClassification: row.dataClassification,
      hosting: row.hosting as SystemDetail['hosting'],
      authentication: row.authentication as SystemDetail['authentication'],
      reviewFrequencyMonths: row.reviewFrequencyMonths,
      privilegedReviewFrequencyMonths: row.privilegedReviewFrequencyMonths,
      notes: row.notes,
      createdAt: row.createdAt.toISOString(),
      roles,
      history: history.items.map((h) => ({
        id: h.id,
        at: h.at,
        action: h.action,
        actor: person(h.actorId, names),
        details: h.details,
      })),
    };
  }

  async createSystem(input: SystemInput, actor: AuditActor): Promise<{ id: string }> {
    await this.checkSystem(input);
    if (await this.repo.codeTaken(input.code)) throw new ConflictError('name_taken', 'Code in use');
    const id = await this.repo.createSystem(input);
    await this.record(actor, 'access.system.created', id, { ...input });
    return { id };
  }

  async updateSystem(id: string, input: SystemInput, actor: AuditActor): Promise<void> {
    const before = await this.system(id);
    await this.checkSystem(input);
    if (await this.repo.codeTaken(input.code, id)) {
      throw new ConflictError('name_taken', 'Code in use');
    }
    await this.repo.updateSystem(id, input);
    await this.record(actor, 'access.system.updated', id, { changes: changes(before, input) });
  }

  async deleteSystem(id: string, actor: AuditActor): Promise<void> {
    const row = await this.system(id);
    if (row.accountCount > 0) throw new ConflictError('in_use', 'The system has accounts');
    await this.repo.deleteSystem(id, row.code, this.now());
    await this.record(actor, 'access.system.deleted', id, { code: row.code, name: row.name });
  }

  // --- roles ---

  async createRole(systemId: string, input: RoleInput, actor: AuditActor): Promise<{ id: string }> {
    await this.system(systemId);
    if (await this.repo.roleNameTaken(systemId, input.name)) {
      throw new ConflictError('name_taken', 'Role name in use');
    }
    const id = await this.repo.createRole(systemId, input);
    await this.record(actor, 'access.role.created', systemId, { roleId: id, ...input });
    return { id };
  }

  async updateRole(id: string, input: RoleInput, actor: AuditActor): Promise<void> {
    const before = await this.role(id);
    if (await this.repo.roleNameTaken(before.systemId, input.name, id)) {
      throw new ConflictError('name_taken', 'Role name in use');
    }
    await this.repo.updateRole(id, input);
    await this.record(actor, 'access.role.updated', before.systemId, {
      roleId: id,
      name: input.name,
      changes: changes(before, input),
    });
  }

  async deleteRole(id: string, actor: AuditActor): Promise<void> {
    const row = await this.role(id);
    if (row.activeGrantCount > 0) throw new ConflictError('in_use', 'The role is granted');
    await this.repo.deleteRole(id, this.now());
    await this.record(actor, 'access.role.deleted', row.systemId, { roleId: id, name: row.name });
  }

  // --- accounts ---

  async listAccounts(query: AccountQuery): Promise<SystemAccountSummary[]> {
    return (await this.repo.listAccounts(query)).map(accountSummary);
  }

  async getAccount(id: string): Promise<SystemAccountDetail> {
    const row = await this.account(id);
    const grants = await this.repo.grantsOf(id);
    const [names, tickets] = await Promise.all([
      this.repo.userNames(grants.flatMap((g) => [g.grantedById, g.revokedById])),
      this.repo.ticketNumbers(grants.flatMap((g) => [g.requestTicketId, g.revokeTicketId])),
    ]);
    return {
      ...accountSummary(row),
      createdAt: row.createdAt.toISOString(),
      grants: grants.map((g) => grant(g, names, tickets)),
    };
  }

  /** Access given or removed under a ticket (request or offboarding evidence). */
  async ticketGrants(ticketId: string): Promise<TicketAccessGrant[]> {
    return this.withNames(await this.repo.grantsOfTicket(ticketId));
  }

  /**
   * Leaver check (FR-AUD-4): for a ticket with a person-leaving answer, the access and assets the
   * person still has. `leaver` is null for any other ticket.
   */
  async leaverCheck(ticketId: string): Promise<LeaverCheck> {
    const mode = await this.settings.get('access.leaverCheck');
    const leaverId = await this.repo.ticketLeaverId(ticketId);
    if (!leaverId) return { leaver: null, mode, grants: [], assets: [] };
    const [grants, assets, names] = await Promise.all([
      this.repo.activeGrantsOfUser(leaverId),
      this.repo.assetsOfUser(leaverId),
      this.repo.userNames([leaverId]),
    ]);
    return {
      leaver: person(leaverId, names),
      mode,
      grants: await this.withNames(grants),
      assets,
    };
  }

  /** Ticket close check: refuses to resolve or close while the leaver still has something. */
  async beforeClose(ticketId: string): Promise<void> {
    const check = await this.leaverCheck(ticketId);
    if (check.mode === 'BLOCK' && (check.grants.length > 0 || check.assets.length > 0)) {
      throw new ConflictError(
        'leaver_open_items',
        `The person leaving still has ${String(check.grants.length)} access grant(s) and ${String(check.assets.length)} asset(s)`,
      );
    }
  }

  async createAccount(input: AccountInput, actor: AuditActor): Promise<{ id: string }> {
    const system = await this.system(input.systemId);
    await this.checkAccount(input, null);
    const id = await this.repo.createAccount(accountData(input));
    await this.record(actor, 'access.account.created', system.id, { accountId: id, ...input });
    return { id };
  }

  async updateAccount(id: string, input: AccountInput, actor: AuditActor): Promise<void> {
    const before = await this.account(id);
    // An account stays on its system: grants point at that system's roles.
    if (input.systemId !== before.systemId) throw new UnknownReferenceError('systemId');
    await this.checkAccount(input, id);
    await this.repo.updateAccount(id, accountData(input));
    await this.record(actor, 'access.account.updated', before.systemId, {
      accountId: id,
      accountName: input.accountName,
      changes: changes(
        {
          ...before,
          lastLoginAt: before.lastLoginAt?.toISOString() ?? null,
          expiresAt: dayText(before.expiresAt),
        },
        input,
      ),
    });
  }

  async deleteAccount(id: string, actor: AuditActor): Promise<void> {
    const row = await this.account(id);
    if (row.activeGrantCount > 0) throw new ConflictError('in_use', 'The account has access');
    await this.repo.deleteAccount(id, this.now());
    await this.record(actor, 'access.account.deleted', row.systemId, {
      accountId: id,
      accountName: row.accountName,
    });
  }

  // --- grants ---

  async grant(input: GrantInput, actor: AuditActor): Promise<{ id: string }> {
    const account = await this.account(input.accountId);
    const role = await this.repo.findRole(input.roleId);
    if (!role || role.systemId !== account.systemId) throw new UnknownReferenceError('roleId');
    if (account.status === 'REMOVED') throw new UnknownReferenceError('accountId');
    await this.checkTicket(input.requestTicketId, 'requestTicketId');
    if (await this.repo.activeGrantExists(account.id, role.id)) {
      throw new ConflictError('grant_exists', 'The account already has this role');
    }
    const grantedAt = input.grantedAt ? new Date(input.grantedAt) : this.now();
    const id = await this.repo.createGrant({
      accountId: account.id,
      roleId: role.id,
      grantedAt,
      grantedById: actor.id,
      requestTicketId: input.requestTicketId,
      validUntil: day(input.validUntil),
      reason: input.reason,
    });
    await this.record(actor, 'access.grant.created', account.systemId, {
      grantId: id,
      accountId: account.id,
      accountName: account.accountName,
      roleId: role.id,
      roleName: role.name,
      isPrivileged: role.isPrivileged,
      grantedAt: grantedAt.toISOString(),
      requestTicketId: input.requestTicketId,
      validUntil: input.validUntil,
      reason: input.reason,
    });
    return { id };
  }

  async revoke(id: string, input: RevokeInput, actor: AuditActor): Promise<void> {
    const row = await this.repo.findGrant(id);
    if (!row) throw new NotFoundError();
    const account = await this.account(row.accountId);
    if (row.revokedAt) throw new ConflictError('grant_revoked', 'Already revoked');
    await this.checkTicket(input.revokeTicketId, 'revokeTicketId');
    const revokedAt = input.revokedAt ? new Date(input.revokedAt) : this.now();
    if (!(await this.repo.revokeGrant(id, revokedAt, actor.id, input.revokeTicketId))) {
      throw new ConflictError('grant_revoked', 'Already revoked');
    }
    await this.record(actor, 'access.grant.revoked', account.systemId, {
      grantId: id,
      accountId: account.id,
      accountName: account.accountName,
      roleId: row.roleId,
      roleName: row.roleName,
      revokedAt: revokedAt.toISOString(),
      revokeTicketId: input.revokeTicketId,
      reason: input.reason,
    });
  }

  // --- import and reconcile (docs/11 §3.3, FR-AUD-5) ---

  async importAccess(input: ImportInput, actor: AuditActor): Promise<AccessImportResult> {
    const system = await this.system(input.systemId);
    let file: SheetRecords;
    try {
      file =
        input.format === 'XLSX'
          ? await readXlsxRecords(input.content)
          : parseCsvRecords(input.content);
    } catch (error) {
      if (error instanceof CsvError) {
        throw new AppError(400, 'csv_invalid', error.message, { line: error.line });
      }
      if (input.format === 'XLSX') {
        throw new AppError(400, 'csv_invalid', 'The XLSX file could not be read');
      }
      throw error;
    }
    const mapping = input.mapping ?? defaultMapping(file.header);
    const missingHeaders = Object.values(mapping).filter((h) => !file.header.includes(h));
    if (mapping.accountName === undefined || missingHeaders.length > 0) {
      throw new AppError(400, 'csv_invalid', 'The column mapping is not valid', {
        header: file.header,
        missingHeaders,
        required: ['accountName'],
      });
    }
    if (file.records.length > ACCESS_IMPORT_MAX_ROWS) {
      throw new AppError(400, 'csv_invalid', `At most ${String(ACCESS_IMPORT_MAX_ROWS)} rows`, {
        maxRows: ACCESS_IMPORT_MAX_ROWS,
      });
    }

    const state = await this.repo.importState(system.id);
    const cells = (column: 'email' | 'employeeId') => {
      const header = mapping[column];
      if (header === undefined) return [];
      return file.records.map((r) => (r.values[header] ?? '').trim()).filter((v) => v !== '');
    };
    const employeeIds = cells('employeeId');
    const users = await this.repo.importUsers(
      state.accounts.flatMap((a) => (a.userId ? [a.userId] : [])),
      cells('email').map((e) => e.toLowerCase()),
      [...new Set(employeeIds.flatMap((e) => [e, e.toLowerCase(), e.toUpperCase()]))],
    );
    const now = this.now();
    const { rows, findings } = planAccessImport(
      mapping,
      file.records,
      {
        accounts: new Map(state.accounts.map((a) => [a.accountName.toLowerCase(), a])),
        roles: new Map(state.roles.map((r) => [r.name.toLowerCase(), r])),
        usersByEmail: new Map(users.map((u) => [u.emailNormalized, u])),
        usersByEmployeeId: new Map(
          users.flatMap((u) => (u.employeeId ? [[u.employeeId.toLowerCase(), u] as const] : [])),
        ),
        usersById: new Map(users.map((u) => [u.id, u])),
      },
      new Date(now.getTime() - input.dormantDays * 86_400_000),
    );
    const totals = { create: 0, update: 0, unchanged: 0, skip: 0, error: 0 };
    for (const row of rows) totals[row.action] += 1;
    const applied = !input.dryRun && totals.error === 0 && totals.create + totals.update > 0;
    let importId: string | null = null;
    if (applied) {
      const creates = rows.filter((r) => r.action === 'create');
      const updates = rows.filter((r) => r.action === 'update' && r.existing);
      const result = await this.repo.applyImport({
        systemId: system.id,
        source: input.format,
        fileName: input.fileName,
        actorId: actor.id,
        at: now,
        reason: `Imported from ${input.fileName ?? 'file'}`,
        creates: creates.map((r) => ({
          key: r.accountName,
          data: {
            systemId: system.id,
            accountName: r.accountName,
            type: 'PERSONAL',
            userId: r.userId,
            ownerUserId: null,
            status: r.status ?? 'ACTIVE',
            lastLoginAt: r.lastLoginAt ?? null,
            expiresAt: null,
          },
          roleIds: r.addRoleIds,
        })),
        updates: updates.map((r) => ({
          id: r.existing?.id ?? '',
          ...(r.status && r.status !== r.existing?.status ? { status: r.status } : {}),
          ...(r.lastLoginAt ? { lastLoginAt: r.lastLoginAt } : {}),
          roleIds: r.addRoleIds,
        })),
        stats: totals,
        findings,
      });
      importId = result.importId;
      // Same history rows as manual changes, so the system history stays complete.
      for (const r of [...creates, ...updates]) {
        const accountId = r.existing?.id ?? result.created.get(r.accountName) ?? '';
        if (!r.existing) {
          await this.record(actor, 'access.account.created', system.id, {
            accountId,
            accountName: r.accountName,
            type: 'PERSONAL',
            userId: r.userId,
            importId,
          });
        } else if (r.status !== undefined && r.status !== r.existing.status) {
          await this.record(actor, 'access.account.updated', system.id, {
            accountId,
            accountName: r.accountName,
            changes: { status: [r.existing.status, r.status] },
            importId,
          });
        }
        for (const [i, roleId] of r.addRoleIds.entries()) {
          await this.record(actor, 'access.grant.created', system.id, {
            accountId,
            accountName: r.accountName,
            roleId,
            roleName: r.addRoles[i],
            grantedAt: now.toISOString(),
            importId,
          });
        }
      }
    }
    if (!input.dryRun) {
      await this.record(actor, 'access.import', system.id, {
        importId,
        applied,
        fileName: input.fileName,
        format: input.format,
        ...totals,
        findings: findings.length,
      });
    }
    return {
      dryRun: input.dryRun,
      applied,
      importId,
      header: file.header,
      mapping,
      totals,
      rows: rows.map(({ line, accountName, action, user, addRoles, issues }) => ({
        line,
        accountName,
        action,
        user,
        addRoles,
        issues,
      })),
      findings,
    };
  }

  // --- helpers ---

  private async withNames(grants: readonly TicketGrantRow[]): Promise<TicketAccessGrant[]> {
    const [names, tickets] = await Promise.all([
      this.repo.userNames(grants.flatMap((g) => [g.grantedById, g.revokedById, g.userId])),
      this.repo.ticketNumbers(grants.flatMap((g) => [g.requestTicketId, g.revokeTicketId])),
    ]);
    return grants.map((g) => ({
      ...grant(g, names, tickets),
      systemId: g.systemId,
      systemName: g.systemName,
      accountName: g.accountName,
      user: person(g.userId, names),
    }));
  }

  private async checkSystem(input: SystemInput): Promise<void> {
    if (input.businessOwnerId && !(await this.repo.activeUserExists(input.businessOwnerId))) {
      throw new UnknownReferenceError('businessOwnerId');
    }
    if (input.technicalTeamId && !(await this.repo.teamExists(input.technicalTeamId))) {
      throw new UnknownReferenceError('technicalTeamId');
    }
  }

  private async checkAccount(input: AccountInput, self: string | null): Promise<void> {
    // Inactive users are allowed: leavers' accounts must stay on record until removed.
    for (const field of ['userId', 'ownerUserId'] as const) {
      const userId = input[field];
      if (userId && (await this.repo.userNames([userId])).size === 0) {
        throw new UnknownReferenceError(field);
      }
    }
    if (await this.repo.accountNameTaken(input.systemId, input.accountName, self ?? undefined)) {
      throw new ConflictError('name_taken', 'Account name in use on this system');
    }
  }

  private async checkTicket(ticketId: string | null, field: string): Promise<void> {
    if (ticketId && (await this.repo.ticketNumbers([ticketId])).size === 0) {
      throw new UnknownReferenceError(field);
    }
  }

  private async system(id: string): Promise<SystemRow> {
    const row = await this.repo.findSystem(id);
    if (!row) throw new NotFoundError();
    return row;
  }

  private async role(id: string): Promise<RoleRow> {
    const row = await this.repo.findRole(id);
    if (!row) throw new NotFoundError();
    return row;
  }

  private async account(id: string): Promise<AccountRow> {
    const row = await this.repo.findAccount(id);
    if (!row) throw new NotFoundError();
    return row;
  }

  private record(
    actor: AuditActor,
    action: string,
    systemId: string,
    details: Record<string, unknown>,
  ): Promise<void> {
    return this.audit.record({
      action,
      actorId: actor.id,
      actorIp: actor.ip,
      entity: ENTITY,
      entityId: systemId,
      details,
    });
  }
}

/** Fields whose value changed, as `{ field: [old, new] }`. */
export function changes(before: object, after: object): Record<string, [unknown, unknown]> {
  const old = before as Readonly<Record<string, unknown>>;
  return Object.fromEntries(
    Object.entries(after)
      .filter(([key, value]) => (old[key] ?? null) !== (value ?? null))
      .map(([key, value]) => [key, [old[key] ?? null, value ?? null]]),
  );
}

function accountData(input: AccountInput) {
  return {
    ...input,
    lastLoginAt: input.lastLoginAt ? new Date(input.lastLoginAt) : null,
    expiresAt: day(input.expiresAt),
  };
}

function systemSummary(row: SystemRow): SystemSummary {
  return {
    id: row.id,
    name: row.name,
    code: row.code,
    category: row.category,
    criticality: row.criticality,
    status: row.status,
    businessOwner: row.businessOwnerId
      ? { id: row.businessOwnerId, displayName: row.businessOwnerName ?? '' }
      : null,
    technicalTeam: row.technicalTeamId
      ? { id: row.technicalTeamId, name: row.technicalTeamName ?? '' }
      : null,
    roleCount: row.roleCount,
    accountCount: row.accountCount,
    updatedAt: row.updatedAt.toISOString(),
  };
}

function accountSummary(row: AccountRow): SystemAccountSummary {
  return {
    id: row.id,
    systemId: row.systemId,
    systemName: row.systemName,
    accountName: row.accountName,
    type: row.type,
    user: row.userId ? { id: row.userId, displayName: row.userName ?? '' } : null,
    owner: row.ownerUserId ? { id: row.ownerUserId, displayName: row.ownerName ?? '' } : null,
    status: row.status,
    lastLoginAt: row.lastLoginAt?.toISOString() ?? null,
    expiresAt: dayText(row.expiresAt),
    activeGrantCount: row.activeGrantCount,
    updatedAt: row.updatedAt.toISOString(),
  };
}

function grant(
  row: GrantRow,
  names: Map<string, string>,
  tickets: Map<string, string>,
): AccessGrant {
  const ticket = (id: string | null) => (id ? { id, number: tickets.get(id) ?? '' } : null);
  return {
    id: row.id,
    accountId: row.accountId,
    roleId: row.roleId,
    roleName: row.roleName,
    isPrivileged: row.isPrivileged,
    grantedAt: row.grantedAt.toISOString(),
    grantedBy: person(row.grantedById, names),
    requestTicket: ticket(row.requestTicketId),
    validUntil: dayText(row.validUntil),
    revokedAt: row.revokedAt?.toISOString() ?? null,
    revokedBy: person(row.revokedById, names),
    revokeTicket: ticket(row.revokeTicketId),
    reason: row.reason,
  };
}
