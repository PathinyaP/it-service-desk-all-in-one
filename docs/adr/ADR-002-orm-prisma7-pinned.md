# ADR-002 — ORM: Prisma 7.x pinned, behind a repository layer

- Status: Accepted (2026-12-06)

## Context
- Requirement: same app on SQLite (default), SQL Server and PostgreSQL.
- Prisma 7 supports all three (SQL Server 2017+) via driver adapters: `@prisma/adapter-better-sqlite3`, `@prisma/adapter-mssql`, `@prisma/adapter-pg`.
- Prisma 8 is a release candidate (Dec 2026). It ships one library per database; SQL Server has **no Prisma 8 library yet ("coming soon")**, SQLite is experimental. `npm install prisma` already installs the Prisma 8 RC; Prisma 7 is available as `prisma@prev`.
- Prisma 7 keeps bug and security fixes for 18 months after Prisma 8.0 GA.

## Decision
1. Pin `prisma` and `@prisma/client` (and adapters) to the same exact **7.x** version. Never use `latest`.
2. All database access goes through `packages/db` repositories; modules never import Prisma Client directly.
3. Follow the portable modelling rules (no enums, no arrays, no nullable uniques, NoAction relations, UUIDv7 IDs, JSON only opaque).
4. Re-evaluate at start of V3 (or when Prisma 8 ships SQL Server support).

## Alternatives
- Prisma 8 RC — no SQL Server; RC churn. Rejected for now.
- Drizzle ORM v1 — has an MSSQL dialect, but v1 is still beta/RC. Kept as fallback.
- Kysely — mature query builder with MSSQL dialect; no schema/migration tooling equal to Prisma. Fallback.
- TypeORM / MikroORM — support MSSQL; less type-safe or heavier. Not chosen.

## Consequences
- + Works with all three DBs today with migrations.
- − Must maintain three migration folders (scripted).
- − Future migration to Prisma 8 or another ORM is real work; the repository layer limits the blast radius.

## Sources
- https://www.prisma.io/docs/prisma-orm/supported-databases
- https://www.prisma.io/docs/orm/release-status
- https://www.prisma.io/docs/orm/v7/core-concepts/supported-databases/sql-server
- https://orm.drizzle.team/docs/get-started-mssql
