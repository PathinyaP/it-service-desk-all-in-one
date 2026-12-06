import { BaseRepository, notDeleted } from '@itdesk/db';

/** Columns a user may change on their own profile. */
export interface ProfileData {
  displayName: string;
  phone: string | null;
  locale: string;
  timeZone: string;
}

export interface ProfileRow extends ProfileData {
  id: string;
  email: string | null;
  firstName: string | null;
  lastName: string | null;
  jobTitle: string | null;
  departmentName: string | null;
  locationName: string | null;
  managerName: string | null;
  roles: { key: string; name: string }[];
  teams: { id: string; name: string }[];
}

/** The signed-in user's own profile and preferences (`/api/v1/me`). */
export class ProfileRepository extends BaseRepository {
  async find(userId: string): Promise<ProfileRow | null> {
    const row = await this.db.user.findFirst({
      where: { id: userId, ...notDeleted },
      select: {
        id: true,
        email: true,
        displayName: true,
        firstName: true,
        lastName: true,
        jobTitle: true,
        phone: true,
        locale: true,
        timeZone: true,
        department: { select: { name: true } },
        location: { select: { name: true } },
        manager: { select: { displayName: true } },
        roles: {
          where: { role: notDeleted },
          select: { role: { select: { key: true, name: true } } },
        },
        teams: {
          where: { team: notDeleted },
          select: { team: { select: { id: true, name: true } } },
        },
      },
    });
    if (!row) return null;
    const { department, location, manager, roles, teams, ...rest } = row;
    return {
      ...rest,
      departmentName: department?.name ?? null,
      locationName: location?.name ?? null,
      managerName: manager?.displayName ?? null,
      roles: roles.map((r) => r.role).sort((a, b) => a.name.localeCompare(b.name)),
      teams: teams.map((t) => t.team).sort((a, b) => a.name.localeCompare(b.name)),
    };
  }

  async update(userId: string, data: Partial<ProfileData>): Promise<void> {
    await this.db.user.update({ where: { id: userId }, data });
  }

  /** Stored preference values (JSON text) whose key starts with `prefix`. */
  async preferences(userId: string, prefix: string): Promise<Map<string, string>> {
    const rows = await this.db.userPreference.findMany({
      where: { userId, key: { startsWith: prefix } },
      select: { key: true, value: true },
    });
    return new Map(rows.map((row) => [row.key, row.value]));
  }

  /** Insert or replace preferences, all in one transaction. */
  async setPreferences(
    userId: string,
    entries: readonly [key: string, value: string][],
  ): Promise<void> {
    await this.transaction(async (tx) => {
      for (const [key, value] of entries) {
        await tx.userPreference.upsert({
          where: { userId_key: { userId, key } },
          create: { id: this.newId(), userId, key, value },
          update: { value },
        });
      }
    });
  }
}
