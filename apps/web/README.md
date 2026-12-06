# @itdesk/web

React 19 + Vite SPA. In M0 it is a placeholder shell that shows the server health.
M3 adds TanStack Router/Query, Tailwind + shadcn/ui, i18next and the portal / agent / admin layouts.

- `pnpm dev` — Vite on http://localhost:5173, proxies `/api`, `/health`, `/ready` to the server (:8080).
- `pnpm build` — outputs `dist/`, which the server serves in production.
- `pnpm e2e` — Playwright (install the browser once: `pnpm exec playwright install chromium`).
- All UI text comes from `locales/en` via `t()`; never hard-code strings.
