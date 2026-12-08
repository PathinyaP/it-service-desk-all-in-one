import type { Database } from './client.ts';
import { newId } from './ids.ts';

// Default asset types (FR-AST-1) with a few custom fields. Written only when there are no asset
// types at all (deleted ones count), so admin changes and deletions stay.

type Field = { key: string; label: string; kind: 'text' | 'number' | 'date' | 'choice' };

const COMPUTER: readonly Field[] = [
  { key: 'os', label: 'Operating system', kind: 'text' },
  { key: 'ramGb', label: 'RAM (GB)', kind: 'number' },
];

const TYPES: readonly { key: string; name: string; fields: readonly Field[] }[] = [
  { key: 'laptop', name: 'Laptop', fields: COMPUTER },
  { key: 'desktop', name: 'Desktop', fields: COMPUTER },
  {
    key: 'monitor',
    name: 'Monitor',
    fields: [{ key: 'sizeInch', label: 'Size (inch)', kind: 'number' }],
  },
  {
    key: 'phone',
    name: 'Phone',
    fields: [
      { key: 'phoneNumber', label: 'Phone number', kind: 'text' },
      { key: 'imei', label: 'IMEI', kind: 'text' },
    ],
  },
  {
    key: 'printer',
    name: 'Printer',
    fields: [{ key: 'ipAddress', label: 'IP address', kind: 'text' }],
  },
  {
    key: 'network',
    name: 'Network',
    fields: [{ key: 'ipAddress', label: 'IP address', kind: 'text' }],
  },
  {
    key: 'software-licence',
    name: 'Software licence',
    fields: [
      { key: 'seats', label: 'Seats', kind: 'number' },
      { key: 'expiresOn', label: 'Expires on', kind: 'date' },
    ],
  },
  { key: 'other', name: 'Other', fields: [] },
];

/** Returns the number of types created. */
export async function seedAssetTypes(database: Database): Promise<number> {
  const db = database.client;
  if ((await db.assetType.count()) > 0) return 0;
  for (const type of TYPES) {
    const fields = type.fields.map((f) => ({ ...f, required: false, options: [] }));
    await db.assetType.create({
      data: {
        id: newId(),
        key: type.key,
        name: type.name,
        fieldSchema: fields.length > 0 ? JSON.stringify(fields) : null,
      },
    });
  }
  return TYPES.length;
}
