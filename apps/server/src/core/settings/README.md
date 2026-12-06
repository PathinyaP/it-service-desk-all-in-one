# core/settings

Typed business settings stored in the `Setting` table (docs/02-architecture.md §8).

- **Registry:** `packages/shared/src/settings.ts` (`SETTINGS`): key → Zod schema, default, `secret`.
  Add a key there; the server and (later) the admin UI read the same definition.
- **Service:** `SettingsService` — `get(key)` (typed; default when unset), `set(key, value, actorId)`
  (validates; storing the same value is a no-op), `reset(key, actorId)`, `list()` (secrets masked:
  `value: null`, `isSet`), `onChange(listener)`.
- **Cache:** the first read loads all rows; writes go to the DB first, then the cache. One process
  (ADR-003), so no cross-instance invalidation. `invalidate()` forces a reload.
- **Secrets:** AES-256-GCM via `core/crypto/secret-box.ts`, key from `APP_SECRET` (HKDF-SHA256,
  purpose `settings`), the setting key as associated data. If `APP_SECRET` changes, old secrets cannot
  be decrypted: `get()` throws `SecretDecryptError` and the admin must enter the secret again.
- **Invalid stored values** (schema tightened in a new version) fall back to the default with a warning.
- **Change events** carry old/new values with secrets as `********`. The audit log subscribes to them
  once the audit service exists (M2); listener failures are logged and never undo the change.
- `repo.ts` is the only DB access (`SettingsRepository`); unit tests use an in-memory `SettingsStore`.
