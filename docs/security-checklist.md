# Security checklist: OWASP ASVS 5.0 Level 1

Self-assessment of IT Desk against the 70 Level 1 requirements of
[ASVS 5.0.0](https://github.com/OWASP/ASVS/tree/master/5.0), made on 2026-12-10 by reading the code.
It is not an external audit. Requirement names are shortened; the ASVS text is the reference.

**51 pass, 7 partial, 4 gap, 8 not applicable.** Update the row when a control changes.

## V1 Encoding and Sanitization

| Id | Requirement | Status | Where / what is missing |
|---|---|---|---|
| 1.2.1 | Output encoding | Pass | React escapes text; API answers are JSON; emails escape text |
| 1.2.2 | Safe URLs | Pass | `core/html.ts` allows http, https and mailto only |
| 1.2.3 | JSON/JS encoding | Pass | `JSON.stringify` everywhere; no generated script |
| 1.2.4 | SQL injection | Pass | Prisma; the only raw SQL is constant (`PRAGMA`, `SELECT 1`) |
| 1.2.5 | OS command injection | Pass | The server runs no OS commands |
| 1.3.1 | HTML sanitising | Pass | `sanitize-html` allow-list before storing; tests in `core/html.test.ts` |
| 1.3.2 | No eval | Pass | None in server or web; the CSP forbids it |
| 1.5.1 | XML parsers | Pass | XLSX import reads XML through exceljs (saxes: no external entities) |

## V2 Validation and Business Logic

| Id | Requirement | Status | Where / what is missing |
|---|---|---|---|
| 2.1.1 | Validation rules documented | Pass | Zod schemas, published in `docs/api/openapi.json` |
| 2.2.1 | Input validation | Pass | `parseInput()` with a Zod schema |
| 2.2.2 | Validation on the server | Pass | Same schemas; the web app is never trusted |
| 2.3.1 | Steps in order | Pass | Ticket, approval, budget and MFA states are checked in services |

## V3 Web Frontend Security

| Id | Requirement | Status | Where / what is missing |
|---|---|---|---|
| 3.2.1 | Content in the wrong context | Pass | Downloads: attachment, sandbox CSP, `nosniff` |
| 3.2.2 | Text shown as text | Pass | Raw HTML is only rendered for fields sanitised by the server |
| 3.3.1 | Cookie `Secure` and name prefix | **Partial** | `Secure` on https, but the name has no `__Host-`/`__Secure-` prefix |
| 3.4.1 | HSTS | **Partial** | One year, when `APP_BASE_URL` is https; plain http installs have none |
| 3.4.2 | CORS | Pass | No CORS headers: other origins cannot read answers |
| 3.5.1 | CSRF | Pass | Signed token in `x-csrf-token` plus SameSite=Lax |
| 3.5.2 | CORS preflight | Pass | Not relied on; see V3.5.1 |
| 3.5.3 | Safe methods change nothing | Pass | Changes use POST, PUT, PATCH or DELETE |

## V4 API and Web Service

| Id | Requirement | Status | Where / what is missing |
|---|---|---|---|
| 4.1.1 | Content-Type | Pass | Set by Fastify with charset; `nosniff` |
| 4.4.1 | WebSocket over TLS | N/A | No WebSockets (Server-Sent Events) |

## V5 File Handling

| Id | Requirement | Status | Where / what is missing |
|---|---|---|---|
| 5.2.1 | File size | **Partial** | `uploads.maxSizeMb`; the unpacked size of an imported XLSX is not limited |
| 5.2.2 | File type and content | Pass | Extension list plus first bytes; optional ClamAV scan |
| 5.3.1 | Uploads never run | Pass | Stored outside the web root, served through the API |
| 5.3.2 | File paths | Pass | Random storage keys, never the user's file name |

## V6 Authentication

| Id | Requirement | Status | Where / what is missing |
|---|---|---|---|
| 6.1.1 | Brute-force rules documented | **Partial** | docs/06 §1 and §2; locking someone out on purpose is not covered |
| 6.2.1 | Password length | Pass | 12 (Standard) or 14 (Strict); never below the ASVS minimum of 8 |
| 6.2.2 | Change password | Pass | Profile page |
| 6.2.3 | Current password needed | Pass | `/auth/password/change` |
| 6.2.4 | Common passwords refused | Pass | NCSC top 100k (ADR-005) |
| 6.2.5 | No composition rules | Pass | Length and list only |
| 6.2.6 | Masked input | Pass | `type="password"` |
| 6.2.7 | Paste and managers allowed | Pass | `autocomplete` set; paste not blocked |
| 6.2.8 | Password used as typed | Pass | Over 256 characters is refused, never cut |
| 6.3.1 | Brute-force protection | Pass | Limit per IP, lockout per account; `auth.test.ts` |
| 6.3.2 | No default accounts | Pass | First admin needs the setup code (ADR-006) |
| 6.4.1 | Initial passwords expire | **Gap** | An admin-set password stays valid; no forced change at first sign-in |
| 6.4.2 | No secret questions | Pass | None |

## V7 Session Management

| Id | Requirement | Status | Where / what is missing |
|---|---|---|---|
| 7.2.1 | Sessions checked on the server | Pass | `Session` table |
| 7.2.2 | Dynamic session tokens | Pass | New token per sign-in |
| 7.2.3 | Token strength | Pass | Random 256-bit token, stored hashed |
| 7.2.4 | New token on sign-in | **Partial** | Yes after sign-in and MFA; signing in again leaves the old session, and the password re-check keeps the token |
| 7.4.1 | Ended sessions are dead | Pass | Revoked in the database |
| 7.4.2 | Disabled user is signed out | Pass | All sessions are ended on deactivation |

## V8 Authorization

| Id | Requirement | Status | Where / what is missing |
|---|---|---|---|
| 8.1.1 | Access rules documented | Pass | docs/01 §2 and `modules/rbac/README.md` |
| 8.2.1 | Function-level access | Pass | A route without `config.access` stops the start-up; `rbac.test.ts` |
| 8.2.2 | Row-level access | Pass | `Principal.assertCanReach()`, 404 on a miss |
| 8.3.1 | Enforced on the server | Pass | Guard plus services |

## V9 Self-contained Tokens

| Id | Requirement | Status | Where / what is missing |
|---|---|---|---|
| 9.1.1 | Signed tokens checked | Pass | Approval links: HMAC checked first |
| 9.1.2 | Fixed algorithm | Pass | HMAC-SHA256 only; the token names no algorithm |
| 9.1.3 | Trusted keys | Pass | Key derived from `APP_SECRET` |
| 9.2.1 | Validity time | Pass | Expiry is inside the signature |

## V10 OAuth and OIDC

| Id | Requirement | Status | Where / what is missing |
|---|---|---|---|
| 10.4.1 | OAuth server | N/A | The app is not an OAuth server |
| 10.4.2 | OAuth server | N/A | The app is not an OAuth server |
| 10.4.3 | OAuth server | N/A | The app is not an OAuth server |
| 10.4.4 | OAuth server | N/A | The app is not an OAuth server |
| 10.4.5 | OAuth server | N/A | The app is not an OAuth server |

## V11 Cryptography

| Id | Requirement | Status | Where / what is missing |
|---|---|---|---|
| 11.3.1 | No weak cipher modes | Pass | None used |
| 11.3.2 | Approved ciphers | Pass | AES-256-GCM (`core/crypto`) |
| 11.4.1 | Approved hashes | Pass | SHA-256, HMAC-SHA256, HKDF; argon2id for passwords |

## V12 Secure Communication

| Id | Requirement | Status | Where / what is missing |
|---|---|---|---|
| 12.1.1 | TLS versions | N/A | TLS ends at the operator's reverse proxy; belongs in the install guide |
| 12.2.1 | HTTPS only | **Gap** | docs/06 §2 wants https in production unless `ALLOW_HTTP=true`; the server does not check yet |
| 12.2.2 | Trusted certificates | N/A | Operator's reverse proxy; belongs in the install guide |

## V13 Configuration

| Id | Requirement | Status | Where / what is missing |
|---|---|---|---|
| 13.4.1 | No `.git` in the deployment | Pass | `.dockerignore`; only `apps/web/dist` is served |

## V14 Data Protection

| Id | Requirement | Status | Where / what is missing |
|---|---|---|---|
| 14.2.1 | No secrets in URLs | **Partial** | Reset token is in the fragment; approval-link token is in the path, useless without the approver's sign-in |
| 14.3.1 | Client data cleared at sign-out | **Partial** | Cache cleared on sign-out; not when the session ends by itself |

## V15 Secure Coding and Architecture

| Id | Requirement | Status | Where / what is missing |
|---|---|---|---|
| 15.1.1 | Update time frames documented | **Gap** | No policy yet |
| 15.2.1 | Components up to date | **Gap** | `pnpm audit` on 2026-12-10: 2 high (`effect` via Prisma, `unzipper` via exceljs), 2 moderate |
| 15.3.1 | Only needed fields returned | Pass | Repositories select fields; secrets are masked |

## Controls of docs/06-security.md not built yet

| Control | State |
|---|---|
| https required in production (`ALLOW_HTTP`) | Not built (12.2.1) |
| API tokens with expiry (Strict: at most 1 year) | API tokens are not built (FR-ADM-14, S) |
| Audit retention 2 / 5 years per profile | Comes with the retention job (M12 "Data") |
| `pnpm audit` gate in CI | Not on: it would fail today (15.2.1) |
| Dependabot, CodeQL | Not set up |
