# In-app Help

Owner request 2026-12-14; built in M12 (see `docs/10-build-plan-v1.md`).

- Where: `/help`, opened from the ? button in the top bar of every workspace (`components/workspace-shell.tsx`).
  It uses the same frame as `/profile` (the user's landing workspace).
- What: how-to topics in three sections, Portal, Agent and Admin. A section shows when the user can use
  that workspace (`canUseWorkspace`); a topic shows only with one of its `anyOf` permissions, which mirror
  the navigation in `pages/workspaces.tsx`. Topics with a page link to it.
- Text: `locales/en/common.json` under `help.<workspace>.<topic>.title|body`. Shipped with the app,
  translatable from Admin → Languages, not editable as content. Company-specific how-tos belong in the KB.
- Code: `apps/web/src/lib/help.ts` (topic list, `helpFor(permissions)`), `pages/help.tsx`, test `lib/help.test.ts`;
  `/help` is in the axe page list.
- When a page or permission changes, update the matching topic in `lib/help.ts` and its text.
- Not built: per-page context help, search in Help, links to the Markdown guides (`docs/guide/`, M12 docs task).
