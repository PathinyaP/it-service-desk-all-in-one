# Accessibility

Source: [05 §6](../05-ui-ux.md#6-accessibility-checklist-v1-exit). Target: WCAG 2.2 AA.

- **Tests:** `apps/web/e2e/app/` runs the built app on the real server (`e2e/app-server.ts`, fresh
  SQLite) with sample data (`e2e/app.setup.ts`). `a11y.spec.ts` = axe per page, light and dark, fails
  on serious/critical. `keyboard.spec.ts` = main paths with Tab and keys only. CI job `e2e`.
- **Link colour:** use `text-link`, never `text-primary`, for text. `--link` is the brand colour
  shifted until it has 4.5:1 (`readableText` in `apps/web/src/lib/theme.ts`). `--ring` uses it too.
- **Dialogs:** `DialogContent` puts the focus back on the control that opened it (Radix only does
  this for its own `Trigger`).
- **Live regions:** `SavedNote` stays in the page while empty, so its text is announced.
- **Not covered:** manual screen-reader run, phone width, pages added later but not listed in
  `a11y.spec.ts`.
