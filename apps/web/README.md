# @itdesk/web

React 19 + Vite SPA: TanStack Router (code-based routes in `src/router.tsx`) + TanStack Query,
Tailwind CSS 4 + shadcn/ui (`components.json`; add components with `pnpm dlx shadcn add <name>`,
they land in `src/components/ui`). Import alias `@/` = `src`.

Theme: tokens in `src/styles.css`; brand colours from `GET /api/v1/branding` (settings
`branding.*`); light / dark / system saved in localStorage and applied before first paint by
`public/theme-init.js`. Layouts, login and i18next follow in the next M3 tasks.

- `pnpm dev` — Vite on http://localhost:5173, proxies `/api`, `/health`, `/ready` to the server (:8080).
- `pnpm build` — outputs `dist/`, which the server serves in production.
- `pnpm e2e` — Playwright (install the browser once: `pnpm exec playwright install chromium`).
- All UI text comes from `locales/en` via `t()`; never hard-code strings.
