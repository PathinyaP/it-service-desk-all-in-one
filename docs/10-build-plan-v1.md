# 10 — Build plan V1 (for Claude Code / next chat)

Work in **milestones**. Each milestone ends with: tests green on SQLite (+ SQL Server/PostgreSQL in CI from M1), `pnpm lint` clean, docs updated, a git commit and a short entry in `CHANGELOG.md`.

> Recommended tool: **Claude Code** in a local clone (not inside OneDrive — see §4). Start each session with: *"Read AGENTS.md and docs/10-build-plan-v1.md. Continue with the next unchecked task."*

## M0 — Repo skeleton (½ day)
- [x] pnpm monorepo: `apps/server`, `apps/web`, `packages/db`, `packages/shared`, `locales/`.
- [x] TypeScript strict, ESM, ESLint/Prettier, Vitest, Playwright, Husky pre-commit (lint-staged).
- [x] Record exact versions in `docs/adr/ADR-001-stack.md` (Node 24 LTS, Fastify 5, React 19, Vite, Prisma **7.x pinned** — `prisma@7` / `@prisma/client@7`, never `latest`).
- [x] `.env.example`, Zod config loader, `/health` `/ready`.
- [x] Dockerfile (multi-stage, non-root), `docker-compose.yml` with profiles `sqlite` (default), `mssql`, `postgres`. _(SQLite is the default with no profile needed; build verified in CI only — no Docker on dev PC.)_
- [x] GitHub Actions: lint, typecheck, unit tests; matrix job for DB tests (SQLite, SQL Server 2022 container, PostgreSQL 17 container).
- [x] `AGENTS.md`, `CLAUDE.md`, `LICENSE` (MIT), `docs/WORKFLOW.md`, `docs/open-questions.md` (done at design stage).
- [x] `CONTRIBUTING.md`, `SECURITY.md`.

## M1 — Database foundation (1–2 days)
- [x] Models in `packages/db/prisma/models/*.prisma` per [03-data-model](03-data-model.md).
- [x] `scripts/gen-schema.ts`: builds provider schemas (adds provider header + native types like `@db.NVarChar(Max)` for SQL Server long text).
- [x] `scripts/lint-schema.ts`: fails on `enum`, arrays, nullable `@unique`, cascade actions.
- [x] Migrations per provider; `pnpm db:switch <provider>`, `pnpm db:migrate`, `pnpm db:seed`.
- [x] Prisma client factory choosing adapter by `DATABASE_PROVIDER`.
- [x] Repository base: UUIDv7 ids, soft delete, `search()` helper, transaction helper, `Counter.next()`.
- [x] Integration test suite runs on all three DBs. _(CI run 47602334836: SQLite, SQL Server 2022, PostgreSQL 17 green.)_

## M2 — Core platform (2–3 days)
- [x] Settings service (typed registry, cache, encryption for secrets, change events). _(Audit-log subscription is wired when the audit service lands.)_
- [x] Auth: local login, argon2id, sessions, CSRF, lockout, rate limits, password reset, TOTP + recovery codes. _(Reset email waits for the email channel, M10; breached-password list: NCSC top-100k bundled, ADR-005.)_
- [x] RBAC: permission constants, roles seed, route guards, scope helpers + allow/deny tests.
- [x] Audit log service. Event bus. Job runner + scheduler. File storage (local) + upload/download routes.
- [x] i18n server side (email/templates) + `pnpm i18n:check`.
- [x] OpenAPI generation + `/api/docs`. _(Spec committed as `docs/api/openapi.json`; Swagger UI needs `apitoken.manage` in production.)_

## M3 — Web shell (2 days)
- [x] Vite + React + TanStack Router/Query + Tailwind + shadcn/ui; theme tokens from settings; dark mode. _(Brand colours via public `GET /api/v1/branding`; Playwright smoke updated but not run yet: no Playwright browser on the dev PC and no e2e job in CI; checked by hand in a browser.)_
- [x] Login, MFA, password reset screens. Layouts for portal / agent / admin. Language switcher. Command palette shell. _(Session info now lists effective `permissions`; workspaces and landing page follow them. Language switcher stays hidden with one language — DB languages come with the next task.)_
- [x] i18next with `locales/en` + DB-backed overrides/extra languages (`Language`, `UiMessage`); language switcher hidden when only one language. _(Public `GET /api/v1/i18n/languages` and `/api/v1/i18n/{locale}/{namespace}`; web uses i18next + react-i18next with English bundled. DB changes reach the server on restart until Admin → Languages (M13) reloads them.)_
- [x] Setup wizard (first run). _(Step 1: setup code from `setup-code.txt` in the data folder + first admin, then forced MFA; step 2: organisation name, default language, time zone. Logo, email channel and sample data are listed as next steps until their admin pages exist — see Q-002.)_

## M4 — Org & people (1–2 days)
- [x] Users (CRUD, CSV import, deactivate), departments, locations, teams, roles UI.
- [x] Profile page (language, time zone, notification preferences, MFA).

## M5 — Tickets (4–5 days)
- [x] Ticket service: create/update/assign/status/merge/link/convert; history events; counters per type/year. _(API only; UI comes with the agent workspace and portal tasks. Converting keeps the ticket number. CLOSED/CANCELLED are final. Rich text sanitised with `sanitize-html`.)_
  - Docs: [01 §3.1](01-requirements-v1.md#31-tickets-incident--service-request--m) · [03 §2](03-data-model.md#2-tables-by-module-v1) · [03 §3](03-data-model.md#3-value-lists-stored-as-strings-defined-in-packagessharedsrcconstantsts) · [03 §4](03-data-model.md#4-draft-prisma-models-core-subset-provider-neutral) · [04 §1](04-workflows.md#1-ticket-lifecycle)
- [x] Statuses, categories, priority matrix admin. _(Statuses have no soft delete: only unused ones can be deleted, others are deactivated. Category depth ≤ 3. The matrix lives in the SLA module.)_
  - Docs: [03 §3](03-data-model.md#3-value-lists-stored-as-strings-defined-in-packagessharedsrcconstantsts) · [04 §1](04-workflows.md#1-ticket-lifecycle) · [01 §3.10](01-requirements-v1.md#310-administration--settings--m)
- [x] Comments public/internal, mentions, attachments, sanitised rich text (Tiptap). _(Agent public reply sets first response and NEW → OPEN; requester reply PENDING → OPEN (setting `tickets.reopenOnRequesterReply`). Only the desk can @mention; mentioned users become watchers. Thread UI is mounted by the workspace and portal tasks.)_
  - Docs: [01 §3.1](01-requirements-v1.md#31-tickets-incident--service-request--m) · [03 §2](03-data-model.md#2-tables-by-module-v1) · [06 §2](06-security.md#2-controls-by-area-asvs-50-chapter-themes)
- [x] Agent workspace: views, split list/detail, shortcuts, bulk actions, SSE updates, requester side panel. _(Views are fixed queues (mine, unassigned, open, waiting, resolved, all); saved custom views wait for M7 reports. SSE sends ticket ids only (`/tickets/live`); the browser refetches. Resolving stays one ticket at a time (code + note).)_
  - Docs: [01 §3.3](01-requirements-v1.md#33-agent-workspace--m) · [05 agent workspace](05-ui-ux.md#agent-workspace-desktop) · [05 §4](05-ui-ux.md#4-interaction-details) · [02 §7](02-architecture.md#7-real-time)
- [x] Portal: report a problem (with KB suggest), my tickets, reply, cancel, reopen, CSAT. _(KB suggest: the slot is in the report form; it is filled when the knowledge base exists (M8). Requester also accepts a solution (RESOLVED → CLOSED). Reopen within `tickets.reopenDays` (default 7) with a reason, which becomes a public reply. CSAT once per ticket.)_
  - Docs: [01 §3.2](01-requirements-v1.md#32-self-service-portal--m) · [05 portal home](05-ui-ux.md#portal-home-mobile-and-desktop) · [05 ticket creation](05-ui-ux.md#ticket-creation-portal) · [04 §2](04-workflows.md#2-incident-flow-end-to-end)
- [x] Canned responses. _(Personal ones belong to their owner; shared ones (everyone or one team) need `canned.manage`. Placeholders `{{requester.firstName}}`, `{{requester.name}}`, `{{ticket.number}}`, `{{ticket.title}}`, `{{agent.name}}` are filled on the server for a ticket the agent can read, values HTML-escaped. Picker in the desk reply box; page `/agent/canned`.)_
  - Docs: [01 §3.3](01-requirements-v1.md#33-agent-workspace--m) · [03 §2](03-data-model.md#2-tables-by-module-v1)

## M6 — SLA (2–3 days)
- [x] Business calendar + holidays (seed Thai holidays current year) + business-time math (pure functions, table tests). _(Math in `modules/sla/time.ts` uses Node's built-in `Temporal`; on DST days a period counts real elapsed time. Holidays: Bank of Thailand lists for 2026 and 2027 in `packages/db/src/thai-holidays.ts`; the seed adds this year and next to the default calendar once per year. Admin page `/admin/business-hours` (`settings.sla.write`). Picking a calendar per location waits for the policies task.)_
  - Docs: [01 §3.5](01-requirements-v1.md#35-sla--m) · [04 §4](04-workflows.md#4-sla-calculation) · [03 §6](03-data-model.md#6-seed-data-first-run)
- [x] Policies/targets admin; clocks on ticket events; pause/resume; warning/breach job; escalation actions; UI chips. _(Clocks: FIRST_RESPONSE and RESOLUTION; NEXT_RESPONSE waits. Pause in PENDING; time while resolved before a reopen does not count. Escalation actions: raise priority one step, move to a team (new column `SlaPolicy.escalations`); "notify" is the `sla.warning`/`sla.breached` events, sent by M10. History `SLA_WARNING`/`SLA_BREACHED` without an actor. Setting `sla.recalcOnPriorityChange` (default on). Seeded "Standard" policy with the docs/04 targets, a business day = 9 h.)_
  - Docs: [01 §3.5](01-requirements-v1.md#35-sla--m) · [04 §4](04-workflows.md#4-sla-calculation) · [03 §2](03-data-model.md#2-tables-by-module-v1) · [02 §6](02-architecture.md#6-background-jobs)

## M7 — Catalogue, forms & approvals (3 days)
- [x] Services, catalogue items, translations; form builder + renderer (shared Zod-like form schema). _(Question types: text, long text, number, date, choice, several choices, checkbox, person, files, section header, info text; the asset picker waits for assets (M9). Conditions use one earlier question. Answers are kept in `Ticket.formAnswers` and written into the ticket description. Requesters find colleagues for a person question through `/api/v1/catalog/people` (active users, names only). Translations edit only when a language besides the default is enabled. Drag-and-drop is up/down buttons.)_
  - Docs: [01 §3.2](01-requirements-v1.md#32-self-service-portal--m) · [03 §2](03-data-model.md#2-tables-by-module-v1) · [05 form builder](05-ui-ux.md#admin-form-builder) · [07 §1](07-i18n.md#1-two-kinds-of-text)
- [x] Approval chains; signed email approve/reject links; portal "My approvals". _(Steps: named user, requester's manager (else the fallback approver setting, else the request waits for the desk, ADR-010) or team members with any/all. Requests wait in a new seeded `pending_approval` status (category PENDING, so SLA clocks wait until approval). One rejection cancels the request. Links carry the approval id and expiry only; the page `/portal/approve/<token>` needs normal sign-in and only the named approver may decide (ADR-009). Sending the link emails is M10. Deciding needs no `approval.decide` permission: the approver row is the check.)_
  - Docs: [01 §3.7](01-requirements-v1.md#37-approvals--m) · [04 §3](04-workflows.md#3-service-request-with-approval) · [06 §2](06-security.md#2-controls-by-area-asvs-50-chapter-themes)

## M8 — Knowledge base (2 days)
- [x] Articles, versions, translations, audience, status flow, feedback; portal KB pages; "create KB from ticket". _(Writers (`kb.write`) move DRAFT ↔ REVIEW and edit those only; publishers (`kb.publish`) publish, archive, delete, edit published text and manage categories (flat list in V1). Tags reuse `Tag` through new `KbArticleTag`. Readers: PUBLIC for everyone signed in, INTERNAL with `kb.read.internal`, own language when a published translation exists. Search is substring over all languages. One helpful vote per user. "Create from ticket" makes an INTERNAL draft from a resolved/closed ticket. Portal report form shows 3 suggestions; portal home lists popular articles. Review-by reminders wait for notifications (M10). Seed: 10 starter articles in 3 categories.)_
  - Docs: [01 §3.4](01-requirements-v1.md#34-knowledge-base--m) · [03 §2](03-data-model.md#2-tables-by-module-v1) · [07 §6](07-i18n.md#6-search-across-languages)

## M9 — Assets (basic) (2 days)
- [x] Asset types + custom fields, assets CRUD, assignment, ticket links, CSV import (mapping + dry run) / export. _(`asset.write` also manages types (no new permission). Custom fields: text, number, date, choice, required; values stored as text. Assignment is the `assignedToId` field on the asset form and writes ASSIGNED/RETURNED history. Links: ticket side panel (agents with `asset.write`); asset page lists linked tickets for `asset.read.all`. Import maps file headers to columns (`cf.<key>` for custom fields), dry run first, all or nothing; export uses the same names. Warranty list = "ends within 90 days" filter (FR-AST-5). Portal "My assets" (read only). Seed: 8 default types. Not built: asset question in the catalogue form builder.)_
  - Docs: [01 §3.6](01-requirements-v1.md#36-assets-basic--m) · [03 §2](03-data-model.md#2-tables-by-module-v1)

## M9b — IT audit & access governance (3–4 days)
- [x] System register, system roles, accounts, access grants (CRUD + history) per [11-it-audit](11-it-audit.md). _(History = audit log rows with entity `System` and the system id; the system page shows the last 100. Grants are append-only: revoke sets `revokedAt`, its reason lives in the history. One active grant per account and role; PERSONAL accounts need a user, other types an owner (inactive users allowed for leavers). Request/revoke ticket is typed as a ticket number in the UI. Not built: linked assets/services on a system.)_
  - Docs: [11 §2](11-it-audit.md#2-data-model-additions) · [11 §5](11-it-audit.md#5-permissions)
- [x] Link grants/revokes to request and offboarding tickets; onboarding/offboarding catalogue items use the system list. _(Grants carry `requestTicketId`, revokes `revokeTicketId` (typed as a ticket number on the account page); the agent ticket panel lists both (`audit.access.read`). New form question "Systems and roles" (type `systems`): requesters tick roles of active systems, the description lists "System: Role". No onboarding/offboarding items are seeded; admins build them with this question. Grants are still recorded by hand from the account page, not created from the answers.)_
  - Docs: [11 §3.1](11-it-audit.md#31-joiner--mover--leaver-jml)
- [x] Leaver check on offboarding tickets (grants + assets), warn/block setting. _(An offboarding ticket is one raised from a catalogue form with the new "Person leaving" question (type `leaver`, one per form, inactive users accepted). The agent ticket panel lists that person's active grants and assigned assets. Setting `access.leaverCheck` (Admin → Ticket settings): BLOCK (default) refuses resolving or closing the ticket while any remain (409 `leaver_open_items`), WARN only shows the list. Merging the ticket as a duplicate is not checked. Leaver removal timeliness is the reports task.)_
  - Docs: [11 §3.1](11-it-audit.md#31-joiner--mover--leaver-jml)
- [x] CSV/XLSX access import with mapping + dry run. _(System page → Import accounts: CSV or XLSX (first sheet), column mapping guessed from headers and editable, check first, then import. Rows match register accounts by name; new accounts only when the person is found by email or employee ID, others are reported as not in register. Missing roles are granted, nothing is revoked: accounts and roles not in the file, orphans and dormant accounts (default 90 days) are listed as findings. Findings are shown, not stored per finding beyond the `AccessImport` row. New dependency exceljs 4.4.0.)_
  - Docs: [11 §3.3](11-it-audit.md#33-reconciliation-import-and-compare)
- [x] Reports: access matrix, user profile, privileged, shared/service/vendor, grants without approval, leaver timeliness; Auditor role. _(Agent → Access reports (`audit.reports.read`): access register (filters: person = user profile, system, department, privileged, without approval ticket, removed too, granted dates), access matrix, shared/service/vendor/test accounts, leaver removal. Each downloads as CSV; at most 5000 rows shown. Leaver timeliness counts days from the offboarding ticket's creation (users have no leave date; owner decision). The Auditor role was already seeded; new `User.accessUntil` (last day, admin user form) refuses sign-in and ends sessions after it (migration `user_access_until`). Not built: PDF/XLSX export, SLA flag for late removals; audit log extract stays the audit-log API.)_
  - Docs: [11 §1](11-it-audit.md#1-what-auditors-usually-ask-for-and-the-feature-that-answers-it) · [11 §4](11-it-audit.md#4-reports-export-csvxlsxpdf) · [11 §5](11-it-audit.md#5-permissions)
- [x] (S) Access review campaigns + evidence pack. _(Agent → Access reviews: draft with scope (systems, privileged only), reviewer rule (system owner / person's manager / named) and a fallback reviewer used when the rule finds no active person; start snapshots active grants. Portal → My access reviews: keep / remove / change / not sure with comment, "keep all" behind a confirmation listing the items. Remove/change raise a ticket for the system's technical team (requester = reviewer). Close needs all items decided and follow-up tickets done. Evidence pack: XLSX download; PDF via the browser's print of the campaign page (no PDF library). End user role gets `audit.review.decide` (only own items). Not built: reminders/emails, per-system default cycles, scheduled campaigns.)_
  - Docs: [11 §3.2](11-it-audit.md#32-periodic-access-review-recertification) · [11 §6](11-it-audit.md#6-scope-by-version)

## M9c — IT budget & expense control (4–5 days) — [12-it-budget](12-it-budget.md), ADR-007
- [x] Settings (FY start month, base currency, VAT/WHT lists), cost categories, vendors, `Department.costCentreCode`, `Asset.vendorId`. _(Admin → Budget: cost categories (`budget.manage`; code unique, one level, CAPEX/OPEX, GL code as text), vendors (`expense.manage`; asset editors can read them for the picker), budget settings (`budget.*` settings written with `budget.manage`; VAT/WHT rates as % lists, first VAT rate = default). The five budget permissions are added now (Admin gets all, Auditor gets the two reads); the Budget admin / Finance viewer roles come with the reports task. Asset form has a vendor picker; asset CSV import links a vendor whose name or tax ID equals the `vendor` cell. Not built: category translations, FY label format setting (added when FY labels are shown), seeded default categories. Migration `budget_categories_vendors`.)_
  - Docs: [12 §1](12-it-budget.md#1-concepts) · [12 §2](12-it-budget.md#2-data-model-additions)
- [x] Budget plans, lines, monthly periods, versions, approve/lock, transfers, copy from last FY, CSV/XLSX import. _(Agent → Budget planning. Statuses DRAFT → SUBMITTED → APPROVED → LOCKED (return sends SUBMITTED back to DRAFT); one open (DRAFT/SUBMITTED) plan per FY; the year's active plan is its highest APPROVED/LOCKED version; lock locks every approved version of the year. New plan: empty, new version of the active plan (current amounts, transfers included) or last year's active plan (amounts optional; deleted categories skipped). Lines change only in DRAFT; no periods given = even spread, rest in period 12. Transfers move budget between two lines in one period, only on the active APPROVED plan, checked against what the source line has left minus pending transfers (again on approval); planned amounts stay, the current budget shows the moves. Import adds lines (category by code/name, department by cost centre/code/name, owner by email), dry run first, all or nothing. Departments list readable with `budget.manage` for the cost centre picker. Not built: budget-owner scope without `budget.read` (with reports). Migration `budget_plans`.)_
  - Docs: [12 §3.1](12-it-budget.md#31-budget-planning) · [12 §2](12-it-budget.md#2-data-model-additions)
- [x] Expense register (+ "Add cost" on ticket and asset), void, attachments, CSV/XLSX import with dry run + duplicate check. _(Agent → Expenses, and a Costs panel on the agent ticket and asset pages (`expense.read` to see, `expense.manage` to add). Statuses DRAFT / RECORDED / VOID; only RECORDED counts as actual; void needs a reason, nothing is deleted. Posting period derived from the invoice date (editable via API). Budget line: a line of the posting year's active plan with the same category + cost centre; the form lists those lines with what is left (current budget minus recorded actuals) and warns when the expense is larger. Foreign currency with a manual rate; amountBase = net × rate. VAT/WHT are entered amounts; rate buttons from the settings fill them. Duplicate = same vendor (record, else name) + invoice number, any case, not void: 409 on create/edit, skipped rows on import. Import: day-first or ISO dates, vendor by name or tax ID (kept as text when unknown), budget line set when exactly one fits, all-or-nothing on errors, each applied import stored as `ExpenseImport`. New `GET /api/v1/expense-settings` so expense users can read the budget settings the form needs; departments list readable with `expense.manage`. Not built: agents adding cost to own tickets (setting), removing an attachment, credit notes (negative amounts), refusing expenses in a locked year, paging past 1000 rows, register export (with reports). Migration `expenses`.)_
  - Docs: [12 §3.3](12-it-budget.md#33-expenses)
- [x] Budget check on catalogue items (off/warn/enforce), approval conditions `estimatedCost`/`overBudget`, approval snapshot, commitments open/release/cancel. Done 2026-12-09: conditions are `COST_OVER` (with amount) and `OVER_BUDGET`; ENFORCE adds a budget step to the line owner; snapshot per decision; commitments released by RECORDED expenses on the ticket. See budget README.
  - Docs: [12 §3.2](12-it-budget.md#32-budget-check-in-request-approvals) · [04 §3](04-workflows.md#3-service-request-with-approval)
- [x] Recurring costs, daily renewal job emitting `budget.renewal_due`, optional draft expenses per period. _(Agent → Recurring costs (`expense.read` to see, `expense.manage` to change). Daily job `budget.renewals`: ends costs past their end date or NOTICE_GIVEN at renewal, moves auto-renewing ones by whole terms, emits `budget.renewal_due` once per renewal date when the notice period starts, optional owner ticket (`budget.renewalTickets`), optional DRAFT expense per charge in its month (`budget.recurringDrafts`). Added `RecurringCost.fxRate` (manual) for base-currency drafts/forecast; no `budgetLineId` on the cost (line found per year). "Record this period" opens the expense form prefilled. Not built: attachments, system/asset pickers in UI. Migration `recurring_costs`.)_
  - Docs: [12 §3.4](12-it-budget.md#34-recurring-costs--renewals) · [02 §6](02-architecture.md#6-background-jobs)
- [x] Reports: budget vs actual vs committed, variance, forecast, renewals, top vendors, cost per asset/system; permissions + seed roles (Budget admin, Finance viewer). Tests for FY/period maths and available-budget calculation. _(Agent → Budget reports: seven reports as one table each (JSON or CSV), base currency; budget vs actual by line/category/cost centre/month with CAPEX/OPEX filter; variance vs the original approved version and phased budget to date; forecast adds recurring charges to year end. Expense register CSV export. Seed roles `budget_admin`, `finance_viewer` (no separate IT manager role exists; Admin has all). Not built: budget-owner scope without `budget.read`, XLSX export.)_
  - Docs: [12 §4](12-it-budget.md#4-reports--screens) · [12 §5](12-it-budget.md#5-permissions--roles)

## M10 — Notifications & channels (3–4 days)
- [x] Notification rules, templates (event × channel × locale) with preview, in-app centre, user prefs, delivery log. _(Module `notify`: domain events → rules → recipients (never the actor; internal notes only to `ticket.internal.read`) → profile switches (existing `UserPreference`) → template → in-app row (bell + SSE) or email → `DeliveryLog`. Built-in templates in `locales/<lang>/email.json` `notify.*`, admin rows override per language; preview with sample values. Default rules seeded per docs/04 §6. Admin → Notification rules / templates (`settings.templates.write`), Delivery log (`settings.read`). Email logged SKIPPED until the email channel task. Not built: quiet hours/digest, approval.decided, major incident. No migration.)_
  - Docs: [04 §6](04-workflows.md#6-notifications) · [08 §1](08-channels.md#1-channel-framework) · [08 in-app](08-channels.md#in-app)
- [x] Email out: SMTP + Graph. Email in: IMAP + Graph polling, threading, quote stripping, loop protection, unknown-sender rule. Test corpus of `.eml` files (Thai/Japanese charsets). Add the optional email step to the setup wizard (ADR-006). _(Module `mail`: channels in `ChannelConfig` (SMTP send, IMAP receive, Graph either/both), secret encrypted and write-only, Admin → Email channels with test. Out: delivery row + encrypted `mail.send` job, first enabled outgoing channel, `[number]` subject tag, Message-ID with the ticket id, Reply-To the incoming mailbox, `Auto-Submitted`. In: poll 60 s, 50 per mailbox; raw `.eml` kept; ignores automated/bulk/own mail; reply → public comment as the sender (falls back to a new ticket when they may not reply there); new ticket source EMAIL with the mailbox's team/category; requester gets `ticket.created` mail; unknown senders by `mail.unknownSender` (HOLD default), Agent → Received mail (`ticket.update.all`) to accept/discard. Wizard step 3: outgoing channel + test. Not built: SMTP XOAUTH2, IMAP IDLE, Graph delta/subscriptions, raw `.eml` download, inbound retention. No migration.)_
  - Docs: [08 email out](08-channels.md#email-out) · [08 email in](08-channels.md#email-in) · [04 §5](04-workflows.md#5-email-to-ticket) · [ADR-006](adr/ADR-006-setup-code.md)
- [ ] Teams Workflows webhook (Adaptive Card).
  - Docs: [08 Teams](08-channels.md#microsoft-teams-notify-only)
- [ ] Templates for `budget.renewal_due` and over-budget approval (M9c events).
  - Docs: [12 §3.4](12-it-budget.md#34-recurring-costs--renewals) · [12 §3.2](12-it-budget.md#32-budget-check-in-request-approvals) · [04 §6](04-workflows.md#6-notifications)

## M11 — Automation & reports (2–3 days)
- [ ] Rule engine (triggers, conditions, actions, run log, loop guard) + admin UI.
  - Docs: [04 §7](04-workflows.md#7-automation-rules-v1-simple-engine)
- [ ] Dashboard widgets (incl. "IT budget used %"), team/agent table, CSV/XLSX export.
  - Docs: [01 §3.9](01-requirements-v1.md#39-reporting--m) · [12 §4](12-it-budget.md#4-reports--screens)

## M12 — Hardening & release (3 days)
- [ ] Admin → Languages: create from English, export/import JSON, language-pack ZIP upload, missing-key report.
  - Docs: [07 §3](07-i18n.md#3-adding-a-language--from-the-admin-ui-v1) · [07 §2](07-i18n.md#2-files)
- [ ] Security profile toggles; CSP; headers; ZAP baseline in CI; ASVS L1 checklist in `docs/security-checklist.md`.
  - Docs: [06 §1](06-security.md#1-security-profiles) · [06 §2](06-security.md#2-controls-by-area-asvs-50-chapter-themes) · [06 §5](06-security.md#5-security-testing-in-ci)
- [ ] Accessibility pass (axe in Playwright).
  - Docs: [05 §6](05-ui-ux.md#6-accessibility-checklist-v1-exit)
- [ ] Data: retention job, user export/forget, JSON full export, SQLite backup command.
  - Docs: [03 §5](03-data-model.md#5-data-retention--privacy) · [06 §3](06-security.md#3-pdpa-thailand-support-features)
- [ ] Docs: `docs/guide/install.md` (Docker, Windows, Linux, reverse proxy), `admin-guide.md`, `user-guide.md`, `ai-guide.md`.
  - Docs: [02 §9](02-architecture.md#9-deployment-options)
- [ ] E2E for the 10 user stories × 3 DBs. Tag `v1.0.0`, GitHub release, container image to GHCR.
  - Docs: [01 §5](01-requirements-v1.md#5-key-user-stories-acceptance-tests-come-from-these)

Estimated effort: ~38–42 focused build days for one developer with an AI agent (rough; refine after M2).

## Definition of done (every task)
1. Code + tests + types pass. 2. No new lint errors. 3. All UI text as i18n keys in `locales/en`. 4. Permissions checked. 5. Audit events for admin/security actions. 6. Docs touched if behaviour changed.

## §4. Git & GitHub notes
- Git working copy: `C:\Project\IT_Desk` (outside OneDrive — OneDrive sync and git lock files conflict).
- The design docs already live in this repo (`docs/`); the old OneDrive design folder is an archive only.
- Repo: `github.com/PathinyaP/it-service-desk-all-in-one` (public, MIT). Branches: `main` (releases), `dev` (work), feature branches per milestone. Tag each version.
