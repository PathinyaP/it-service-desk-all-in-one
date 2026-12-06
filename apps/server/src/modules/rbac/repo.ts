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
