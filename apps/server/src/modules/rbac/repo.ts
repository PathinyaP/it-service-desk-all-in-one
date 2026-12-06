import { BaseRepository, notDeleted } from '@itdesk/db';

/** Roles, permissions and team membership for access checks. */
export class RbacRepository extends BaseRepository {
  /** Permission keys from all of the user's active (not deleted) roles. */
  async permissionsForUser(userId: string): Promise<string[]> {
    const rows = await this.db.rolePermission.findMany({
      where: { role: { ...notDeleted, users: { some: { userId } } } },
      select: { permissionKey: true },
    });
    return rows.map((row) => row.permissionKey);
  }

  /** Active teams the user is a member of (for `.team` scopes). */
  async teamIdsForUser(userId: string): Promise<string[]> {
    const rows = await this.db.teamMember.findMany({
      where: { userId, team: { ...notDeleted, isActive: true } },
      select: { teamId: true },
    });
    return rows.map((row) => row.teamId);
  }
}

export interface RoleRow {
  id: string;
  key: string;
  name: string;
  description: string | null;
  isSystem: boolean;
  permissions: string[];
  userCount: number;
}

/** Roles admin (FR-ADM-3). Kept apart from the per-request access lookups above. */
export class RoleRepository extends BaseRepository {
  async list(): Promise<RoleRow[]> {
    const rows = await this.db.role.findMany({
      where: notDeleted,
      orderBy: [{ isSystem: 'desc' }, { name: 'asc' }],
      select: roleSelect,
    });
    return rows.map(toRoleRow);
  }

  async find(id: string): Promise<RoleRow | null> {
    const row = await this.db.role.findFirst({ where: { id, ...notDeleted }, select: roleSelect });
    return row ? toRoleRow(row) : null;
  }

  /** Active roles among `ids` (missing ones are left out). */
  async findMany(ids: readonly string[]): Promise<RoleRow[]> {
    if (ids.length === 0) return [];
    const rows = await this.db.role.findMany({
      where: { id: { in: [...ids] }, ...notDeleted },
      select: roleSelect,
    });
    return rows.map(toRoleRow);
  }

  async keyTaken(key: string): Promise<boolean> {
    return (await this.db.role.findUnique({ where: { key }, select: { id: true } })) !== null;
  }

  async create(data: {
    key: string;
    name: string;
    description: string | null;
    permissions: readonly string[];
  }): Promise<string> {
    const id = this.newId();
    const { permissions, ...role } = data;
    await this.transaction(async (tx) => {
      await tx.role.create({ data: { id, ...role } });
      if (permissions.length > 0) {
        await tx.rolePermission.createMany({
          data: permissions.map((permissionKey) => ({ roleId: id, permissionKey })),
        });
      }
    });
    return id;
  }

  async update(
    id: string,
    data: { name?: string; description?: string | null },
    permissions: readonly string[] | undefined,
  ): Promise<void> {
    await this.transaction(async (tx) => {
      await tx.role.update({ where: { id }, data });
      if (permissions) {
        await tx.rolePermission.deleteMany({ where: { roleId: id } });
        if (permissions.length > 0) {
          await tx.rolePermission.createMany({
            data: permissions.map((permissionKey) => ({ roleId: id, permissionKey })),
          });
        }
      }
    });
  }

  async softDelete(id: string, at: Date): Promise<void> {
    await this.db.role.update({ where: { id }, data: { deletedAt: at } });
  }
}

const roleSelect = {
  id: true,
  key: true,
  name: true,
  description: true,
  isSystem: true,
  permissions: { select: { permissionKey: true } },
  _count: { select: { users: { where: { user: notDeleted } } } },
} as const;

function toRoleRow(row: {
  id: string;
  key: string;
  name: string;
  description: string | null;
  isSystem: boolean;
  permissions: { permissionKey: string }[];
  _count: { users: number };
}): RoleRow {
  const { permissions, _count, ...role } = row;
  return {
    ...role,
    permissions: permissions.map((p) => p.permissionKey).sort(),
    userCount: _count.users,
  };
}
