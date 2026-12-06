# @itdesk/web

React 19 + Vite SPA: TanStack Router (code-based routes in `src/router.tsx`) + TanStack Query,
Tailwind CSS 4 + shadcn/ui (`components.json`; add components with `pnpm dlx shadcn add <name>`,
they land in `src/components/ui`). Import alias `@/` = `src`.

Theme: tokens in `src/styles.css`; brand colours from `GET /api/v1/branding` (settings
`branding.*`); light / dark / system saved in localStorage and applied before first paint by
`public/theme-init.js`.

Structure: `src/router.tsx` (routes + guards), `src/pages/auth/*` (sign-in, MFA, password reset),
`src/pages/workspaces.tsx` (portal / agent / admin layouts), `src/components/workspace-shell.tsx`
(shared header, command palette). Which workspaces a user sees follows the `permissions` in the
session (`src/lib/workspaces.ts`); the API checks every call again.

i18next (with DB-backed languages) follows in the next M3 task; until then `t('ns:key')` in
`src/lib/i18n.ts` reads `locales/en`.

- `pnpm dev` — Vite on http://localhost:5173, proxies `/api`, `/health`, `/ready` to the server (:8080).
- `pnpm build` — outputs `dist/`, which the server serves in production.
- `pnpm e2e` — Playwright (install the browser once: `pnpm exec playwright install chromium`).
- All UI text comes from `locales/en` via `t()`; never hard-code strings.
