# modules/budget

IT budget & expense control (docs/12-it-budget.md, ADR-007). Built so far: cost categories and
vendors (M9c.1), budget plans (M9c.2), expenses (M9c.3). Commitments and recurring costs follow.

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
