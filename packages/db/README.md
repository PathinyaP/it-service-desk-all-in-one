# @itdesk/db

Data layer. Built in **M1** (see `docs/10-build-plan-v1.md`):

- `prisma/models/*.prisma` — single source of models.
- `prisma/providers/{sqlite,sqlserver,postgresql}/schema.prisma` — generated.
- Migrations per provider; client factory picks the adapter from `DATABASE_PROVIDER`.
- Repositories: the only place that imports Prisma Client.

Prisma is pinned to **7.10.1** (`prisma`, `@prisma/client`, `@prisma/adapter-*`). Never upgrade
to 8.x without a new ADR (ADR-002).
