# ADR-011 — Strict profile: MFA for staff, optional for portal users

- Status: Accepted (2026-12-10, owner — answer to open question Q-005, option A)

## Context
docs/06 §1 contradicted itself for the Strict security profile: the password row said "MFA required
for all", the MFA row said portal users are optional.

## Decision
- Strict requires MFA for **staff**: anyone with more than portal permissions
  (`security.mfa.scope` = `STAFF`). Portal users may turn it on themselves.
- "Everyone" (`ALL`) stays selectable under Admin → Security rules.
- The MFA row in docs/06 §1 is the only source for MFA rules; the Strict password row is "min 14".
- The admin page says that Strict does not force portal users, and links to the "Everyone" option.

Option not taken: MFA for everyone in Strict (every employee would need an authenticator app to
report a problem).

## Consequences
- + Strict can be switched on without enrolling every employee.
- − A stolen portal password is enough to sign in as that user, unless "Everyone" is chosen.
- Choosing "Everyone" after applying Strict shows the profile as "Custom".
- Later, not V1 ([roadmap](../09-roadmap.md)): "Strict + SSO" requires MFA for portal users unless
  they signed in via SSO.
