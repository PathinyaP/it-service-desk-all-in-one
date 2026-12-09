# 12 — IT Budget & Expense Control

Purpose: give the IT manager one place to **plan the IT budget, record what is spent, see what is
already committed by approved requests, and stop over-budget requests without an extra approval** —
linked to the tickets, assets and systems that caused the cost.

Scope decision: [ADR-007](adr/ADR-007-it-budget-v1.md) — V1, milestone **M9c**.

## 1. Concepts

| Term | Meaning |
|---|---|
| Fiscal year (FY) | Admin setting `budget.fiscalYearStartMonth` (1–12, **default 4 = April–March**). FY label = year in which it ends (FY2027 = Apr 2026–Mar 2027); label format is a setting. |
| Base currency | Admin setting `budget.baseCurrency` (default `THB`). All budgets and reports in base currency. |
| Cost category | Admin list, e.g. Hardware, Software licence, SaaS subscription, Maintenance/support, Telecom & internet, Services/consulting, Training, Other. Each has `spendType` = `CAPEX` or `OPEX` and an optional GL account code (text only). |
| Cost centre | A `Department` (existing table) + optional `costCentreCode` field. |
| Budget line | Amount planned for one FY × category × cost centre (+ optional description, e.g. "PC refresh 30 units"), phased by month. |
| Actual | Recorded expenses (status `RECORDED`) linked to a budget line. |
| Committed | Approved requests with an estimated cost and no expense recorded yet. |
| Available | Budget − Actual − Committed (per line, roll-up per category/cost centre/FY). |
| Recurring cost | Subscription, maintenance, lease, telecom line etc. with frequency and renewal date. |

## 2. Data model additions

All follow the portable rules (string value lists, UUIDv7, `Decimal(18,2)` money, NoAction, soft delete).
Money is stored as net, VAT and WHT separately; reports use **net in base currency** unless a setting says gross.

| Table | Key fields |
|---|---|
| `CostCategory` | name, code, spendType (`CAPEX`/`OPEX`), glCode?, parentId? (one level), sortOrder, active, translations |
| `Vendor` | name, taxId (13-digit TH or free text), branch, contact name/email/phone, address, notes, active. `Asset.vendor` text stays; `Asset.vendorId` (nullable) is added and CSV import can match by name/tax ID |
| `BudgetPlan` | fiscalYear, version (1 = original), name, status (`DRAFT`, `SUBMITTED`, `APPROVED`, `LOCKED`), approvedById/At, notes. One **active** version per FY; the original approved version is kept for variance |
| `BudgetLine` | planId, categoryId, departmentId, description?, annualAmount, ownerUserId (budget owner), systemId? (link to [11](11-it-audit.md) System), notes |
| `BudgetLinePeriod` | lineId, period (1–12 within FY), amount. Default = annual / 12; editable; must sum to annualAmount |
| `BudgetTransfer` | fromLineId, toLineId, amount, reason, requestedById, approvedById, approvedAt (moving money between lines inside one plan version) |
| `Expense` | expenseDate (invoice/tax-invoice date), postingPeriod (FY + period, derived, editable), vendorId?, vendorName (snapshot), invoiceNo, poNo?, description, categoryId, departmentId, budgetLineId?, amountNet, vatAmount, whtAmount, currency, fxRate (manual, to base), amountBase (= net × fxRate, stored), status (`DRAFT`, `RECORDED`, `VOID`), voidReason?, ticketId?, assetId?, recurringCostId?, sourceImportId?, createdById |
| `Commitment` | ticketId, budgetLineId, amountBase, status (`OPEN`, `RELEASED`, `CANCELLED`), createdAt, releasedAt, releasedByExpenseId? |
| `RecurringCost` | name, vendorId?, categoryId, departmentId, budgetLineId?, systemId?, assetId?, amount, currency, frequency (`MONTHLY`, `QUARTERLY`, `HALF_YEARLY`, `YEARLY`), startDate, endDate?, nextRenewalDate, noticeDays (default 60), autoRenew, ownerUserId, status (`ACTIVE`, `NOTICE_GIVEN`, `ENDED`), notes |
| `ExpenseImport` | fileName, mapping (JSON), importedAt, importedById, stats, dryRun result |

Attachments (invoice PDF, quotation) use the existing `Attachment` storage with an `expenseId` / `recurringCostId` owner.
Every create/change/void writes `AuditLog`. Expenses are never hard-deleted: `VOID` with reason. A `LOCKED` plan cannot change; a new version is created instead.

## 3. Workflows

### 3.1 Budget planning
```mermaid
flowchart LR
  D[DRAFT plan for FY<br/>lines by category × cost centre] --> S[SUBMITTED]
  S -->|approver: Budget admin role| A[APPROVED = active]
  A -->|mid-year change| V[New version from active<br/>DRAFT → APPROVED]
  A -->|year end| L[LOCKED]
```
- Copy plan from previous FY (amounts optional) to start quickly.
- Import lines from CSV/XLSX (mapping + dry run, same pattern as asset import).
- Transfers between lines need approval by the budget admin; history kept.

### 3.2 Budget check in request approvals
```mermaid
flowchart TD
  A[Catalogue item with cost<br/>e.g. 'New laptop'] --> B[Form: estimated cost<br/>(default from item, editable by agent)]
  B --> C[Budget line resolved:<br/>item's category + requester's department]
  C --> D{Available ≥ estimate?}
  D -- yes --> E[Normal approval chain]
  D -- no / no line --> F[Extra step: budget owner<br/>(or Budget admin) — shows over-budget amount]
  E --> G[On final approval: Commitment OPEN]
  F --> G
  G --> H[Expense recorded with ticket link<br/>→ Commitment RELEASED]
```
- Catalogue item gets: `costCategoryId`, `defaultEstimatedCost`, `budgetCheck` (`OFF`, `WARN`, `ENFORCE`).
  `WARN` shows remaining budget to approvers; `ENFORCE` adds the extra step when over budget or no line exists.
- Approval chain conditions gain `estimatedCost > X` and `overBudget = true` (used by M7 conditions).
- Each `Approval` stores a **snapshot** (line, budget, actual, committed, available at decision time) as audit evidence.
- Cancelled/rejected tickets cancel their commitment. A partial expense keeps the commitment open for the rest until the agent closes it.

### 3.3 Expenses
- Agent/finance user records an expense from: the expense register, a ticket ("Add cost"), an asset, or a recurring cost ("Record this period").
- Suggest the budget line from category + department; warn if the line would go over.
- VAT default 7 % (setting) and WHT rates 0/1/2/3/5 % (setting list) are entered amounts, not tax calculation for filing.
- CSV/XLSX import (e.g. an SAP FBL1N/FBL3N or accounting export) with column mapping, dry run, duplicate check on vendor + invoiceNo.

### 3.4 Recurring costs & renewals
- Scheduler (daily, existing job runner): at `nextRenewalDate − noticeDays` emit event `budget.renewal_due` (notification templates in M10) and optionally create a ticket for the owner (setting).
- After the renewal date: if `autoRenew`, move `nextRenewalDate` by one term; otherwise status needs owner action.
- Optional setting: create **DRAFT** expenses each period from active recurring costs (forecast that becomes actual when confirmed).
- Full contract management (terms, documents, licence counts/compliance) stays in **V3**; `RecurringCost` is the V1 base it will extend.

## 4. Reports & screens

| Report | Content |
|---|---|
| Budget vs actual | FY, by category / cost centre / line / month: budget, actual, committed, available, % used; CAPEX/OPEX split |
| Variance | Active vs original version, and actual vs phased budget YTD |
| Forecast | Actual YTD + committed + remaining recurring costs to FY end vs budget |
| Expense register | Filter by vendor, category, cost centre, period, ticket, asset; export CSV/XLSX |
| Renewals | Recurring costs renewing in next 30/60/90 days, with owner and amount |
| Top vendors | Spend by vendor, FY and last 12 months |
| Cost per asset / system | Purchase cost + linked expenses + recurring costs |

Screens: Admin → Budget (categories, settings), Budget planning (grid with monthly phasing), Expense register, Recurring costs, Reports. Dashboard widget "IT budget used %" (M11). Read-only DB views for Power BI (FR-RPT-4).

## 5. Permissions & roles

| Permission | Allows |
|---|---|
| `budget.read` | View plans, lines and budget reports |
| `budget.manage` | Edit DRAFT plans, lines, transfers request, categories |
| `budget.approve` | Approve plans and transfers, lock FY |
| `expense.read` | View expenses and recurring costs |
| `expense.manage` | Create/edit/void expenses, imports, recurring costs |

Seed roles: **Budget admin** (all five), **Finance viewer** (`budget.read`, `expense.read`). IT manager role gets all; agents get none by default (setting can let agents add cost to tickets: `expense.manage` scoped to own tickets).
Scope helper: a budget owner sees lines they own when not holding `budget.read`.

## 6. Out of scope (V1)
GL/SAP posting or live integration, accruals and depreciation, tax filing (VAT/WHT reports for the Revenue Department), automatic FX rates (new external service), multi-currency budgets, contract/licence compliance (V3), chargeback invoices to departments (later).
Purchase requisitions/orders, goods receipt, vendor invoice matching, payment records and accounting export: **v1.1**, see [13-purchasing](13-purchasing.md) (ADR-008).
