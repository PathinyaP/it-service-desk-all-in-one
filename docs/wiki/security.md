# Security profiles and headers

Rules: [docs/06 §1](../06-security.md#1-security-profiles). Status:
[ASVS checklist](../security-checklist.md). Decision:
[ADR-011](../adr/ADR-011-strict-mfa-staff-only.md),
[ADR-012](../adr/ADR-012-identity-check-on-category.md) (identity check per category).

| What | Where |
|---|---|
| Profile values, staff and admin-only rules | `packages/shared/src/security.ts` |
| Apply a profile, allow-list lockout check | `apps/server/src/core/settings/routes.ts` |
| Admin IP allow-list, password re-check | `apps/server/src/modules/identity/admin-guard.ts` |
| MFA scope, idle timeouts | `apps/server/src/modules/identity/service.ts` |
| clamd client | `apps/server/src/modules/files/clamav.ts` |
| CSP and other headers | `apps/server/src/core/security-headers.ts` |
| Identity check: rule, verification, audit | `apps/server/src/modules/tickets/service.ts` (`needsIdentity`, `verifyIdentity`) |
| Identity check: agent banner | `apps/web/src/components/identity-check.tsx` |
| Admin page, password dialog | `apps/web/src/pages/admin/security.tsx`, `apps/web/src/components/reauth-dialog.tsx` |

- Strict requires MFA for staff (more than portal permissions); portal users are optional.
  "Everyone" is a single rule on the admin page; choosing it makes the profile "Custom".
- A profile only writes settings; "Custom" means the values match neither profile.
- The client address is only right behind a proxy when `TRUSTED_PROXIES` names that proxy.
- `style-src` keeps `'unsafe-inline'` because dialogs and the editor add styles at run time.
- The identity check follows the ticket's current category and is not inherited by sub-categories. An
  agent who moves the ticket to another category is not asked; the move is in the ticket history.
- Merging closes the source ticket without a check (it is never resolved); the target keeps its own rule.
- An install that was on Strict before the identity check existed shows "Custom" until Strict is
  applied again.
