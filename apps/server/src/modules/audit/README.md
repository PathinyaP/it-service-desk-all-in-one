# modules/audit

Append-only audit log (docs/06-security.md "Logging & audit"). Rows are never updated or deleted by
the application.

- **Write**: `audit.record({ action, actorId, actorIp?, entity?, entityId?, details? })`. `action` is a
  dotted verb (`settings.update`, `auth.login.failed`). Values under secret-looking keys in `details`
  (`password`, `secret`, `token`, `apiKey`, `credential`, `recovery` …) are replaced with `********`
  before storing; booleans such as `secret: true` stay.
- **From events** (`subscriptions.ts`): `settings.changed` → `settings.update` / `settings.reset`
  (old and new value, secrets already masked by the settings service); `auth.event` → `auth.<type>`
  (login success/failure, lockout, MFA, password changes and resets, logout).
- New admin or security actions: emit a domain event and map it here, or call `record` from the
  service when there is no event.
- **Read**: `GET /api/v1/audit-log` (permission `auditlog.read`; Admin and Auditor by default).
  Filters: `from`, `to`, `actorId`, `action` (exact, or a prefix ending in `.`), `entity`, `entityId`.
  Newest first; `limit` 1–200 (default 50); pass `nextCursor` as `cursor` for the next page.