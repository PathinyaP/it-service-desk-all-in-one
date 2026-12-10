# core/i18n

Server-side translation (docs/07-i18n.md) with i18next.

- **Files**: `locales/<lang>/<namespace>.json` and `_meta.json` are read at start-up
  (`LOCALES_PATH`, default `locales/` at the repository root). A broken file stops the start with
  its path, like a bad config.
- **Database**: enabled `Language` rows and admin-added `UiMessage` text are loaded at start-up and
  override or extend the files. `I18nService.loadFromDatabase()` reloads them from the files up
  (modules/languages calls it after each Admin → Languages change).
- **Language of a request** — `app.localeOf(request)`: signed-in user's `locale` → `Accept-Language`
  → `general.defaultLocale` setting → `en`. Only available languages are chosen (`th-TH` matches `th`).
- **`t(locale, 'ns:key', vars)`**: missing keys fall back to English. Output is not HTML-escaped;
  code that builds HTML escapes it.
- **Error titles**: the error handler sets problem+json `title` from `errors:<code>` in the request
  language; for 4xx the English message moves to `detail`. Error codes are the `ERROR_CODES` list in
  `packages/shared`.
- **Email** (`email.ts`): `services.email.render('passwordReset', recipientLocale, vars)` gives
  `{ locale, subject, text, html }` with a shared layout. Every text is HTML-escaped; action links
  must be `http(s)`. `wrap(locale, bodyHtml)` puts a notification body (modules/notify) in the same layout.
- **Web API** (`routes.ts`, public): `GET /api/v1/i18n/languages` (switcher list + organisation
  default) and `GET /api/v1/i18n/{locale}/{namespace}` (file text merged with `UiMessage`; keys not
  translated are left out, the client falls back to English). Answers may be cached for 60 s.
- **Check**: `pnpm i18n:check` (`apps/server/scripts/i18n-check.ts`).