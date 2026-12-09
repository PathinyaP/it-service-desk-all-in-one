import { z } from 'zod';

/** Organisation API (`/api/v1/departments|locations|teams`): module `org`. */

export const idParamsSchema = z.object({ id: z.string().min(1).max(64) });

const name = z.string().trim().min(1).max(200);
/** Optional short text; an empty string clears it. */
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((value) => (value === '' ? null : value))
    .nullable();
const optionalId = z
  .string()
  .max(64)
  .transform((value) => (value === '' ? null : value))
  .nullable();

/** True for a time zone the runtime knows (IANA name such as `Asia/Bangkok`, or `UTC`). */
export function isValidTimeZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

export const timeZoneSchema = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .refine(isValidTimeZone, { error: 'Unknown time zone' });

// --- departments ---

export const departmentSchema = z.object({
  id: z.string(),
  name: z.string(),
  code: z.string().nullable(),
  costCentreCode: z.string().nullable(),
  parentId: z.string().nullable(),
  managerId: z.string().nullable(),
  managerName: z.string().nullable(),
  userCount: z.number().int(),
});
export type Department = z.infer<typeof departmentSchema>;

export const departmentInputSchema = z.object({
  name,
  code: optionalText(50).default(null),
  /** Budget cost centre (docs/12-it-budget.md §1). */
  costCentreCode: optionalText(50).default(null),
  parentId: optionalId.default(null),
  managerId: optionalId.default(null),
});
export type DepartmentInput = z.input<typeof departmentInputSchema>;

// --- locations ---

export const locationSchema = z.object({
  id: z.string(),
  name: z.string(),
  code: z.string().nullable(),
  address: z.string().nullable(),
  timeZone: z.string(),
  userCount: z.number().int(),
});
export type Location = z.infer<typeof locationSchema>;

export const locationInputSchema = z.object({
  name,
  code: optionalText(50).default(null),
  address: optionalText(2000).default(null),
  timeZone: timeZoneSchema.default('Asia/Bangkok'),
});
export type LocationInput = z.input<typeof locationInputSchema>;

// --- teams ---

export const teamMemberSchema = z.object({
  userId: z.string(),
  displayName: z.string(),
  email: z.string().nullable(),
  isLead: z.boolean(),
  isActive: z.boolean(),
});
export type TeamMember = z.infer<typeof teamMemberSchema>;

export const teamSchema = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string().nullable(),
  description: z.string().nullable(),
  isActive: z.boolean(),
  memberCount: z.number().int(),
  leads: z.array(z.string()),
});
export type Team = z.infer<typeof teamSchema>;

export const teamDetailSchema = teamSchema.extend({ members: z.array(teamMemberSchema) });
export type TeamDetail = z.infer<typeof teamDetailSchema>;

export const teamInputSchema = z.object({
  name,
  email: z
    .string()
    .trim()
    .max(320)
    .transform((value) => (value === '' ? null : value.toLowerCase()))
    .pipe(z.email().nullable())
    .nullable()
    .default(null),
  description: optionalText(2000).default(null),
  isActive: z.boolean().default(true),
});
export type TeamInput = z.input<typeof teamInputSchema>;

/** `PUT /teams/:id/members`: the whole member list (replaces it). */
export const teamMembersInputSchema = z.object({
  members: z
    .array(z.object({ userId: z.string().min(1).max(64), isLead: z.boolean().default(false) }))
    .max(500),
});
export type TeamMembersInput = z.input<typeof teamMembersInputSchema>;
