# modules/budget

IT budget & expense control (docs/12-it-budget.md, ADR-007). Built so far (M9c.1): cost
categories and vendors. Budget plans, expenses, commitments and recurring costs follow.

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
