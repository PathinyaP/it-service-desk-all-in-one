import { isoDateSchema, type AssetFieldDef } from '@itdesk/shared';
import type { AssetData, EventData } from './repo.ts';

export type CustomFieldIssue = {
  code: 'field_unknown' | 'field_invalid' | 'field_required';
  key: string;
};

const NUMBER = /^-?\d+(\.\d+)?$/;

/**
 * Check custom field values against a type's fields. Empty values are dropped (not stored).
 * Pure: the API turns an issue into 400 `invalid_custom_field`, the import into row issues.
 */
export function checkCustomFields(
  fields: readonly AssetFieldDef[],
  values: Readonly<Record<string, string>>,
): { values: Record<string, string>; issues: CustomFieldIssue[] } {
  const issues: CustomFieldIssue[] = [];
  const clean: Record<string, string> = {};
  for (const [key, raw] of Object.entries(values)) {
    const value = raw.trim();
    if (value === '') continue;
    const field = fields.find((f) => f.key === key);
    if (!field) {
      issues.push({ code: 'field_unknown', key });
      continue;
    }
    const ok =
      field.kind === 'number'
        ? NUMBER.test(value)
        : field.kind === 'date'
          ? isoDateSchema.safeParse(value).success
          : field.kind === 'choice'
            ? field.options.includes(value)
            : true;
    if (ok) clean[key] = value;
    else issues.push({ code: 'field_invalid', key });
  }
  for (const field of fields) {
    if (
      field.required &&
      clean[field.key] === undefined &&
      !issues.some((i) => i.key === field.key)
    ) {
      issues.push({ code: 'field_required', key: field.key });
    }
  }
  return { values: clean, issues };
}

/** Fields that hold ids; the history shows the name the caller looks up. */
const ID_FIELDS = new Set<keyof AssetData>(['typeId', 'locationId', 'vendorId']);

/**
 * History events for a create (`before` null) or an update. Assignment and status get their own
 * kinds; every other changed column (and custom field `cf.<key>`) is a FIELD_CHANGED event.
 * `names` turns user, type and location ids into readable names for the history.
 */
export function assetEvents(
  before: AssetData | null,
  after: AssetData,
  names: ReadonlyMap<string, string>,
  note: string | null = null,
): EventData[] {
  const name = (id: string | null) => (id === null ? null : (names.get(id) ?? id));
  const events: EventData[] = [];
  const add = (e: Omit<EventData, 'note'>) => events.push({ ...e, note });
  if (before === null) {
    add({ kind: 'CREATED', field: null, oldValue: null, newValue: after.assetTag });
    if (after.assignedToId) {
      add({ kind: 'ASSIGNED', field: null, oldValue: null, newValue: name(after.assignedToId) });
    }
    return events;
  }

  if (before.assignedToId !== after.assignedToId) {
    add({
      kind: after.assignedToId ? 'ASSIGNED' : 'RETURNED',
      field: null,
      oldValue: name(before.assignedToId),
      newValue: name(after.assignedToId),
    });
  }
  if (before.status !== after.status) {
    add({
      kind: 'STATUS_CHANGED',
      field: 'status',
      oldValue: before.status,
      newValue: after.status,
    });
  }
  for (const key of Object.keys(after) as (keyof AssetData)[]) {
    if (key === 'assignedToId' || key === 'status' || key === 'customFields') continue;
    const [old, now] = [before[key], after[key]];
    if (old === now) continue;
    add({
      kind: 'FIELD_CHANGED',
      field: key,
      oldValue: ID_FIELDS.has(key) ? name(old) : old,
      newValue: ID_FIELDS.has(key) ? name(now) : now,
    });
  }
  const keys = new Set([...Object.keys(before.customFields), ...Object.keys(after.customFields)]);
  for (const key of [...keys].sort()) {
    const [old, now] = [before.customFields[key] ?? null, after.customFields[key] ?? null];
    if (old !== now)
      add({ kind: 'FIELD_CHANGED', field: `cf.${key}`, oldValue: old, newValue: now });
  }
  return events;
}
