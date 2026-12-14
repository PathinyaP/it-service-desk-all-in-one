# Changelog

All notable changes are listed here. Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/);
versions follow [SemVer](https://semver.org/).

## [Unreleased]

### Design decisions answered (2026-12-06)
- **Q-001 â†’ ADR-005:** passwords on the NCSC top-100k breached list are now refused
  (`weak_password` with issue `too_common`, any case). The list comes from SecLists (MIT); it is
  stored as `apps/server/assets/common-passwords.txt` (8+ characters, lower-cased, 46,483 entries,
  ~450 KB) with sources in `apps/server/assets/README.md`, loaded once at start-up and checked
  offline. Rebuild script: `apps/server/scripts/password-list.ts`. The short own list stays as an
  addition. Existing passwords are not re-checked; the rule applies when a password is set.
- **Q-002 â†’ ADR-006:** the setup code stays in `setup-code.txt` (never logged). Logo, email and
  sample-data steps join the setup wizard when those features land (M10 email task updated).

### M4 â€” Org & people

#### Profile page (2026-12-06)
- New API for every signed-in user (no permission needed; spec updated):
  - `GET /api/v1/me`: own details, department, location, manager, roles, teams, two-step sign-in
    state (on, required by role, recovery codes left).
  - `PATCH /api/v1/me`: display name, phone, language (must be an available language, 400
    `locale_unavailable`) and time zone (IANA). Email, department and roles stay admin-only.
    Changes are written to the audit log (`user.profile_updated`).
  - `GET|PUT /api/v1/me/notifications`: one on/off switch per event (ticket assigned, new ticket in
    my team, requester replied, agent replied, status changed, approval requested, SLA warning) for
    email and in-app; stored as user preferences `notify.<channel>.<event>`, on until changed. The
    notification rules (M10) will read them.
- Web: `/profile`, opened from the user's name in the header, inside the user's own workspace.
  Sections: details, language and time zone (a new language is saved to the profile and the device,
  then the page reloads), notification switches, password change, two-step sign-in (status, set up
  or move to a new phone, new recovery codes, turn off unless the role requires it; each asks for
  the password). The header language switcher now also saves the choice to the profile when signed
  in (promised in M3).
- Tests: profile API on SQLite (no session, details, changes + audit, unknown language/zone,
  admin-only fields ignored, notification switches per user), notification helpers (web). Checked
  by hand in the browser: phone and time zone saved, notification switches kept after reload, wrong
  current password refused, MFA status for a role that requires it, password prompt for new
  recovery codes. The success paths of MFA set-up and new recovery codes were not clicked through
  (they would replace the development admin's authenticator); the API tests cover them.

**Decisions made inside the design (Claude Code):**
- The notification switches are a fixed event list in `packages/shared` (`NOTIFICATION_EVENTS`),
  all on by default; M10 may add events.
- The profile opens inside the user's landing workspace rather than as a separate layout.

#### Users, departments, locations, teams and roles (2026-12-06)
- New API (all routes declare access and docs; spec updated):
  - `/api/v1/departments`, `/locations`, `/teams` (list, create, update, delete; team detail and
    `PUT /teams/:id/members` to replace members with lead flags). Reading needs `org.manage`,
    `user.read` or `user.manage`; changes need `org.manage`. Deleting something still in use
    (users, child departments, team members) is refused with 409 `in_use`; duplicate names give
    409 `name_taken`.
  - `/api/v1/users`: search and filters (status, department, location, role, team) with paging,
    detail, create, edit, deactivate (ends the user's sessions), activate, unlock, set password
    (password policy applies, sessions end). Duplicate email gives 409 `email_taken`.
  - `POST /api/v1/users/import`: CSV (UTF-8, `,` or `;`, up to 5 000 rows), upsert by email,
    dry run first. Every row is checked; if any row has a problem nothing is saved.
  - `/api/v1/roles`: list with user counts, create, rename, change permissions, delete.
- Rules: a user can only give or take away roles and permissions they hold themselves (403
  `role_escalation`); the `admin` role keeps every permission (409 `role_locked`); built-in roles
  cannot be deleted; nobody can deactivate themselves or the last active admin (`last_admin`).
  Every change is written to the audit log with the changed fields (never passwords).
- Web: the admin console sidebar now has Organisation (departments, locations, teams) and People
  (users, roles & permissions), each shown only with the matching permission and guarded by route.
  Pages: user list, new/edit user with roles, deactivate/activate/unlock/set password, CSV import
  (check, then import, with a downloadable template), role list and permission matrix, department,
  location and team lists, team members with leads. New `admin` text namespace; permission names
  are translated (`i18n:check` now requires a label for every permission key).
- Tests: org, users (including import) and roles API on SQLite, CSV parser, web helpers. Checked by
  hand in the browser: department with manager, location, team with a lead, new user with a role,
  deactivated user refused at sign-in then reactivated, CSV import with problems then success,
  custom role created, permissions changed and deleted.

**Decisions made inside the design (Claude Code):**
- No privilege escalation: role changes need every permission of the role (roles UI disables
  permissions the editor does not hold).
- Admins set a user's password directly until the email channel (M10) can send reset links.
- CSV import never creates departments or locations; an unknown one is a row problem.

### M3 â€” Web shell (in progress)

#### First-run setup wizard (2026-12-06)
- While no user exists, the server writes a one-time setup code to `setup-code.txt` in its data
  folder (FILE_STORAGE_PATH; owner-only file, new code on every restart, never in the log â€” the log
  names the file). Once a user exists the file is removed and setup stays closed.
- New public endpoints: `GET /api/v1/setup` (`required` on first run) and
  `POST /api/v1/setup/admin` (setup code + name + email + password; password policy applies). It
  creates the first user with the `admin` role, signs them in and records
  `auth.setup.admin_created` in the audit log. Errors: 403 `invalid_setup_code`, 409
  `setup_done` (new error codes, translated). Spec updated.
- Web: on first run every entry point opens `/setup`. Step 1 creates the administrator, then the
  forced two-step sign-in enrolment runs, then step 2 (`/setup/organisation`) saves organisation
  name, default language and time zone (the browser's zone is suggested) with the settings API, and
  lists next steps (users, logo and colours, email, sample data). "Skip for now" goes to the admin
  console.
- Tests: setup on a fresh SQLite database (code file, wrong code, weak password, success with MFA
  enrolment next, audit row, file removed, second attempt 409, restart keeps setup closed), setup
  code format and compare; time zone list (web). Checked by hand on an empty database through all
  steps, including MFA enrolment and a Thai organisation name.

**Decisions made inside the design (Claude Code):**
- Setup code delivered in a file, not the log (docs/06: no secrets in logs). Open question Q-002 asks
  the owner to confirm, and about the wizard's scope.
- Logo, email channel and sample data are shown as next steps until their features exist (branding
  page, M10 email, demo data), rather than as empty wizard steps (Q-002).
- The first admin's language and time zone are copied from the organisation settings.

#### Web i18n with database languages (2026-12-06)
- Web app uses i18next 27.2.11 + react-i18next 18.0.3 (ADR-001). English is bundled, so the app
  still works if the API cannot be reached; `t('ns:key')` keeps its signature.
- Before the first render the app picks the UI language â€” choice on this device â†’ user's profile
  language â†’ browser â†’ organisation default â†’ English â€” and loads its text. `<html lang dir>`
  follow it. A saved choice for a language that is no longer available is ignored.
- New public endpoints: `GET /api/v1/i18n/languages` (English, languages in `locales/`, and
  languages enabled in the `Language` table, with the organisation default) and
  `GET /api/v1/i18n/{locale}/{namespace}` (file text merged with admin-added `UiMessage` rows;
  untranslated keys fall back to English in the client). Cached by browsers for 60 s. Spec updated.
- Language switcher lists the API languages and stays hidden while only one is available.
- Tests: languages list, Thai bundle from the DB, nested admin keys, 404/400 (server); language
  choice order, fallback to English, admin override of English, API failure (web). Checked by hand
  with a temporary Thai language in the dev database (switcher appears, Thai label shows,
  untranslated text in English; after removing it the page is English and the switcher hidden).

**Decisions made inside the design (Claude Code):**
- The switcher's choice is stored on the device (localStorage) and wins over the profile language
  until profiles can be edited (M4); then the choice will be saved to the profile.
- Changing language reloads the page (simple, and every text and `<html dir>` follows).
- Language and UI-text answers may be cached for 60 s; admin changes made in the database reach the
  server on restart until Admin â†’ Languages (M13) reloads them.

#### Sign-in screens, workspace layouts, language switcher, command palette (2026-12-06)
- Sign-in pages: sign in (remember me), two-step code (TOTP or recovery code), forced MFA
  enrolment (QR code + manual key, recovery codes shown once), forgot password (same answer for
  known and unknown addresses), reset password from the email link (`/reset-password#token=â€¦`;
  the token is removed from the address bar on load; failed password rules are listed).
- Route guards: signed-out visits go to `/login?redirect=â€¦` and come back after sign-in (same-site
  paths only); half-finished sign-ins go to the MFA step; `/` opens the user's landing page.
  A 401 from any later call drops the cached session and returns to sign-in.
- Layouts: portal (16 px base, centred), agent (14 px, left rail for views), admin (14 px, section
  list). Header with organisation name, workspace switch (only workspaces the user may use), theme,
  language and sign-out; skip-to-content link; friendly error page instead of a stack trace.
- Workspaces follow permissions, not role names (roles are editable): agent = any ticket
  read/update team/all; admin = settings, user, role or org management; everyone gets the portal.
  Landing: agent â†’ admin â†’ portal.
- `GET /api/v1/auth/session` (and login / MFA answers) now include `permissions`: the user's
  effective permission keys, empty until the sign-in is complete. Spec updated.
- Command palette shell (Ctrl+K / Cmd+K, agent and admin): search box with keyboard list
  (combobox/listbox pattern), commands: go to workspace, change theme. Matching is substring per
  word, so Thai and Japanese work.
- Language switcher: lists languages from `locales/_meta.json`, hidden while only one is enabled.
- Web `t()` now takes full `'ns:key'` literals (`common`, `errors`), so `pnpm i18n:check` sees
  web keys (0 warnings). Unused M0 keys removed.
- shadcn/ui components added: Input, Label, Card, Dialog. New dependency `uqr` 0.1.3 (ADR-001).
- Tests: workspace/landing rules for every seeded role, open-redirect guard, palette filter and
  shortcut, i18n lookup, session permissions (server). Playwright smoke now mocks the API
  (sign-in round trip, workspace redirect, theme, not-found) â€” still not run here (no Playwright
  browser on the dev PC). All flows, including MFA enrolment and verify, were checked by hand
  against a local SQLite server.

**Decisions made inside the design (Claude Code):**
- The command palette is for agents and admins only (docs/05 Â§1.4 "keyboard-first for agents");
  the portal keeps a simple header.
- Admin navigation shows its sections as plain text until each page exists (no dead links).
- The MFA QR code is generated in the browser (`uqr`), not by a server or online service.

#### Web stack, theme tokens and dark mode (2026-12-06)
- `apps/web` now uses TanStack Router (code-based routes) and TanStack Query, Tailwind CSS 4 and
  shadcn/ui (`components.json`, first component: `Button`). `@/` import alias = `src`.
- Design tokens in `src/styles.css` (shadcn variable names, neutral base, semantic success / warning /
  info / destructive), light and dark sets, Thai/Japanese system font fallbacks, line-height 1.6,
  reduced-motion support.
- Brand colours come from settings: new public endpoint `GET /api/v1/branding` (org name, primary and
  accent colour, default language; nothing else). The SPA writes them to `--brand-primary` /
  `--brand-accent`; the text colour on them is computed (white or black, whichever contrasts more).
- Dark mode: light / dark / system toggle, saved in `localStorage` (`itdesk.theme`);
  `public/theme-init.js` applies it before first paint (external file because the CSP blocks inline
  scripts).
- Placeholder routes `/portal`, `/agent`, `/admin` (`/` â†’ `/portal`) and a not-found page, until the
  layouts and role-based landing of the next task.
- New dependencies pinned in ADR-001 (TanStack, Tailwind, radix-ui, CVA, clsx, tailwind-merge,
  tw-animate-css, lucide-react, zod in web).
- Tests: theme and contrast helpers (unit), public branding route, Playwright smoke for redirect,
  theme toggle + persistence and not-found (not run yet: no Playwright browser on the dev PC, no e2e job in CI; the same flows were checked by hand in a browser).

**Decisions made inside the design (Claude Code):**
- Branding is read through a dedicated public route instead of opening the settings list, so no
  other setting can leak to anonymous users.
- TanStack versions one step behind the newest, because pnpm's minimum-release-age guard rejected
  releases less than a day old; the guard was kept.
- Code-based routing (no route generator) keeps the build simple; can move to file routes later.

### M2 â€” Core platform (in progress)

#### OpenAPI spec and `/api/docs` (2026-12-06)
- OpenAPI 3.1 generated from the routes: each `/api/v1/` route declares `config.docs` (summary, tag,
  Zod schemas from `packages/shared`); the server refuses to start when one is missing. Access line,
  `security` (session cookie, CSRF header on unsafe methods), `x-access` and a problem+json `default`
  response are added from the route config.
- Swagger UI at `/api/docs/`, spec at `/api/docs/json` and `/yaml`. Open in development/test; in
  production it needs `apitoken.manage`. The UI's online validator stays off (no outside calls).
- The spec is committed as `docs/api/openapi.json`; a test fails (also in CI) when it is stale.
- Shared schemas added: `problemDetailsSchema`, `fileViewSchema`. The access guard can now give all
  routes under a prefix one access rule (used for the docs UI plugin).
- New dependencies: `@fastify/swagger` 9.9.5, `@fastify/swagger-ui` 6.1.5 (ADR-001).
- Tests: the docs helpers, spec contents and security per route, the committed file, the startup
  check, and docs access in production.

**Decisions made inside the design (Claude Code):**
- "Admin only" for the docs in production means the `apitoken.manage` permission (admins and API
  integrators); development and test keep them open.
- Route docs live in `config.docs`, not Fastify's `schema`, so Zod in the handlers stays the only
  validation and responses are not reshaped by a serializer.
- Zod 4's built-in `z.toJSONSchema` converts the schemas instead of an extra converter package.

#### Server i18n, email templates, i18n:check (2026-12-06)
- `core/i18n`: i18next loads `locales/<lang>/*.json` (+ `_meta.json`) at start-up, then enabled
  `Language` rows and admin `UiMessage` overrides from the DB. Missing keys fall back to English.
  New optional env `LOCALES_PATH`.
- Request language: user preference â†’ `Accept-Language` â†’ `general.defaultLocale` â†’ `en`
  (`app.localeOf(request)`).
- API errors: problem+json `title` is now in the caller's language (`errors:<code>`); for 4xx the
  English message moves to `detail`. All error codes are listed in `ERROR_CODES`
  (`packages/shared/src/errors.ts`) and `AppError` only accepts those; `locales/en/errors.json` has a
  text for each.
- Email: `EmailRenderer` (`services.email`) renders built-in emails (password reset first) as
  subject + text + HTML in the recipient's language with a shared layout; all values HTML-escaped,
  action links must be http(s). Texts in `locales/en/email.json`.
- `pnpm i18n:check` (also in CI): fails on broken files, keys used in code but missing in English,
  `errors.json` out of step with `ERROR_CODES`, different `{{variables}}` in a translation; warns on
  untranslated, stale or unused keys.
- Shared helpers (`packages/shared/src/i18n.ts`): catalogue flatten/compare, plural bases,
  `Accept-Language` parsing, locale matching.
- New dependency: `i18next` 27.2.11 (ADR-001).
- Tests: shared helpers, service (fallback, plurals, DB overrides, RTL), email (escaping, Thai,
  fallback, link scheme), the check script, and error titles over HTTP with a Thai language in the DB.

**Decisions made inside the design (Claude Code):**
- Error `title` is translated on the server as well as by code on the client, so API users and
  logs get readable text; `code` stays the stable contract.
- `i18n:check` treats untranslated and unused keys as warnings, not failures (missing text falls
  back to English; V1 ships English only).
- The password-reset mail still only logs a warning until the email channel arrives (M10); the
  rendered template is ready for it.
#### Audit log, event bus, jobs, files (2026-12-06)
- Event bus (`core/events`): typed `DomainEvents`, handlers awaited in order, a failing handler is logged
  and does not stop the others. Settings changes (`settings.changed`) and auth events (`auth.event`)
  are published on it.
- Audit log (`modules/audit`): append-only `AuditLog` rows for settings changes (old/new value, secrets
  masked) and all auth events (login success/failure, lockout, MFA, password, logout); secret-looking
  keys in `details` are masked again before storing. `GET /api/v1/audit-log` (`auditlog.read`) with
  date/actor/action-prefix/entity filters and cursor paging.
- Settings API: `GET /api/v1/settings` (secrets masked), `PUT` / `DELETE /api/v1/settings/:key`. The key
  area decides the permission: `general.*` / `branding.*` need `settings.write`; `security.*`,
  `uploads.*` and any other area need `settings.security.write`.
- Job queue in the DB (ADR-003, `core/jobs`): typed job types, portable atomic claim (no two workers
  run the same job), 5-minute lease with reclaim, back-off 30 s â€¦ 1 h, `DEAD` after `maxAttempts`,
  `PermanentJobError`. Scheduler for recurring jobs (no duplicate while one is pending). Built-in
  cleanups: finished jobs (daily), ended sessions/tokens (hourly), unattached uploads (6-hourly).
- Files (`modules/files`): local storage under random keys, `POST /api/v1/files` (multipart, field
  `file`) and `GET /api/v1/files/:id`. Allowed-extension list and size limit from settings, magic-byte
  check against the extension, optional virus-scanner hook, Thai/Japanese file names kept,
  `Content-Disposition` with `filename*`, sandboxed CSP, `no-store`. Uploads stay private to the
  uploader until a module attaches them; access per entity is registered by the owning module.
- New dependency: `@fastify/multipart` 10.1.9 (ADR-001).
- Tests: event bus, masking, file types; DB tests for settings API permissions, audit filters/paging,
  upload/download/limits/cleanup and the job queue (on all three databases in CI).

**Decisions made inside the design (Claude Code):**
- Download access is deny-by-default; a file without a registered resolver answers 404.
- Text files (`txt`, `log`, `csv`, `eml`) pass the content check when the first 512 bytes hold no NUL byte.
- Only images are served inline; PDFs and everything else download as attachments.
- `DEAD` jobs are kept until an admin deals with them (admin UI in a later milestone).
#### RBAC (2026-12-06)
- 49 permission constants in `packages/shared/src/permissions.ts` (tickets, approvals, KB, assets, reports,
  people/org, settings areas, API tokens, data export, audit log, IT-audit permissions from docs/11 Â§5) and
  six default roles: End user, Approver, Agent, Team lead, Admin, Auditor (read-only).
- Seed (`pnpm db:seed`) mirrors permissions into `Permission` and creates the system roles; re-seeding keeps
  admin edits, adds permissions that are new in a release to the default roles that list them, and keeps
  `admin` complete. `seedDefaults` is now exported from `@itdesk/db`.
- Route guard: every `/api/` route declares `config.access` (`public` / `session` / `authenticated` /
  permission / `anyOf`) or the server refuses to start; auth routes declared accordingly.
- `Principal` (permissions from active roles + active teams, loaded once per request): `has`, `scope`,
  `canReach`, `assertCanReach` (row scope `all` > `team` > `own`; 404 on miss). `scopeFor` /
  `scopeAllows` are pure helpers in `packages/shared` (the web app can hide what the user cannot do).
- Tests: an allow and a deny test for every permission (generated from the constants), anyOf,
  deleted roles, seeded-role scopes; seed upgrade path.

**Decisions made inside the design (Claude Code):**
- Internal notes split into `ticket.internal.read` / `ticket.internal.write` so the Auditor can read but not write.
- Approver keeps its own role as in docs/01 Â§2; who approves what is decided per approval in M7.
- Row-scope misses answer 404 (not 403) against id probing; a missing permission on a route answers 403.
- Unknown permission keys left in the DB grant nothing.

**Fixed:** flaky secret-box tamper test (editing the last base64 character could change only padding bits).
#### Auth (2026-12-06)
- `/api/v1/auth`: `login`, `session`, `logout`, `logout-all`, `mfa/verify`, `mfa/setup`,
  `mfa/setup/confirm`, `mfa/disable`, `mfa/recovery-codes`, `password/change`, `password/forgot`,
  `password/reset`. Contracts (Zod) in `packages/shared/src/auth.ts`.
- argon2id (OWASP baseline m=19 MiB, t=2, p=1; rehash on login when parameters change); policy = minimum
  length from settings (code points, so Thai counts per character), short common-password list, no
  email name / display name inside the password.
- DB sessions (token hash only) in an httpOnly SameSite=Lax cookie (Secure on https), sliding idle
  timeout from settings, rotation after MFA and MFA enrolment, logout everywhere; password change ends
  other sessions, reset ends all.
- CSRF: signed double submit â€” `x-csrf-token` = HMAC(session token) on every unsafe request with a session.
- Lockout after `security.lockout.maxFailures` wrong passwords or MFA codes; identical
  `invalid_credentials` answer and timing for unknown, inactive and locked accounts.
- TOTP (otplib, Â±30 s, a code is never accepted twice) with secrets encrypted at rest; 10 single-use
  recovery codes (hashed); MFA required for roles in `security.mfa.requiredRoles` (default `admin`),
  who must enrol before using the app and cannot disable it.
- Password reset: 256-bit token, hashed, 30 min, single use, newest link only; same 202 answer whether
  the account exists; mail is sent without waiting so timing does not tell either.
- Per-IP rate limits (`@fastify/rate-limit`): login/MFA 10/min, forgot/reset 5 per 15 min â†’ 429
  `rate_limited` with `Retry-After`.
- `AppError` carries RFC 9457 extension members (e.g. `issues`); new `ValidationError`,
  `UnauthenticatedError`, `ForbiddenError`; `parseInput()` validates bodies with shared schemas.
- New column `MfaSecret.lastUsedStep` (migration `mfa_last_used_step` for all three providers).
- New dependencies (ADR-001): argon2 0.45.2 (on the build allow-list), otplib 13.6.0, @fastify/cookie 11.1.5,
  @fastify/rate-limit 11.3.0.

**Decisions made inside the design (Claude Code):**
- Idle timeout by "remember me" (portal timeout, persistent cookie) vs not (agent timeout, browser cookie);
  per-role timeouts need landing pages by role (M3).
- A user whose role starts requiring MFA keeps an already-open session until it ends; the next login enforces it.
- Changing an authenticator or disabling MFA, and new recovery codes, ask for the password again.
- Reset link carries the token in the URL fragment (`#token=`) so it never reaches server/proxy logs.
- Auth routes are public or "own session" only; permission declarations come with RBAC (next task).
- Security events are logged as structured log lines until the audit service exists (next tasks).
- Breached-password list (docs/06) not bundled yet: licence/data-source decision â†’ **open question Q-001**.
#### Settings service (2026-12-06)
- Settings registry `SETTINGS` in `packages/shared/src/settings.ts`: key â†’ Zod schema, default, `secret` flag.
  V1 keys: org name, default locale, time zone, brand colours, security policy (password length, lockout,
  idle timeouts, MFA-required roles â€” "Standard" profile defaults from docs/06), upload size/types.
- `SettingsService` (`apps/server/src/core/settings/`): typed `get` (default when unset), validated `set`
  (same value = no-op), `reset`, masked `list()` for APIs, `onChange` events (old/new value, secrets as
  `********`), in-memory cache loaded once and updated on write.
- `core/crypto/secret-box.ts`: AES-256-GCM, key from `APP_SECRET` via HKDF-SHA256 per purpose, setting key as
  associated data (a ciphertext moved to another key fails), versioned `v1.` envelope.
- `@itdesk/db/testing` â†’ `setupTestDatabase()`; the server tests now share one migrated test database
  (SQLite temp file locally, CI containers per provider), so server integration tests run on all three DBs.

**Decisions made inside the design (Claude Code):**
- A stored secret that cannot be decrypted (changed `APP_SECRET`) makes `get()` throw `SecretDecryptError`
  instead of silently using the default; `list()` still shows it as set; saving it again repairs it.
- A stored value that no longer fits its schema falls back to the default with a warning (no crash at boot).
- No settings HTTP routes yet: they need RBAC (next tasks) and come with the admin UI.

### M1 â€” Database foundation (2026-12-06)
- Prisma **7.10.1** (pinned) with driver adapters for SQLite (`better-sqlite3`), SQL Server (`mssql`) and PostgreSQL (`pg`).
- All V1 models in `packages/db/prisma/models/*.prisma` (identity, rbac/org, tickets, catalogue/approvals,
  SLA/KB/assets, platform: notify, automation, survey, settings, audit, files, jobs, i18n; access governance).
- `scripts/gen-schema.ts` builds `prisma/providers/<provider>/schema.prisma` (provider header, `NoAction` on every
  relation, SQL Server `NVARCHAR(450)` / `NVARCHAR(MAX)`, PostgreSQL `TEXT`); `--check` mode for CI.
- `scripts/lint-schema.ts` (`pnpm db:lint`): rejects enums, scalar lists, nullable unique (incl. composite), cascade
  actions, `Json`, DB-generated ids, non-string ids, native `@db.*` types, unknown types, models without an id.
- Migrations per provider (`20261206023017_init`), made **without a live database**: `pnpm db:migrate:dev --name <change>`
  diffs each provider's committed snapshot schema against the new one; `pnpm db:migrate:check` fails CI when models
  change without a migration. `pnpm db:migrate`, `db:migrate:status`, `db:seed`, `db:switch`, `db:generate`, `db:check`.
- `createDatabase()` picks client + adapter from `DATABASE_PROVIDER` (only that provider's code is loaded);
  SQLite runs with WAL, `busy_timeout`, `foreign_keys = ON`.
- Repository base: UUIDv7 `newId()` (monotonic, own code), `BaseRepository`, `notDeleted`, case-insensitive
  `search()` with LIKE-wildcard escaping, `withTransaction()`, JSON-text helpers, `isUniqueViolation()`,
  `CounterRepository.next()` (portable, race-safe, can join the caller's transaction).
- Idempotent seed: 8 statuses, priority matrix, `en` language, 8 office-IT categories, default office-hours calendar.
- Server: database created at boot, `GET /ready` pings it, disconnect on shutdown; boot fails fast if
  `DATABASE_URL` does not match `DATABASE_PROVIDER`.
- Value lists in `packages/shared/src/constants.ts`.
- CI: `pnpm db:generate` + `pnpm db:check` in the checks job; DB matrix creates the SQL Server database, waits for
  health, and runs repository + server integration tests on each provider. Docker image generates the clients at
  build time and runs `migrate deploy` + seed before start.

**Decisions made inside the design (Claude Code):**
- JSON columns are `String // @long` text, not Prisma `Json` (unsupported on SQL Server); repositories (de)serialise
  and validate with Zod. Docs 02/03 updated.
- Plain `String` is `NVARCHAR(450)` on SQL Server so it can be indexed â†’ short strings max 450 chars everywhere.
- Relations (FKs) within a module plus the core ones in docs/03; cross-module references are plain indexed id
  columns (modules talk through services).
- `better-sqlite3` is 12.11.1 via the adapter (it requires `^12.6.0`), not 13.2.0 as listed earlier in ADR-001.
- `prisma` CLI is a runtime dependency (Docker runs migrations on start). Prisma update checks/telemetry disabled.
- Relative SQLite paths resolve against the repo root (server, migrate and seed share one file).
- Added tables that follow the rules: `MfaRecoveryCode`; `Status.label` (English label).
- Roles/permissions seed moves to M2 (needs the permission constants), Thai holidays to M6.

**Known limits / not tested locally:** SQL Server and PostgreSQL run only in CI (no Docker on the dev PC); all three
passed in CI after fixing the SQL Server `migration_lock.toml` (Prisma expects `mssql`). On SQLite, `%`/`_` typed in a search still act as
wildcards (wider results). Docker image build not run locally. `FILE_STORAGE_PATH` still resolves against the
server's working directory (unlike the SQLite path). Commit made with git hooks skipped (hooks cannot run on this PC);
lint, format, typecheck and tests were run by hand.

### M0 â€” Repo skeleton (2026-12-06)
- pnpm 12 monorepo: `apps/server`, `apps/web`, `packages/db` (placeholder for M1), `packages/shared`, `locales/en`.
- TypeScript 6.0.3 strict ESM, ESLint 10 flat config (`strictTypeChecked`, named-exports rule), Prettier, Vitest 5,
  Playwright 1.65 (smoke test), Husky + lint-staged pre-commit.
- Server: Fastify 5 with helmet, Zod env config loader (`src/config/env.ts`, never echoes values),
  RFC 9457 problem+json errors, `GET /health` (liveness) and `GET /ready` (readiness; storage check, pluggable for DB in M1),
  serves the built SPA with client-route fallback.
- Web: React 19 + Vite 8 placeholder shell; all text via `t()` from `locales/en` (i18next arrives in M3).
- `Dockerfile` (multi-stage, non-root `node` user, `/data` volume, healthcheck) and `docker-compose.yml`
  (default SQLite; profiles `postgres`, `mssql`).
- GitHub Actions: lint/format/typecheck/unit/build on Node 24 + 26; DB matrix (SQLite, SQL Server 2022, PostgreSQL 17)
  running `pnpm test:db`; Docker build + `/health` smoke test.
- `CONTRIBUTING.md`, `SECURITY.md`; exact versions recorded in ADR-001.

**Decisions made inside the design (Claude Code):**
- TypeScript pinned to 6.0.3, not 7.x â€” typescript-eslint 8.74 supports TS `<6.1` only.
- Server runs `.ts` directly with Node's built-in type stripping; no server build step, `tsx` not used (ADR-001).
- pnpm build-script allow-list uses pnpm 12's `allowBuilds` (better-sqlite3, prisma, @prisma/engines).
- `docs/` and Markdown are excluded from Prettier to keep the hand-formatted design docs unchanged.
- Work happens on the `dev` branch (build plan Â§4).

**Not tested locally:** Docker image build and compose (Docker is not installed on the dev PC), the SQL Server /
PostgreSQL CI legs (no DB code yet in M0 â€” they only prove the matrix runs), Playwright E2E (browsers not installed).

### Token-saving conventions (2026-12-07)
- `AGENTS.md` Token rules; `Docs:` section links under every open task in the build plan (M5â€“M12).
- `test-runner` subagent (Haiku) reports failures only; PreToolUse hook tails `pnpm test`/`vitest` output to 100 lines.
- From here on, new CHANGELOG entries are appended at the end of this file (older entries above are newest-first).

### M5 â€” Ticket service (2026-12-07)
- `modules/tickets`: create (per-type/year numbers `INC-2026-00042`, org time zone), field changes, priority matrix + override with reason, assign (take / `assign.team` / `assign.all`), status moves by category, resolve with code + note, convert INCâ†”REQ (number kept), merge, links, parent; `TicketEvent` history; `ticket.created` / `ticket.changed` events.
- Settings `tickets.numberPrefixes`, `tickets.resolution.required`, `tickets.resolution.codes`; 7 new error codes.
- Rich text sanitised server-side with `sanitize-html` 2.18.2 (`core/html.ts`, ADR-001).

### M5 â€” Statuses, categories, priority matrix admin (2026-12-07)
- `/api/v1/ticket-statuses` create/change/reorder/delete (`settings.servicedesk.write`): every category keeps an active status, the default is an active NEW status, used statuses are deactivated, not deleted.
- `/api/v1/categories` tree (depth â‰¤ 3, sibling-unique names, no cycles); `/api/v1/priority-matrix` moved to the SLA module.
- Admin pages Statuses, Categories and Ticket settings (matrix, number prefixes, resolution codes); error codes `status_required`, `category_too_deep`.

### M5 â€” Comments, mentions, attachments (2026-12-07)
- `/api/v1/tickets/:id/comments`: public replies and internal notes (`ticket.internal.*`), sanitised HTML, own pending uploads attached; ticket create takes `attachmentIds`; downloads guarded per ticket / note visibility.
- Desk's first public reply sets first response and NEW â†’ OPEN; requester reply PENDING â†’ OPEN (setting `tickets.reopenOnRequesterReply`); @mentions add watchers; `ticket.commented` event.
- Web: Tiptap 3.35.1 editor (`RichTextEditor`, @mention list) and `CommentThread` with uploads (ADR-001).

### M5 â€” Agent workspace (2026-12-07)
- `/agent/tickets`: views (mine, unassigned, open, waiting, resolved, all), split list/detail, search, status/priority/team/assignee controls, resolve dialog, history, requester side panel (contact, VIP, other tickets), new-ticket dialog with uploads.
- Shortcuts j/k, r, a, n, /; bulk take / status / priority with per-ticket results (`POST /tickets/bulk`).
- Live updates over SSE (`GET /tickets/live`, ids only, scoped to what each agent may see).

### M5 â€” Portal (2026-12-07)
- Portal home, my tickets (open / all), report a problem (rich text, files, category, impact, urgency), ticket page with conversation; requesters see "Waiting on you" for PENDING.
- Cancel, accept solution, reopen within `tickets.reopenDays` (reason posted as a reply), CSAT 1â€“5 + comment once (`Survey`); error codes `reopen_expired`, `survey_done`.
- KB suggestions in the report form wait for the knowledge base (M8).

### M5 â€” Canned responses (2026-12-07)
- `/api/v1/canned-responses`: personal replies for their owner; shared ones for everyone or one team need `canned.manage`; bodies sanitised; shared changes audited.
- `POST /canned-responses/:id/render` fills `{{requester.firstName}}`, `{{requester.name}}`, `{{ticket.number}}`, `{{ticket.title}}`, `{{agent.name}}` (HTML-escaped) for a ticket the agent can read.
- Web: picker in the desk reply box inserts the filled reply; `/agent/canned` page (list, search, create/edit with placeholder help, share and team for managers, delete).

### M6 â€” Business calendars and holidays (2026-12-08)
- `modules/sla/time.ts`: `addBusinessMinutes`, `businessMinutesBetween` (Temporal; overnight, weekend, holiday, lunch break, DST table tests).
- `/api/v1/business-calendars` (+ `/holidays`): working hours per weekday, time zone, one default; audited; error codes `calendar_default_required`, `holiday_exists`.
- Seed: Bank of Thailand holidays 2026 and 2027 into the default calendar (this year and next, once per year). Admin page Business hours.

### M6 â€” SLA policies and clocks (2026-12-08)
- `/api/v1/sla-policies` (+ `/order`): conditions, targets per priority Ã— metric, escalations; audited. Seeded "Standard" policy; migration `sla_policy_escalations`.
- `SlaEngine`: clocks follow ticket events (start, first response, resolve, pause in PENDING, resume, reopen, priority change); `sla.check` job every minute warns, breaches, raises priority / moves team.
- Tickets list and detail carry `sla` clocks; chips in the agent workspace; admin page SLA policies with the `sla.recalcOnPriorityChange` switch.

### M7 â€” Services, catalogue items and forms (2026-12-08)
- Shared form schema (`packages/shared/src/catalog.ts`): 11 question types, required, help, choices, `showIf` on an earlier question; `formAnswersSchema()` checks answers in browser and server.
- `/api/v1/services`, `/api/v1/catalog-items` (+ `/translations/:locale`), audited; portal `/api/v1/catalog`, `/catalog/items/:id` (in the reader's language), `/catalog/items/:id/requests` (ticket routed to the item's team, answers in `Ticket.formAnswers` and the description), `/catalog/people` (names only, for the person question).
- Seed: sample catalogue (3 services, 7 items). Web: admin Service catalogue page with form builder, live preview and translations; portal "Request something". Asset picker waits for M9.

### M8 â€” Knowledge base (2026-12-08)
- `/api/v1/kb-articles` (+ `/status`, `/versions`, `/translations/:locale`, `/from-ticket`), `/api/v1/kb-categories`; status flow with writer/publisher rules, versions per language, audited status/delete/category changes; error code `ticket_not_resolved`.
- `/api/v1/kb` search (all languages, reader's language first, tag/category filter) and `/api/v1/kb/:id` (view count, own vote) + `/feedback`. Migration `kb_article_tags` (`KbArticleTag`).
- Web: portal Knowledge base pages, suggestions in "Report a problem", popular articles on portal home; agent KB list/editor (translations, version history, categories); "Create knowledge article" on resolved tickets. Seed: 10 starter articles.

### M9 â€” Assets, basic (2026-12-08)
- `/api/v1/asset-types` (custom fields), `/api/v1/assets` (CRUD, history events, own/all row scope, `warrantyBefore`), `/api/v1/tickets/:id/assets` links; audited type/delete/import actions; error codes `asset_tag_taken`, `invalid_custom_field`.
- CSV: `/api/v1/assets/import` (column mapping, dry run, all or nothing) and `/export` (same column names, formula guard); shared `toCsv`. Seed: 8 default asset types.
- Web: agent Assets list/page/types/import, assets panel on tickets, portal "My assets". No schema migration (models existed since M1).

### M9b.1 â€” System register, accounts and access grants (2026-12-08)
- `/api/v1/systems` (+ `/:id/roles`), `/api/v1/system-roles/:id`, `/api/v1/system-accounts`, `/api/v1/access-grants` (+ `/:id/revoke`); permissions `audit.system.*` / `audit.access.*`; error codes `grant_exists`, `grant_revoked`.
- History is the audit log (entity `System`, actions `access.*`, updates keep `changes`); grants are never edited or deleted, a revoke closes them; soft deletes blocked while in use.
- Web: agent Systems list, system page (roles, accounts, history), account page (grant with request ticket number, revoke). No schema migration (models existed since M1).

### M7.2 â€” Approval chains and approvals (2026-12-08)
- `/api/v1/approval-chains` (admin, audited), `/api/v1/approvals` (mine + decision), `/api/v1/approval-links/:token` (signed, expiring, sign-in required), `/api/v1/tickets/:id/approvals`; error codes `approval_pending`, `approval_decided`, `approval_link_invalid`.
- Catalogue items take an approval chain; requests wait in the new seeded `pending_approval` status; settings `approvals.fallbackApproverId`, `approvals.linkExpiryDays`; ticket events `APPROVAL_REQUESTED` / `APPROVAL_DECIDED`.
- Web: admin Approval chains (+ settings), chain on the item editor, portal My approvals, link page `/portal/approve/<token>`, approvals panel on tickets. No schema migration (models existed since M1).

### M9b.2 â€” Access linked to tickets, systems question (2026-12-08)
- `/api/v1/tickets/:id/access-grants`: grants given (`requestTicketId`) or revoked (`revokeTicketId`) under a ticket; agent ticket side panel "Access".
- Catalogue form question type `systems` with `/api/v1/catalog/systems` (active systems and roles, names only); answers are checked role ids, written into the description as "System: Role". No schema migration.

### M9b.3 â€” Leaver check (2026-12-08)
- Catalogue question type `leaver` (person leaving) marks offboarding tickets; `/api/v1/tickets/:id/leaver-check` lists the person's active grants and assigned assets; agent ticket panel "Leaver check".
- Setting `access.leaverCheck` (BLOCK default / WARN): BLOCK refuses resolving or closing while anything remains (409 `leaver_open_items`), via the new `TicketService.addCloseCheck`. No schema migration.

### M9b.4 â€” Access import and reconciliation (2026-12-08)
- `POST /api/v1/access-imports`: a system's user list as CSV or XLSX, column mapping (guessed when absent), dry run by default. Creates accounts for matched people, updates status and last login, grants missing roles; never revokes. Findings: not in register, not in file, role not in file, orphan, dormant.
- Agent system page â†’ Import accounts (check, then import). New server dependency `exceljs` 4.4.0. No schema migration (`AccessImport` already existed).

### M9b.5 â€” Access reports and time-limited users (2026-12-08)
- `GET /api/v1/access-reports/{grants,matrix,accounts,leavers}` (`audit.reports.read`), JSON or `format=csv`: access register (user profile, privileged, without approval, removed), access matrix, shared/service/vendor/test accounts, leaver removal timeliness (days from the offboarding ticket). Agent â†’ Access reports page.
- `User.accessUntil` (last day the user may sign in; admin user form): after it sign-in is refused and sessions end. Migration `user_access_until` (nullable column, all providers).

### M9b.6 â€” Access review campaigns (2026-12-08)
- `/api/v1/access-reviews`: draft, start (snapshot of active grants in scope, reviewer by system owner / user's manager / named, fallback reviewer when the rule finds nobody), cancel, close (all decided, follow-up tickets done), XLSX evidence pack. Agent â†’ Access reviews; printable campaign page for PDF.
- Reviewers: Portal â†’ My access reviews (`/api/v1/my-access-reviews`, `/api/v1/access-review-decisions`); remove/change raise a ticket for the system's technical team. End user role gets `audit.review.decide`. New error codes `review_*`. No schema migration (tables existed).

### M9c.1 â€” Budget settings, cost categories, vendors (2026-12-09)
- `/api/v1/cost-categories` (`budget.manage`; unique code, one level, CAPEX/OPEX, GL code text) and `/api/v1/vendors` (`expense.manage`); Admin â†’ Budget pages for both plus budget settings (`budget.fiscalYearStartMonth`, `budget.baseCurrency`, `budget.vatRates`, `budget.whtRates`).
- New permissions `budget.read|manage|approve`, `expense.read|manage` (Auditor gets the reads). `Department.costCentreCode`; `Asset.vendorId` with a picker and import matching by vendor name or tax ID.
- Migration `budget_categories_vendors` (new tables `CostCategory`, `Vendor`; nullable columns on `Department`, `Asset`).

### M9c.2 â€” Budget plans, lines, transfers, import (2026-12-09)
- `/api/v1/budget-plans` (+ `submit|return|approve|lock`, `lines`, `import`, `transfers`), `/api/v1/budget-lines/:id`, `/api/v1/budget-transfers/:id/approve|reject`; reads `budget.read|manage|approve`, changes `budget.manage`, decisions `budget.approve`.
- Versions per FY (active = highest approved), copy from active plan or last FY, 12 monthly periods with even spread, transfers per period checked against what is left, CSV/XLSX line import with dry run. Agent â†’ Budget planning.
- New error codes `budget_status`, `budget_draft_exists`, `budget_source_missing`, `budget_transfer_exceeds`. Migration `budget_plans` (`BudgetPlan`, `BudgetLine`, `BudgetLinePeriod`, `BudgetTransfer`).

### M9c.3 — Expense register (2026-12-09)
- `/api/v1/expenses` (+ `record`, `void`, `import`), `/api/v1/expense-budget-lines`, `/api/v1/expense-settings`; reads `expense.read|manage`, changes `expense.manage`. Agent → Expenses and a Costs panel ("Add cost") on agent ticket and asset pages.
- DRAFT / RECORDED / VOID (never deleted), budget line of the active plan with what is left, manual FX to base currency, VAT/WHT amounts, invoice attachments, duplicate check on vendor + invoice no. (case-insensitive), CSV/XLSX import with dry run that skips duplicates.
- New error codes `expense_status`, `expense_duplicate`. Migration `expenses` (`Expense`, `ExpenseImport`).

### M9c.4 — Budget check and commitments (2026-12-09)
- Catalogue items get `budgetCheck` OFF/WARN/ENFORCE, cost category and default estimate; the request's budget line, estimate and over-budget flag are kept on the ticket.
- Approval steps get conditions (`OVER_BUDGET`, `COST_OVER`); ENFORCE adds a budget step for the line owner (setting `budget.fallbackApproverId`); each decision stores a budget snapshot shown to approvers.
- Commitments: opened on final approval, released by RECORDED expenses on the ticket, cancelled with the ticket; `/api/v1/commitments`, `PUT /api/v1/tickets/:id/estimated-cost`; available budget now subtracts commitments.
- New error code `commitment_status`. Migration `budget_check_commitments`.

### M9c.5 — Recurring costs and renewals (2026-12-09)
- `/api/v1/recurring-costs` (`expense.read|manage`); Agent → Recurring costs with "Record this period"; expenses get `recurringCostId`.
- Daily job `budget.renewals`: end, auto-renew by whole terms, `budget.renewal_due` once per renewal date, optional owner ticket and DRAFT expenses (settings `budget.renewalTickets`, `budget.recurringDrafts`).
- `RecurringCost.fxRate` added (manual rate for foreign-currency costs). Migration `recurring_costs`.

### M9c.6 — Budget reports and roles (2026-12-09)
- `/api/v1/budget-reports/*`: budget vs actual vs committed, variance, forecast, renewals, top vendors, cost per asset/system (JSON or CSV); `GET /api/v1/expenses/export`.
- Agent → Budget reports; "Export CSV" on Expenses. Seed roles Budget admin and Finance viewer.
- Unit tests for fiscal-year, period and report maths; no migration.

### M10.1 — Notifications framework (2026-12-09)
- New `notify` module: rules → recipients → profile switches → templates (event × channel × locale) → in-app rows (bell with SSE) and `DeliveryLog`; email logged SKIPPED until the email channel lands.
- `/api/v1/notifications` (inbox), `/api/v1/notification-rules`, `/api/v1/notification-templates` (+ preview), `/api/v1/notification-deliveries`; Admin → Notification rules, templates, Delivery log.
- Built-in templates in `locales/en/email.json` (`notify.*`); default rules seeded on an empty table. No migration.

### M10.2 — Email channels: out and in (2026-12-09)
- New `mail` module: SMTP / IMAP / Microsoft Graph channels (`/api/v1/mail-channels`, secrets encrypted, test button); notifications and password reset now go out as `mail.send` jobs.
- Email-to-ticket (`mail.poll` every 60 s): threading by Message-ID then `[number]`, quote stripping, loop/bulk protection, unknown-sender rule (`mail.unknownSender`, default HOLD), Agent → Received mail queue.
- Setup wizard step 3 (optional outgoing mail). `.eml` corpus incl. TIS-620 and ISO-2022-JP. Deps: nodemailer 10.6.3, imapflow 2.12.2, mailparser 3.15.2. No migration.

### M10.3 — Microsoft Teams webhooks (2026-12-09)
- New `teams` module: Admin → Teams webhooks (`/api/v1/teams-webhooks`, Workflows URL encrypted and never returned, https only, "Post a test card").
- Notification rules gain channel `TEAMS` with recipient `TEAMS_CHANNEL`; cards are Adaptive Cards (ticket, priority, status, team, assignee, next SLA due, "Open ticket"), queued as `teams.post` jobs and logged in the delivery log. Built-in `TEAMS` templates for every event.
- Cards never carry internal note text or signed approval links. No migration.

### M10.4 — Budget notifications (2026-12-09)
- New notification events `approval.over_budget` (the extra budget step, with line, estimate, left and over-by figures and the approve/reject link) and `budget.renewal_due` (to the recurring cost's owner, new recipient OWNER; works without a renewal ticket).
- Built-in email, in-app and Teams texts; default rules over budget → approver (email, in-app) and renewal → owner (email, in-app).
- Default notification rules are now seeded per event that never had a rule, so existing installs get the new ones and deleted rules stay deleted. No migration.

### M11.1 — Automation rules (2026-12-10)
- New `automation` module: triggers ticket created/changed, comment added, SLA warning/breach, cron schedule (org time zone, `automation.schedule` job); ALL/ANY condition groups; up to 10 actions (team, assignee, category, priority, tag, watcher, internal note, notification).
- Loop guard via the async call chain (a rule never fires on its own changes, logged SKIPPED); every fired rule logged in `AutomationRun`. Admin → Automation rules / Automation log (`settings.automation.write`, `settings.read`).
- New notification event `automation.notify` (template only, not for notification rules). Not built: round-robin and webhook actions (S). No migration.

### M11.2 — Dashboard, performance table, CSV/XLSX export (2026-12-10)
- New `reports` module: Agent → Dashboard (`/api/v1/dashboard`): open by status/priority/team/age, created vs resolved per day, SLA met %, CSAT, top categories, IT budget used % (budget permissions only).
- Agent/team performance table (`/api/v1/reports/performance`): resolved, average first response and resolution.
- `sendTable()` exports CSV or XLSX; `format=xlsx` added to assets, expenses and budget reports; new `GET /api/v1/tickets/export` (`report.export`). No migration.

### M12.1 — Admin → Languages (2026-12-10)
- New `languages` module (`/api/v1/languages`, `settings.languages.write`; list/export/missing with `settings.read`): add a language from English (added off), edit, on/off, make default (`general.defaultLocale`), delete with its text.
- Export one JSON of all namespaces (translation over English); import that JSON or a language-pack ZIP (`jszip` 3.10.2, already in the tree via exceljs; 2 MB per unpacked file). Unknown keys and other `{{variables}}` than English are reported, not stored.
- Missing-key report and translated/total per language. `I18nService.loadFromDatabase()` now rebuilds from the files, so deletes apply without restart. New error codes `language_exists`, `language_pack_invalid`. Not built: side-by-side editor in the UI. No migration.

### M12.2 — Security profiles, headers, ZAP, ASVS checklist (2026-12-10)
- Admin → Security rules: Standard/Strict profile (`PUT /api/v1/security-profile`) or single rules. New: MFA for all staff or everyone, password again before admin changes (`POST /api/v1/auth/confirm`), admin IP allow-list, ClamAV scan of uploads. Staff now always use the agent idle timeout ("remember me" is for portal users).
- **Upgrade note:** `X-Forwarded-For` is only believed from `TRUSTED_PROXIES` (new, empty by default); set it behind a reverse proxy.
- Own CSP (no inline script, no framing), HSTS only on https, `Permissions-Policy`, `no-store` on API answers. CI runs an OWASP ZAP baseline scan (report only). `docs/security-checklist.md` lists ASVS 5.0 Level 1 with the open gaps. No migration.

### M12.2a — Node 26 is the minimum (2026-12-10)
- Fixed: SLA due times and scheduled automation rules failed on Node 24, also in the Docker image, because Node 24 has no `Temporal`. Docker image and CI now use Node 26 (ADR-001).
- **Upgrade note:** installs without Docker need Node 26 LTS.
- Formatting only: 9 files that failed `pnpm format:check`.

### M12.2b — Dependency advisories (2026-12-10)
- Two high-severity advisories fixed with pnpm overrides: `effect` 3.22.1 (under Prisma) and `unzipper` 0.12.5 (under exceljs), see ADR-001. CI now fails on high or critical advisories (`pnpm audit --audit-level high`).

### M12.3 — Accessibility pass (2026-12-10)
- New CI job `e2e`: axe (WCAG 2.2 A/AA) on 72 pages and 7 opened states in light and dark, plus keyboard-only tests of the main paths, against the real server (`pnpm build && pnpm e2e`). New dev dependency `@axe-core/playwright` 4.14.1.
- Fixed: links and focus rings had too little contrast in dark mode; they now use a shade of the brand colour that reaches 4.5:1. Errors are a darker red in light mode.
- Fixed: the text editor toolbar did not work with the keyboard; focus was lost after a dialog closed; two close/remove buttons were smaller than 24 px; "saved" notes were not reliably announced.
- Not done: a manual screen-reader run; phone width. No migration.

### M12.2c — Strict profile and MFA (2026-12-10)
- Decided (Q-005, ADR-011): Strict requires two-step sign-in for IT staff; portal users stay optional. Behaviour is unchanged; Admin → Security rules now says so and links to the "Everyone" option.
- Planned for V1: identity check before Resolve (FR-TKT-12, own task in M12; Q-006 is open). No migration.

### M12.4 — Identity check before Resolve (2026-12-11)
- Categories have "Identity check required" (Q-006, ADR-012). While the rule is on (Admin → Security rules: off in Standard, on in Strict), agents confirm who is asking and how before the ticket can be resolved, in bulk too. Written to the history and the audit log.
- New installs get the ticked sub-categories "Password reset" and "Access request". Agents can change a ticket's category on the ticket page.
- **Upgrade note:** migration `identity_check`. Existing installs: tick the categories by hand; a Strict install shows "Custom" until Strict is applied again.

### M12.5 — In-app Help (2026-12-14)
- New Help page (`/help`, ? button in the top bar): short how-to topics for end users, agents and admins, each shown only to people who can open that page, with a link to it.
- Text is in `locales/en/common.json` (`help.*`), so it can be translated with the other UI text. No migration.
