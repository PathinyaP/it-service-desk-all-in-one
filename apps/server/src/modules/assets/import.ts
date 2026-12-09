import {
  ASSET_COST_PATTERN,
  ASSET_CURRENCY_PATTERN,
  ASSET_CUSTOM_COLUMN_PREFIX,
  ASSET_IMPORT_COLUMNS,
  ASSET_STATUS,
  isoDateSchema,
  type AssetImportIssue,
  type AssetImportRow,
  type AssetStatus,
} from '@itdesk/shared';
import type { AssetData, AssetRow, TypeRow } from './repo.ts';
import { checkCustomFields } from './rules.ts';

/** Everything the import needs to know about the current data (loaded once). */
export interface ImportContext {
  /** Live assets by tag. */
  assets: ReadonlyMap<string, AssetRow>;
  /** Types by lower-case key and by lower-case name. */
  types: ReadonlyMap<string, TypeRow>;
  /** Active user ids by lower-case email. */
  users: ReadonlyMap<string, string>;
  /** Location ids by lower-case code and by lower-case name. */
  locations: ReadonlyMap<string, string>;
  /** Vendor ids by lower-case name and by tax ID. */
  vendors: ReadonlyMap<string, string>;
}

export interface PlannedRow extends AssetImportRow {
  data: AssetData;
  existing: AssetRow | null;
}

type Record_ = { line: number; values: Record<string, string> };

const TEXT_MAX = { manufacturer: 200, model: 200, serialNumber: 200, vendor: 200, notes: 10_000 };

/** Import columns a mapping may name: the fixed ones and `cf.<key>`. */
export function isImportColumn(column: string): boolean {
  return (
    (ASSET_IMPORT_COLUMNS as readonly string[]).includes(column) ||
    /^cf\.[a-z][a-zA-Z0-9_]{0,49}$/.test(column)
  );
}

/** Mapping when the caller sends none: headers that are import column names map to themselves. */
export function defaultMapping(header: readonly string[]): Record<string, string> {
  return Object.fromEntries(header.filter(isImportColumn).map((h) => [h, h]));
}

/** The export guards formulas with a leading `'`; take it off again so a file round-trips. */
function unguard(value: string): string {
  return /^'[=+\-@]/.test(value) ? value.slice(1) : value;
}

/**
 * Check every row and work out what it would do. Pure: no writes. Rows match existing assets by
 * tag; only mapped columns are applied, and on update an empty optional cell clears the field.
 */
export function planImport(
  mapping: Readonly<Record<string, string>>,
  records: readonly Record_[],
  ctx: ImportContext,
): PlannedRow[] {
  const seen = new Set<string>();
  return records.map(({ line, values }) => {
    const issues: { code: AssetImportIssue; column: string }[] = [];
    const issue = (code: AssetImportIssue, column: string) => {
      issues.push({ code, column });
    };
    /** Cell of a mapped column, or undefined when the column is not imported. */
    const cell = (column: string): string | undefined => {
      const header = mapping[column];
      return header === undefined ? undefined : unguard((values[header] ?? '').trim());
    };

    const assetTag = cell('assetTag') ?? '';
    if (assetTag === '') issue('tag_missing', 'assetTag');
    else if (assetTag.length > 100) issue('too_long', 'assetTag');
    else if (seen.has(assetTag)) issue('tag_duplicate', 'assetTag');
    seen.add(assetTag);
    const existing = ctx.assets.get(assetTag) ?? null;

    const data: AssetData = existing
      ? {
          assetTag,
          name: existing.name,
          typeId: existing.typeId,
          status: existing.status,
          manufacturer: existing.manufacturer,
          model: existing.model,
          serialNumber: existing.serialNumber,
          assignedToId: existing.assignedToId,
          locationId: existing.locationId,
          purchaseDate: existing.purchaseDate,
          warrantyEnd: existing.warrantyEnd,
          vendor: existing.vendor,
          vendorId: existing.vendorId,
          cost: existing.cost,
          currency: existing.currency,
          notes: existing.notes,
          customFields: { ...existing.customFields },
        }
      : {
          assetTag,
          name: '',
          typeId: '',
          status: 'IN_STOCK',
          manufacturer: null,
          model: null,
          serialNumber: null,
          assignedToId: null,
          locationId: null,
          purchaseDate: null,
          warrantyEnd: null,
          vendor: null,
          vendorId: null,
          cost: null,
          currency: 'THB',
          notes: null,
          customFields: {},
        };

    const name = cell('name');
    if (name !== undefined && name !== '') {
      if (name.length > 200) issue('too_long', 'name');
      else data.name = name;
    } else if (!existing || name === '') issue('name_missing', 'name');

    const type = cell('type');
    if (type !== undefined && type !== '') {
      const found = ctx.types.get(type.toLowerCase());
      if (found) data.typeId = found.id;
      else issue('type_unknown', 'type');
    } else if (!existing) issue('type_unknown', 'type');

    const status = cell('status');
    if (status !== undefined && status !== '') {
      const upper = status.toUpperCase().replace(/[\s-]/g, '_');
      if ((ASSET_STATUS as readonly string[]).includes(upper)) data.status = upper as AssetStatus;
      else issue('status_invalid', 'status');
    }

    for (const [column, max] of Object.entries(TEXT_MAX) as [keyof typeof TEXT_MAX, number][]) {
      const value = cell(column);
      if (value === undefined) continue;
      if (value.length > max) issue('too_long', column);
      else data[column] = value === '' ? null : value;
    }
    // The vendor text stays as given; a known vendor (name or tax ID) is linked too.
    const vendor = cell('vendor');
    if (vendor !== undefined) data.vendorId = ctx.vendors.get(vendor.toLowerCase()) ?? null;

    const assignedTo = cell('assignedTo');
    if (assignedTo !== undefined) {
      const id = assignedTo === '' ? null : ctx.users.get(assignedTo.toLowerCase());
      if (id === undefined) issue('user_unknown', 'assignedTo');
      else data.assignedToId = id;
    }
    const location = cell('location');
    if (location !== undefined) {
      const id = location === '' ? null : ctx.locations.get(location.toLowerCase());
      if (id === undefined) issue('location_unknown', 'location');
      else data.locationId = id;
    }
    for (const column of ['purchaseDate', 'warrantyEnd'] as const) {
      const value = cell(column);
      if (value === undefined) continue;
      if (value === '') data[column] = null;
      else if (isoDateSchema.safeParse(value).success) data[column] = value;
      else issue('date_invalid', column);
    }
    const cost = cell('cost');
    if (cost !== undefined) {
      const plain = cost.replace(/,/g, '');
      if (plain === '') data.cost = null;
      else if (ASSET_COST_PATTERN.test(plain)) data.cost = Number(plain).toFixed(2);
      else issue('cost_invalid', 'cost');
    }
    const currency = cell('currency');
    if (currency !== undefined && currency !== '') {
      if (ASSET_CURRENCY_PATTERN.test(currency.toUpperCase()))
        data.currency = currency.toUpperCase();
      else issue('currency_invalid', 'currency');
    }

    const typeRow = [...ctx.types.values()].find((t) => t.id === data.typeId);
    if (typeRow) {
      for (const column of Object.keys(mapping)) {
        if (!column.startsWith(ASSET_CUSTOM_COLUMN_PREFIX)) continue;
        const key = column.slice(ASSET_CUSTOM_COLUMN_PREFIX.length);
        const value = cell(column) ?? '';
        // A column for a field this row's type does not have: blank is fine, a value is not.
        if (!typeRow.fields.some((f) => f.key === key)) {
          if (value !== '') issue('field_unknown', column);
          continue;
        }
        data.customFields[key] = value; // empty values are dropped by checkCustomFields below
      }
      // After a type change, values of fields the new type does not have are dropped.
      const kept = Object.fromEntries(
        Object.entries(data.customFields).filter(([key]) =>
          typeRow.fields.some((f) => f.key === key),
        ),
      );
      const checked = checkCustomFields(typeRow.fields, kept);
      for (const i of checked.issues) issue(i.code, `${ASSET_CUSTOM_COLUMN_PREFIX}${i.key}`);
      data.customFields = checked.values;
    }

    const row = { line, assetTag, issues, data, existing };
    if (issues.length > 0) return { ...row, action: 'error' };
    if (!existing) return { ...row, action: 'create' };
    return { ...row, action: changed(existing, data) ? 'update' : 'unchanged' };
  });
}

function changed(existing: AssetRow, data: AssetData): boolean {
  return (Object.keys(data) as (keyof AssetData)[]).some((key) =>
    key === 'customFields'
      ? JSON.stringify(sorted(existing.customFields)) !== JSON.stringify(sorted(data.customFields))
      : existing[key] !== data[key],
  );
}

function sorted(values: Record<string, string>): [string, string][] {
  return Object.entries(values).sort(([a], [b]) => a.localeCompare(b));
}
