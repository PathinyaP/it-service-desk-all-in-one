import { BaseRepository, isUniqueViolation, notDeleted, type DbTx } from '@itdesk/db';
import type { UserDetail, UserSummary } from '@itdesk/shared';

export interface UserFilter {
  search?: string | undefined;
  active?: boolean | undefined;
  departmentId?: string | undefined;
  locationId?: string | undefined;
  roleId?: string | undefined;
  teamId?: string | undefined;
  skip: number;
  take: number;
}

/** Editable columns of a user (admin form and CSV import). */
export interface UserData {
  email: string;
  displayName: string;
  firstName: string | null;
  lastName: string | null;
  jobTitle: string | null;
  phone: string | null;
  employeeId: string | null;
  departmentId: string | null;
  locationId: string | null;
  managerId: string | null;
  isVip: boolean;
  /** Last day the user may sign in (midnight UTC of that day). */
  accessUntil: Date | null;
  locale: string;
  timeZone: string;
  isActive: boolean;
}

export type EditableUser = UserData & { id: string; roleIds: string[] };

const editableSelect = {
  id: true,
  email: true,
  displayName: true,
  firstName: true,
  lastName: true,
  jobTitle: true,
  phone: true,
  employeeId: true,
  departmentId: true,
  locationId: true,
  managerId: true,
  isVip: true,
  accessUntil: true,
  locale: true,
  timeZone: true,
  isActive: true,
  roles: { where: { role: notDeleted }, select: { roleId: true } },
} as const;

function toEditable(
  row: Omit<UserData, 'email'> & {
    id: string;
    email: string | null;
    roles: { roleId: string }[];
  },
): EditableUser {
  const { roles, email, ...rest } = row;
  return { ...rest, email: email ?? '', roleIds: roles.map((r) => r.roleId).sort() };
}

export class EmailTakenError extends Error {
  override readonly name = 'EmailTakenError';
}

const summarySelect = {
  id: true,
  email: true,
  displayName: true,
  jobTitle: true,
  employeeId: true,
  departmentId: true,
  locationId: true,
  isActive: true,
  accessUntil: true,
  isVip: true,
  lockedUntil: true,
  lastLoginAt: true,
  department: { select: { name: true } },
  location: { select: { name: true } },
  roles: { where: { role: notDeleted }, select: { role: { select: { id: true, key: true } } } },
} as const;

type SummaryRow = {
  id: string;
  email: string | null;
  displayName: string;
  jobTitle: string | null;
  employeeId: string | null;
  departmentId: string | null;
  locationId: string | null;
  isActive: boolean;
  accessUntil: Date | null;
  isVip: boolean;
  lockedUntil: Date | null;
  lastLoginAt: Date | null;
  department: { name: string } | null;
  location: { name: string } | null;
  roles: { role: { id: string; key: string } }[];
};

function toSummary(row: SummaryRow): UserSummary {
  return {
    id: row.id,
    email: row.email,
    displayName: row.displayName,
    jobTitle: row.jobTitle,
    employeeId: row.employeeId,
    departmentId: row.departmentId,
    departmentName: row.department?.name ?? null,
    locationId: row.locationId,
    locationName: row.location?.name ?? null,
    isActive: row.isActive,
    accessUntil: row.accessUntil?.toISOString().slice(0, 10) ?? null,
    isVip: row.isVip,
    lockedUntil: row.lockedUntil?.toISOString() ?? null,
    lastLoginAt: row.lastLoginAt?.toISOString() ?? null,
    roleKeys: row.roles.map((r) => r.role.key).sort(),
  };
}

/** Users for the admin console and the directory. Only `modules/identity` uses it. */
export class UserAdminRepository extends BaseRepository {
  async list(filter: UserFilter): Promise<{ items: UserSummary[]; total: number }> {
    const where = {
      ...notDeleted,
      ...(filter.search
        ? this.search(['displayName', 'email', 'employeeId'] as const, filter.search)
        : {}),
      ...(filter.active === undefined ? {} : { isActive: filter.active }),
      ...(filter.departmentId ? { departmentId: filter.departmentId } : {}),
      ...(filter.locationId ? { locationId: filter.locationId } : {}),
      ...(filter.roleId ? { roles: { some: { roleId: filter.roleId } } } : {}),
      ...(filter.teamId ? { teams: { some: { teamId: filter.teamId } } } : {}),
    };
    const [rows, total] = await Promise.all([
      this.db.user.findMany({
        where,
        orderBy: [{ displayName: 'asc' }, { id: 'asc' }],
        skip: filter.skip,
        take: filter.take,
        select: summarySelect,
      }),
      this.db.user.count({ where }),
    ]);
    return { items: rows.map(toSummary), total };
  }

  async detail(id: string): Promise<Omit<UserDetail, 'mfaEnrolled'> | null> {
    const row = await this.db.user.findFirst({
      where: { id, ...notDeleted },
      select: {
        ...summarySelect,
        firstName: true,
        lastName: true,
        phone: true,
        locale: true,
        timeZone: true,
        managerId: true,
        manager: { select: { displayName: true } },
        passwordHash: true,
        createdAt: true,
        teams: {
          where: { team: notDeleted },
          select: { isLead: true, team: { select: { id: true, name: true } } },
        },
      },
    });
    if (!row) return null;
    return {
      ...toSummary(row),
      firstName: row.firstName,
      lastName: row.lastName,
      phone: row.phone,
      locale: row.locale,
      timeZone: row.timeZone,
      managerId: row.managerId,
      managerName: row.manager?.displayName ?? null,
      roleIds: row.roles.map((r) => r.role.id),
      teams: row.teams
        .map((t) => ({ id: t.team.id, name: t.team.name, isLead: t.isLead }))
        .sort((a, b) => a.name.localeCompare(b.name)),
      hasPassword: row.passwordHash !== null,
      createdAt: row.createdAt.toISOString(),
    };
  }

  /** Editable columns + role ids of a user, for diffs. */
  async editable(id: string): Promise<EditableUser | null> {
    const row = await this.db.user.findFirst({
      where: { id, ...notDeleted },
      select: editableSelect,
    });
    return row ? toEditable(row) : null;
  }

  /** Users by normalised email (CSV import upsert and manager lookup). */
  async byEmails(emails: readonly string[]): Promise<Map<string, EditableUser>> {
    const out = new Map<string, EditableUser>();
    for (let i = 0; i < emails.length; i += 500) {
      const rows = await this.db.user.findMany({
        where: { emailNormalized: { in: emails.slice(i, i + 500) }, ...notDeleted },
        select: editableSelect,
      });
      for (const row of rows) {
        const user = toEditable(row);
        out.set(user.email.toLowerCase(), user);
      }
    }
    return out;
  }

  async existingIds(ids: readonly string[]): Promise<Set<string>> {
    if (ids.length === 0) return new Set();
    const rows = await this.db.user.findMany({
      where: { id: { in: [...ids] }, ...notDeleted },
      select: { id: true },
    });
    return new Set(rows.map((r) => r.id));
  }

  /** Create a user with roles. Throws `EmailTakenError` on a duplicate email. */
  async create(
    data: UserData & { roleIds: readonly string[]; passwordHash: string | null },
    tx?: DbTx,
  ): Promise<string> {
    const id = this.newId();
    const { roleIds, ...user } = data;
    const work = async (db: DbTx): Promise<void> => {
      await db.user.create({ data: { id, ...user, emailNormalized: user.email.toLowerCase() } });
      if (roleIds.length > 0) {
        await db.userRole.createMany({ data: roleIds.map((roleId) => ({ userId: id, roleId })) });
      }
    };
    try {
      await (tx ? work(tx) : this.transaction(work));
    } catch (error) {
      if (isUniqueViolation(error)) throw new EmailTakenError();
      throw error;
    }
    return id;
  }

  /** Update columns and (when given) replace the role list. */
  async update(
    id: string,
    data: Partial<UserData>,
    roleIds: readonly string[] | undefined,
    tx?: DbTx,
  ): Promise<void> {
    const work = async (db: DbTx): Promise<void> => {
      await db.user.update({
        where: { id },
        data: {
          ...data,
          ...(data.email === undefined ? {} : { emailNormalized: data.email.toLowerCase() }),
        },
      });
      if (roleIds) {
        await db.userRole.deleteMany({ where: { userId: id } });
        if (roleIds.length > 0) {
          await db.userRole.createMany({ data: roleIds.map((roleId) => ({ userId: id, roleId })) });
        }
      }
    };
    try {
      await (tx ? work(tx) : this.transaction(work));
    } catch (error) {
      if (isUniqueViolation(error)) throw new EmailTakenError();
      throw error;
    }
  }

  /** Run several writes in one transaction (CSV import). */
  inTransaction<T>(work: (tx: DbTx) => Promise<T>): Promise<T> {
    return this.transaction(work);
  }

  async revokeSessions(userId: string, at: Date, tx: DbTx): Promise<void> {
    await tx.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: at } });
  }

  async unlock(id: string): Promise<void> {
    await this.db.user.update({ where: { id }, data: { lockedUntil: null, failedLogins: 0 } });
  }

  /** Active users holding the role with this key, other than `exceptId`. */
  countActiveWithRole(roleKey: string, exceptId: string): Promise<number> {
    return this.db.user.count({
      where: {
        ...notDeleted,
        isActive: true,
        id: { not: exceptId },
        roles: { some: { role: { key: roleKey, ...notDeleted } } },
      },
    });
  }
}
