import { z } from 'zod';
import { timeZoneSchema } from './org.ts';

/** Users admin API (`/api/v1/users`): FR-ADM-2. */

const email = z.string().trim().toLowerCase().max(320).pipe(z.email());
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

export const userSummarySchema = z.object({
  id: z.string(),
  email: z.string().nullable(),
  displayName: z.string(),
  jobTitle: z.string().nullable(),
  employeeId: z.string().nullable(),
  departmentId: z.string().nullable(),
  departmentName: z.string().nullable(),
  locationId: z.string().nullable(),
  locationName: z.string().nullable(),
  isActive: z.boolean(),
  /** Last day the user may sign in (time-limited accounts, e.g. external auditors). */
  accessUntil: z.iso.date().nullable(),
  isVip: z.boolean(),
  /** Locked after too many failed sign-ins (until this time). */
  lockedUntil: z.iso.datetime().nullable(),
  lastLoginAt: z.iso.datetime().nullable(),
  roleKeys: z.array(z.string()),
});
export type UserSummary = z.infer<typeof userSummarySchema>;

export const userDetailSchema = userSummarySchema.extend({
  firstName: z.string().nullable(),
  lastName: z.string().nullable(),
  phone: z.string().nullable(),
  locale: z.string(),
  timeZone: z.string(),
  managerId: z.string().nullable(),
  managerName: z.string().nullable(),
  roleIds: z.array(z.string()),
  teams: z.array(z.object({ id: z.string(), name: z.string(), isLead: z.boolean() })),
  hasPassword: z.boolean(),
  mfaEnrolled: z.boolean(),
  createdAt: z.iso.datetime(),
});
export type UserDetail = z.infer<typeof userDetailSchema>;

export const userListQuerySchema = z.object({
  /** Name, email or employee number contains. */
  search: z.string().trim().max(200).optional(),
  /** `true`, `false`, or leave out for both. */
  active: z.enum(['true', 'false']).optional(),
  departmentId: z.string().max(64).optional(),
  locationId: z.string().max(64).optional(),
  roleId: z.string().max(64).optional(),
  teamId: z.string().max(64).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});
export type UserListQuery = z.input<typeof userListQuerySchema>;

export const userPageSchema = z.object({
  items: z.array(userSummarySchema),
  total: z.number().int(),
  page: z.number().int(),
  pageSize: z.number().int(),
});
export type UserPage = z.infer<typeof userPageSchema>;

const userFields = {
  displayName: z.string().trim().min(1).max(200),
  firstName: optionalText(100),
  lastName: optionalText(100),
  jobTitle: optionalText(200),
  phone: optionalText(50),
  employeeId: optionalText(100),
  departmentId: optionalId,
  locationId: optionalId,
  managerId: optionalId,
  isVip: z.boolean(),
  /** Last day the user may sign in (UTC); empty or null = no limit. */
  accessUntil: z.iso
    .date()
    .or(z.literal(''))
    .nullable()
    .transform((value) => (value ? new Date(`${value}T00:00:00.000Z`) : null)),
  locale: z.string().trim().min(2).max(20),
  timeZone: timeZoneSchema,
  roleIds: z.array(z.string().min(1).max(64)).max(50),
};

export const userCreateSchema = z.object({
  email,
  ...userFields,
  firstName: userFields.firstName.default(null),
  lastName: userFields.lastName.default(null),
  jobTitle: userFields.jobTitle.default(null),
  phone: userFields.phone.default(null),
  employeeId: userFields.employeeId.default(null),
  departmentId: userFields.departmentId.default(null),
  locationId: userFields.locationId.default(null),
  managerId: userFields.managerId.default(null),
  isVip: userFields.isVip.default(false),
  accessUntil: userFields.accessUntil.default(null),
  /** Default: the organisation's language and time zone. */
  locale: userFields.locale.optional(),
  timeZone: userFields.timeZone.optional(),
  roleIds: userFields.roleIds.default([]),
  /** Optional first password (password policy applies). Without one the user cannot sign in yet. */
  password: z.string().min(1).max(256).optional(),
});
export type UserCreate = z.input<typeof userCreateSchema>;

/** `PATCH /users/:id`: only the fields sent change. */
export const userUpdateSchema = z.object({ email, ...userFields }).partial();
export type UserUpdate = z.input<typeof userUpdateSchema>;

export const userPasswordSetSchema = z.object({ password: z.string().min(1).max(256) });

// --- CSV import ---

export const USER_IMPORT_COLUMNS = [
  'email',
  'displayName',
  'firstName',
  'lastName',
  'jobTitle',
  'phone',
  'employeeId',
  'department',
  'location',
  'manager',
  'roles',
  'locale',
  'timeZone',
  'active',
] as const;
export type UserImportColumn = (typeof USER_IMPORT_COLUMNS)[number];

/** Biggest CSV text accepted (characters). */
export const USER_IMPORT_MAX_CHARS = 1_000_000;
export const USER_IMPORT_MAX_ROWS = 5000;

export const userImportRequestSchema = z.object({
  csv: z.string().min(1).max(USER_IMPORT_MAX_CHARS),
  /** Check only; nothing is saved. */
  dryRun: z.boolean().default(true),
});
export type UserImportRequest = z.input<typeof userImportRequestSchema>;

export const USER_IMPORT_ACTIONS = ['create', 'update', 'unchanged', 'error'] as const;

/** Why a row cannot be imported (i18n: `admin:import.issue.<code>`). */
export const USER_IMPORT_ISSUES = [
  'email_missing',
  'email_invalid',
  'email_duplicate',
  'name_missing',
  'department_unknown',
  'location_unknown',
  'manager_unknown',
  'role_unknown',
  'role_not_allowed',
  'locale_unknown',
  'time_zone_unknown',
  'active_invalid',
  'too_long',
] as const;
export type UserImportIssue = (typeof USER_IMPORT_ISSUES)[number];

export const userImportRowSchema = z.object({
  /** Line in the file (header is line 1). */
  line: z.number().int(),
  email: z.string(),
  action: z.enum(USER_IMPORT_ACTIONS),
  issues: z.array(z.object({ code: z.enum(USER_IMPORT_ISSUES), column: z.string() })),
});
export type UserImportRow = z.infer<typeof userImportRowSchema>;

export const userImportResultSchema = z.object({
  dryRun: z.boolean(),
  /** False when any row has an issue: then nothing was saved. */
  applied: z.boolean(),
  totals: z.object({
    create: z.number().int(),
    update: z.number().int(),
    unchanged: z.number().int(),
    error: z.number().int(),
  }),
  rows: z.array(userImportRowSchema),
});
export type UserImportResult = z.infer<typeof userImportResultSchema>;
