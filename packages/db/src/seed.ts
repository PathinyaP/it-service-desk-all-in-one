import type { Impact, Priority, StatusCategory, Urgency } from '@itdesk/shared';
import type { Database } from './client.ts';
import { newId } from './ids.ts';
import { toJsonText } from './repo/base.ts';

/**
 * First-run defaults (docs/03-data-model.md §6). Idempotent: safe to run on every start/upgrade;
 * it only adds what is missing and never overwrites admin edits.
 *
 * Seeded by later milestones: roles + permissions (M2), Thai holidays (M6), catalogue (M7),
 * starter KB articles (M8), demo data (setup wizard, M3).
 */
export interface SeedResult {
  statuses: number;
  priorityMatrix: number;
  languages: number;
  categories: number;
  calendars: number;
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

  return result;
}
