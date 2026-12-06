# modules/org

Departments, locations and teams (FR-ADM-2, docs/03-data-model.md module `org`).

- API: `/api/v1/departments`, `/api/v1/locations`, `/api/v1/teams` (+ `/teams/{id}/members`).
  Lists can be read with `org.manage`, `user.read` or `user.manage` (pickers in the user form);
  changes need `org.manage`.
- Names are unique per kind, case-insensitive (409 `name_taken`).
- Deletes are soft and refused with 409 `in_use` while something still points at the row: users
  or sub-departments (department), users (location), members (team). A team that should stay for
  history is set `isActive: false` instead; inactive teams give no `.team` scope (rbac).
- Departments form a tree (`parentId`); a change that would create a cycle is refused.
- Team members: `PUT /teams/{id}/members` replaces the list; `isLead` marks leads.
- Every change writes an audit row `org.<kind>.<created|updated|deleted>` (changed fields only) or
  `org.team.members_changed`.
