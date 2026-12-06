# modules/rbac

Roles and permissions (docs/01-requirements-v1.md §2, docs/06-security.md "Access control").

- **Permissions** are code constants: `PERMISSIONS` in `packages/shared/src/permissions.ts`
  (`<area>.<action>[.own|.team|.all]`). The seed mirrors them into the `Permission` table.
- **Default roles** (`DEFAULT_ROLES`): `requester`, `approver`, `agent`, `team_lead`, `admin`, `auditor`,
  seeded as system roles. Re-seeding never undoes an admin's edits; a permission that is new in a
  release is added to the default roles that list it. `admin` always gets every permission.
- **Route guard** (`guard.ts`): every `/api/` route declares `config.access` or the app does not start:
  - `'public'` — no session (login, password reset);
  - `'session'` — any session, also half-signed-in (MFA steps); the handler narrows with `requireAuth()`;
  - `'authenticated'` — fully signed in, own data only;
  - a permission key or `{ anyOf: [...] }` — fully signed in and holding it (403 `forbidden` otherwise).
- **Row scope** (`principal.ts`): services call `const p = await principalOf(request)` and then
  `p.assertCanReach('ticket.read', { userIds: [requesterId, assigneeId], teamIds: [teamId] })`.
  The widest scope held wins (`all` > `team` > `own`). A miss answers **404**, so ids of rows the user
  may not see do not reveal that they exist.
- `principalOf()` loads the user's permissions (active roles only) and active teams once per request.
- Tests: `apps/server/test/rbac.test.ts` has an allow and a deny test for **every** permission
  (a role with only that permission / a role with all others), so new permissions are covered
  automatically.
