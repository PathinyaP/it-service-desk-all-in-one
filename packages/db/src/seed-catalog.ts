import { formSchemaSchema, type FormSchemaInput } from '@itdesk/shared';
import type { Database } from './client.ts';
import { newId } from './ids.ts';
import { toJsonText } from './repo/base.ts';

// Sample service catalogue (docs/03-data-model.md §6). Admins edit or delete it freely.

interface SampleItem {
  name: string;
  description: string;
  icon: string;
  category: string;
  fields: FormSchemaInput['fields'];
}

const options = (...pairs: [string, string][]) => pairs.map(([value, label]) => ({ value, label }));

const SAMPLE: readonly { service: string; description: string; items: SampleItem[] }[] = [
  {
    service: 'Devices',
    description: 'Laptops, accessories and loan equipment',
    items: [
      {
        name: 'New laptop',
        description: 'A laptop for a new starter or to replace an old one',
        icon: 'laptop',
        category: 'Hardware',
        fields: [
          { key: 'forUser', type: 'user', label: 'Who is it for?', required: true },
          {
            key: 'model',
            type: 'select',
            label: 'Model',
            required: true,
            options: options(['standard', 'Standard'], ['developer', 'Developer']),
          },
          {
            key: 'reason',
            type: 'textarea',
            label: 'Why a developer laptop?',
            required: true,
            showIf: { field: 'model', equals: 'developer' },
          },
          {
            key: 'accessories',
            type: 'multiselect',
            label: 'Accessories',
            options: options(['dock', 'Docking station'], ['monitor', 'Monitor'], ['bag', 'Bag']),
          },
          { key: 'neededBy', type: 'date', label: 'Needed by' },
        ],
      },
      {
        name: 'Equipment loan',
        description: 'Borrow a projector, laptop or adapter',
        icon: 'package',
        category: 'Hardware',
        fields: [
          {
            key: 'equipment',
            type: 'select',
            label: 'Equipment',
            required: true,
            options: options(
              ['projector', 'Projector'],
              ['laptop', 'Laptop'],
              ['adapter', 'Adapter'],
              ['headset', 'Headset'],
            ),
          },
          { key: 'from', type: 'date', label: 'From', required: true },
          { key: 'to', type: 'date', label: 'Until', required: true },
          { key: 'purpose', type: 'text', label: 'What is it for?' },
        ],
      },
    ],
  },
  {
    service: 'Software',
    description: 'Installing and licensing software',
    items: [
      {
        name: 'Software install',
        description: 'Install software on your computer',
        icon: 'app-window',
        category: 'Software',
        fields: [
          { key: 'software', type: 'text', label: 'Software name and version', required: true },
          {
            key: 'licence',
            type: 'select',
            label: 'Licence',
            required: true,
            options: options(
              ['have', 'I have a licence'],
              ['need', 'Please buy one'],
              ['free', 'Free software'],
            ),
          },
          { key: 'reason', type: 'textarea', label: 'What do you need it for?', required: true },
        ],
      },
    ],
  },
  {
    service: 'Accounts & access',
    description: 'Joiners, leavers, passwords and access to systems',
    items: [
      {
        name: 'New user onboarding',
        description: 'Accounts and equipment for a new starter',
        icon: 'user-plus',
        category: 'Account & Access',
        fields: [
          {
            key: 'intro',
            type: 'info',
            label: 'Please ask at least 5 working days before the start date.',
          },
          { key: 'fullName', type: 'text', label: 'Full name', required: true },
          { key: 'startDate', type: 'date', label: 'Start date', required: true },
          { key: 'jobTitle', type: 'text', label: 'Job title' },
          { key: 'manager', type: 'user', label: 'Manager', required: true },
          { key: 'needsLaptop', type: 'checkbox', label: 'Needs a laptop' },
          { key: 'notes', type: 'textarea', label: 'Anything else' },
        ],
      },
      {
        name: 'Access request',
        description: 'Access to a system, folder or application',
        icon: 'key-round',
        category: 'Account & Access',
        fields: [
          { key: 'system', type: 'text', label: 'System or folder', required: true },
          {
            key: 'level',
            type: 'select',
            label: 'Access level',
            required: true,
            options: options(
              ['read', 'Read only'],
              ['edit', 'Read and change'],
              ['admin', 'Administrator'],
            ),
          },
          { key: 'reason', type: 'textarea', label: 'Why do you need it?', required: true },
          { key: 'until', type: 'date', label: 'Until (leave empty if permanent)' },
        ],
      },
      {
        name: 'Password reset',
        description: 'Unlock an account or reset a password',
        icon: 'lock-keyhole',
        category: 'Account & Access',
        fields: [
          {
            key: 'account',
            type: 'select',
            label: 'Which account?',
            required: true,
            options: options(
              ['windows', 'Windows sign-in'],
              ['email', 'Email'],
              ['other', 'Other system'],
            ),
          },
          {
            key: 'otherSystem',
            type: 'text',
            label: 'Which system?',
            required: true,
            showIf: { field: 'account', equals: 'other' },
          },
        ],
      },
      {
        name: 'Leaver offboarding',
        description: 'Close accounts and collect equipment when someone leaves',
        icon: 'user-minus',
        category: 'Account & Access',
        fields: [
          { key: 'leaver', type: 'user', label: 'Who is leaving?', required: true },
          { key: 'lastDay', type: 'date', label: 'Last working day', required: true },
          { key: 'forwardMail', type: 'checkbox', label: 'Forward their email' },
          {
            key: 'forwardTo',
            type: 'user',
            label: 'Forward email to',
            required: true,
            showIf: { field: 'forwardMail', equals: 'true' },
          },
          { key: 'notes', type: 'textarea', label: 'Equipment to collect, other notes' },
        ],
      },
    ],
  },
];

/** Only on an empty catalogue, so deleted samples do not come back. Returns [services, items]. */
export async function seedCatalog(database: Database): Promise<[number, number]> {
  const db = database.client;
  if ((await db.service.count()) + (await db.catalogItem.count()) > 0) return [0, 0];
  const categories = await db.category.findMany({ select: { id: true, name: true } });
  const categoryId = (name: string) => categories.find((c) => c.name === name)?.id ?? null;
  let items = 0;
  for (const [s, group] of SAMPLE.entries()) {
    const serviceId = newId();
    await db.service.create({
      data: {
        id: serviceId,
        name: group.service,
        description: group.description,
        sortOrder: (s + 1) * 10,
      },
    });
    for (const [i, item] of group.items.entries()) {
      await db.catalogItem.create({
        data: {
          id: newId(),
          serviceId,
          categoryId: categoryId(item.category),
          name: item.name,
          description: item.description,
          icon: item.icon,
          ticketType: 'SERVICE_REQUEST',
          // Parsed so the stored form has every default and is known to be valid.
          formSchema: toJsonText(formSchemaSchema.parse({ fields: item.fields })),
          sortOrder: (i + 1) * 10,
        },
      });
      items += 1;
    }
  }
  return [SAMPLE.length, items];
}
