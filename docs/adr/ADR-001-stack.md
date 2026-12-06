# ADR-001 — Technology stack

- Status: Accepted (2026-12-06)
- Deciders: Pathinya (owner)

## Context
POC IT service desk, open source, easy install, must run on free SQLite and grow to SQL Server/PostgreSQL. Must be easy for AI coding agents to extend.

## Decision
TypeScript everywhere. Node.js 24 LTS (test on 26). Fastify API + React/Vite SPA in a pnpm monorepo. Prisma ORM 7.x (see ADR-002). Single process with DB-backed job queue (no Redis in V1). Docker image + plain Node install.

Options considered: .NET + EF Core (best SQL Server fit, Windows-friendly), Python Django (fast admin). TypeScript chosen for one language across web/server, large ecosystem, and AI tool familiarity.

## Consequences
- + One language, shared Zod schemas between client and server.
- + No external services needed to start.
- − Node native module (`better-sqlite3`) needs prebuilt binaries per OS; Docker image avoids this for most users.
- − Single-process design limits horizontal scaling until V4.

## Exact versions
To be filled at M0 (record `node -v`, `pnpm -v`, and package versions from the lockfile).
