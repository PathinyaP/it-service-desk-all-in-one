import { z } from 'zod';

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
  'reauth_required',
  'admin_ip_blocked',
  // auth
  'invalid_credentials',
  'invalid_mfa_code',
  'weak_password',
  'invalid_reset_token',
  'mfa_not_pending',
  'mfa_setup_not_started',
  'mfa_required_by_role',
  'mfa_not_enrolled',
  // setup (first run)
  'setup_done',
  'invalid_setup_code',
  // settings
  'unknown_setting',
  'invalid_setting',
  'secret_decrypt_failed',
  'admin_ip_lockout',
  // files
  'file_missing',
  'file_too_large',
  'file_empty',
  'file_type_not_allowed',
  'file_type_mismatch',
  'file_rejected',
  'scan_unavailable',
  // people & organisation
  'email_taken',
  'name_taken',
  'in_use',
  'role_locked',
  'role_escalation',
  'cannot_deactivate_self',
  'last_admin',
  'csv_invalid',
  'unknown_reference',
  'locale_unavailable',
  'language_exists',
  'language_pack_invalid',
  // tickets
  'invalid_status_change',
  'resolution_required',
  'ticket_merged',
  'invalid_merge',
  'link_exists',
  'invalid_parent',
  'invalid_assignee',
  // service desk lists
  'status_required',
  'category_too_deep',
  // portal
  'reopen_expired',
  'survey_done',
  // SLA
  'calendar_default_required',
  'holiday_exists',
  // knowledge base
  'ticket_not_resolved',
  // assets
  'asset_tag_taken',
  'invalid_custom_field',
  // access governance
  'grant_exists',
  'grant_revoked',
  // approvals
  'approval_pending',
  'approval_decided',
  'approval_link_invalid',
  'leaver_open_items',
  'identity_check_required',
  'invalid_identity_method',
  // access reviews
  'review_state',
  'review_no_reviewer',
  'review_empty',
  'review_decided',
  'review_open_items',
  // IT budget
  'budget_status',
  'budget_draft_exists',
  'budget_source_missing',
  'budget_transfer_exceeds',
  'expense_status',
  'expense_duplicate',
  'commitment_status',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export function isErrorCode(code: string): code is ErrorCode {
  return (ERROR_CODES as readonly string[]).includes(code);
}

/**
 * Every error response (`application/problem+json`, RFC 9457). `title` is in the caller's
 * language; for 4xx `detail` keeps the English message. Some codes add members (e.g. `issues`).
 */
export const problemDetailsSchema = z
  .object({
    type: z.string(),
    title: z.string(),
    status: z.number().int(),
    /** One of `ERROR_CODES`; plugin errors may send other lower-case codes. */
    code: z.string(),
    detail: z.string().optional(),
    instance: z.string().optional(),
  })
  .loose();
export type Problem = z.infer<typeof problemDetailsSchema>;
