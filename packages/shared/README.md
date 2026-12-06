# @itdesk/shared

Zod schemas, inferred types, permission constants and `as const` value lists used by both
`apps/server` and `apps/web`. One source of truth for API contracts.

- No runtime dependencies other than `zod`.
- Source is consumed as TypeScript directly (`exports` points at `src/`); there is no build step.
- Imports between files use the `.ts` extension (Node type stripping, ADR-001).
