# modules/identity

Local sign-in for V1 (docs/06-security.md). OIDC/magic link are V2.

| File | Role |
|---|---|
| `service.ts` | `AuthService`: login, sessions, MFA, password change/reset, lockout, security events |
| `routes.ts` | `/api/v1/auth/*`, the session hook (`request.auth`), CSRF check, `requireAuth()` |
| `repo.ts` | `IdentityRepository` — the module's only DB access |
| `password.ts` | argon2id hash/verify/rehash, password policy (length, breached list from `assets/common-passwords.txt` (ADR-005), identity) |
| `totp.ts` | RFC 6238 TOTP via `otplib` (±1 step, replay refused) |
| `setup-code.ts` | First-run setup code (`setup-code.txt` in FILE_STORAGE_PATH, never logged) |
| `admin-guard.ts` | admin IP allow-list and password re-check, called by the rbac guard on admin-only routes |
| `tokens.ts` | random tokens, SHA-256 token hashes, recovery codes, CSRF token |

## Flow
1. `POST /auth/login` → cookie `itdesk_session` (httpOnly, SameSite=Lax, Secure on https) and a
   `SessionInfo` with `status`:
   - `ok` — signed in.
   - `mfa_required` — TOTP or recovery code → `POST /auth/mfa/verify`.
   - `mfa_setup_required` — `security.mfa.requiredRoles` or `security.mfa.scope` asks for MFA: `POST /auth/mfa/setup`
     then `/auth/mfa/setup/confirm` (returns 10 recovery codes once).
   Until `ok`, `requireAuth()` refuses every other endpoint with 403 `<status>`.
2. Every POST/PUT/PATCH/DELETE with a session cookie sends `x-csrf-token` (from `SessionInfo.csrfToken`;
   HMAC of the session token, so nothing extra is stored). Endpoints used before a session exists set
   `config.csrf: false`.
3. The session token rotates after the second factor and after enrolling MFA. Password change ends the
   other sessions; password reset ends all of them.

## Rules worth knowing
- Same `invalid_credentials` answer for unknown email, wrong password, inactive and locked accounts;
  unknown emails still run an argon2 verify (timing).
- Lockout counts wrong passwords **and** wrong MFA codes (`security.lockout.*` settings).
- Idle timeout slides (written at most once a minute). Staff (`isStaff()`): `agentIdleMinutes`, always a
  browser-session cookie. Portal users: `portalIdleMinutes` with "remember me" (persistent cookie),
  without it 8 h at most.
- Admin changes answer 403 `reauth_required` when the password is older than
  `security.session.adminReauthMinutes`; `POST /auth/confirm` renews it (kept in memory per session).
- When the MFA rules change, signed-in users who now need MFA and have none are signed out.
- Reset links are `APP_BASE_URL/reset-password#token=…` — in the fragment, so the token never reaches
  server or proxy logs. 30 min, single use, a new link cancels older ones. The policy is checked before
  the token is used up.
- TOTP secrets are encrypted (secret box purpose `mfa`, user id as associated data); recovery codes and
  all tokens are stored as SHA-256 hashes (they are random, so no slow hash is needed).
- Rate limits per IP: login, MFA verify/confirm 10/min; forgot/reset 5 per 15 min (`rate_limited` 429).
- Security events (`AuthEvent`) go to a log line for now; the audit service subscribes to them (M2).
- Password reset email needs the email channel (M10); until then a warning is logged (never the link).

## First run (setup wizard)
- While no user exists, start-up writes a one-time code to `<FILE_STORAGE_PATH>/setup-code.txt` (new
  code on every restart; the log only names the file). `GET /api/v1/setup` says `required`.
- `POST /api/v1/setup/admin` (code + name + email + password, password policy applies) creates the
  first user with the `admin` role, signs them in (normally `mfa_setup_required`), records
  `auth.setup.admin_created` and deletes the file. Once any user exists it answers 409 `setup_done`.

## Users admin (M4, FR-ADM-2)
- `users-repo.ts` / `users-service.ts` / `users-routes.ts`: `/api/v1/users` search and detail
  (`user.read` or `user.manage`); create, change, deactivate/activate, unlock, set password and CSV
  import (`user.manage`). Users are never deleted here ("forget user" comes with data tools, M12).
- Deactivating ends all of the user's sessions; you cannot deactivate yourself, and the last active
  user with the `admin` role keeps it and stays active (409 `last_admin`).
- Role changes follow the rbac no-escalation rule (`assertCanGrant`).
- Admins set passwords directly (policy applies; the user's sessions end) until the email channel
  (M10) can send reset links.
- CSV import (`users-import.ts`, pure planning + one transaction): upsert by email, only columns
  present are applied, department/location by code or name, manager by email (may be created by the
  same file), roles by key. Dry run first; any row issue saves nothing. Audited as `user.import`.

## Own profile (M4)
- `profile-repo.ts` / `profile-service.ts` / `profile-routes.ts`: `/api/v1/me` (access
  `authenticated`): read the own profile, change display name, phone, language (must be available)
  and time zone (`user.profile_updated` audit row). Email, department and roles stay admin-only.
- `/api/v1/me/notifications`: switches per `NOTIFICATION_EVENTS` x channel (email, in-app), stored
  as `UserPreference` rows `notify.<channel>.<event>` with JSON `true`/`false`; missing = on.
- Password change and MFA (set up, new recovery codes, turn off) reuse `/api/v1/auth/*`.
