# 09 — Roadmap

Each version: design doc update → build (Claude Code) → test → tag `vX.Y.0` → GitHub release with Docker image.

| Version | Name | Scope | Exit criteria |
|---|---|---|---|
| **V1** (v0.1–v0.9 builds, release v1.0.0) | Core Desk | Everything in [01-requirements-v1](01-requirements-v1.md): portal, agent workspace, admin, incidents + requests, catalogue + forms, approvals, SLA, KB, basic assets, email in/out (SMTP/IMAP/Graph), Teams webhook, in-app notifications, simple automation, dashboard, **IT audit & access register** ([11](11-it-audit.md)), **IT budget & expense control** ([12](12-it-budget.md)), English UI + add-language feature, local auth + TOTP, Docker + npm install, SQLite/SQL Server/PostgreSQL | All 10 user stories pass as Playwright E2E on all 3 DBs; ASVS L1 checklist done; install from README in < 10 min on clean Windows + Docker; docs: user guide, admin guide, AI guide |
| **V1.1** | Purchasing & AP | [13-purchasing](13-purchasing.md): purchase requisition (standalone or from approved ticket) → PO with approval/budget check, PDF + email → goods receipt (DO, serials → assets) → vendor invoice with 2/3-way match, VAT/WHT tax codes → payment record (WHT certificate data, FX) → accounting export profiles, write-back, API/webhooks; GRNI, AP aging, WHT/VAT listings (ADR-008) | Request→PO→GR→invoice→payment E2E passes on all 3 DBs; every exported journal balances; budget actual/committed correct after each step |
| **V2** | Endpoint & Messaging | PC agent (Windows first, then macOS/Linux) + device→asset matching; LINE Messaging API; WhatsApp Cloud API (optional); OIDC SSO (Entra ID, Google); "Strict + SSO" security option — require MFA for portal users unless signed in via SSO (ADR-011); Graph mail change notifications; magic-link login; Thai/Japanese language packs (community/AI-assisted, reviewed); access reconciliation + Entra ID/AD access import + role templates; language-pack upload; Telegram (S) | 50-PC pilot inventories daily without errors; LINE approval round-trip works; SSO login + group→role mapping |
| **V3** | ITIL Extended | SoD rules, ISO 27001 control/evidence library, policy acknowledgement; Problem management (+ known error DB); Change enablement (types: standard/normal/emergency, risk, CAB approval, change calendar, PIR); CMDB relationships (asset ↔ service ↔ asset); contracts, licences (extend V1 recurring costs), warranty alerts; recurring/scheduled tickets; advanced automation (round-robin, load-based); report builder; full-text search per DB (Thai tokenizer); Teams bot for interactive approvals | ITIL scenario tests (incident → problem → change → resolve) pass; report builder exports to XLSX/Power BI |
| **V4** | Scale & AI | Redis/BullMQ option + multi-instance; S3/Azure Blob storage; AI assist via pluggable provider (summaries, reply drafts, KB suggestions, auto-categorise) with PDPA-aware settings; portal chatbot; MCP server so AI tools can query/update the desk; PWA push; optional multi-tenant (MSP use) | Load test 1M tickets on PostgreSQL/SQL Server; AI features can be fully disabled; MCP read-only + write scopes |

## Risks & mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| Prisma 8 drops/postpones SQL Server; Prisma 7 support ends ~18 months after 8.0 | DB portability | Repository layer; portable schema rules; re-evaluate at V3; fallback Drizzle v1 (MSSQL dialect) or Kysely |
| Scope creep in V1 | Late first release | "S" items can slip to V1.x; weekly check against build plan |
| SLA business-time bugs | Wrong reporting, trust | Dedicated pure functions + table-driven tests |
| Email edge cases (loops, encodings, Thai/Japanese charsets) | Duplicate or broken tickets | Loop headers, test corpus of real-world .eml files |
| LINE/WhatsApp pricing changes | Running cost | Usage counters, limits per event, off by default for WhatsApp |
| Single maintainer | Abandonment (cf. Peppermint archived 2026) | Clear docs, AGENTS.md, tests, simple stack, MIT licence |
| Thai full-text search | Poor search | V1 substring; V3 ICU tokenizer per provider |
