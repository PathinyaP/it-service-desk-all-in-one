# Module: kb

Knowledge base (FR-KB-1..4, docs/07 §6).

- `repo.ts` — categories (flat in V1), articles with tags (`KbArticleTag` → shared `Tag`),
  translations, versions, one feedback vote per user.
- `service.ts` — `KbService`: writing, status flow, translations, "create from ticket", reading.
- `routes.ts` — `/api/v1/kb-categories`, `/api/v1/kb-articles` (writers and publishers),
  `/api/v1/kb` (reading: search, one article, feedback).

## Rules worth knowing
- Status flow DRAFT → REVIEW → PUBLISHED → ARCHIVED. Writers (`kb.write`) move between DRAFT and
  REVIEW and change only those; publishers (`kb.publish`) make any move, change published or
  archived text, delete, and manage categories. Translations follow the same rules.
- Every change of a title or body adds a `KbArticleVersion` row (per language).
- Readers see PUBLISHED articles: PUBLIC for everyone signed in, INTERNAL too with
  `kb.read.internal`. Text in the reader's language when that translation is PUBLISHED, else the
  base language. Search is substring (`LIKE`) on base and published translations, so Thai works.
- "Create from ticket" makes an INTERNAL draft (tickets often hold personal details) from a
  RESOLVED or CLOSED ticket the writer can read (`TicketService.get`, so row scope applies).
- Status changes, deletes and category changes are audited; article text is kept in versions.
- Not built: review-by reminders (needs notifications, M10); readable slugs (slug = id).
