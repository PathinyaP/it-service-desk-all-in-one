import { BaseRepository, notDeleted } from '@itdesk/db';
import type { Department, Location, Team, TeamDetail } from '@itdesk/shared';

export interface DepartmentData {
  name: string;
  code: string | null;
  costCentreCode: string | null;
  parentId: string | null;
  managerId: string | null;
}

export interface LocationData {
  name: string;
  code: string | null;
  address: string | null;
  timeZone: string;
}

export interface TeamData {
  name: string;
  email: string | null;
  description: string | null;
  isActive: boolean;
}

const activeUser = { ...notDeleted, isActive: true } as const;

/** Departments, locations, teams and team members. Only `modules/org` uses it. */
export class OrgRepository extends BaseRepository {
  // --- departments ---

  async listDepartments(): Promise<Department[]> {
    const rows = await this.db.department.findMany({
      where: notDeleted,
      orderBy: { name: 'asc' },
      select: {
        id: true,
        name: true,
        code: true,
        costCentreCode: true,
        parentId: true,
        managerId: true,
        _count: { select: { users: { where: activeUser } } },
      },
    });
    const managers = await this.userNames(rows.map((r) => r.managerId));
    return rows.map(({ _count, ...row }) => ({
      ...row,
      managerName: row.managerId ? (managers.get(row.managerId) ?? null) : null,
      userCount: _count.users,
    }));
  }

  findDepartment(id: string): Promise<(DepartmentData & { id: string }) | null> {
    return this.db.department.findFirst({
      where: { id, ...notDeleted },
      select: {
        id: true,
        name: true,
        code: true,
        costCentreCode: true,
        parentId: true,
        managerId: true,
      },
    });
  }

  /** Other (not deleted) departments with this name, case-insensitive. */
  async departmentNameTaken(name: string, exceptId?: string): Promise<boolean> {
    const rows = await this.db.department.findMany({
      where: { ...notDeleted, ...(exceptId ? { id: { not: exceptId } } : {}) },
      select: { name: true },
    });
    return rows.some((r) => r.name.toLowerCase() === name.toLowerCase());
  }

  /** Parent chain of a department (to refuse cycles). */
  async departmentAncestors(id: string): Promise<string[]> {
    const chain: string[] = [];
    let current: string | null = id;
    while (current && chain.length < 100) {
      chain.push(current);
      const row: { parentId: string | null } | null = await this.db.department.findFirst({
        where: { id: current },
        select: { parentId: true },
      });
      current = row?.parentId ?? null;
    }
    return chain;
  }

  async createDepartment(data: DepartmentData): Promise<string> {
    const id = this.newId();
    await this.db.department.create({ data: { id, ...data } });
    return id;
  }

  async updateDepartment(id: string, data: DepartmentData): Promise<void> {
    await this.db.department.update({ where: { id }, data });
  }

  async departmentInUse(id: string): Promise<boolean> {
    const [users, children] = await Promise.all([
      this.db.user.count({ where: { departmentId: id, ...notDeleted } }),
      this.db.department.count({ where: { parentId: id, ...notDeleted } }),
    ]);
    return users + children > 0;
  }

  async deleteDepartment(id: string, at: Date): Promise<void> {
    await this.db.department.update({ where: { id }, data: { deletedAt: at } });
  }

  // --- locations ---

  async listLocations(): Promise<Location[]> {
    const rows = await this.db.location.findMany({
      where: notDeleted,
      orderBy: { name: 'asc' },
      select: {
        id: true,
        name: true,
        code: true,
        address: true,
        timeZone: true,
        _count: { select: { users: { where: activeUser } } },
      },
    });
    return rows.map(({ _count, ...row }) => ({ ...row, userCount: _count.users }));
  }

  findLocation(id: string): Promise<(LocationData & { id: string }) | null> {
    return this.db.location.findFirst({
      where: { id, ...notDeleted },
      select: { id: true, name: true, code: true, address: true, timeZone: true },
    });
  }

  async locationNameTaken(name: string, exceptId?: string): Promise<boolean> {
    const rows = await this.db.location.findMany({
      where: { ...notDeleted, ...(exceptId ? { id: { not: exceptId } } : {}) },
      select: { name: true },
    });
    return rows.some((r) => r.name.toLowerCase() === name.toLowerCase());
  }

  async createLocation(data: LocationData): Promise<string> {
    const id = this.newId();
    await this.db.location.create({ data: { id, ...data } });
    return id;
  }

  async updateLocation(id: string, data: LocationData): Promise<void> {
    await this.db.location.update({ where: { id }, data });
  }

  async locationInUse(id: string): Promise<boolean> {
    return (await this.db.user.count({ where: { locationId: id, ...notDeleted } })) > 0;
  }

  async deleteLocation(id: string, at: Date): Promise<void> {
    await this.db.location.update({ where: { id }, data: { deletedAt: at } });
  }

  // --- teams ---

  async listTeams(): Promise<Team[]> {
    const rows = await this.db.team.findMany({
      where: notDeleted,
      orderBy: { name: 'asc' },
      select: {
        id: true,
        name: true,
        email: true,
        description: true,
        isActive: true,
        members: {
          where: { user: notDeleted },
          select: { isLead: true, user: { select: { displayName: true } } },
        },
      },
    });
    return rows.map(({ members, ...row }) => ({
      ...row,
      memberCount: members.length,
      leads: members.filter((m) => m.isLead).map((m) => m.user.displayName),
    }));
  }

  async findTeam(id: string): Promise<TeamDetail | null> {
    const row = await this.db.team.findFirst({
      where: { id, ...notDeleted },
      select: {
        id: true,
        name: true,
        email: true,
        description: true,
        isActive: true,
        members: {
          where: { user: notDeleted },
          select: {
            isLead: true,
            user: { select: { id: true, displayName: true, email: true, isActive: true } },
          },
        },
      },
    });
    if (!row) return null;
    const members = row.members
      .map((m) => ({
        userId: m.user.id,
        displayName: m.user.displayName,
        email: m.user.email,
        isActive: m.user.isActive,
        isLead: m.isLead,
      }))
      .sort((a, b) => a.displayName.localeCompare(b.displayName));
    return {
      id: row.id,
      name: row.name,
      email: row.email,
      description: row.description,
      isActive: row.isActive,
      memberCount: members.length,
      leads: members.filter((m) => m.isLead).map((m) => m.displayName),
      members,
    };
  }

  async teamNameTaken(name: string, exceptId?: string): Promise<boolean> {
    const rows = await this.db.team.findMany({
      where: { ...notDeleted, ...(exceptId ? { id: { not: exceptId } } : {}) },
      select: { name: true },
    });
    return rows.some((r) => r.name.toLowerCase() === name.toLowerCase());
  }

  async createTeam(data: TeamData): Promise<string> {
    const id = this.newId();
    await this.db.team.create({ data: { id, ...data } });
    return id;
  }

  async updateTeam(id: string, data: TeamData): Promise<void> {
    await this.db.team.update({ where: { id }, data });
  }

  async teamInUse(id: string): Promise<boolean> {
    return (await this.db.teamMember.count({ where: { teamId: id, user: notDeleted } })) > 0;
  }

  async deleteTeam(id: string, at: Date): Promise<void> {
    await this.db.team.update({ where: { id }, data: { deletedAt: at, isActive: false } });
  }

  /** Replace the member list in one transaction. */
  async replaceTeamMembers(
    teamId: string,
    members: readonly { userId: string; isLead: boolean }[],
  ): Promise<void> {
    await this.transaction(async (tx) => {
      await tx.teamMember.deleteMany({ where: { teamId } });
      if (members.length > 0) {
        await tx.teamMember.createMany({
          data: members.map((m) => ({ teamId, userId: m.userId, isLead: m.isLead })),
        });
      }
    });
  }

  // --- users (references only) ---

  /** Ids among `ids` that are existing, not deleted users. */
  async existingUserIds(ids: readonly string[]): Promise<Set<string>> {
    if (ids.length === 0) return new Set();
    const rows = await this.db.user.findMany({
      where: { id: { in: [...ids] }, ...notDeleted },
      select: { id: true },
    });
    return new Set(rows.map((r) => r.id));
  }

  private async userNames(ids: readonly (string | null)[]): Promise<Map<string, string>> {
    const wanted = [...new Set(ids.filter((id): id is string => id !== null))];
    if (wanted.length === 0) return new Map();
    const rows = await this.db.user.findMany({
      where: { id: { in: wanted } },
      select: { id: true, displayName: true },
    });
    return new Map(rows.map((r) => [r.id, r.displayName]));
  }
}
