# Languages

An admin sees the UI languages with translation coverage and can export, import or add one.

## Sub-features

- `lang-list` shows table `Languages` with Language, Code, Translated, Status.
- `lang-export` downloads a language as JSON from link `Export JSON`.
- `lang-add` adds a language from button `Add language` (not yet mapped).
- `lang-import` imports JSON or ZIP through the file input (not yet mapped).

## How to get to it (user POV)

- Header link `Administration`, then sidebar link `Languages` (`/admin/languages`).

## Driving it with the browser pane

Preconditions:

- Signed in as admin; baseline data (English only).

- **List.** Click link `Administration`, then link `Languages`. Heading `Languages` and table `Languages` show one row: `English`, `1992 of 1992 (100%)` (the count follows `locales/en`), `Shipped`, `Default`.
- **Export.** Link `Export JSON` points at `/api/v1/languages/en/export`. Readback: `V api GET /api/v1/languages/en/export` returns 200 with the English messages.
- **Proof.** Save the page text and the first lines of the export in `evidence/admin-languages/`.

## Gotchas

- The pane cannot save a browser download to disk; prove the export through the API readback.
- `Add language` and import are not mapped yet: drive them with `read_page` and add the handles here before claiming them verified.
- The English count changes whenever `locales/en` gains keys; compare against `pnpm i18n:check`, not a fixed number.
