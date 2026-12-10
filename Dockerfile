# syntax=docker/dockerfile:1
# IT Desk — single image: API + SPA + job runner (ADR-003). Multi-stage, runs as non-root.
# Server code is TypeScript run by Node's built-in type stripping (ADR-001): no server build step.

ARG NODE_IMAGE=node:26-bookworm-slim
ARG PNPM_VERSION=12.26.0

# ---- base: pnpm via npm (Corepack is not shipped from Node 25 on; keep one method everywhere)
FROM ${NODE_IMAGE} AS base
ARG PNPM_VERSION
RUN npm install -g pnpm@${PNPM_VERSION} && npm cache clean --force
WORKDIR /app
# Manifests only, so dependency layers are cached until a package.json or the lockfile changes.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY packages/db/package.json packages/db/
COPY packages/shared/package.json packages/shared/
# Git hooks are for developers only.
RUN pnpm pkg delete scripts.prepare

# ---- build: full install, build the SPA
FROM base AS build
RUN pnpm install --frozen-lockfile
COPY . .
# Prisma clients for all providers are generated here (not committed), then copied to runtime.
RUN pnpm pkg delete scripts.prepare && pnpm db:generate && pnpm build

# ---- prod-deps: production dependencies only
FROM base AS prod-deps
RUN pnpm install --frozen-lockfile --prod

# ---- runtime
FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8080 \
    DATABASE_PROVIDER=sqlite \
    DATABASE_URL=file:/data/itdesk.db \
    FILE_STORAGE_PATH=/data/files
WORKDIR /app
COPY --from=prod-deps --chown=node:node /app ./
COPY --chown=node:node locales ./locales
COPY --chown=node:node packages ./packages
COPY --chown=node:node apps/server ./apps/server
COPY --from=build --chown=node:node /app/packages/db/generated ./packages/db/generated
COPY --from=build --chown=node:node /app/apps/web/dist ./apps/web/dist
RUN mkdir -p /data/files && chown -R node:node /data
USER node
VOLUME ["/data"]
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
WORKDIR /app/apps/server
# Apply pending migrations and first-run defaults (both idempotent), then start.
CMD ["sh", "-c", "node ../../packages/db/scripts/migrate.ts deploy && node ../../packages/db/scripts/seed.ts && exec node src/main.ts"]
