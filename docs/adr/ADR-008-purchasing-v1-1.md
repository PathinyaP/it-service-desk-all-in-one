# ADR-008 — Purchasing & accounts payable in v1.1

- Status: Accepted (2026-12-08, owner — design Project)

## Context
V1 (M9c) records budget, commitments and expenses, but PO, delivery, invoice matching and
payments were out of scope. The owner wants the full cycle: PR/PO → DO (goods receipt) →
invoice → payment, with budget and expense updated, and data that any accounting system can use.

## Decision
- Add [13-purchasing](../13-purchasing.md) as release **v1.1.0** (milestones P1–P6, ~13–15 days),
  **after** v1.0.0. V1 scope is not changed.
- POs start from **both** an approved ticket (ticket acts as the requisition) and a standalone
  Purchase Requisition with its own approval.
- Payments are **recorded, not executed**. Records carry full accounting data (vendor code, GL,
  cost centre, tax codes, WHT, FX, bank account, external doc no) and leave IT Desk by file
  export profiles, write-back import and REST API/webhooks. No ledger posting in IT Desk.
- Vendor invoice approval creates doc 12 `Expense` rows, so budget reports need no change.

## Consequences
- + One trace from request to payment; GRNI, AP aging, WHT/VAT data and audit trail.
- + Works with any accounting system through editable export profiles.
- − New sensitive data (vendor bank accounts) → field encryption and a reveal permission.
- − `Commitment` changes from `ticketId` to `sourceType/sourceId` (migration in P1).
