import { z } from 'zod';

/** Auth API contracts (`/api/v1/auth/*`), shared by server and web. */

const email = z.string().trim().toLowerCase().max(320).pipe(z.email());
/** Policy (length, common list) is checked by the server with the current settings. */
const password = z.string().min(1).max(256);

export const loginRequestSchema = z.object({
  email,
  password,
  rememberMe: z.boolean().default(false),
});
export type LoginRequest = z.input<typeof loginRequestSchema>;

/**
 * `ok`: signed in. `mfa_required`: send a TOTP or recovery code to `/auth/mfa/verify`.
 * `mfa_setup_required`: the user's role needs MFA; enrol via `/auth/mfa/setup` first.
 */
export const LOGIN_STATUSES = ['ok', 'mfa_required', 'mfa_setup_required'] as const;

export const authUserSchema = z.object({
  id: z.string(),
  email: z.string().nullable(),
  displayName: z.string(),
  locale: z.string(),
  timeZone: z.string(),
  roles: z.array(z.string()),
});
export type AuthUser = z.infer<typeof authUserSchema>;

export const sessionInfoSchema = z.object({
  status: z.enum(LOGIN_STATUSES),
  user: authUserSchema,
  mfaEnrolled: z.boolean(),
  /** Effective permission keys (from the user's roles); empty until `status` is `ok`. */
  permissions: z.array(z.string()),
  expiresAt: z.iso.datetime(),
  /** Send back in the `x-csrf-token` header on every POST/PUT/PATCH/DELETE. */
  csrfToken: z.string(),
});
export type SessionInfo = z.infer<typeof sessionInfoSchema>;

export const mfaCodeRequestSchema = z.object({
  /** 6-digit TOTP code, or a recovery code (`xxxx-xxxx-xxxx`). */
  code: z.string().trim().min(6).max(32),
});

export const mfaSetupResponseSchema = z.object({
  /** Base32 secret for manual entry; `uri` is the same as a QR code (otpauth://). */
  secret: z.string(),
  uri: z.string(),
});

export const recoveryCodesResponseSchema = z.object({
  /** Shown once; only hashes are stored. */
  codes: z.array(z.string()),
});

export const passwordConfirmRequestSchema = z.object({ password });

export const passwordChangeRequestSchema = z.object({
  currentPassword: password,
  newPassword: password,
});

export const passwordForgotRequestSchema = z.object({ email });

export const passwordResetRequestSchema = z.object({
  token: z.string().min(20).max(200),
  newPassword: password,
});

/** Body of a 400 `weak_password` problem: which rules failed (i18n keys on the client). */
export const PASSWORD_ISSUES = [
  'too_short',
  'too_long',
  'too_common',
  'contains_identity',
] as const;
