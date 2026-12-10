# modules/languages

Admin → Languages (docs/07-i18n.md §3). Uses the `Language` and `UiMessage` tables through
`core/i18n/repo.ts` and reloads `I18nService` after every change (no restart).

- **Add** (`settings.languages.write`): code, names, direction. Starts from English (every key falls
  back to English) and turned off. Shipped languages (`locales/`, `FILE`) are listed read-only.
- **Export** (`settings.read`): one JSON `{ "<namespace>": { … } }`, translation over English.
- **Import**: that JSON, or a language-pack ZIP (`<namespace>.json` like `locales/en`, at the root or
  in one folder; other files ignored; each file at most 2 MB unpacked, counted while unpacking).
  Not stored: keys not in English, texts with other `{{variables}}` than English, texts equal to
  English or to the stored text. Saved in one transaction.
- **Missing keys**: English keys (plural forms count once) without a translation.
- **On/off, default**: "Make default" sets `general.defaultLocale` (must be shipped or on). The
  default language cannot be turned off or deleted. Delete removes the language and its text.
- Audit: `language.created|updated|deleted|imported`; the default change is a settings change.
