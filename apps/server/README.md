# @itdesk/server

Fastify 5 app: REST API (`/api/v1`), the built SPA, and (later) the DB-backed job runner — one process.

- `src/main.ts` boots: config → (db) → plugins → (modules) → (jobs) → listen.
- `src/app.ts` builds the app without listening; tests use `app.inject()`.
- `src/config/env.ts` validates bootstrap env with Zod. Business settings belong in the `Setting` registry.
- `src/core/` cross-cutting pieces (errors → RFC 9457, health/readiness, static SPA).
- `test/` integration tests; `pnpm test:db` runs them against the DB set by `DATABASE_PROVIDER`.

Runs TypeScript directly with Node's built-in type stripping (ADR-001): no build step, so use only
erasable syntax (no `enum`, `namespace`, constructor parameter properties) and `.ts` import paths.

Probes: `GET /health` (liveness, never touches the DB) and `GET /ready` (dependencies; 503 if any fail).
