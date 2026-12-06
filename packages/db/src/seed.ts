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

/**
 * First-run defaults (docs/03-data-model.md §6). Idempotent: safe to run on every start/upgrade;
 * it only adds what is missing and never overwrites admin edits.
 *
 * Seeded by later milestones: Thai holidays (M6), catalogue (M7),
 * starter KB articles (M8), demo data (setup wizard, M3).
 */
export interface SeedResult {
  statuses: number;
  priorityMatrix: number;
  languages: number;
  categories: number;
  calendars: number;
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

const CATEGORIES: readonly { name: string; icon: string }[] = [
  { name: 'Hardware', icon: 'monitor' },
  { name: 'Software', icon: 'app-window' },
  { name: 'Account & Access', icon: 'key-round' },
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

export async function seedDefaults(database: Database): Promise<SeedResult> {
  const db = database.client;
  const result: SeedResult = {
    statuses: 0,
    priorityMatrix: 0,
    languages: 0,
    categories: 0,
    calendars: 0,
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
      await db.category.create({
        data: {
          id: newId(),
          name: category.name,
          icon: category.icon,
          sortOrder: (index + 1) * 10,
        },
      });
      result.categories += 1;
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

  await seedRbac(database, result);
  return result;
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
