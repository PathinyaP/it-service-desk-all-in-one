# locales

Translation files shared by server and web: `locales/<lang>/<namespace>.json`.
V1 ships `en` only; every user-visible string must be a key here (see `docs/07-i18n.md`).
i18next is wired in M2 (server) and M3 (web); `pnpm i18n:check` arrives in M2.
