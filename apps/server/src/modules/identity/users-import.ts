import {
  isValidTimeZone,
  USER_IMPORT_COLUMNS,
  type UserImportColumn,
  type UserImportIssue,
  type UserImportRow,
} from '@itdesk/shared';
import { z } from 'zod';
import type { EditableUser, UserData } from './users-repo.ts';

/** Everything the import needs to know about the current data (loaded once). */
export interface ImportContext {
  /** Existing users by lower-case email. */
  users: ReadonlyMap<string, EditableUser>;
  /** Department / location ids by lower-case code and by lower-case name. */
  departments: ReadonlyMap<string, string>;
  locations: ReadonlyMap<string, string>;
  /** Roles by key. */
  roles: ReadonlyMap<string, { id: string; permissions: readonly string[] }>;
  /** Role ids the caller may give or take away (holds all their permissions). */
  grantableRoleIds: ReadonlySet<string>;
  locales: readonly string[];
  defaultLocale: string;
  defaultTimeZone: string;
}

export interface PlannedRow extends UserImportRow {
  /** Columns to write (create: all; update: the changed ones). */
  data: Partial<UserData>;
  /** New role list when the `roles` column is present and differs. */
  roleIds: string[] | undefined;
  /** Manager email, resolved when applying (may be a user created by the same file). */
  managerEmail: string | null | undefined;
  existingId: string | null;
}

const emailSchema = z.email();
const MAX: Partial<Record<UserImportColumn, number>> = {
  displayName: 200,
  firstName: 100,
  lastName: 100,
  jobTitle: 200,
  phone: 50,
  employeeId: 100,
};
const TRUE = new Set(['true', 'yes', 'y', '1']);
const FALSE = new Set(['false', 'no', 'n', '0']);

/** Header names that are not import columns (case-sensitive like the template). */
export function unknownColumns(header: readonly string[]): string[] {
  return header.filter((h) => !(USER_IMPORT_COLUMNS as readonly string[]).includes(h));
}

/**
 * Check every row and work out what it would do. Pure: no writes. Only columns present in the
 * file are applied; on update, empty optional cells clear the field.
 */
export function planImport(
  header: readonly string[],
  records: readonly { line: number; values: Record<string, string> }[],
  ctx: ImportContext,
): PlannedRow[] {
  const has = (column: UserImportColumn) => header.includes(column);
  const fileEmails = new Set(
    records.map((r) => (r.values.email ?? '').toLowerCase()).filter((e) => e !== ''),
  );
  const seen = new Set<string>();

  return records.map(({ line, values }) => {
    const issues: { code: UserImportIssue; column: string }[] = [];
    const issue = (code: UserImportIssue, column: string) => {
      issues.push({ code, column });
    };
    const cell = (column: UserImportColumn): string => values[column] ?? '';
    const text = (column: UserImportColumn): string | null => {
      const value = cell(column);
      const max = MAX[column];
      if (max !== undefined && Array.from(value).length > max) issue('too_long', column);
      return value === '' ? null : value;
    };

    const email = cell('email').toLowerCase();
    if (email === '') issue('email_missing', 'email');
    else if (!emailSchema.safeParse(email).success) issue('email_invalid', 'email');
    else if (seen.has(email)) issue('email_duplicate', 'email');
    seen.add(email);
    const existing = ctx.users.get(email) ?? null;

    const wanted: Partial<UserData> = {};
    if (has('displayName') || !existing) {
      const name = text('displayName');
      if (name === null) issue('name_missing', 'displayName');
      else wanted.displayName = name;
    }
    for (const column of ['firstName', 'lastName', 'jobTitle', 'phone', 'employeeId'] as const) {
      if (has(column)) wanted[column] = text(column);
    }
    if (has('department')) {
      const value = cell('department');
      const id = value === '' ? null : (ctx.departments.get(value.toLowerCase()) ?? undefined);
      if (id === undefined) issue('department_unknown', 'department');
      else wanted.departmentId = id;
    }
    if (has('location')) {
      const value = cell('location');
      const id = value === '' ? null : (ctx.locations.get(value.toLowerCase()) ?? undefined);
      if (id === undefined) issue('location_unknown', 'location');
      else wanted.locationId = id;
    }
    let managerEmail: string | null | undefined;
    if (has('manager')) {
      const value = cell('manager').toLowerCase();
      if (value === '') managerEmail = null;
      else if (value === email || !(ctx.users.has(value) || fileEmails.has(value))) {
        issue('manager_unknown', 'manager');
      } else managerEmail = value;
    }
    if (has('locale') && cell('locale') !== '') {
      const locale = cell('locale');
      if (ctx.locales.includes(locale)) wanted.locale = locale;
      else issue('locale_unknown', 'locale');
    }
    if (has('timeZone') && cell('timeZone') !== '') {
      const zone = cell('timeZone');
      if (isValidTimeZone(zone)) wanted.timeZone = zone;
      else issue('time_zone_unknown', 'timeZone');
    }
    if (has('active') && cell('active') !== '') {
      const value = cell('active').toLowerCase();
      if (TRUE.has(value)) wanted.isActive = true;
      else if (FALSE.has(value)) wanted.isActive = false;
      else issue('active_invalid', 'active');
    }

    let roleIds: string[] | undefined;
    if (has('roles')) {
      const keys = [
        ...new Set(
          cell('roles')
            .split(/[;|]/)
            .map((k) => k.trim())
            .filter((k) => k !== ''),
        ),
      ];
      const ids: string[] = [];
      for (const key of keys) {
        const role = ctx.roles.get(key);
        if (role) ids.push(role.id);
        else issue('role_unknown', 'roles');
      }
      const before = existing?.roleIds ?? [];
      const changed = [
        ...ids.filter((id) => !before.includes(id)),
        ...before.filter((id) => !ids.includes(id)),
      ];
      if (changed.some((id) => !ctx.grantableRoleIds.has(id))) issue('role_not_allowed', 'roles');
      roleIds = changed.length > 0 ? ids.sort() : undefined;
    }

    if (issues.length > 0) {
      return {
        line,
        email,
        action: 'error',
        issues,
        data: {},
        roleIds,
        managerEmail,
        existingId: existing?.id ?? null,
      };
    }
    if (!existing) {
      const data: UserData = {
        email,
        displayName: wanted.displayName ?? email,
        firstName: wanted.firstName ?? null,
        lastName: wanted.lastName ?? null,
        jobTitle: wanted.jobTitle ?? null,
        phone: wanted.phone ?? null,
        employeeId: wanted.employeeId ?? null,
        departmentId: wanted.departmentId ?? null,
        locationId: wanted.locationId ?? null,
        managerId: null,
        isVip: false,
        accessUntil: null,
        locale: wanted.locale ?? ctx.defaultLocale,
        timeZone: wanted.timeZone ?? ctx.defaultTimeZone,
        isActive: wanted.isActive ?? true,
      };
      return {
        line,
        email,
        action: 'create',
        issues,
        data,
        roleIds: roleIds ?? [],
        managerEmail,
        existingId: null,
      };
    }
    const data: Partial<UserData> = {};
    for (const [key, value] of Object.entries(wanted) as [keyof UserData, unknown][]) {
      if (existing[key] !== value) (data as Record<string, unknown>)[key] = value;
    }
    const managerId =
      managerEmail === undefined
        ? undefined
        : managerEmail === null
          ? null
          : ctx.users.get(managerEmail)?.id;
    const managerChanged =
      managerEmail !== undefined && (managerId === undefined || managerId !== existing.managerId);
    const changed = Object.keys(data).length > 0 || roleIds !== undefined || managerChanged;
    return {
      line,
      email,
      action: changed ? 'update' : 'unchanged',
      issues,
      data,
      roleIds,
      managerEmail: managerChanged ? managerEmail : undefined,
      existingId: existing.id,
    };
  });
}
