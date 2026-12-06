# 11 — IT Audit & Access Governance

Purpose: give IT one place to prove **who has access to what, who approved it, when it was reviewed and when it was removed** — the evidence internal/external IT auditors (ITGC, ISO/IEC 27001, J-SOX/SOX-style reviews) ask for every year.

## 1. What auditors usually ask for (and the feature that answers it)

| Audit question | Standard reference (ISO/IEC 27001:2022 Annex A) | Feature |
|---|---|---|
| List of all systems/applications and their owners | 5.9 Inventory of assets | **System register** |
| Who has access to each system, with which role | 5.15 Access control, 5.18 Access rights, 8.3 Info access restriction | **Access register** (user × system × role) |
| Was every access granted with approval? | 5.18 | Access granted only via **access-request ticket** with approval; ticket linked to access record |
| Was access removed when staff left/moved? | 5.18 | **Leaver / mover workflow** + "orphan access" report |
| Are access rights reviewed periodically? | 5.18 | **Access review campaigns** (owner/manager recertifies keep/remove) |
| Who has admin/privileged rights? | 8.2 Privileged access rights | `isPrivileged` flag, separate report, shorter review cycle |
| Shared/generic/service accounts and their owners | 5.16 Identity management | Account type = personal / shared / service / vendor, mandatory owner |
| Changes to systems are controlled | 8.32 Change management | V3 Change module; V1: ticket history + audit log |
| Evidence that IT tool itself is controlled | 8.15 Logging | Immutable audit log of this desk |

## 2. Data model additions

| Table | Key fields |
|---|---|
| `System` | name, code, category (ERP, email, file share, VPN, SaaS, network device, DB, in-house app…), business owner (user), technical owner (team), criticality (LOW/MED/HIGH), data classification, hosting (on-prem/SaaS/cloud), authentication (local / AD / Entra ID SSO), review frequency (months), privileged review frequency (months), status, notes, linked assets/services |
| `SystemRole` | systemId, name (e.g. "SAP FI Display", "Box Co-owner", "Domain Admin"), description, `isPrivileged`, risk level, conflicting roles (SoD, V3) |
| `SystemAccount` | systemId, accountName/login, type (`PERSONAL`, `SHARED`, `SERVICE`, `VENDOR`, `TEST`), userId (nullable for shared/service), ownerUserId (required for non-personal), status (`ACTIVE`, `DISABLED`, `REMOVED`), createdAt, lastLoginAt (if imported), expiresAt (vendor/temp) |
| `AccessGrant` | accountId, roleId, grantedAt, grantedById, requestTicketId (approval evidence), validUntil (temporary access), revokedAt, revokedById, revokeTicketId, reason |
| `AccessReviewCampaign` | name, scope (systems/roles/privileged only), reviewer rule (system owner / user's manager / named), startAt, dueAt, status, reminder schedule |
| `AccessReviewItem` | campaignId, grantId snapshot (user, system, role, account), reviewerId, decision (`KEEP`, `REMOVE`, `MODIFY`, `NOT_SURE`), comment, decidedAt, followUpTicketId |
| `AccessImport` | systemId, source (CSV, Entra ID, AD export, Box/M365 report), fileName, importedAt, stats, diff result |

All follow the portable rules (string value lists, UUIDv7, NoAction, soft delete). `AccessGrant` and `AccessReviewItem` are **append-only in practice**: no hard delete; changes create events in `AuditLog`.

## 3. Workflows

### 3.1 Joiner / Mover / Leaver (JML)
```mermaid
flowchart LR
  J[Joiner: catalogue 'New user onboarding'<br/>form lists systems + roles] --> AP[Approvals: manager + system owner]
  AP --> T[Child tasks per system owner/team]
  T --> G[Agent marks done → AccessGrant created<br/>linked to ticket]
  M[Mover: 'Role change' request] --> D[Diff current grants vs new role template]
  D --> T
  L[Leaver: 'Offboarding' request or HR date] --> R[Auto-list ALL active grants + assets of user]
  R --> RT[Removal tasks per system] --> RV[Agent confirms removal → revokedAt + evidence note]
```
- **Role templates** (S): department/job role → default set of system roles, used to pre-fill joiner forms and detect excess access.
- Leaver ticket cannot be closed while active grants or assigned assets remain (setting: warn or block).

### 3.2 Periodic access review (recertification)
1. Admin creates campaign (e.g. "2027 H1 – SAP & Box", or "Quarterly privileged accounts").
2. System snapshots current grants into review items; assigns reviewers (system owner or user's manager).
3. Reviewers get email/in-app (LINE in V2) with a simple list: keep / remove / modify / not sure + comment. Bulk "keep all" requires a confirmation per page.
4. "Remove"/"Modify" decisions automatically create removal tickets to the system's technical team.
5. Campaign closes when all items decided and all follow-up tickets resolved.
6. Output: **signed-off evidence pack** (PDF + XLSX): scope, reviewers, decisions, timestamps, follow-up ticket numbers and completion dates.

Default cycles (editable per system): normal access 12 months, privileged access 6 months (3 for HIGH criticality).

### 3.3 Reconciliation (import and compare)
- Upload the real user list exported from a system (CSV/XLSX: account, name, role, status, last login).
- Column-mapping wizard; match accounts to users (email/UPN/employee ID).
- Diff report: **in system but not in register** (unauthorised?), **in register but not in system** (stale record), **active account of disabled/left user** (orphan), **privileged account without review**, **no login > N days** (dormant).
- Each finding → "create ticket", "accept & update register", or "mark exception (reason, expiry)".
- V2: connectors for Entra ID (users, groups, directory roles via Microsoft Graph) and on-prem AD export script; V3: more connectors (Google Workspace, Box, M365 admin roles).

## 4. Reports (export CSV/XLSX/PDF)
- Access matrix: users × systems (role in cell); filter by department, system, privileged.
- User access profile (all systems for one user) — for leaver checks and audits.
- Privileged accounts register.
- Shared/service/vendor accounts with owners and expiry.
- Orphan & dormant accounts.
- Access granted in period with approval ticket reference (and items **without** approval evidence).
- Access removed for leavers: leave date vs removal date (SLA, e.g. ≤ 1 business day).
- Review campaign status and evidence pack.
- Exceptions register (accepted risks with expiry).
- Audit log extract for a period (who changed what in this tool).

## 5. Permissions
New permissions: `audit.system.read/write`, `audit.access.read/write`, `audit.review.manage`, `audit.review.decide` (reviewers only see their items), `audit.reports.read`. Role **Auditor (read-only)** gets read on all audit data and exports, no write. External auditor accounts can be time-limited (account `validUntil`).

## 6. Scope by version
| Version | Audit features |
|---|---|
| **V1 (must)** | System register, system roles, accounts, access register (manual + CSV import), grants linked to request/offboarding tickets, leaver check (list all grants + assets), access matrix & privileged reports, auditor role, audit log export |
| **V1 (should — first to move to V1.1 if late)** | Access review campaigns + evidence pack (email/in-app reviewers) |
| **V2** | Reconciliation diff, role templates, Entra ID (Graph) / AD import, reminders via LINE/Teams |
| **V3** | SoD conflict rules, ISO 27001 control mapping & evidence library (link any record/file to a control), policy acknowledgement tracking (staff accept IT policy yearly), change-management evidence |
