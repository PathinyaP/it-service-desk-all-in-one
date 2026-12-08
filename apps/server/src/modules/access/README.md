# Module: access

IT audit & access governance (docs/11-it-audit.md): system register, system roles, accounts and
access grants (M9b task 1).

- `repo.ts` — systems, roles, accounts, grants, and the user/team/ticket lookups the checks need.
- `service.ts` — `AccessService`: CRUD, grant and revoke, import, history from the audit log.
- `reports.ts` — `AccessReports`: the audit reports and their CSV.
- `reviews.ts`, `reviews-repo.ts` — `AccessReviewService`: review campaigns and the evidence pack.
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
- Reports (FR-AUD-6, docs/11 §4): `GET /api/v1/access-reports/{grants|matrix|accounts|leavers}`
  (`audit.reports.read`, seeded on Admin and Auditor), `format=csv` for the same rows as CSV, at
  most 5000 rows (`truncated`). `grants` is the access register (user profile with `userId`,
  `privileged`, `withoutApproval` = no request ticket, `includeRevoked`, granted date range);
  `matrix` users × systems (accounts with a user); `accounts` non-personal accounts with owner
  and expiry; `leavers` offboarding tickets with each grant the leaver had when the ticket was
  raised and the days to its removal (ticket creation stands in for the leave date).
- Time-limited users (FR-AUD-7): `User.accessUntil` (last day, UTC) on the admin user form; after
  it sign-in is refused and sessions end, as for an inactive user (module identity).
- Review campaigns (FR-AUD-8, docs/11 §3.2): `/api/v1/access-reviews` (`audit.review.manage`;
  read also with `audit.reports.read`). DRAFT → start snapshots the active grants in scope
  (systems, empty = all active; privileged only) into `AccessReviewItem`s with a reviewer by rule:
  system owner, the account user's manager, or named. `reviewerId` is the named reviewer, or the
  fallback when the rule finds no active person; with none, start fails (409
  `review_no_reviewer`). Reviewers (`audit.review.decide`, on End user by default) see their items
  at `/api/v1/my-access-reviews` and decide with `/api/v1/access-review-decisions`: a decision is
  final unless NOT_SURE; REMOVE/MODIFY need a comment and raise a SERVICE_REQUEST ticket (requester
  = reviewer, team = the system's technical team). Close needs every item finally decided and
  every follow-up ticket resolved, closed or cancelled. Evidence pack: XLSX at `/:id/evidence`;
  the PDF is the browser print of the campaign page. History: audit rows with entity
  `AccessReviewCampaign` (`access.review.*`).
- Not built yet: linked assets/services on a system; review reminders/emails; default review
  cycles per system; PDF/XLSX report export.
