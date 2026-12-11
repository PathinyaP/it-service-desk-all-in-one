import {
  DEFAULT_ROLES,
  PERMISSION_KEYS,
  PERMISSIONS,
  type Impact,
  type Priority,
  type StatusCategory,
  type Urgency,
} from '@itdesk/shared';
import type { Database } from './client.ts';
import { newId } from './ids.ts';
import { toJsonText } from './repo/base.ts';
import { seedCatalog } from './seed-catalog.ts';
import { seedAssetTypes } from './seed-assets.ts';
import { seedKnowledgeBase } from './seed-kb.ts';
import { THAI_HOLIDAYS } from './thai-holidays.ts';

/**
 * First-run defaults (docs/03-data-model.md §6). Idempotent: safe to run on every start/upgrade;
 * it only adds what is missing and never overwrites admin edits.
 *
 * Seeded by later milestones: starter KB articles (M8), demo data (setup wizard, M3).
 */
export interface SeedResult {
  statuses: number;
  priorityMatrix: number;
  languages: number;
  categories: number;
  calendars: number;
  holidays: number;
  slaPolicies: number;
  services: number;
  catalogItems: number;
  kbCategories: number;
  kbArticles: number;
  assetTypes: number;
  notificationRules: number;
  permissions: number;
  roles: number;
  rolePermissions: number;
}

const STATUSES: readonly {
  key: string;
  label: string;
  category: StatusCategory;
  isDefault?: boolean;
}[] = [
  { key: 'new', label: 'New', category: 'NEW', isDefault: true },
  { key: 'open', label: 'Open', category: 'OPEN' },
  { key: 'in_progress', label: 'In progress', category: 'OPEN' },
  { key: 'waiting_on_user', label: 'Waiting on user', category: 'PENDING' },
  { key: 'waiting_on_vendor', label: 'Waiting on vendor', category: 'PENDING' },
  // Requests wait here for their approval chain (docs/04-workflows.md §3).
  { key: 'pending_approval', label: 'Pending approval', category: 'PENDING' },
  { key: 'resolved', label: 'Resolved', category: 'RESOLVED' },
  { key: 'closed', label: 'Closed', category: 'CLOSED' },
  { key: 'cancelled', label: 'Cancelled', category: 'CANCELLED' },
];

/** Default matrix (docs/03-data-model.md §3): rows = impact, columns = urgency. */
export const DEFAULT_PRIORITY_MATRIX: Readonly<
  Record<Impact, Readonly<Record<Urgency, Priority>>>
> = {
  HIGH: { LOW: 'P3', MEDIUM: 'P2', HIGH: 'P1' },
  MEDIUM: { LOW: 'P4', MEDIUM: 'P3', HIGH: 'P2' },
  LOW: { LOW: 'P4', MEDIUM: 'P4', HIGH: 'P3' },
};

const CATEGORIES: readonly { name: string; icon: string; identityChecked?: string[] }[] = [
  { name: 'Hardware', icon: 'monitor' },
  { name: 'Software', icon: 'app-window' },
  {
    name: 'Account & Access',
    icon: 'key-round',
    // Sub-categories with "Identity check required" ticked (ADR-012).
    identityChecked: ['Password reset', 'Access request'],
  },
  { name: 'Network & Internet', icon: 'wifi' },
  { name: 'Email & Collaboration', icon: 'mail' },
  { name: 'Printing', icon: 'printer' },
  { name: 'Phone', icon: 'phone' },
  { name: 'Other', icon: 'circle-help' },
];

const OFFICE_HOURS = [{ start: '08:30', end: '17:30' }];
const DEFAULT_WORKING_HOURS = {
  mon: OFFICE_HOURS,
  tue: OFFICE_HOURS,
  wed: OFFICE_HOURS,
  thu: OFFICE_HOURS,
  fri: OFFICE_HOURS,
  sat: [],
  sun: [],
};

/**
 * Default SLA targets in business minutes (docs/04-workflows.md §4). A business day is the
 * seeded calendar's 9 hours (08:30–17:30), so 3 days = 1620 min.
 */
const DEFAULT_SLA_TARGETS: readonly (readonly [Priority, string, number])[] = [
  ['P1', 'FIRST_RESPONSE', 30],
  ['P1', 'RESOLUTION', 4 * 60],
  ['P2', 'FIRST_RESPONSE', 60],
  ['P2', 'RESOLUTION', 8 * 60],
  ['P3', 'FIRST_RESPONSE', 4 * 60],
  ['P3', 'RESOLUTION', 3 * 9 * 60],
  ['P4', 'FIRST_RESPONSE', 8 * 60],
  ['P4', 'RESOLUTION', 5 * 9 * 60],
];

/** [event, recipient type, channel] (packages/shared NOTIFY_EVENTS / NOTIFY_RECIPIENTS). */
const DEFAULT_NOTIFICATION_RULES: readonly (readonly [string, string, string])[] = [
  ...(['EMAIL', 'IN_APP'] as const).flatMap((channel) => [
    ['ticket.created', 'REQUESTER', channel] as const,
    ['ticket.created', 'TEAM_UNASSIGNED', channel] as const,
    ['ticket.assigned', 'ASSIGNEE', channel] as const,
    ['ticket.commented', 'REQUESTER', channel] as const,
    ['ticket.commented', 'ASSIGNEE', channel] as const,
    ['ticket.commented', 'WATCHERS', channel] as const,
    ['sla.warning', 'ASSIGNEE', channel] as const,
    ['sla.warning', 'TEAM_LEAD', channel] as const,
    ['sla.breached', 'ASSIGNEE', channel] as const,
    ['sla.breached', 'TEAM_LEAD', channel] as const,
  ]),
  ['ticket.mentioned', 'MENTIONED', 'IN_APP'],
  ['ticket.pending', 'REQUESTER', 'EMAIL'],
  ['ticket.resolved', 'REQUESTER', 'EMAIL'],
  ['approval.requested', 'APPROVER', 'EMAIL'],
  ['approval.over_budget', 'APPROVER', 'EMAIL'],
  ['approval.over_budget', 'APPROVER', 'IN_APP'],
  ['budget.renewal_due', 'OWNER', 'EMAIL'],
  ['budget.renewal_due', 'OWNER', 'IN_APP'],
];

export async function seedDefaults(database: Database): Promise<SeedResult> {
  const db = database.client;
  const result: SeedResult = {
    statuses: 0,
    priorityMatrix: 0,
    languages: 0,
    categories: 0,
    calendars: 0,
    holidays: 0,
    slaPolicies: 0,
    services: 0,
    catalogItems: 0,
    kbCategories: 0,
    kbArticles: 0,
    assetTypes: 0,
    notificationRules: 0,
    permissions: 0,
    roles: 0,
    rolePermissions: 0,
  };

  for (const [index, status] of STATUSES.entries()) {
    const exists = await db.status.findUnique({ where: { key: status.key } });
    if (exists) continue;
    await db.status.create({
      data: {
        id: newId(),
        key: status.key,
        label: status.label,
        category: status.category,
        sortOrder: (index + 1) * 10,
        isDefault: status.isDefault ?? false,
      },
    });
    result.statuses += 1;
  }

  for (const [impact, row] of Object.entries(DEFAULT_PRIORITY_MATRIX)) {
    for (const [urgency, priority] of Object.entries(row)) {
      const exists = await db.priorityMatrix.findUnique({
        where: { impact_urgency: { impact, urgency } },
      });
      if (exists) continue;
      await db.priorityMatrix.create({ data: { id: newId(), impact, urgency, priority } });
      result.priorityMatrix += 1;
    }
  }

  if (!(await db.language.findUnique({ where: { code: 'en' } }))) {
    await db.language.create({
      data: {
        code: 'en',
        nativeName: 'English',
        englishName: 'English',
        isEnabled: true,
        isDefault: true,
      },
    });
    result.languages += 1;
  }

  // Categories are seeded only on an empty table, so renamed/deleted ones do not come back.
  if ((await db.category.count()) === 0) {
    for (const [index, category] of CATEGORIES.entries()) {
      const id = newId();
      await db.category.create({
        data: { id, name: category.name, icon: category.icon, sortOrder: (index + 1) * 10 },
      });
      result.categories += 1;
      for (const [i, name] of (category.identityChecked ?? []).entries()) {
        await db.category.create({
          data: {
            id: newId(),
            parentId: id,
            name,
            sortOrder: (i + 1) * 10,
            identityCheckRequired: true,
          },
        });
        result.categories += 1;
      }
    }
  }

  if ((await db.businessCalendar.count()) === 0) {
    await db.businessCalendar.create({
      data: {
        id: newId(),
        name: 'Office hours',
        timeZone: 'Asia/Bangkok',
        workingHours: toJsonText(DEFAULT_WORKING_HOURS),
        isDefault: true,
      },
    });
    result.calendars += 1;
  }
  await seedHolidays(database, result, new Date().getUTCFullYear());

  // One catch-all policy with the default targets, only on an empty table.
  const calendar = await db.businessCalendar.findFirst({ where: { isDefault: true } });
  if (calendar && (await db.slaPolicy.count()) === 0) {
    const policyId = newId();
    await db.slaPolicy.create({
      data: {
        id: policyId,
        name: 'Standard',
        sortOrder: 10,
        calendarId: calendar.id,
        conditions: toJsonText({}),
        escalations: toJsonText({}),
      },
    });
    for (const [priority, metric, targetMinutes] of DEFAULT_SLA_TARGETS) {
      await db.slaTarget.create({
        data: { id: newId(), policyId, priority, metric, targetMinutes, warnPercent: 75 },
      });
    }
    result.slaPolicies += 1;
  }

  // After categories: sample items link to them by name.
  [result.services, result.catalogItems] = await seedCatalog(database);
  [result.kbCategories, result.kbArticles] = await seedKnowledgeBase(database);
  result.assetTypes = await seedAssetTypes(database);

  // Default recipients and channels of docs/04-workflows.md §6, per event and only for an event
  // that never had a rule (deleted ones count): new events get theirs on existing installs, and
  // rules an admin removed stay removed.
  const known = new Set(
    (await db.notificationRule.findMany({ select: { event: true }, distinct: ['event'] })).map(
      (r) => r.event,
    ),
  );
  for (const [index, [event, recipientType, channel]] of DEFAULT_NOTIFICATION_RULES.entries()) {
    if (!known.has(event)) {
      await db.notificationRule.create({
        data: {
          id: newId(),
          name: `${event} → ${recipientType.toLowerCase()} (${channel.toLowerCase()})`,
          event,
          recipientType,
          channel,
          sortOrder: (index + 1) * 10,
        },
      });
      result.notificationRules += 1;
    }
  }
  await seedRbac(database, result);
  return result;
}

/**
 * Thai holidays for this year and next (when the list has them) into the default calendar. A year
 * that already has any holiday is left alone, so admin deletions stay deleted.
 */
export async function seedHolidays(
  database: Database,
  result: SeedResult,
  year: number,
): Promise<void> {
  const db = database.client;
  const calendar = await db.businessCalendar.findFirst({
    where: { isDefault: true, deletedAt: null },
  });
  if (!calendar) return;
  for (const y of [year, year + 1]) {
    const list = THAI_HOLIDAYS[y];
    if (!list) continue;
    const range = { gte: new Date(Date.UTC(y, 0, 1)), lt: new Date(Date.UTC(y + 1, 0, 1)) };
    if ((await db.holiday.count({ where: { calendarId: calendar.id, date: range } })) > 0) continue;
    for (const [date, name] of list) {
      await db.holiday.create({
        data: { id: newId(), calendarId: calendar.id, date: new Date(`${date}T00:00:00Z`), name },
      });
      result.holidays += 1;
    }
  }
}

/**
 * Mirror permission constants into `Permission` and create the system roles. On upgrades, a
 * permission that is new in this release is added to the default roles that include it; admin
 * removals of older permissions are kept. `admin` always holds every permission so an install can
 * never lock itself out of role management.
 */
async function seedRbac(database: Database, result: SeedResult): Promise<void> {
  const db = database.client;
  const known = new Set(
    (await db.permission.findMany({ select: { key: true } })).map((p) => p.key),
  );
  const added = new Set<string>();
  for (const key of PERMISSION_KEYS) {
    const { module, description } = PERMISSIONS[key];
    if (known.has(key)) {
      await db.permission.update({ where: { key }, data: { module, description } });
      continue;
    }
    await db.permission.create({ data: { key, module, description } });
    added.add(key);
    result.permissions += 1;
  }

  for (const [roleKey, definition] of Object.entries(DEFAULT_ROLES)) {
    let role = await db.role.findUnique({ where: { key: roleKey } });
    let wanted: readonly string[];
    if (!role) {
      role = await db.role.create({
        data: {
          id: newId(),
          key: roleKey,
          name: definition.name,
          description: definition.description,
          isSystem: true,
        },
      });
      result.roles += 1;
      wanted = definition.permissions;
    } else if (role.deletedAt) {
      continue;
    } else {
      wanted =
        roleKey === 'admin'
          ? PERMISSION_KEYS
          : definition.permissions.filter((key) => added.has(key));
    }
    const has = new Set(
      (
        await db.rolePermission.findMany({
          where: { roleId: role.id },
          select: { permissionKey: true },
        })
      ).map((rp) => rp.permissionKey),
    );
    const missing = wanted.filter((key) => !has.has(key));
    if (missing.length > 0) {
      await db.rolePermission.createMany({
        data: missing.map((permissionKey) => ({ roleId: role.id, permissionKey })),
      });
      result.rolePermissions += missing.length;
    }
  }
}
