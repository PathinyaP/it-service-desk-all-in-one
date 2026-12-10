# ADR-001 — Technology stack

- Status: Accepted (2026-12-06)
- Deciders: Pathinya (owner)

## Context
POC IT service desk, open source, easy install, must run on free SQLite and grow to SQL Server/PostgreSQL. Must be easy for AI coding agents to extend.

## Decision
TypeScript everywhere. Node.js 26 LTS (was 24 until 2026-12-10, see the version table). Fastify API + React/Vite SPA in a pnpm monorepo. Prisma ORM 7.x (see ADR-002). Single process with DB-backed job queue (no Redis in V1). Docker image + plain Node install.

Options considered: .NET + EF Core (best SQL Server fit, Windows-friendly), Python Django (fast admin). TypeScript chosen for one language across web/server, large ecosystem, and AI tool familiarity.

## Consequences
- + One language, shared Zod schemas between client and server.
- + No external services needed to start.
- − Node native module (`better-sqlite3`) needs prebuilt binaries per OS; Docker image avoids this for most users.
- − Single-process design limits horizontal scaling until V4.

## Exact versions (fixed at M0, 2026-12-06, confirmed by owner)
All direct dependencies are pinned to exact versions (no `^`/`~`); `pnpm-lock.yaml` pins the rest.
Upgrades: patch/minor by Claude Code with a CHANGELOG note; major or Prisma 8 → back to the owner (WORKFLOW.md).

| Tool / package | Version | Notes |
|---|---|---|
| Node.js | `>=26` (engines) | Raised from 24 on 2026-12-10, agreed by the owner: SLA and automation use `Temporal`, which Node 24 does not have. The alternative was a polyfill dependency. Dev PC: 26.14.0. CI tests Node 26. Docker image: `node:26-bookworm-slim` |
| pnpm | 12.26.0 | Installed with `npm install -g pnpm` (no Corepack from Node 25). `packageManager` field is for reference |
| typescript | 6.0.3 | **Not 7.x**: typescript-eslint 8.74 supports TS `<6.1`. Re-check when typescript-eslint supports 7 |
| @types/node | 24.19.4 | Still on 24: stops use of newer Node APIs until it is raised; `Temporal` types come from TypeScript |
| fastify | 5.12.8 | |
| @fastify/helmet / sensible / static | 13.2.1 / 6.0.8 / 11.0.0 | |
| pino / pino-pretty | 10.4.0 / 13.2.0 | |
| zod | 4.6.7 | |
| prisma / @prisma/client | **7.10.1** | M1. Never 8.x (ADR-002). `prisma` is a runtime dependency: the Docker image runs `migrate deploy` on start |
| @prisma/adapter-better-sqlite3 / -mssql / -pg | 7.10.1 | M1 |
| better-sqlite3 | 12.11.1 (via adapter) | M1. Not a direct dependency: `@prisma/adapter-better-sqlite3@7.10.1` requires `^12.6.0`; adding 13.x would install and build two copies |
| react / react-dom | 19.3.1 | |
| @types/react / @types/react-dom | 19.3.3 / 19.3.0 | |
| vite / @vitejs/plugin-react | 8.4.1 / 6.3.1 | Vite 8 bundles with Rolldown (no esbuild install script) |
| vitest | 5.1.2 | |
| @playwright/test | 1.65.2 | |
| @axe-core/playwright | 4.14.1 | MPL-2.0, dev only (accessibility tests), not shipped |
| eslint / @eslint/js / typescript-eslint | 10.16.0 / 10.0.1 / 8.74.0 | Flat config, `strictTypeChecked` |
| eslint-plugin-react-hooks / globals / eslint-config-prettier | 7.1.1 / 17.15.0 / 10.1.9 | |
| prettier | 3.10.2 | |
| husky / lint-staged | 9.1.7 / 17.6.3 | Pre-commit runs lint-staged |
| argon2 | 0.45.2 | M2. Password hashing (argon2id); native build — on the `allowBuilds` list |
| otplib | 13.6.0 | M2. TOTP (RFC 6238); pure JS (noble/scure) |
| @fastify/cookie / @fastify/rate-limit | 11.1.5 / 11.3.0 | M2. Session cookie; per-route rate limits |
| @fastify/multipart | 10.1.9 | M2. Streaming file uploads (busboy); size limit enforced while streaming |
| i18next | 27.2.11 | M2. Server-side translation (web adds react-i18next in M3); MIT, no dependencies |
| @fastify/swagger / @fastify/swagger-ui | 9.9.5 / 6.1.5 | M2. OpenAPI 3.1 document and Swagger UI at `/api/docs`; MIT. Zod 4's own `z.toJSONSchema` converts the schemas (no converter dependency). The UI's validator is off, so it makes no outside calls |
| sanitize-html / @types/sanitize-html | 2.18.2 / 2.16.2 | M5. Server-side allow-list for rich text (docs/06-security.md); MIT, pure JS (htmlparser2, postcss), no install script |
| @tiptap/react, pm, starter-kit, extension-mention, suggestion, extensions | 3.35.1 | M5. Rich text editor (comments, descriptions, KB later); MIT, ProseMirror based; output is sanitised again on the server |
| UUIDv7 | own code (`packages/db/src/ids.ts`) | ~40 lines, tested; no dependency needed |
| @tanstack/react-router / @tanstack/react-query | 1.170.46 / 5.108.4 | M3. MIT. Code-based routes (no generator/Vite plugin). Not the newest (1.171.0 / 5.108.5): those were inside pnpm's minimum-release-age window, and the guard is kept rather than excluded |
| tailwindcss / @tailwindcss/vite | 4.3.5 / 4.3.5 | M3. MIT. Tailwind 4, CSS-first config in `apps/web/src/styles.css`; native parts come as prebuilt optional packages (no install script) |
| shadcn/ui support: radix-ui / class-variance-authority / clsx / tailwind-merge / tw-animate-css | 1.8.2 / 0.7.1 / 2.1.1 / 3.7.3 / 1.4.0 | M3. shadcn/ui components are copied into `apps/web/src/components/ui` (not a dependency); `components.json` for the CLI. Licences MIT, CVA Apache-2.0 |
| lucide-react | 1.88.0 | M3. Icons; ISC |
| zod (web) | 4.6.7 | M3. Same version as server/shared |
| i18next / react-i18next (web) | 27.2.11 / 18.0.3 | M3. MIT. Same i18next as the server; react-i18next 18 needs i18next >= 27.0.1 and React >= 18 |
| uqr | 0.1.3 | M3. QR code for MFA enrolment, drawn as SVG in the browser (the TOTP secret is never sent to an image service); MIT, no dependencies |
| nodemailer / imapflow / mailparser | 10.6.3 / 2.12.2 / 3.15.2 | M10. Email out (SMTP and MIME composing for Graph), IMAP in, parsing with charset decoding (iconv-lite, encoding-japanese); MIT-0 / MIT / MIT, pure JS, ship their own types, no install script. nodemailer 10.6.3 (the version mailparser pins) instead of 10.6.5, which was inside the minimum-release-age window. Microsoft Graph is called with `fetch` (no SDK) |



### Security overrides
`pnpm-workspace.yaml` -> `overrides` replaces two vulnerable indirect dependencies (2026-12-10):
`effect` 3.22.1 under `@prisma/config` (Prisma 7.10.1 pins 3.20.0) and `unzipper` 0.12.5 under `exceljs`
(4.4.0 is the latest and asks for 0.10). Remove each one when its parent has the fix.

### Install scripts allow-list
pnpm 12 runs no dependency install scripts unless allowed. `pnpm-workspace.yaml` → `allowBuilds` lists only:
`better-sqlite3`, `prisma`, `@prisma/engines` (M1), `argon2` (M2). Do not allow all scripts.

### Server runs TypeScript without a build step
The server (and workspace packages it imports) runs `.ts` directly with Node's built-in type stripping
(stable default since Node 23.6 / 22.18). Consequences:
- Only erasable syntax (`erasableSyntaxOnly`): no `enum`, `namespace`, parameter properties — matches the "no enums" rule anyway.
- Relative imports use the `.ts` extension; `tsc` is used for type checking only (`noEmit`).
- Workspace packages export `src/*.ts`. This works because pnpm links them and Node resolves the real path
  (outside `node_modules`); Node refuses to strip types inside `node_modules`, so never publish/copy them there.
- Removes the need for `tsx`/`esbuild` at runtime (tsx was on the candidate list but is not used).
- The web app is built by Vite as usual.
