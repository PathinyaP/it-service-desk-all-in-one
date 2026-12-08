import {
  ACCESS_REPORT_MAX_ROWS,
  toCsv,
  type AccessAccountReport,
  type accessAccountReportQuerySchema,
  type AccessGrantReport,
  type accessGrantReportQuerySchema,
  type AccessLeaverReport,
  type accessLeaverReportQuerySchema,
  type AccessMatrix,
  type accessMatrixQuerySchema,
  type SystemAccountStatus,
  type SystemAccountType,
} from '@itdesk/shared';
import type { z } from 'zod';
import type { AccessRepository } from './repo.ts';

// Audit reports (docs/11 §4, FR-AUD-6). Read-only; each one also renders as CSV.

type GrantQuery = z.infer<typeof accessGrantReportQuerySchema>;
type MatrixQuery = z.infer<typeof accessMatrixQuerySchema>;
type AccountQuery = z.infer<typeof accessAccountReportQuerySchema>;
type LeaverQuery = z.infer<typeof accessLeaverReportQuerySchema>;

const MAX = ACCESS_REPORT_MAX_ROWS;
const DAY = 86_400_000;
const iso = (date: Date | null) => date?.toISOString() ?? null;
const yesNo = (value: boolean) => (value ? 'yes' : 'no');
const person = (id: string | null, names: ReadonlyMap<string, { displayName: string }>) =>
  id ? { id, displayName: names.get(id)?.displayName ?? '' } : null;
const ticket = (id: string | null, numbers: ReadonlyMap<string, string>) =>
  id ? { id, number: numbers.get(id) ?? '' } : null;

export class AccessReports {
  private readonly repo: AccessRepository;

  constructor(repo: AccessRepository) {
    this.repo = repo;
  }

  /** Access register (one row per grant): user profile, privileged, without approval, period. */
  async grants(query: GrantQuery): Promise<AccessGrantReport> {
    const userIds = await this.userScope(query.userId, query.departmentId);
    const rows = await this.repo.reportGrants({ ...query, userIds }, MAX + 1);
    const page = rows.slice(0, MAX);
    const [users, numbers] = await Promise.all([
      this.users(page.flatMap((g) => [g.account.userId, g.grantedById])),
      this.repo.ticketNumbers(page.flatMap((g) => [g.requestTicketId, g.revokeTicketId])),
    ]);
    return {
      truncated: rows.length > MAX,
      rows: page.map((g) => ({
        grantId: g.id,
        systemId: g.account.systemId,
        systemCode: g.account.system.code,
        systemName: g.account.system.name,
        accountId: g.account.id,
        accountName: g.account.accountName,
        accountType: g.account.type as SystemAccountType,
        accountStatus: g.account.status as SystemAccountStatus,
        user: person(g.account.userId, users),
        department: (g.account.userId && users.get(g.account.userId)?.department) || null,
        roleName: g.role.name,
        isPrivileged: g.role.isPrivileged,
        grantedAt: g.grantedAt.toISOString(),
        grantedBy: person(g.grantedById, users),
        requestTicket: ticket(g.requestTicketId, numbers),
        validUntil: iso(g.validUntil),
        revokedAt: iso(g.revokedAt),
        revokeTicket: ticket(g.revokeTicketId, numbers),
      })),
    };
  }

  /** Users × systems with active roles; accounts without a user are in the accounts report. */
  async matrix(query: MatrixQuery): Promise<AccessMatrix> {
    const userIds = await this.userScope(undefined, query.departmentId);
    const grants = await this.repo.reportGrants(
      { systemId: query.systemId, userIds, withUser: true, privileged: query.privileged },
      // shortcut: caps grants, not users; enough for a POC-size register, page by user if it grows.
      MAX * 10 + 1,
    );
    const systems = new Map<string, { id: string; code: string; name: string }>();
    const cells = new Map<string, Map<string, string[]>>();
    for (const g of grants.slice(0, MAX * 10)) {
      const userId = g.account.userId;
      if (!userId) continue;
      systems.set(g.account.systemId, { id: g.account.systemId, ...g.account.system });
      const row = cells.get(userId) ?? new Map<string, string[]>();
      cells.set(userId, row);
      const roles = row.get(g.account.systemId) ?? [];
      if (!roles.includes(g.role.name)) roles.push(g.role.name);
      row.set(g.account.systemId, roles);
    }
    const users = await this.users([...cells.keys()]);
    const rows = [...cells.entries()]
      .map(([id, row]) => {
        const user = users.get(id);
        return {
          user: { id, displayName: user?.displayName ?? '' },
          email: user?.email ?? null,
          department: user?.department ?? null,
          isActive: user?.isActive ?? false,
          cells: Object.fromEntries(row),
        };
      })
      .sort((a, b) => a.user.displayName.localeCompare(b.user.displayName));
    return {
      systems: [...systems.values()].sort((a, b) => a.name.localeCompare(b.name)),
      rows: rows.slice(0, MAX),
      truncated: rows.length > MAX || grants.length > MAX * 10,
    };
  }

  /** Shared, service, vendor and test accounts with owners and expiry. */
  async accounts(query: AccountQuery): Promise<AccessAccountReport> {
    const accounts = await this.repo.reportAccounts(query, MAX + 1);
    const page = accounts.slice(0, MAX);
    const owners = await this.users(page.map((a) => a.ownerUserId));
    return {
      truncated: accounts.length > MAX,
      rows: page.map((a) => ({
        accountId: a.id,
        systemCode: a.system.code,
        systemName: a.system.name,
        accountName: a.accountName,
        type: a.type as SystemAccountType,
        status: a.status as SystemAccountStatus,
        owner: person(a.ownerUserId, owners),
        ownerActive: a.ownerUserId ? (owners.get(a.ownerUserId)?.isActive ?? false) : null,
        expiresAt: iso(a.expiresAt)?.slice(0, 10) ?? null,
        lastLoginAt: iso(a.lastLoginAt),
        roles: [...new Set(a.grants.map((g) => g.role.name))],
        isPrivileged: a.grants.some((g) => g.role.isPrivileged),
      })),
    };
  }

  /**
   * Offboarding tickets raised in the period and each grant the leaver had when the ticket was
   * raised (the request date stands in for the leave date: users have none).
   */
  async leavers(query: LeaverQuery): Promise<AccessLeaverReport> {
    const tickets = await this.repo.leaverTickets(
      {
        from: query.from ? new Date(`${query.from}T00:00:00.000Z`) : undefined,
        before: query.to ? new Date(Date.parse(`${query.to}T00:00:00.000Z`) + DAY) : undefined,
      },
      MAX + 1,
    );
    const page = tickets.slice(0, MAX);
    const leaverIds = [...new Set(page.flatMap((t) => (t.leaverId ? [t.leaverId] : [])))];
    const grants =
      leaverIds.length > 0
        ? await this.repo.reportGrants({ userIds: leaverIds, includeRevoked: true }, MAX * 10)
        : [];
    const [users, numbers] = await Promise.all([
      this.users(leaverIds),
      this.repo.ticketNumbers(grants.map((g) => g.revokeTicketId)),
    ]);
    return {
      truncated: tickets.length > MAX,
      tickets: page.map((t) => ({
        ticket: { id: t.id, number: t.number },
        leaver: person(t.leaverId, users),
        requestedAt: t.createdAt.toISOString(),
        grants: grants
          .filter(
            (g) =>
              g.account.userId === t.leaverId &&
              g.grantedAt <= t.createdAt &&
              (g.revokedAt === null || g.revokedAt >= t.createdAt),
          )
          .map((g) => ({
            systemName: g.account.system.name,
            accountName: g.account.accountName,
            roleName: g.role.name,
            isPrivileged: g.role.isPrivileged,
            revokedAt: iso(g.revokedAt),
            revokeTicket: ticket(g.revokeTicketId, numbers),
            days:
              g.revokedAt === null
                ? null
                : Math.round(((g.revokedAt.getTime() - t.createdAt.getTime()) / DAY) * 10) / 10,
          })),
      })),
    };
  }

  // --- CSV (same rows, one header line) ---

  grantsCsv(report: AccessGrantReport): string {
    return toCsv([
      [
        'System code',
        'System',
        'Account',
        'Account type',
        'Account status',
        'User',
        'Department',
        'Role',
        'Privileged',
        'Granted at',
        'Granted by',
        'Request ticket',
        'Valid until',
        'Revoked at',
        'Revoke ticket',
      ],
      ...report.rows.map((r) => [
        r.systemCode,
        r.systemName,
        r.accountName,
        r.accountType,
        r.accountStatus,
        r.user?.displayName ?? '',
        r.department ?? '',
        r.roleName,
        yesNo(r.isPrivileged),
        r.grantedAt,
        r.grantedBy?.displayName ?? '',
        r.requestTicket?.number ?? '',
        r.validUntil ?? '',
        r.revokedAt ?? '',
        r.revokeTicket?.number ?? '',
      ]),
    ]);
  }

  matrixCsv(report: AccessMatrix): string {
    return toCsv([
      ['User', 'Email', 'Department', 'Active', ...report.systems.map((s) => s.code)],
      ...report.rows.map((r) => [
        r.user.displayName,
        r.email ?? '',
        r.department ?? '',
        yesNo(r.isActive),
        ...report.systems.map((s) => (r.cells[s.id] ?? []).join('; ')),
      ]),
    ]);
  }

  accountsCsv(report: AccessAccountReport): string {
    return toCsv([
      [
        'System code',
        'System',
        'Account',
        'Type',
        'Status',
        'Owner',
        'Owner active',
        'Expires',
        'Last login',
        'Roles',
        'Privileged',
      ],
      ...report.rows.map((r) => [
        r.systemCode,
        r.systemName,
        r.accountName,
        r.type,
        r.status,
        r.owner?.displayName ?? '',
        r.ownerActive === null ? '' : yesNo(r.ownerActive),
        r.expiresAt ?? '',
        r.lastLoginAt ?? '',
        r.roles.join('; '),
        yesNo(r.isPrivileged),
      ]),
    ]);
  }

  leaversCsv(report: AccessLeaverReport): string {
    const head = [
      'Ticket',
      'Leaver',
      'Requested at',
      'System',
      'Account',
      'Role',
      'Privileged',
      'Removed at',
      'Removal ticket',
      'Days',
    ];
    return toCsv([
      head,
      ...report.tickets.flatMap((t) => {
        const start = [t.ticket.number, t.leaver?.displayName ?? '', t.requestedAt];
        if (t.grants.length === 0) return [[...start, '', '', '', '', '', '', '']];
        return t.grants.map((g) => [
          ...start,
          g.systemName,
          g.accountName,
          g.roleName,
          yesNo(g.isPrivileged),
          g.revokedAt ?? '',
          g.revokeTicket?.number ?? '',
          g.days === null ? '' : String(g.days),
        ]);
      }),
    ]);
  }

  // --- helpers ---

  /** Users to limit to: one user, a department's users, or undefined for everyone. */
  private async userScope(
    userId: string | undefined,
    departmentId: string | undefined,
  ): Promise<string[] | undefined> {
    if (userId) return [userId];
    return departmentId ? this.repo.departmentUserIds(departmentId) : undefined;
  }

  private async users(ids: readonly (string | null)[]) {
    const rows = await this.repo.reportUsers(ids.flatMap((id) => (id ? [id] : [])));
    return new Map(
      rows.map((u) => [
        u.id,
        {
          displayName: u.displayName,
          email: u.email,
          isActive: u.isActive,
          department: u.department?.name ?? null,
        },
      ]),
    );
  }
}
