# Module: access

IT audit & access governance (docs/11-it-audit.md): system register, system roles, accounts and
access grants (M9b task 1).

- `repo.ts` — systems, roles, accounts, grants, and the user/team/ticket lookups the checks need.
- `service.ts` — `AccessService`: CRUD, grant and revoke, import, history from the audit log.
- `import.ts` — pure import plan and reconciliation; `sheet.ts` — first XLSX sheet as records
  (exceljs).
- `routes.ts` — `/api/v1/systems` (+ `/:id/roles`), `/api/v1/system-roles/:id`,
  `/api/v1/system-accounts`, `/api/v1/access-grants` (+ `/:id/revoke`).

## Rules worth knowing
- Permissions: `audit.system.read/write` for systems and roles, `audit.access.read/write` for
  accounts and grants. Agents read; Auditor reads; Admin has all.
- History is the audit log: every change writes a row with entity `System` and the system id
  (actions `access.system.*`, `access.role.*`, `access.account.*`, `access.grant.created|revoked`).
  The system page shows the last 100. Updates store `changes: { field: [old, new] }`.
- Grants are never edited or deleted. A revoke sets `revokedAt`/`revokedById`/`revokeTicketId`;
  its reason is kept in the history only (the grant's `reason` is why it was given).
- One active grant per account and role (409 `grant_exists`); the role must belong to the
  account's system; no new grants on a REMOVED account.
- A PERSONAL account needs its user; other types need an owner. Users may be inactive (leavers'
  accounts stay on record). Account names are unique per system; an account cannot move system.
- Deletes are soft: a system only without accounts (code gets a `~deleted~<id>` suffix), a role or
  account only without active grants. Retire with status RETIRED / REMOVED instead.
- Ticket links: a grant's `requestTicketId` (approval evidence, e.g. an onboarding request) and
  `revokeTicketId` (e.g. an offboarding request). `/api/v1/tickets/:id/access-grants` lists both
  for a ticket (`audit.access.read`). Catalogue forms ask for access with a `systems` question
  (module catalog, `/api/v1/catalog/systems`).
- Leaver check (FR-AUD-4): an offboarding ticket is one raised from a catalogue form with a
  `leaver` ("Person leaving") question. `/api/v1/tickets/:id/leaver-check` lists that person's
  active grants (accounts with that `userId`) and live assets assigned to them. With setting
  `access.leaverCheck` = BLOCK (default) `TicketService` refuses to resolve or close the ticket
  while any remain (409 `leaver_open_items`, through `addCloseCheck`); WARN only shows the list.
- Import (FR-AUD-5, docs/11 §3.3): `POST /api/v1/access-imports` (`audit.access.write`) takes the
  system's own user list as CSV text or XLSX (base64), with a column mapping (guessed from header
  names when absent) and `dryRun` (default true). Rows match accounts by name, any case; a new
  account (PERSONAL) is created only when its user is found by email or employee ID, otherwise
  the row is skipped and reported. Missing roles are granted; nothing is revoked or removed.
  Findings: `not_in_register`, `not_in_file`, `role_not_in_file`, `orphan` (active account,
  inactive user), `dormant` (no login for `dormantDays`). Nothing is written while any row has an
  issue. An applied import writes an `AccessImport` row, the usual `access.*` history rows (with
  `importId`) and an `access.import` row; unreadable files and bad mappings give 400 `csv_invalid`.
- Not built yet: linked assets/services on a system; reports, review campaigns (later M9b tasks).
