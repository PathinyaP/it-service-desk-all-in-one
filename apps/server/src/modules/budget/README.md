# modules/budget

IT budget & expense control (docs/12-it-budget.md, ADR-007). Built so far: cost categories and
vendors (M9c.1), budget plans (M9c.2), expenses (M9c.3), commitments (M9c.4), recurring costs (M9c.5), reports (M9c.6).

- API: `/api/v1/cost-categories` (read: `budget.read|manage`, `expense.read|manage`; change:
  `budget.manage`), `/api/v1/vendors` (read: the same plus `asset.write` for the asset form's
  picker; change: `expense.manage`).
- Category `code` is stored upper-case and unique, also among deleted categories (409
  `name_taken`). One level only: a parent must be a top category, and a category with children
  stays on top (400). Delete refused with 409 `in_use` while sub-categories exist.
- Vendor names are unique, case-insensitive (409 `name_taken`). Delete refused with 409 `in_use`
  while assets point at the vendor (`Asset.vendorId`); set it inactive instead.
- Settings (`budget.*`, written with `budget.manage`): `fiscalYearStartMonth` (default 4),
  `baseCurrency` (THB), `vatRates` (first = default), `whtRates`.
- Cost centre = `Department.costCentreCode` (module `org`).
- Every change writes an audit row `budget.<category|vendor>.<created|updated|deleted>`.

## Budget plans (`plans.ts`, `plans-repo.ts`, `plans-routes.ts`)

- API: `/api/v1/budget-plans`, `/api/v1/budget-lines/:id`, `/api/v1/budget-transfers/:id/*`.
  Read: `budget.read|manage|approve`; change: `budget.manage`; return, approve, lock and
  transfer decisions: `budget.approve`.
- DRAFT -> SUBMITTED -> APPROVED -> LOCKED. One DRAFT/SUBMITTED plan per fiscal year (409
  `budget_draft_exists`). Active plan of a year = its highest APPROVED or LOCKED version. Lock
  locks every approved version of the year. Wrong status: 409 `budget_status`.
- Lines (12 periods, amounts as decimal strings, maths in cents) change only in DRAFT. No
  periods given: even spread, rest in period 12.
- Transfers: one period, active APPROVED plan only; amount must fit the source line's current
  period amount minus its other pending transfers (409 `budget_transfer_exceeds`, checked again
  on approval). Planned amounts stay; `currentPeriods` adds approved transfers.
- New plan from `ACTIVE` copies current amounts; from `PREVIOUS_YEAR` copies last year's active
  lines (amounts only with `copyAmounts`), skipping deleted categories.
- Import (CSV/XLSX): lines are added, never matched; nothing is saved while any row has an issue.
- Audit: `budget.plan.*`, `budget.line.*`, `budget.lines.imported`, `budget.transfer.*`.

## Expenses (`expenses.ts`, `expenses-repo.ts`, `expenses-routes.ts`)

- API: `/api/v1/expenses` (+ `/:id/record`, `/:id/void`, `/import`), `/api/v1/expense-budget-lines`,
  `/api/v1/expense-settings`. Read: `expense.read|manage`; change: `expense.manage`.
- DRAFT / RECORDED / VOID. Only RECORDED counts as actual. Never deleted; void needs a reason
  (409 `expense_status` when already void, also on edit).
- Posting period (`fiscalYear`, `period`) defaults to the period of `expenseDate`.
- `budgetLineId`: a line of the posting year's active plan with the same category + cost centre.
- `currency` empty = base currency (rate 1); `amountBase` = net x `fxRate`, rounded half up.
- Duplicate = same vendor (record, else name) + invoice number (`invoiceKey`, lower case) among
  not-void expenses: 409 `expense_duplicate`; on import the row is skipped.
- Attachments: pending uploads in `attachmentIds`, owner entity `Expense`; any expense reader can
  download them.
- Audit: `budget.expense.created|updated|recorded|voided`, `budget.expenses.imported`.

## Budget check and commitments (`ledger.ts`, `commitments.ts`, `commitments-repo.ts`)

- `BudgetLedger`: per line current (planned + approved transfers), actual (RECORDED expenses),
  committed (OPEN commitments minus RECORDED expenses of their ticket, never below 0), available.
- Catalogue item `budgetCheck` OFF / WARN / ENFORCE needs `costCategoryId`; `defaultEstimatedCost`
  is the request's estimate. At request time the line is found from the category + the cost
  centre of the requester (or on-behalf-of user) in the current year's active plan (most available
  wins); `estimatedCost`, `budgetLineId`, `overBudget` are kept on the ticket.
- Approval steps may have a `condition`: `OVER_BUDGET`, or `COST_OVER` with `conditionAmount`.
  ENFORCE adds a budget step (order 1000) when over budget or without a line: the line owner, else
  `budget.fallbackApproverId`, else `approvals.fallbackApproverId`. Each decision stores
  `budgetSnapshot` (JSON) as evidence.
- When no approval is left, an OPEN `Commitment` of the estimate is created on the line (none
  without a line or with cost 0). RECORDED expenses on the ticket that cover it release it; a
  cancelled ticket cancels it. Agents: `GET /api/v1/commitments`, `POST .../:id/release|cancel`,
  `PUT /api/v1/tickets/:id/estimated-cost` (`expense.manage`).
- Audit: `budget.commitment.opened|released|cancelled`, `budget.estimate.updated`.
- Shortcuts: decided approvals are not re-run after an estimate change; a voided expense does not
  re-open a released commitment; changing an item's mode affects requests in flight.

## Recurring costs (`recurring.ts`, `recurring-repo.ts`, `recurring-routes.ts`)

- API: `/api/v1/recurring-costs` (read: `expense.read|manage`; change, soft delete: `expense.manage`).
- `amount` is one term's charge; foreign currency carries a manual `fxRate` (not in docs/12 §2; added
  so drafts and the forecast can use base currency). Charges fall on `startDate` + whole terms.
- Daily job `budget.renewals`: ENDED after `endDate`, or at `nextRenewalDate` when NOTICE_GIVEN;
  ACTIVE + `autoRenew` past its date moves by whole terms (anchored, no month-end drift); without
  `autoRenew` it stays overdue for the owner. Once `nextRenewalDate - noticeDays` is reached it emits
  `budget.renewal_due` once per renewal date (`noticeSentFor`), with a SERVICE_REQUEST ticket raised
  by the owner when `budget.renewalTickets` is on.
- `budget.recurringDrafts`: a DRAFT expense (no creator, budget line when exactly one fits) for the
  charge in the current month, once per cost and date, also when it was voided since.
- Expenses carry `recurringCostId` ("Record this period" in Agent -> Recurring costs).
- Audit: `budget.recurring.created|updated|deleted|renewed|ended|renewal_due`.
- Not built: `budgetLineId` on the cost (the line is found per year instead), attachments, system and
  asset pickers in the UI (API only), drafts for months the job missed.

## Reports (`reports.ts`, `reports-repo.ts`, `reports-routes.ts`)

- API: `/api/v1/budget-reports/<name>` (`budget-vs-actual`, `variance`, `forecast`, `renewals`,
  `top-vendors`, `cost-per-asset`, `cost-per-system`); JSON table (`columns`, `rows`, `totals`) or
  `format=csv`. Read: `budget.read|manage|approve`; renewals, top vendors and cost per asset also
  `expense.read|manage`. `GET /api/v1/expenses/export`: the register as CSV (list filters).
- Base currency; actual = RECORDED expenses by posting year; budget = active plan + approved
  transfers. Variance matches active and original (lowest approved version) lines by category,
  cost centre and text; "to date" = periods started (`elapsedPeriods`). Forecast = actual +
  committed + recurring charges from tomorrow to year end (NOTICE_GIVEN stops before renewal).
- Seed roles `budget_admin` (all five budget permissions), `finance_viewer` (both reads).
- Not built: budget-owner scope without `budget.read`, XLSX export, asset purchase cost in other
  currencies (taken as base), CSV cells starting with `-` get the `'` injection guard.
