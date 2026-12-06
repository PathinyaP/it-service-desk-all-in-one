# 00 — Research summary

Research date: 2026-12-06. Each item lists what we learned and what we take into the design.

## 1. Frameworks and standards

### ITIL 4 → ITIL (Version 5)
- ITIL 4 defines 34 management practices in three groups (general, service, technical).
- ITIL (Version 5) launched in February 2026 by PeopleCert. It keeps 34 practices and is an evolution, not a reset. It regroups some practices into "product and service management" and adds an AI governance module.
- Practice purposes we design for:
  - **Service desk** — single point of contact; captures demand for incident resolution and service requests.
  - **Incident management** — restore normal service as quickly as possible.
  - **Service request management** — handle pre-defined user requests via a request catalogue and self-service portal.
  - **Service level management** — targets (SLAs), measurement, review.
  - **Knowledge management** — capture and reuse knowledge (KB).
  - **IT asset management**, **Service configuration management** (CMDB) — V1 basic asset register; CMDB relations V3.
  - **Problem management**, **Change enablement** — V3.
- **Design impact:** use ITIL vocabulary in the UI (Incident, Service Request, Problem, Change, Known Error) but keep forms short. Ticket "type" is a first-class field. Priority = Impact × Urgency matrix (configurable).
- Note: ITIL practice guides are paid content (PeopleCert Plus). We only use public, generic concepts.

### OWASP ASVS 5.0.0 (May 2025)
- ~350 requirements in 17 chapters, three cumulative levels (L1, L2, L3).
- **Design impact:** V1 target = ASVS L1 complete + chosen L2 items (session, auth, access control, logging). See [06-security](06-security.md).

### Thailand PDPA (B.E. 2562 / 2019)
- GDPR-style. Controllers need a lawful basis, proper security measures, storage limitation, breach notification. Enforcement is now active; PDPC cases cite weak passwords, no risk assessment and no review of security measures.
- **Design impact:** data retention settings, personal-data export/anonymise for a user, audit log, password policy, configurable privacy notice on the portal.

### WCAG 2.2 AA
- Target for all three workspaces (keyboard use, contrast, labels, focus). Standard requirement for public tools.

### ISO/IEC 27001:2022 Annex A — access controls (for IT audit)
- **5.18 Access rights**: assign, modify, review and revoke access per the access-control policy; reviews at least yearly, more often for privileged access; changes logged.
- **8.2 Privileged access rights**: restrict admin rights to the minimum, formal process, periodic review. Typical evidence: admin account inventory and review records.
- **Design impact:** new IT audit module — system register, access register, approval-linked grants, leaver checks, access review campaigns, evidence exports. See [11-it-audit](11-it-audit.md).

### AGENTS.md
- Open format for giving AI coding agents project instructions; donated to the Linux Foundation's Agentic AI Foundation on 9 Dec 2025.
- **Design impact:** repo ships `AGENTS.md` (tool-neutral) + a short `CLAUDE.md` that points to it.

## 2. Products reviewed (for ideas only)

| Product | Type / licence | Strengths to copy | Weakness to avoid |
|---|---|---|---|
| GLPI 11 + GLPI Agent | Open source, GPL | Tickets linked to assets; agent inventory (hardware, software, WMI collection) | Dated, dense UI; PHP stack |
| Zammad | Open source, AGPL | Polished agent UI, multi-channel, overviews | Heavy (multi-GB RAM idle); no asset records |
| FreeScout | Open source, AGPL | Shared-inbox simplicity, email-first | KB and many features are paid modules |
| osTicket | Open source, GPL | Custom forms, help topics, mature | Old UI, no ITSM depth |
| OTOBO / Znuny | Open source, GPL | Full ITIL processes | Complex to configure |
| Peppermint | Open source | Modern Node stack | **Archived July 2026** — shows maintenance risk |
| Freshservice | SaaS | Service catalogue, SLA, automation, asset discovery; easy setup | Per-agent cost; advanced ITIL only in higher plans |
| Jira Service Management | SaaS | Request types, queues, automation engine | Configuration surface is large |
| ManageEngine ServiceDesk Plus | Commercial | Full ITIL, CMDB | Heavy for small offices |

**What we take:**
1. Portal: search KB first, then a request catalogue with dynamic forms (Freshservice, JSM).
2. Agent workspace: queue list + ticket detail split view, keyboard shortcuts, internal vs public notes (Zammad).
3. Assets linked to tickets and requesters (GLPI).
4. Email as a first-class channel with threading (FreeScout).
5. Everything configurable from UI, sensible defaults on day one (Freshservice).

## 3. Technology checks

### Prisma ORM — important finding
- **Prisma 7** supports SQLite, PostgreSQL, MySQL/MariaDB, **SQL Server 2017+**, CockroachDB. It needs a driver adapter for every database (`@prisma/adapter-better-sqlite3`, `@prisma/adapter-pg`, `@prisma/adapter-mssql`). Node 20.19+ (22 recommended), TypeScript 5.4+, ESM.
- **Prisma 8** is a release candidate. It ships one library per database; **SQL Server is "coming soon"** and SQLite is "experimental". `npm install prisma` already installs Prisma 8 RC; Prisma 7 is `prisma@prev`.
- Prisma 7 keeps bug and security fixes for 18 months after Prisma 8.0 is released.
- SQL Server limits in Prisma: no enums; UNIQUE on nullable columns behaves differently; `RESTRICT` not supported.
- **Decision:** pin Prisma **7.x**, keep all DB access behind a repository layer, avoid provider-specific features. See [ADR-002](adr/ADR-002-orm-prisma7-pinned.md). Fallback if Prisma 8 never gets SQL Server: Drizzle ORM v1 (has an MSSQL dialect, still beta/RC) or Kysely.

### Node.js
- Node 24 and Node 26 are LTS lines (Node 26 entered LTS Oct 2026). From Node 27, one major release a year and every release becomes LTS.
- **Decision:** target Node **24 LTS** minimum, test on 24 and 26.

### Email (Microsoft 365)
- Exchange Online removes Basic auth for SMTP AUTH: disabled by default for existing tenants from end of December 2026, final removal date to be announced in H2 2027. OAuth SMTP AUTH stays supported.
- **Decision:** email providers = (a) generic SMTP/IMAP with password or OAuth2, (b) Microsoft Graph (app-only, OAuth client credentials) — recommended for M365, (c) Gmail OAuth later.

### Microsoft Teams
- Office 365 Connectors (old incoming webhooks) were retired May 18–22, 2026. Replacement = **Workflows** (Power Automate) webhooks with Adaptive Cards.
- **Decision:** Teams channel = POST Adaptive Card JSON to a Workflows webhook URL.

### LINE
- LINE Notify ended 31 March 2025. Replacement = **Messaging API** via a LINE Official Account.
- Thailand plans (ex 7% VAT): Free 300 msgs/month; Basic THB 1,280 / 15,000; Pro THB 1,780 / 35,000.
- Reply messages are not counted in the plan quota today; **from 1 Feb 2027 LINE Thailand caps free Reply API messages at 25,000/month per OA**.
- **Decision (V2):** push notifications + reply-based conversation; account linking via one-time code; show monthly message usage in settings.

### WhatsApp
- WhatsApp Business Platform (Cloud API) charges per delivered message since 1 July 2025. From **1 Oct 2026** service (non-template) replies are charged after 1,000 free/month, at the utility rate; utility templates are charged even inside the 24-hour window.
- **Decision (V2):** support WhatsApp Cloud API as an optional, paid channel; default off; warn admin about cost.

### PC agent
- GLPI Agent (GPLv2) collects hardware, software, network, WMI/registry data on Windows, Linux, macOS. osquery is another option.
- **Decision (V2):** own small agent (Go, single exe, Windows service) posting JSON to our API with an enrolment token. Optional import of GLPI Agent JSON later. See [08-channels](08-channels.md).

## Sources
- [ITIL 4 practices list — ITSM.tools](https://itsm.tools/itil-4-explained/)
- [ITIL Version 5 practices — ITSM.tools](https://itsm.tools/itil-version-5-management-practices/)
- [Axelos white paper: Incident, service desk, service request](https://www.axelos.com/case-studies-and-white-papers/service-desk-incident-service-request-management)
- [OWASP ASVS GitHub](https://github.com/OWASP/ASVS)
- [Chambers: Thailand Data Protection 2026](https://chambers.com/practice-guides/guides/data-protection-privacy-2026/thailand/law-and-practice)
- [Prisma: supported databases (v8)](https://www.prisma.io/docs/prisma-orm/supported-databases) · [Prisma v7 supported DBs](https://www.prisma.io/docs/orm/v7/core-concepts/supported-databases) · [Release status](https://www.prisma.io/docs/orm/release-status) · [Upgrade to v7](https://www.prisma.io/docs/guides/upgrade-prisma-orm/v7) · [SQL Server](https://www.prisma.io/docs/orm/v7/core-concepts/supported-databases/sql-server)
- [Drizzle MSSQL](https://orm.drizzle.team/docs/get-started-mssql)
- [Node.js releases](https://nodejs.org/en/about/releases/) · [Release schedule change](https://nodejs.org/en/blog/announcements/evolving-the-nodejs-release-schedule)
- [Exchange SMTP AUTH timeline](https://techcommunity.microsoft.com/blog/exchange/updated-exchange-online-smtp-auth-basic-authentication-deprecation-timeline/4489835)
- [Office 365 Connectors retirement](https://devblogs.microsoft.com/microsoft365dev/retirement-of-office-365-connectors-within-microsoft-teams/)
- [LINE Notify closing](https://notify-bot.line.me/doc/en/) · [LINE Messaging API pricing](https://developers.line.biz/en/docs/messaging-api/pricing/) · [LINE OA Thailand pricing](https://www.relevantaudience.com/social-media-marketing/line-oa-pricing-thailand/) · [LINE Reply API cap Feb 2027](https://www.relevantaudience.com/social-media-marketing/line-reply-api-25000-free-messages-agency-global-platform/)
- [WhatsApp pricing](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing) · [Oct 2026 change](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing/non-template-messages/)
- [GLPI Agent](https://glpi-agent.readthedocs.io/)
- [Open-source helpdesk comparison 2026](https://www.getmacha.com/blog/best-open-source-ticketing-systems) · [Self-hosted helpdesk guide](https://www.ssdnodes.com/learn/self-hosted-helpdesk-and-ticketing)
- [Freshservice vs JSM 2026](https://resources.rework.com/tools/it-management/freshservice-vs-jira-service-management)
- [ISO 27001 A.5.18 — UpGuard](https://www.upguard.com/compliance/iso-27001/5-18/) · [A.8.2 — UpGuard](https://www.upguard.com/compliance/iso-27001/8-2.md) · [A.5.18 review frequency — Hicomply](https://www.hicomply.com/en-us/hub/iso-27001-annex-a-5-18-access-rights)
- [AGENTS.md / AAIF](https://openai.com/index/agentic-ai-foundation/)
