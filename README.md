# IT Desk — all-in-one IT service desk

Repo: `it-service-desk-all-in-one` · Product name: **IT Desk** (portal title is configurable per company in Admin → Branding)

A free, self-hosted IT service desk for small and mid-size offices.
Web app for end users, IT agents and admins. Optional PC agent for inventory (V2).
Runs on free SQLite out of the box; switch to SQL Server or PostgreSQL by config.

> Status: **V1 in progress — M0 (repo skeleton) done.** Progress: [`docs/10-build-plan-v1.md`](docs/10-build-plan-v1.md) · [`CHANGELOG.md`](CHANGELOG.md).

## Quick start (development)

```bash
pnpm install                 # pnpm 12: npm install -g pnpm
cp .env.example .env         # set APP_SECRET
pnpm dev                     # API :8080, web :5173
pnpm lint && pnpm typecheck && pnpm test
```

See [`CONTRIBUTING.md`](CONTRIBUTING.md). Docker: `docker compose up -d` → http://localhost:8080.

## Why

Small IT teams juggle email, chat, phone and walk-ups with no single record.
Commercial ITSM tools are priced per agent and are heavy to configure.
Open-source options are either PHP/AGPL (GLPI, Zammad, FreeScout, osTicket) or customer-support focused.
This project aims for: **ITIL-aligned, simple to install, easy to change, easy for an AI coding agent to extend.**

## Key ideas

| Area | Choice |
|---|---|
| Users | 3 workspaces: Self-service portal (end user), Agent workspace (IT staff), Admin console |
| Practices (ITIL 4 / Version 5 names) | V1: Service desk, Incident, Service request, Knowledge, Service level, basic IT asset. V3: Problem, Change, Configuration |
| Stack | TypeScript, Node.js LTS, Fastify API, React + Vite SPA, Prisma ORM **7.x (pinned)** |
| Database | SQLite (default, zero setup) → SQL Server 2017+ / PostgreSQL by changing one setting |
| Channels | V1: Web, Email (SMTP/IMAP or Microsoft 365 Graph), Teams webhook. V2: LINE, WhatsApp, PC agent |
| Languages | V1 ships **English only**, fully i18n-ready. Admin can add a language later (upload/drop a language pack + translate content in the UI) — no code change |
| Settings | Everything business-related is set in the Admin console, not in config files |
| IT audit | System register, who-has-access-to-what register, leaver checks, access reviews, audit-ready exports (ISO/IEC 27001:2022 A.5.18 / A.8.2 style evidence) |
| Security | OWASP ASVS 5.0 Level 1 baseline + selected Level 2 controls; stronger options are toggles |
| Install | `docker compose up -d` **or** `npm` on Windows/Linux/macOS without Docker |
| AI-ready | `AGENTS.md` + `CLAUDE.md`, ADRs, typed contracts, small modules, tests |

## Documents

| # | File | What it covers |
|---|---|---|
| 00 | [Research summary](docs/00-research-summary.md) | Standards, products, APIs reviewed and what we take from each |
| 01 | [Requirements V1](docs/01-requirements-v1.md) | Roles, features, user stories, non-functional requirements |
| 02 | [Architecture](docs/02-architecture.md) | Stack, repo layout, modules, DB portability, deployment |
| 03 | [Data model](docs/03-data-model.md) | Entities, relations, cross-DB rules, draft Prisma models |
| 04 | [Workflows](docs/04-workflows.md) | Ticket lifecycle, SLA, email-to-ticket, approvals, notifications |
| 05 | [UI / UX](docs/05-ui-ux.md) | Screens, navigation, design rules, accessibility |
| 06 | [Security](docs/06-security.md) | Security baseline, profiles, PDPA notes |
| 07 | [i18n](docs/07-i18n.md) | How UI text and data are translated; how to add a language |
| 08 | [Channels](docs/08-channels.md) | Email, Teams, LINE, WhatsApp, agent — design and costs |
| 09 | [Roadmap](docs/09-roadmap.md) | V1–V4 scope and exit criteria |
| 10 | [Build plan V1](docs/10-build-plan-v1.md) | Milestones and tasks for Claude Code / next chat |
| 11 | [IT audit & access governance](docs/11-it-audit.md) | System register, who-has-access-to-what, access reviews, audit reports |
| 12 | [IT budget & expense control](docs/12-it-budget.md) | Budget plan, expenses, budget check in approvals, recurring costs, budget reports |
| 13 | [Purchasing & AP (v1.1)](docs/13-purchasing.md) | PR/PO, goods receipt, invoice matching, payment records, accounting export |
| ADR | [Decisions](docs/adr/) | Architecture decision records |
| — | [Workflow](docs/WORKFLOW.md) · [Open questions](docs/open-questions.md) | How design (Claude Project) and build (Claude Code) work together |

## Licence

**MIT** (see `LICENSE`) (permissive, easy for anyone to reuse). Do not copy code from AGPL/GPL projects
(GLPI, Zammad, FreeScout, osTicket) — use them for ideas only.
