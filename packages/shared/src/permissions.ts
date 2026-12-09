/**
 * Permission keys (docs/01-requirements-v1.md §2, docs/11-it-audit.md §5). Code constants; the
 * seed mirrors them into the `Permission` table for the admin roles matrix.
 *
 * Naming: `<area>.<action>[.<scope>]`. Scoped families end in `.own` / `.team` / `.all`; the
 * widest one held wins (see `scopeFor`). Deny by default: a route without a matching permission
 * is refused.
 */
export const PERMISSIONS = {
  // Tickets
  'ticket.create': { module: 'tickets', description: 'Submit tickets and requests' },
  'ticket.read.own': { module: 'tickets', description: 'See tickets you requested' },
  'ticket.read.team': { module: 'tickets', description: "See your teams' tickets" },
  'ticket.read.all': { module: 'tickets', description: 'See all tickets' },
  'ticket.update.team': { module: 'tickets', description: "Work on your teams' tickets" },
  'ticket.update.all': { module: 'tickets', description: 'Work on any ticket' },
  'ticket.assign.team': { module: 'tickets', description: 'Assign tickets within your teams' },
  'ticket.assign.all': { module: 'tickets', description: 'Assign any ticket to anyone' },
  'ticket.internal.read': { module: 'tickets', description: 'Read internal notes' },
  'ticket.internal.write': { module: 'tickets', description: 'Write internal notes' },
  'ticket.merge': { module: 'tickets', description: 'Merge and link tickets' },
  'ticket.delete': { module: 'tickets', description: 'Delete tickets (spam)' },
  'canned.manage': { module: 'tickets', description: 'Manage shared canned responses' },

  // Approvals
  'approval.decide': {
    module: 'approvals',
    description: 'Approve or reject requests assigned to you',
  },

  // Knowledge base
  'kb.read.internal': { module: 'kb', description: 'Read internal articles' },
  'kb.write': { module: 'kb', description: 'Write article drafts' },
  'kb.publish': { module: 'kb', description: 'Review and publish articles' },

  // Assets
  'asset.read.own': { module: 'assets', description: 'See assets assigned to you' },
  'asset.read.all': { module: 'assets', description: 'See all assets' },
  'asset.write': { module: 'assets', description: 'Create, update and assign assets' },

  // Reports
  'report.read.team': { module: 'reports', description: 'Dashboards for your teams' },
  'report.read.all': { module: 'reports', description: 'Dashboards for the whole desk' },
  'report.export': { module: 'reports', description: 'Export reports (CSV/XLSX)' },

  // People & organisation
  'user.read': { module: 'org', description: 'Look up users (directory)' },
  'user.manage': {
    module: 'org',
    description: 'Create, import, deactivate users; reset passwords',
  },
  'role.manage': { module: 'rbac', description: 'Edit roles and permissions' },
  'org.manage': { module: 'org', description: 'Manage departments, locations and teams' },

  // Administration
  'settings.read': { module: 'settings', description: 'View settings' },
  'settings.write': { module: 'settings', description: 'Change general and branding settings' },
  'settings.security.write': { module: 'settings', description: 'Change security settings' },
  'settings.servicedesk.write': {
    module: 'settings',
    description: 'Statuses, categories, priorities, catalogue, forms',
  },
  'settings.sla.write': { module: 'settings', description: 'SLA policies and business hours' },
  'settings.channels.write': { module: 'settings', description: 'Email and Teams channels' },
  'settings.templates.write': { module: 'settings', description: 'Notification templates' },
  'settings.automation.write': { module: 'settings', description: 'Automation rules' },
  'settings.languages.write': { module: 'settings', description: 'Languages and translations' },
  'apitoken.manage': { module: 'identity', description: 'Create and revoke API tokens' },
  'data.export': { module: 'data', description: 'Full data export, user export/forget, backup' },
  'auditlog.read': { module: 'audit', description: 'View and export the audit log' },

  // IT audit & access governance (docs/11-it-audit.md §5)
  'audit.system.read': { module: 'access', description: 'See the system register' },
  'audit.system.write': { module: 'access', description: 'Edit systems and system roles' },
  'audit.access.read': { module: 'access', description: 'See accounts and access grants' },
  'audit.access.write': { module: 'access', description: 'Record grants, revokes and imports' },
  'audit.review.manage': { module: 'access', description: 'Run access review campaigns' },
  'audit.review.decide': {
    module: 'access',
    description: 'Decide access review items assigned to you',
  },
  'audit.reports.read': { module: 'access', description: 'Audit reports and evidence exports' },

  // IT budget & expense control (docs/12-it-budget.md §5)
  'budget.read': { module: 'budget', description: 'View budget plans, lines and budget reports' },
  'budget.manage': {
    module: 'budget',
    description: 'Edit draft plans and lines, request transfers, cost categories, budget settings',
  },
  'budget.approve': { module: 'budget', description: 'Approve plans and transfers, lock a year' },
  'expense.read': { module: 'budget', description: 'View expenses and recurring costs' },
  'expense.manage': {
    module: 'budget',
    description: 'Create, change and void expenses, imports, recurring costs, vendors',
  },
} as const satisfies Record<string, { module: string; description: string }>;

export type Permission = keyof typeof PERMISSIONS;
export const PERMISSION_KEYS = Object.keys(PERMISSIONS) as Permission[];

export function isPermission(key: string): key is Permission {
  return Object.hasOwn(PERMISSIONS, key);
}

// --- scopes ---

export const SCOPES = ['own', 'team', 'all'] as const;
export type Scope = (typeof SCOPES)[number];

/** Families that come in `.own/.team/.all` variants. */
export type ScopedFamily = {
  [K in Permission]: K extends `${infer F}.${Scope}` ? F : never;
}[Permission];

/**
 * The widest scope held for a family, or null. `scopeFor(perms, 'ticket.read')` → 'all' when the
 * user has `ticket.read.all`, 'team' with `ticket.read.team`, …
 */
export function scopeFor(granted: ReadonlySet<string>, family: ScopedFamily): Scope | null {
  for (const scope of ['all', 'team', 'own'] as const) {
    if (granted.has(`${family}.${scope}`)) return scope;
  }
  return null;
}

/** Who a row belongs to, for row-level checks (IDOR protection, docs/06-security.md). */
export interface RowOwnership {
  /** Users who own the row (requester, "on behalf of", assignee …). */
  userIds: readonly (string | null | undefined)[];
  /** Teams the row belongs to. */
  teamIds: readonly (string | null | undefined)[];
}

export interface Actor {
  userId: string;
  teamIds: readonly string[];
}

/** True if `scope` lets `actor` reach a row owned as described. */
export function scopeAllows(scope: Scope | null, actor: Actor, row: RowOwnership): boolean {
  switch (scope) {
    case 'all':
      return true;
    case 'team':
      return (
        row.teamIds.some((id) => id != null && actor.teamIds.includes(id)) ||
        row.userIds.includes(actor.userId)
      );
    case 'own':
      return row.userIds.includes(actor.userId);
    case null:
      return false;
  }
}

// --- default roles ---

export interface RoleDefinition {
  name: string;
  description: string;
  permissions: readonly Permission[];
}

// Review decisions are limited to the items assigned to the user (system owners, managers).
const REQUESTER: readonly Permission[] = [
  'ticket.create',
  'ticket.read.own',
  'asset.read.own',
  'audit.review.decide',
];

const AGENT: readonly Permission[] = [
  ...REQUESTER,
  'ticket.read.team',
  'ticket.update.team',
  'ticket.internal.read',
  'ticket.internal.write',
  'ticket.merge',
  'kb.read.internal',
  'kb.write',
  'asset.read.all',
  'asset.write',
  'user.read',
  'audit.system.read',
  'audit.access.read',
];

/**
 * Seeded system roles (docs/01-requirements-v1.md §2). Admins may change their permissions; the
 * seed never overwrites those edits, it only adds permissions that are new in a release.
 */
export const DEFAULT_ROLES = {
  requester: {
    name: 'End user',
    description: 'Portal: submit and track own tickets, read the knowledge base',
    permissions: REQUESTER,
  },
  approver: {
    name: 'Approver',
    description: 'Approve or reject requests assigned to them',
    permissions: [...REQUESTER, 'approval.decide'],
  },
  agent: {
    name: 'Agent',
    description: 'Work tickets of their teams, internal notes, KB drafts, assets',
    permissions: AGENT,
  },
  team_lead: {
    name: 'Team lead',
    description: 'Agent + assign within team, team reports, approve KB',
    permissions: [
      ...AGENT,
      'ticket.assign.team',
      'report.read.team',
      'kb.publish',
      'canned.manage',
    ],
  },
  admin: {
    name: 'Admin',
    description: 'All settings, users, roles, channels, SLA, catalogue, data export',
    permissions: PERMISSION_KEYS,
  },
  auditor: {
    name: 'Auditor (read-only)',
    description: 'Read everything, change nothing',
    permissions: [
      'ticket.read.all',
      'ticket.internal.read',
      'kb.read.internal',
      'asset.read.all',
      'report.read.all',
      'report.export',
      'user.read',
      'settings.read',
      'auditlog.read',
      'audit.system.read',
      'audit.access.read',
      'audit.reports.read',
      'budget.read',
      'expense.read',
    ],
  },
  budget_admin: {
    name: 'Budget admin',
    description: 'IT budget plans, approvals, expenses, recurring costs and budget reports',
    permissions: [
      'budget.read',
      'budget.manage',
      'budget.approve',
      'expense.read',
      'expense.manage',
    ],
  },
  finance_viewer: {
    name: 'Finance viewer',
    description: 'Read IT budgets, expenses, recurring costs and budget reports',
    permissions: ['budget.read', 'expense.read'],
  },
} as const satisfies Record<string, RoleDefinition>;

export type DefaultRoleKey = keyof typeof DEFAULT_ROLES;
