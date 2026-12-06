# locales

Translation files shared by server and web: `locales/<lang>/<namespace>.json`, languages listed in
`_meta.json`. V1 ships `en` only; every user-visible string must be a key here (see `docs/07-i18n.md`).

- Namespaces: `common`, `portal`, `agent`, `admin`, `email`, `errors`, `validation`.
- `errors.json` has one text per API error code (`ERROR_CODES` in `packages/shared/src/errors.ts`).
- `email.json` holds the built-in email texts and layout.
- Run `pnpm i18n:check` after changing keys (CI runs it too).