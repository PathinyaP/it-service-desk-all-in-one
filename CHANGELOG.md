# Changelog

All notable changes are listed here. Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/);
versions follow [SemVer](https://semver.org/).

## [Unreleased]

### M0 — Repo skeleton (2026-12-06)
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
- TypeScript pinned to 6.0.3, not 7.x — typescript-eslint 8.74 supports TS `<6.1` only.
- Server runs `.ts` directly with Node's built-in type stripping; no server build step, `tsx` not used (ADR-001).
- pnpm build-script allow-list uses pnpm 12's `allowBuilds` (better-sqlite3, prisma, @prisma/engines).
- `docs/` and Markdown are excluded from Prettier to keep the hand-formatted design docs unchanged.
- Work happens on the `dev` branch (build plan §4).

**Not tested locally:** Docker image build and compose (Docker is not installed on the dev PC), the SQL Server /
PostgreSQL CI legs (no DB code yet in M0 — they only prove the matrix runs), Playwright E2E (browsers not installed).
