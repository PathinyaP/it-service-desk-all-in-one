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
- [ ] Ticket service: create/update/assign/status/merge/link/convert; history events; counters per type/year.
- [ ] Statuses, categories, priority matrix admin.
- [ ] Comments public/internal, mentions, attachments, sanitised rich text (Tiptap).
- [ ] Agent workspace: views, split list/detail, shortcuts, bulk actions, SSE updates, requester side panel.
- [ ] Portal: report a problem (with KB suggest), my tickets, reply, cancel, reopen, CSAT.
- [ ] Canned responses.

## M6 — SLA (2–3 days)
- [ ] Business calendar + holidays (seed Thai holidays current year) + business-time math (pure functions, table tests).
- [ ] Policies/targets admin; clocks on ticket events; pause/resume; warning/breach job; escalation actions; UI chips.

## M7 — Catalogue, forms & approvals (3 days)
- [ ] Services, catalogue items, translations; form builder + renderer (shared Zod-like form schema).
- [ ] Approval chains; signed email approve/reject links; portal "My approvals".

## M8 — Knowledge base (2 days)
- [ ] Articles, versions, translations, audience, status flow, feedback; portal KB pages; "create KB from ticket".

## M9 — Assets (basic) (2 days)
- [ ] Asset types + custom fields, assets CRUD, assignment, ticket links, CSV import (mapping + dry run) / export.

## M9b — IT audit & access governance (3–4 days)
- [ ] System register, system roles, accounts, access grants (CRUD + history) per [11-it-audit](11-it-audit.md).
- [ ] Link grants/revokes to request and offboarding tickets; onboarding/offboarding catalogue items use the system list.
- [ ] Leaver check on offboarding tickets (grants + assets), warn/block setting.
- [ ] CSV/XLSX access import with mapping + dry run.
- [ ] Reports: access matrix, user profile, privileged, shared/service/vendor, grants without approval, leaver timeliness; Auditor role.
- [ ] (S) Access review campaigns + evidence pack.

## M9c — IT budget & expense control (4–5 days) — [12-it-budget](12-it-budget.md), ADR-007
- [ ] Settings (FY start month, base currency, VAT/WHT lists), cost categories, vendors, `Department.costCentreCode`, `Asset.vendorId`.
- [ ] Budget plans, lines, monthly periods, versions, approve/lock, transfers, copy from last FY, CSV/XLSX import.
- [ ] Expense register (+ "Add cost" on ticket and asset), void, attachments, CSV/XLSX import with dry run + duplicate check.
- [ ] Budget check on catalogue items (off/warn/enforce), approval conditions `estimatedCost`/`overBudget`, approval snapshot, commitments open/release/cancel.
- [ ] Recurring costs, daily renewal job emitting `budget.renewal_due`, optional draft expenses per period.
- [ ] Reports: budget vs actual vs committed, variance, forecast, renewals, top vendors, cost per asset/system; permissions + seed roles (Budget admin, Finance viewer). Tests for FY/period maths and available-budget calculation.

## M10 — Notifications & channels (3–4 days)
- [ ] Notification rules, templates (event × channel × locale) with preview, in-app centre, user prefs, delivery log.
- [ ] Email out: SMTP + Graph. Email in: IMAP + Graph polling, threading, quote stripping, loop protection, unknown-sender rule. Test corpus of `.eml` files (Thai/Japanese charsets). Add the optional email step to the setup wizard (ADR-006).
- [ ] Teams Workflows webhook (Adaptive Card).
- [ ] Templates for `budget.renewal_due` and over-budget approval (M9c events).

## M11 — Automation & reports (2–3 days)
- [ ] Rule engine (triggers, conditions, actions, run log, loop guard) + admin UI.
- [ ] Dashboard widgets (incl. "IT budget used %"), team/agent table, CSV/XLSX export.

## M12 — Hardening & release (3 days)
- [ ] Admin → Languages: create from English, export/import JSON, language-pack ZIP upload, missing-key report.
- [ ] Security profile toggles; CSP; headers; ZAP baseline in CI; ASVS L1 checklist in `docs/security-checklist.md`.
- [ ] Accessibility pass (axe in Playwright).
- [ ] Data: retention job, user export/forget, JSON full export, SQLite backup command.
- [ ] Docs: `docs/guide/install.md` (Docker, Windows, Linux, reverse proxy), `admin-guide.md`, `user-guide.md`, `ai-guide.md`.
- [ ] E2E for the 10 user stories × 3 DBs. Tag `v1.0.0`, GitHub release, container image to GHCR.

Estimated effort: ~38–42 focused build days for one developer with an AI agent (rough; refine after M2).

## Definition of done (every task)
1. Code + tests + types pass. 2. No new lint errors. 3. All UI text as i18n keys in `locales/en`. 4. Permissions checked. 5. Audit events for admin/security actions. 6. Docs touched if behaviour changed.

## §4. Git & GitHub notes
- Git working copy: `C:\Project\IT_Desk` (outside OneDrive — OneDrive sync and git lock files conflict).
- The design docs already live in this repo (`docs/`); the old OneDrive design folder is an archive only.
- Repo: `github.com/PathinyaP/it-service-desk-all-in-one` (public, MIT). Branches: `main` (releases), `dev` (work), feature branches per milestone. Tag each version.
