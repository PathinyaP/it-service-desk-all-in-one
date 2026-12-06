import { z } from 'zod';
import { isPermission } from './permissions.ts';

/** Roles API (`/api/v1/roles`): FR-ADM-3 roles & permissions matrix. */

export const roleSchema = z.object({
  id: z.string(),
  key: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  isSystem: z.boolean(),
  /** `admin` always holds every permission (the seed keeps it so); its permissions cannot change. */
  isLocked: z.boolean(),
  permissions: z.array(z.string()),
  userCount: z.number().int(),
});
export type Role = z.infer<typeof roleSchema>;

const permissionList = z
  .array(z.string().refine(isPermission, { error: 'Unknown permission' }))
  .max(200);

export const roleCreateSchema = z.object({
  name: z.string().trim().min(1).max(200),
  description: z
    .string()
    .trim()
    .max(2000)
    .transform((value) => (value === '' ? null : value))
    .nullable()
    .default(null),
  permissions: permissionList.default([]),
});
export type RoleCreate = z.input<typeof roleCreateSchema>;

export const roleUpdateSchema = roleCreateSchema.partial();
export type RoleUpdate = z.input<typeof roleUpdateSchema>;

/** Role key of a new role from its name: `custom_` + ASCII slug (Thai names give only the suffix). */
export function roleKeyFromName(name: string, suffix: string): string {
  const slug = name
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
  return slug ? `custom_${slug}_${suffix}` : `custom_${suffix}`;
}
