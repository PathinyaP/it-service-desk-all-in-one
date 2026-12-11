# 03 — Data model

Portable rules are in [02-architecture §5](02-architecture.md#5-database-portability-core-rule). Summary: UUIDv7 string IDs, no enums, no arrays, soft delete, `NoAction` relations, UTC dates, JSON only for opaque data.

## 1. Entity map

```mermaid
erDiagram
  User ||--o{ Ticket : requests
  User ||--o{ Ticket : "assigned to"
  Team ||--o{ Ticket : owns
  Team ||--o{ TeamMember : has
  User ||--o{ TeamMember : in
  Role ||--o{ UserRole : grants
  User ||--o{ UserRole : has
  Department ||--o{ User : has
  Location ||--o{ User : at
  Ticket ||--o{ TicketComment : has
  Ticket ||--o{ TicketEvent : history
  Ticket ||--o{ Attachment : has
  Ticket ||--o{ TicketAsset : links
  Asset ||--o{ TicketAsset : links
  Ticket ||--o{ TicketLink : relates
  Ticket ||--o{ SlaClock : measured
  SlaPolicy ||--o{ SlaClock : drives
  Category ||--o{ Ticket : classifies
  CatalogItem ||--o{ Ticket : "requested via"
  Service ||--o{ CatalogItem : offers
  Ticket ||--o{ Approval : needs
  KbArticle ||--o{ KbArticleVersion : versions
  KbArticle ||--o{ KbTranslation : translations
  AssetType ||--o{ Asset : types
  User ||--o{ Asset : uses
  Location ||--o{ Asset : at
  User ||--o{ Notification : receives
  Ticket ||--o{ Survey : rated
```

## 2. Tables by module (V1)

| Module | Tables |
|---|---|
| identity | `User`, `Session`, `MfaSecret`, `PasswordResetToken`, `ApiToken`, `UserPreference` |
| rbac | `Role`, `Permission` (seeded constants), `RolePermission`, `UserRole` |
| org | `Department`, `Location`, `Team`, `TeamMember` |
| tickets | `Ticket`, `TicketComment`, `TicketEvent`, `TicketLink`, `TicketAsset`, `TicketTag`, `Tag`, `TicketWatcher`, `SavedView`, `CannedResponse`, `Counter`, `CustomFieldDef`, `CustomFieldValue`, `TimeEntry` |
| catalog | `Category`, `Service`, `CatalogItem`, `CatalogItemTranslation` |
| approvals | `ApprovalChain`, `ApprovalStep`, `Approval` |
| sla | `BusinessCalendar`, `Holiday`, `SlaPolicy`, `SlaTarget`, `SlaClock`, `PriorityMatrix` |
| kb | `KbCategory`, `KbArticle`, `KbArticleTag` (article ↔ shared `Tag`), `KbArticleVersion`, `KbTranslation`, `KbFeedback` |
| assets | `AssetType`, `Asset`, `AssetEvent` |
| notify | `NotificationTemplate`, `NotificationRule`, `Notification` (in-app), `DeliveryLog`, `ChannelConfig`, `InboundMessage`, `UserChannelIdentity` (V2: LINE/WhatsApp IDs) |
| automation | `AutomationRule`, `AutomationRun` |
| survey | `Survey` (CSAT) |
| settings | `Setting` |
| audit | `AuditLog` |
| files | `Attachment` (metadata; bytes on storage) |
| jobs | `Job` |
| i18n | `Translation` (generic: entity, entityId, field, locale, value), `Language` (code, nativeName, enabled, isDefault), `UiMessage` (locale, namespace, key, value — admin-added UI translations) |
| access (IT audit) | `System`, `SystemRole`, `SystemAccount`, `AccessGrant`, `AccessReviewCampaign`, `AccessReviewItem`, `AccessImport`, `AccessException` — see [11-it-audit](11-it-audit.md) |
| budget & expense | `CostCategory`, `Vendor`, `BudgetPlan`, `BudgetLine`, `BudgetLinePeriod`, `BudgetTransfer`, `Expense`, `Commitment`, `RecurringCost`, `ExpenseImport` — see [12-it-budget](12-it-budget.md) |
| purchasing (v1.1) | `PurchaseRequisition(+Line)`, `PurchaseOrder(+Line)`, `GoodsReceipt(+Line)`, `VendorInvoice(+Line)`, `Payment`, `PaymentAllocation`, `WhtCertificate`, `TaxCode`, `CompanyBankAccount`, `PaymentTerm`, `DocumentSequence`, `AccountingExportProfile`, `AccountingExportBatch` — see [13-purchasing](13-purchasing.md) |
| devices (V2) | `Device`, `DeviceSnapshot`, `DeviceSoftware`, `EnrolmentToken` |

## 3. Value lists (stored as strings, defined in `packages/shared/src/constants.ts`)

```ts
// Ticket types — V3 adds PROBLEM, CHANGE
export const TICKET_TYPES = ['INCIDENT', 'SERVICE_REQUEST', 'PROBLEM', 'CHANGE'] as const;
// Fixed status categories; admins create named statuses mapped to one of these
export const STATUS_CATEGORIES = ['NEW', 'OPEN', 'PENDING', 'RESOLVED', 'CLOSED', 'CANCELLED'] as const;
export const IMPACT = ['LOW', 'MEDIUM', 'HIGH'] as const;          // configurable labels
export const URGENCY = ['LOW', 'MEDIUM', 'HIGH'] as const;
export const PRIORITY = ['P4', 'P3', 'P2', 'P1'] as const;           // from matrix
export const SOURCES = ['PORTAL', 'EMAIL', 'AGENT', 'TEAMS', 'LINE', 'WHATSAPP', 'API', 'DEVICE'] as const;
export const COMMENT_VISIBILITY = ['PUBLIC', 'INTERNAL'] as const;
export const ASSET_STATUS = ['IN_STOCK', 'IN_USE', 'REPAIR', 'RETIRED', 'LOST'] as const;
export const KB_STATUS = ['DRAFT', 'REVIEW', 'PUBLISHED', 'ARCHIVED'] as const;
export const APPROVAL_STATUS = ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'] as const;
export const SLA_METRIC = ['FIRST_RESPONSE', 'NEXT_RESPONSE', 'RESOLUTION'] as const;
```

Default priority matrix (editable):

| Impact \ Urgency | Low | Medium | High |
|---|---|---|---|
| **High** | P3 | P2 | P1 |
| **Medium** | P4 | P3 | P2 |
| **Low** | P4 | P4 | P3 |

## 4. Draft Prisma models (core subset, provider-neutral)

> Draft for the build — the built models are in `packages/db/prisma/models/*.prisma` (M1). `Json` below became `String // @long` JSON text (no `Json` on SQL Server).
> Provider-specific `@db.*` attributes are added by the schema-generation script. All relations use `onDelete: NoAction, onUpdate: NoAction` (omitted below for brevity — the script/lint enforces it).

```prisma
model User {
  id             String    @id            // UUIDv7
  email          String?                  // not unique at DB level (nullable); uniqueness via emailNormalized
  emailNormalized String   @unique        // lower-case email, or "u:<id>" when no email
  username       String?
  displayName    String
  firstName      String?
  lastName       String?
  phone          String?
  locale         String    @default("en")
  timeZone       String    @default("Asia/Bangkok")
  passwordHash   String?                  // argon2id; null for SSO-only / magic-link users
  isActive       Boolean   @default(true)
  isVip          Boolean   @default(false)
  departmentId   String?
  locationId     String?
  managerId      String?                  // used by approval step "requester's manager"
  lastLoginAt    DateTime?
  failedLogins   Int       @default(0)
  lockedUntil    DateTime?
  createdAt      DateTime  @default(now())
  updatedAt      DateTime  @updatedAt
  deletedAt      DateTime?
  department     Department? @relation(fields: [departmentId], references: [id])
  location       Location?   @relation(fields: [locationId], references: [id])
  manager        User?       @relation("UserManager", fields: [managerId], references: [id])
  reports        User[]      @relation("UserManager")
  roles          UserRole[]
  teams          TeamMember[]
  requested      Ticket[]    @relation("Requester")
  assigned       Ticket[]    @relation("Assignee")
}

model Ticket {
  id             String    @id
  number         String    @unique        // e.g. INC-2026-00042 (from Counter)
  type           String                   // TICKET_TYPES
  title          String
  descriptionHtml String                  // sanitised HTML
  statusId       String
  statusCategory String                   // denormalised from Status for fast filters
  impact         String
  urgency        String
  priority       String
  priorityOverrideReason String?
  source         String
  requesterId    String
  onBehalfOfId   String?
  assigneeId     String?
  teamId         String?
  categoryId     String?
  serviceId      String?
  catalogItemId  String?
  locationId     String?
  formAnswers    Json?                    // catalogue form data (opaque)
  isMajorIncident Boolean  @default(false)
  firstRespondedAt DateTime?
  resolvedAt     DateTime?
  closedAt       DateTime?
  resolutionCode String?
  resolutionNote String?
  identityMethod String?                  // identity check (FR-TKT-12, ADR-012)
  identityVerifiedAt DateTime?
  identityVerifiedById String?
  parentId       String?
  mergedIntoId   String?
  emailThreadKey String?                  // Message-ID root for email threading
  createdAt      DateTime  @default(now())
  updatedAt      DateTime  @updatedAt
  deletedAt      DateTime?
  requester      User      @relation("Requester", fields: [requesterId], references: [id])
  assignee       User?     @relation("Assignee", fields: [assigneeId], references: [id])
  status         Status    @relation(fields: [statusId], references: [id])
  team           Team?     @relation(fields: [teamId], references: [id])
  comments       TicketComment[]
  events         TicketEvent[]
  slaClocks      SlaClock[]
  @@index([statusCategory, teamId])
  @@index([assigneeId, statusCategory])
  @@index([requesterId, createdAt])
  @@index([createdAt])
}

model Status {
  id        String  @id
  key       String  @unique                // e.g. "in_progress"
  category  String                         // STATUS_CATEGORIES
  sortOrder Int
  isDefault Boolean @default(false)
  isActive  Boolean @default(true)
  // label translations live in Translation(entity="Status", field="label")
  tickets   Ticket[]
}

model TicketComment {
  id          String   @id
  ticketId    String
  authorId    String?                      // null = system
  visibility  String                       // PUBLIC | INTERNAL
  bodyHtml    String
  channel     String                       // PORTAL, EMAIL, AGENT, LINE...
  externalId  String?                      // email Message-ID / LINE message id
  createdAt   DateTime @default(now())
  editedAt    DateTime?
  ticket      Ticket   @relation(fields: [ticketId], references: [id])
  @@index([ticketId, createdAt])
}

model TicketEvent {                        // field-level history
  id        String   @id
  ticketId  String
  actorId   String?
  kind      String                         // CREATED, FIELD_CHANGED, ASSIGNED, SLA_BREACHED, ...
  field     String?
  oldValue  String?
  newValue  String?
  createdAt DateTime @default(now())
  ticket    Ticket   @relation(fields: [ticketId], references: [id])
  @@index([ticketId, createdAt])
}

model SlaClock {
  id            String    @id
  ticketId      String
  policyId      String
  metric        String                     // SLA_METRIC
  targetMinutes Int                        // business minutes
  startedAt     DateTime
  pausedAt      DateTime?
  pausedMinutes Int       @default(0)
  dueAt         DateTime                   // recalculated on pause/resume
  stoppedAt     DateTime?
  breached      Boolean   @default(false)
  warnedAt      DateTime?
  ticket        Ticket    @relation(fields: [ticketId], references: [id])
  @@index([stoppedAt, dueAt])
}

model Asset {
  id            String    @id
  assetTag      String    @unique
  name          String
  typeId        String
  manufacturer  String?
  model         String?
  serialNumber  String?
  status        String                     // ASSET_STATUS
  assignedToId  String?
  locationId    String?
  purchaseDate  DateTime?
  warrantyEnd   DateTime?
  vendor        String?
  cost          Decimal?
  currency      String?   @default("THB")
  customFields  Json?
  deviceId      String?                    // V2 link to discovered device
  createdAt     DateTime  @default(now())
  updatedAt     DateTime  @updatedAt
  deletedAt     DateTime?
  @@index([serialNumber])
  @@index([assignedToId])
}

model Setting {
  key        String   @id                  // e.g. "branding.primaryColor"
  value      Json                          // typed by Zod schema in settings registry
  isSecret   Boolean  @default(false)      // value encrypted (AES-256-GCM)
  updatedAt  DateTime @updatedAt
  updatedBy  String?
}

model Translation {
  id        String @id
  entity    String                         // "Category", "CatalogItem", "Status", ...
  entityId  String
  field     String                         // "name", "description", "label"
  locale    String                         // "th", "ja"
  value     String
  @@unique([entity, entityId, field, locale])
}

model Counter {                            // human-friendly numbers
  key   String @id                         // "ticket:INCIDENT:2026"
  value Int
}

model AuditLog {
  id        String   @id
  at        DateTime @default(now())
  actorId   String?
  actorIp   String?
  action    String                         // "user.login", "settings.update", ...
  entity    String?
  entityId  String?
  details   Json?
  @@index([at])
  @@index([entity, entityId])
}

model Job {
  id          String    @id
  type        String
  payload     Json
  status      String    @default("QUEUED") // QUEUED, RUNNING, DONE, FAILED, DEAD
  runAt       DateTime  @default(now())
  attempts    Int       @default(0)
  maxAttempts Int       @default(5)
  lockedBy    String?
  lockedUntil DateTime?
  lastError   String?
  createdAt   DateTime  @default(now())
  @@index([status, runAt])
}
```

Remaining models (Team, Department, Location, Role, Category, Service, CatalogItem, ApprovalChain/Step/Approval, BusinessCalendar, Holiday, SlaPolicy/Target, KbArticle family, AssetType, Notification family, AutomationRule, Survey, Attachment, Session, ApiToken …) follow the same rules and are written in build milestone M1.

## 5. Data retention & privacy
- `retention.closedTicketsYears` (default 5): job anonymises requester PII on old closed tickets (name → "Former user", email removed, comments kept).
- "Forget user" admin action: deactivate + anonymise + keep tickets for audit.
- Personal-data export per user (JSON) for PDPA access requests.
- Audit log kept separately (default 2 years, setting).

## 6. Seed data (first run)
- Roles + permissions, default statuses, priorities and matrix, ticket number formats.
- Sample categories for office IT: Hardware, Software, Account & Access, Network & Internet, Email & Collaboration, Printing, Phone, Other.
- Sample catalogue: New laptop, New user onboarding, Software install, Access request, Password reset, Equipment loan, Leaver offboarding.
- Business calendar Mon–Fri 08:30–17:30 Asia/Bangkok; Thai public holidays for the current year (admin must review each year).
- 10 starter KB articles (English): reset password, connect Wi-Fi, map printer, VPN, MFA setup …
- Optional demo data set (users, tickets, assets) — chosen in setup wizard.
