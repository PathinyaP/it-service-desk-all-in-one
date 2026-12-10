# 02 — Architecture

## 1. Summary
One Node.js process serves the API, the built web app and background jobs. One database.
No Redis, no message broker, no separate worker needed in V1 — this keeps install easy.
Everything is split into modules with clear boundaries so it can grow later (separate worker, Redis, PostgreSQL/SQL Server).

```mermaid
flowchart LR
  subgraph Clients
    P[Portal<br/>end users]
    A[Agent workspace]
    AD[Admin console]
    AG[PC agent V2]
  end
  subgraph Server["Node.js process (Fastify)"]
    API[REST API /api/v1<br/>OpenAPI]
    SSE[SSE /api/v1/events]
    WEB[Static SPA]
    JOBS[Job runner<br/>DB-backed queue + scheduler]
    CH[Channel adapters<br/>Email / Teams / LINE / WhatsApp]
    DOM[Domain modules<br/>tickets, sla, kb, assets, ...]
    REPO[Repository layer]
  end
  DB[(SQLite / SQL Server / PostgreSQL)]
  FS[(File storage<br/>local disk → S3/Azure Blob later)]
  EXT[Mail server / M365 Graph<br/>Teams / LINE / WhatsApp]

  P & A & AD --> WEB
  P & A & AD --> API
  A --> SSE
  AG --> API
  API --> DOM --> REPO --> DB
  JOBS --> DOM
  DOM --> CH --> EXT
  EXT -- webhooks / polling --> CH
  DOM --> FS
```

## 2. Stack

| Layer | Choice | Why |
|---|---|---|
| Runtime | Node.js 24 LTS (test 26) | LTS, one language front + back |
| Language | TypeScript (strict), ESM | Types help AI agents and humans; Prisma 7 is ESM |
| API | Fastify 5 + `@fastify/*` plugins, Zod schemas → OpenAPI | Fast, schema-first, good plugin ecosystem |
| ORM | **Prisma 7.x pinned** + driver adapters | User choice; supports SQLite/SQL Server/PostgreSQL today ([ADR-002](adr/ADR-002-orm-prisma7-pinned.md)) |
| Web | React 19 + Vite, TanStack Router + Query, React Hook Form + Zod | Mainstream, well known by AI tools |
| UI kit | Tailwind CSS + shadcn/ui (Radix primitives) | Accessible primitives, code lives in repo, easy theming |
| Rich text | Tiptap (store sanitised HTML) | Good editor, extensible (mentions, images) |
| i18n | i18next (web + server) with ICU formatting | Proven; JSON files per language |
| Jobs | Own DB-backed queue (`Job` table) + `node-cron`-style scheduler | No Redis needed; restart-safe |
| Email | Nodemailer (SMTP), ImapFlow + mailparser (IMAP), Microsoft Graph SDK | Covers generic + M365 |
| Auth | Own session auth (httpOnly cookie, DB sessions), argon2id, `otplib` for TOTP; OIDC via `openid-client` (V2) | Simple, auditable |
| Validation | Zod shared between web and server (`packages/shared`) | One source of truth |
| Tests | Vitest (unit/integration), Playwright (E2E), Testcontainers for SQL Server/PostgreSQL | Real DB tests |
| Lint/format | ESLint + Prettier (or Biome) | Consistency |
| Package manager | pnpm workspaces | Monorepo, fast |
| Container | Single image (multi-stage), `docker-compose.yml` with profiles: `sqlite` (default), `mssql`, `postgres` | One command |

Exact package versions are fixed when the repo is created (first build task) and recorded in `docs/adr/ADR-001`.

## 3. Repository layout

```
it-service-desk-all-in-one/
├─ AGENTS.md                 # rules for AI coding agents (tool-neutral)
├─ CLAUDE.md                 # 3 lines: "read AGENTS.md"
├─ README.md
├─ docs/                     # these design docs + ADRs + user/admin guides
├─ apps/
│  ├─ server/                # Fastify app
│  │  ├─ src/
│  │  │  ├─ main.ts          # boot: config → db → plugins → modules → jobs → listen
│  │  │  ├─ config/          # env parsing (Zod), defaults
│  │  │  ├─ core/            # auth, rbac, audit, errors, i18n, events (in-process bus), files, settings service
│  │  │  ├─ modules/         # one folder per domain module (see §4)
│  │  │  ├─ channels/        # email-smtp, email-imap, email-graph, teams, line (V2), whatsapp (V2)
│  │  │  └─ jobs/            # queue runner + scheduled jobs
│  │  └─ test/
│  ├─ web/                   # React SPA: /portal, /agent, /admin routes
│  │  └─ src/{routes,features,components,lib,locales}
│  └─ agent/                 # V2: Go PC agent
├─ packages/
│  ├─ db/                    # Prisma schema(s), migrations per provider, repositories, seed
│  ├─ shared/                # Zod schemas, types, permission constants, enums-as-const
│  └─ ui/                    # (optional) shared React components
├─ locales/                  # en/, th/, ja/ JSON — shared by server + web
├─ docker/                   # Dockerfile, compose files
└─ scripts/                  # setup, db switch, backup, release
```

## 4. Domain modules (server)
Each module = `routes.ts` (HTTP), `service.ts` (business rules), `repo.ts` (DB via repository interface), `schemas.ts` (Zod), `events.ts`, `README.md`. Modules talk via services or domain events — never via another module's repo.

| Module | Owns |
|---|---|
| `identity` | users, sessions, MFA, password reset, API tokens |
| `org` | departments, locations, teams |
| `rbac` | roles, permissions, policy checks |
| `tickets` | tickets, comments, attachments link, history, links, merge, views |
| `catalog` | services, catalogue items, form definitions |
| `approvals` | approval chains and decisions |
| `sla` | calendars, holidays, policies, clocks, escalations |
| `kb` | articles, versions, translations, feedback |
| `assets` | asset types, assets, assignment, import |
| `notify` | notification rules, templates, delivery log, in-app inbox, user prefs |
| `automation` | rules engine (event → conditions → actions) |
| `reports` | dashboard queries, exports |
| `settings` | typed key/value settings with cache + change events |
| `audit` | append-only audit log |
| `files` | storage driver (local; S3/Azure Blob later), virus-scan hook (optional ClamAV) |
| `i18n` | locale loading, DB translations |
| `access` | system register, accounts, access grants, review campaigns, imports, audit reports |
| `devices` (V2) | agent enrolment, inventory snapshots |

## 5. Database portability (core rule)
Goal: **one codebase, three databases**, with the same behaviour.

1. **Prisma multi-provider setup.** Prisma's `datasource.provider` is fixed per schema, so the repo keeps:
   - `packages/db/prisma/models/*.prisma` — all models (single source).
   - `packages/db/prisma/providers/{sqlite,sqlserver,postgresql}/schema.prisma` — generated by a script that joins the provider header + models.
   - Separate migration folders per provider: `migrations/sqlite`, `migrations/sqlserver`, `migrations/postgresql`. CI checks they are all up to date.
   - Runtime chooses adapter from `DATABASE_PROVIDER`: `@prisma/adapter-better-sqlite3`, `@prisma/adapter-mssql`, `@prisma/adapter-pg`.
2. **Portable modelling rules** (enforced by review + a lint script):
   - No Prisma `enum` (SQL Server has none) → `String` columns + TypeScript `as const` lists + Zod validation.
   - No scalar lists/arrays.
   - IDs: `String @id` with app-generated **UUIDv7** (sortable, no DB-specific sequences). Human ticket numbers come from a `Counter` table updated in a transaction.
   - No UNIQUE on nullable columns (SQL Server allows only one NULL). Use a non-null normalised column or a filtered index added by raw migration.
   - Referential actions: `NoAction` everywhere; deletes are soft (`deletedAt`) and handled in services. Avoids SQL Server "multiple cascade paths".
   - JSON only for opaque data (form answers, settings values, channel config), stored as long text (`String // @long`) because Prisma has no `Json` on SQL Server; (de)serialised + Zod-validated in repositories. Never filter on JSON in SQL.
   - Long text: `@db.NVarChar(Max)` on SQL Server for Thai/Japanese → generated per provider by the schema script (native type attributes differ). Plain `String` is `NVARCHAR(450)` on SQL Server (indexable), so short strings are ≤ 450 chars on every provider (Zod). See `packages/db/README.md`.
   - Case-insensitive search goes through `repo.search()` helpers (PostgreSQL `mode: 'insensitive'`, SQLite/SQL Server collation).
   - Dates stored in UTC; time zone handling in app.
3. **Search:** V1 uses `LIKE`-style search on title/description/number + KB title/body. V3 adds per-provider full-text (SQLite FTS5, SQL Server Full-Text, PostgreSQL tsvector) behind a `SearchProvider` interface.
4. **Switching DB:** `pnpm db:switch sqlserver` → generates schema → `pnpm db:migrate` → optional `pnpm db:copy --from sqlite --to sqlserver` (data copy tool using the repository layer, V1 "S").

## 6. Background jobs
- `Job` table: `id, type, payload(Json), runAt, attempts, maxAttempts, lockedBy, lockedUntil, lastError, status`.
- Runner polls every 2 s, claims jobs with an atomic update (works on all 3 DBs), exponential back-off, dead-letter status.
- Scheduled jobs: mailbox poll (1 min), SLA check (1 min), escalations, auto-close (hourly), retention (daily), digest emails (daily), warranty alerts (daily).
- All outbound channel sends go through jobs (retry + log).
- Later: swap runner for BullMQ/Redis behind the same `JobQueue` interface if scale needs it.

## 7. Real-time
- Server-Sent Events endpoint per user; events from the in-process event bus (`ticket.updated`, `notification.created`).
- Single instance in V1. For multi-instance later: PostgreSQL LISTEN/NOTIFY or Redis pub/sub.

## 8. Configuration split
| Where | What |
|---|---|
| `.env` (only bootstrap) | `DATABASE_PROVIDER`, `DATABASE_URL`, `APP_BASE_URL`, `APP_SECRET` (32+ bytes), `PORT`, `TRUSTED_PROXIES` (reverse proxies whose `X-Forwarded-For` is believed), `FILE_STORAGE_PATH`, `LOG_LEVEL` |
| DB `Setting` table (Admin UI) | Everything else: branding, languages, SLA, channels, security policy, retention, templates … |
| Secrets in settings (SMTP password, Graph client secret, LINE token) | Encrypted at rest with AES-256-GCM using a key derived from `APP_SECRET` |

## 9. Deployment options

| Option | Steps | Notes |
|---|---|---|
| Docker (recommended) | `cp .env.example .env` → `docker compose up -d` → open `http://host:8080` → setup wizard | Volume for `/data` (SQLite + files). Profiles add SQL Server or PostgreSQL containers |
| Windows without Docker | Install Node 24 LTS → `pnpm install` → `pnpm build` → `pnpm start` | Optional: run as Windows service via NSSM or `node-windows`; IIS reverse proxy guide |
| Linux without Docker | Same + systemd unit file provided | Nginx/Caddy reverse proxy guide |
| Cloud | Azure App Service / any container host | Docs only in V1 |

TLS: terminate at reverse proxy (Caddy auto-HTTPS example) or Fastify HTTPS with provided certs.

## 10. API
- REST, JSON, `/api/v1/...`, OpenAPI 3.1 generated from Zod (route `config.docs`); Swagger UI at `/api/docs`, spec at `/api/docs/json` and in the repo as `docs/api/openapi.json`. Admin only in production (permission `apitoken.manage`).
- Auth: session cookie for web; Bearer API tokens (scoped, hashed in DB) for integrations; agent tokens (V2).
- Pagination: cursor based. Errors: RFC 9457 problem+json.
- Webhooks out (S): signed with HMAC-SHA256.

## 11. Extension points (for later versions and community)
- `ChannelProvider` interface (send, receive/parse, verify webhook, test connection).
- `StorageProvider` (local, S3, Azure Blob).
- `SearchProvider` (basic, FTS per DB).
- `AuthProvider` (local, OIDC).
- `AiProvider` (V4: OpenAI-compatible / Anthropic / Azure OpenAI) for summaries and suggestions.
- Automation actions registry.
