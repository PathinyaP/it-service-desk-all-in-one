# AGENTS.md — instructions for AI coding agents (IT Desk)

Tool-neutral guide (Claude Code, Codex, Copilot, Cursor, Gemini …). Humans: see README.md.

## Project in one paragraph
Self-hosted IT service desk (ITIL-aligned) for small/mid offices. TypeScript monorepo: Fastify API (`apps/server`), React + Vite SPA (`apps/web`), Prisma 7 data layer (`packages/db`), shared Zod schemas (`packages/shared`), translations (`locales/`). Runs on SQLite by default, also SQL Server and PostgreSQL.

## Read first
0. `docs/WORKFLOW.md` — what you decide vs. what goes back to the owner.
1. `docs/10-build-plan-v1.md` — what to build next (first unchecked task).
2. `docs/02-architecture.md` — module boundaries and DB portability rules.
3. `docs/03-data-model.md` — entities and value lists.
4. Relevant ADRs in `docs/adr/`.

## Prerequisites (owner's dev PC, Windows)
- Git 2.5x, Node.js 26 (≥ 26 required: Temporal). **Node 25+ does not ship Corepack** → pnpm is installed with `npm install -g pnpm` (do not rely on `corepack enable`; pin the pnpm version in `package.json` `packageManager` for reference only).
- Owner's PC has pnpm 12.x (installed via npm). Recent npm and pnpm do **not** run dependency install/build scripts unless allowed. At M0, explicitly allow-list only the packages that need native builds (e.g. `better-sqlite3`, `prisma`/`@prisma/engines`, `argon2`, `esbuild`) in the pnpm config, and list them in ADR-001. Do not allow all scripts.
- PowerShell on the owner's PC may block `.ps1` shims (execution policy). Claude Code uses Git Bash, so no impact; in docs for Windows users, mention `npm.cmd` / `pnpm.cmd` as a fallback.
- Docker Desktop only needed for SQL Server / PostgreSQL tests.

## Commands (once M0 exists)
```bash
pnpm install
pnpm dev                 # server + web with hot reload (SQLite)
pnpm test                # unit + integration (SQLite)
pnpm test:db:all         # integration on SQLite, SQL Server, PostgreSQL (needs Docker)
pnpm e2e                 # Playwright
pnpm lint && pnpm typecheck
pnpm db:generate         # provider schemas + Prisma clients (run after install and after model edits)
pnpm db:check            # model lint + schemas up to date + migrations match models
pnpm db:switch <sqlite|sqlserver|postgresql>
pnpm db:migrate          # apply migrations to DATABASE_URL;  pnpm db:seed — first-run defaults
pnpm db:migrate:dev --name <change>   # creates migrations for ALL providers
pnpm i18n:check
```

## Hard rules
- **Prisma is pinned to 7.x.** Never upgrade to Prisma 8 or `latest` without a new ADR.
- **Portable schema:** no Prisma `enum`, no arrays, no `@unique` on nullable fields, `onDelete/onUpdate: NoAction`, IDs are UUIDv7 strings, JSON only for opaque data and stored as `String // @long` text (no `Json` type: SQL Server). Short strings ≤ 450 chars. Run `pnpm db:lint`; details in `packages/db/README.md`.
- Modules access the DB **only through their repository** (`modules/<x>/repo.ts` → `packages/db`). No Prisma Client imports elsewhere.
- Every route declares `config.access` (`'public'`, `'session'`, `'authenticated'` or a permission key from `packages/shared/src/permissions.ts`) — the server refuses to start otherwise. Services check row scope with `Principal.assertCanReach()` (404 on miss). New permissions get allow/deny tests automatically in `apps/server/test/rbac.test.ts`; add route-level tests for scope.
- Every `/api/v1/` route also declares `config.docs` (summary, tag, Zod schemas from `packages/shared` for params/query/body/responses) — the server refuses to start otherwise. It feeds the OpenAPI spec only; handlers still validate with `parseInput()` (route `schema` is not used). After an API change run `pnpm --filter @itdesk/server exec vitest run test/openapi.test.ts -u` and commit `docs/api/openapi.json` (CI fails when it is stale).
- Validate all input with Zod schemas from `packages/shared`.
- User-visible text = i18n keys. Add keys to `locales/en` (V1 ships English only; never hard-code UI text, so other languages can be added later).
- Sanitise any HTML on the server before storing and before emailing.
- Secrets never in logs, never in API responses (mask), encrypted in `Setting` when `isSecret`.
- Business settings go in the `Setting` registry with a Zod schema and admin UI — not in `.env`.
- Admin/security actions write to the audit log.
- Dates stored UTC; business-time logic only in `modules/sla/time.ts` (pure, tested).
- Keep functions small; comment the *why*. Each module has a short README.

## Style
- TypeScript strict, ESM, named exports, no default exports except React route files if the router needs them.
- Errors: throw typed `AppError` subclasses; HTTP layer maps to RFC 9457 problem+json. A new error code goes into `ERROR_CODES` (`packages/shared/src/errors.ts`) **and** `locales/en/errors.json` (`pnpm i18n:check` fails otherwise).
- Translation keys in code are full literals `'ns:key'` (e.g. `t('email:passwordReset.subject')`) so `pnpm i18n:check` can find them.
- Tests next to code (`*.test.ts`); integration tests in `apps/server/test`.
- Conventional Commits (`feat(tickets): …`, `fix(sla): …`).

## When unsure
- Inside the agreed design: pick the simplest option that keeps DB portability and permissions intact; note it in the commit/CHANGELOG.
- Scope, stack, security, paid services, licence, data-model breaks, or next-version work: **do not decide**. Follow `docs/WORKFLOW.md` → write the question in `docs/open-questions.md`, push, and tell the owner to discuss it in the design Project ("POC IT Service Desk System" in Claude chat). Continue with unblocked tasks.

## Token rules
- `CHANGELOG.md`: append only; never read the whole file (use `tail -n 40` if you need context).
  Each task entry is at most 5 lines; details go in the commit message.
- Read only the design-doc sections the current task links to (the `Docs:` line under it in
  `docs/10-build-plan-v1.md`), not whole docs.
- One build-plan task per session; the owner runs `/clear` between tasks.
