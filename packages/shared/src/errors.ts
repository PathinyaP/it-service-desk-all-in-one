/**
 * Every `code` the API can answer with (RFC 9457 problem+json `code`). The web app shows
 * `errors:<code>` from `locales/<lang>/errors.json`; `pnpm i18n:check` keeps the two in step.
 */
export const ERROR_CODES = [
  // generic
  'client_error',
  'internal_error',
  'not_found',
  'validation_error',
  'rate_limited',
  // access
  'unauthenticated',
  'forbidden',
  'csrf_failed',
  'mfa_required',
  'mfa_setup_required',
  // auth
  'invalid_credentials',
  'invalid_mfa_code',
  'weak_password',
  'invalid_reset_token',
  'mfa_not_pending',
  'mfa_setup_not_started',
  'mfa_required_by_role',
  'mfa_not_enrolled',
  // settings
  'unknown_setting',
  'invalid_setting',
  'secret_decrypt_failed',
  // files
  'file_missing',
  'file_too_large',
  'file_empty',
  'file_type_not_allowed',
  'file_type_mismatch',
  'file_rejected',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export function isErrorCode(code: string): code is ErrorCode {
  return (ERROR_CODES as readonly string[]).includes(code);
}
