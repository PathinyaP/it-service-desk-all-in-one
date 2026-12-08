import {
  ACCESS_IMPORT_COLUMNS,
  type AccessFinding,
  type AccessImportColumn,
  type AccessImportIssue,
  type AccessImportRow,
  type SystemAccountStatus,
} from '@itdesk/shared';

// Access import and reconciliation (docs/11 §3.3): pure planning, no writes.

export interface ImportUser {
  id: string;
  displayName: string;
  isActive: boolean;
}

export interface ImportAccount {
  id: string;
  accountName: string;
  userId: string | null;
  status: SystemAccountStatus;
  lastLoginAt: Date | null;
  /** Role ids with an active grant. */
  activeRoleIds: ReadonlySet<string>;
}

/** Everything the plan needs about the system and its users (loaded once). */
export interface AccessImportContext {
  /** Live accounts of the system by lower-case account name. */
  accounts: ReadonlyMap<string, ImportAccount>;
  /** Live roles of the system by lower-case name. */
  roles: ReadonlyMap<string, { id: string; name: string }>;
  /** Users on record by lower-case email and by lower-case employee ID. */
  usersByEmail: ReadonlyMap<string, ImportUser>;
  usersByEmployeeId: ReadonlyMap<string, ImportUser>;
  /** Users of the register accounts, by id. */
  usersById: ReadonlyMap<string, ImportUser>;
}

export interface PlannedAccessRow extends AccessImportRow {
  existing: ImportAccount | null;
  userId: string | null;
  /** Values to write; undefined = not in the file (left as is). */
  status: SystemAccountStatus | undefined;
  lastLoginAt: Date | undefined;
  addRoleIds: string[];
}

export type Mapping = Partial<Record<AccessImportColumn, string>>;
type FileRecord = { line: number; values: Record<string, string> };

/** Header names that usually mean each column (compared without case, spaces, `_` and `-`). */
const ALIASES: Record<AccessImportColumn, readonly string[]> = {
  accountName: ['accountname', 'account', 'username', 'login', 'loginname', 'samaccountname'],
  email: ['email', 'mail', 'emailaddress', 'upn', 'userprincipalname'],
  employeeId: ['employeeid', 'employeeno', 'employeenumber', 'empid', 'staffid'],
  roles: ['roles', 'role', 'groups', 'group', 'profile', 'profiles'],
  status: ['status', 'accountstatus', 'enabled', 'state'],
  lastLogin: ['lastlogin', 'lastlogon', 'lastsignin', 'lastlogindate', 'lastlogontimestamp'],
};
const squash = (header: string) => header.toLowerCase().replace(/[\s_-]/g, '');

/** Mapping when the caller sends none: each column takes the first header that looks like it. */
export function defaultMapping(header: readonly string[]): Mapping {
  const mapping: Mapping = {};
  for (const column of ACCESS_IMPORT_COLUMNS) {
    const found = header.find((h) => ALIASES[column].includes(squash(h)));
    if (found !== undefined) mapping[column] = found;
  }
  return mapping;
}

const ACTIVE_WORDS = new Set(['active', 'enabled', 'enable', 'true', 'yes', 'y', '1']);
const DISABLED_WORDS = new Set([
  'disabled',
  'disable',
  'inactive',
  'locked',
  'suspended',
  'false',
  'no',
  'n',
  '0',
]);
const REMOVED_WORDS = new Set(['removed', 'deleted']);

/** File status → register status; null when the word is not known. */
export function parseStatus(value: string): SystemAccountStatus | null {
  const word = value.trim().toLowerCase();
  if (ACTIVE_WORDS.has(word)) return 'ACTIVE';
  if (DISABLED_WORDS.has(word)) return 'DISABLED';
  if (REMOVED_WORDS.has(word)) return 'REMOVED';
  return null;
}

const DATE_TIME =
  /^(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)(Z|[+-]\d{2}:?\d{2})?)?$/;

/** ISO date or date-time (no zone = UTC); null when it is not one. */
export function parseLogin(value: string): Date | null {
  const match = DATE_TIME.exec(value.trim());
  if (!match) return null;
  const [, day, time, zone] = match;
  const date = new Date(`${day ?? ''}T${time ?? '00:00'}${zone ?? 'Z'}`);
  return Number.isNaN(date.getTime()) || !date.toISOString().startsWith(day ?? '') ? null : date;
}

const NO_LOGIN = new Set(['', '-', 'never', 'n/a', 'none']);
const day = (date: Date) => date.toISOString().slice(0, 10);

/**
 * Check every row, work out what it would change, and reconcile the file with the register.
 * Rows match register accounts by name (any case). A new account is created only when its user is
 * found by email or employee ID; otherwise the row is skipped and reported (`not_in_register`).
 * Nothing is revoked: grants and accounts missing from the file are findings only.
 */
export function planAccessImport(
  mapping: Mapping,
  records: readonly FileRecord[],
  ctx: AccessImportContext,
  dormantBefore: Date,
): { rows: PlannedAccessRow[]; findings: AccessFinding[] } {
  const seen = new Set<string>();
  const findings: AccessFinding[] = [];
  const rows = records.map(({ line, values }): PlannedAccessRow => {
    const issues: { code: AccessImportIssue; column: string }[] = [];
    const issue = (code: AccessImportIssue, column: string) => {
      issues.push({ code, column });
    };
    const cell = (column: AccessImportColumn): string | undefined => {
      const header = mapping[column];
      return header === undefined ? undefined : (values[header] ?? '').trim();
    };

    const accountName = cell('accountName') ?? '';
    const key = accountName.toLowerCase();
    if (accountName === '') issue('account_missing', 'accountName');
    else if (accountName.length > 200) issue('too_long', 'accountName');
    else if (seen.has(key)) issue('account_duplicate', 'accountName');
    seen.add(key);
    const existing = ctx.accounts.get(key) ?? null;

    const email = cell('email')?.toLowerCase() ?? '';
    const employeeId = cell('employeeId')?.toLowerCase() ?? '';
    const user = existing
      ? existing.userId
        ? (ctx.usersById.get(existing.userId) ?? null)
        : null
      : ((email ? ctx.usersByEmail.get(email) : undefined) ??
        (employeeId ? ctx.usersByEmployeeId.get(employeeId) : undefined) ??
        null);

    const statusText = cell('status');
    let status: SystemAccountStatus | undefined;
    if (statusText) {
      const parsed = parseStatus(statusText);
      if (parsed) status = parsed;
      else issue('status_invalid', 'status');
    }

    const loginText = cell('lastLogin');
    let lastLoginAt: Date | undefined;
    if (loginText !== undefined && !NO_LOGIN.has(loginText.toLowerCase())) {
      const parsed = parseLogin(loginText);
      if (parsed) lastLoginAt = parsed;
      else issue('date_invalid', 'lastLogin');
    }

    const roleText = cell('roles');
    const roleIds: string[] = [];
    for (const name of (roleText ?? '').split(/[;|,]/).map((r) => r.trim())) {
      if (name === '') continue;
      const role = ctx.roles.get(name.toLowerCase());
      if (role) roleIds.push(role.id);
      else issue('role_unknown', 'roles');
    }
    const addRoleIds = [...new Set(roleIds)].filter((id) => !existing?.activeRoleIds.has(id));

    let action: PlannedAccessRow['action'];
    if (issues.length > 0) action = 'error';
    else if (!existing) action = user ? 'create' : 'skip';
    else {
      const changed =
        (status !== undefined && status !== existing.status) ||
        (lastLoginAt !== undefined && lastLoginAt.getTime() !== existing.lastLoginAt?.getTime()) ||
        addRoleIds.length > 0;
      action = changed ? 'update' : 'unchanged';
    }

    if (action !== 'error') {
      if (action === 'skip') {
        findings.push({ kind: 'not_in_register', accountName, accountId: null, detail: null });
      }
      if (existing && roleText !== undefined) {
        for (const [, role] of ctx.roles) {
          if (existing.activeRoleIds.has(role.id) && !roleIds.includes(role.id)) {
            findings.push({
              kind: 'role_not_in_file',
              accountName,
              accountId: existing.id,
              detail: role.name,
            });
          }
        }
      }
      const finalStatus = status ?? existing?.status ?? 'ACTIVE';
      const login = lastLoginAt ?? existing?.lastLoginAt ?? null;
      if (finalStatus === 'ACTIVE' && action !== 'skip') {
        if (user && !user.isActive) {
          findings.push({
            kind: 'orphan',
            accountName,
            accountId: existing?.id ?? null,
            detail: user.displayName,
          });
        }
        if (login && login < dormantBefore) {
          findings.push({
            kind: 'dormant',
            accountName,
            accountId: existing?.id ?? null,
            detail: day(login),
          });
        }
      }
    }

    return {
      line,
      accountName,
      action,
      user: user ? { id: user.id, displayName: user.displayName } : null,
      addRoles: addRoleIds.map(
        (id) => [...ctx.roles.values()].find((r) => r.id === id)?.name ?? '',
      ),
      issues,
      existing,
      userId: user?.id ?? null,
      status,
      lastLoginAt,
      addRoleIds,
    };
  });

  for (const [key, account] of ctx.accounts) {
    if (!seen.has(key) && account.status !== 'REMOVED') {
      findings.push({
        kind: 'not_in_file',
        accountName: account.accountName,
        accountId: account.id,
        detail: null,
      });
    }
  }
  return { rows, findings };
}
