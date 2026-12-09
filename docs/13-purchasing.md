# 13 — Purchasing & Accounts Payable (V1.1)

Purpose: run the full IT buying cycle inside IT Desk — **request → purchase order → delivery
(goods receipt) → vendor invoice → payment record** — and keep the budget (doc 12) up to date at
each step. Every record carries the data an accounting system needs, so it can be **exported to
or connected with any accounting system** (SAP, Oracle, Xero, QuickBooks, Express, local Thai
packages) without IT Desk posting to the ledger itself.

Scope decision: [ADR-008](adr/ADR-008-purchasing-v1-1.md) — release **v1.1.0**, milestones **P1–P6**.
Builds on [12-it-budget](12-it-budget.md) (budget lines, commitments, expenses, vendors).

## 1. Flow overview

```mermaid
flowchart LR
  T[Approved service request<br/>ticket = PR] --> PO
  PR[Purchase Requisition<br/>standalone, own approval] --> PO
  PO[Purchase Order<br/>approval + budget check] -->|send PDF/email| V((Vendor))
  V -->|delivery order| GR[Goods Receipt<br/>record DO, serials → assets]
  V -->|tax invoice| INV[Vendor Invoice<br/>2/3-way match]
  GR --> INV
  INV -->|approved| EXP[Expense RECORDED<br/>budget actual]
  INV --> PAY[Payment record<br/>WHT, bank ref]
  INV & PAY --> ACC[[Accounting export / API<br/>external ref written back]]
```

Budget effect at each step:

| Step | Commitment | Actual |
|---|---|---|
| Ticket / PR approved | OPEN at estimate | — |
| PO approved | estimate commitment `SUPERSEDED`; new commitment per PO line at PO amount | — |
| Goods receipt | no change (GRNI shown in reports) | — |
| Invoice approved | released by invoiced amount | Expense `RECORDED` |
| PO closed / cancelled | remainder `RELEASED` / `CANCELLED` | — |
| Payment | — | no budget change (cash only) |

## 2. Data model

Portable rules as doc 03: string value lists, UUIDv7, NoAction, soft delete, `AuditLog` on every change.
Number types: money `Decimal(18,2)`, quantity `Decimal(18,3)`, unit price `Decimal(18,4)`, rates/FX `Decimal(18,6)`.
Documents are never hard-deleted: `CANCELLED` / `VOID` with reason. A document that is `EXPORTED` cannot be edited; it must be voided and reissued.

### 2.1 Master data and settings (extends doc 12)

| Table / field | Key fields |
|---|---|
| `Vendor` (+ fields) | vendorCode (**external ID in the accounting system**), vatRegistered, branchNo (`00000` = head office), apAccountCode, defaultPaymentTermDays, defaultCurrency, defaultWhtTaxCodeId, bankName, bankBranch, bankAccountName, bankAccountNo (**encrypted**, masked), swiftCode, paymentMethodDefault |
| `TaxCode` | code, type (`VAT`, `WHT`), rate, description, glCode, externalCode (e.g. SAP tax code `V7`), whtFormType? (`PND3`, `PND53`, `PND54`, `OTHER`), whtIncomeType? (text, e.g. "40(8) service"), active |
| `CompanyBankAccount` | name, bankName, accountNoLast4, currency, glCode, externalCode, active (company's own paying accounts) |
| `DocumentSequence` | docType (`PR`, `PO`, `GR`, `INV`, `PAY`, `EXP`), prefix, format (default `{prefix}-{FY}-{seq:5}`), next, resetPerFY |
| `PaymentTerm` | name, days, basis (`INVOICE_DATE`, `RECEIPT_DATE`, `END_OF_MONTH`) |
| `BudgetLine` (+ field) | externalCode? (internal order / WBS / project code for export) |
| Settings `purchasing.*` | GL defaults: `apControlGl`, `inputVatGl`, `inputVatUndueGl` (VAT on unpaid service invoices, TH rule), `whtPayableGl`, `grIrGl`, `fxGainLossGl`, `bankChargesGl`; match tolerances (price %, price abs, qty); SoD mode (`OFF`, `WARN`, `ENFORCE`); company legal name, tax ID, branch, address (for PO print) |

### 2.2 Transaction tables

| Table | Key fields |
|---|---|
| `PurchaseRequisition` | prNo, requesterId, departmentId, neededBy, justification, status (`DRAFT`, `SUBMITTED`, `APPROVED`, `REJECTED`, `PARTIALLY_ORDERED`, `ORDERED`, `CANCELLED`), ticketId? (if raised from a ticket), totalEstimateBase |
| `PurchaseRequisitionLine` | prId, description, catalogItemId?, categoryId, budgetLineId, qty, uom, estUnitPrice, currency, suggestedVendorId?, orderedQty |
| `PurchaseOrder` | poNo, revision, source (`TICKET`, `PR`, `DIRECT`), ticketId?, vendorId + vendor snapshot (name, taxId, branchNo, address), orderDate, requiredDate, deliveryLocationId, currency, fxRate, vatMode (`EXCLUSIVE`, `INCLUSIVE`, `NONE`), paymentTermId, amounts (net, vat, gross, base), status (`DRAFT`, `PENDING_APPROVAL`, `APPROVED`, `SENT`, `PARTIALLY_RECEIVED`, `RECEIVED`, `CLOSED`, `CANCELLED`), sentAt, closeReason, notes, termsText |
| `PurchaseOrderLine` | poId, lineNo, prLineId?, description, lineType (`GOODS`, `SERVICE`), catalogItemId?, assetTypeId? (create assets on receipt), categoryId, departmentId, budgetLineId, qty, uom, unitPrice, discountAmount, vatTaxCodeId?, whtTaxCodeId?, netAmount, receivedQty, invoicedQty, closed |
| `GoodsReceipt` | grNo, poId, vendorDoNo, vendorDoDate, receivedDate, receivedById, locationId, status (`POSTED`, `REVERSED`), reverseReason, notes |
| `GoodsReceiptLine` | grId, poLineId, qtyReceived, qtyRejected, rejectReason, serialNumbers (JSON list), createdAssetIds (JSON list) |
| `VendorInvoice` | internalNo, docType (`INVOICE`, `CREDIT_NOTE`, `DEBIT_NOTE`), originalInvoiceId? (for CN/DN), vendorId + snapshot, vendorInvoiceNo, invoiceDate, taxInvoiceNo, taxInvoiceDate, receivedDate, poId?, currency, fxRate, paymentTermId, dueDate (derived, editable), amounts (net, vat, wht, gross, payable = gross − wht, base), matchStatus (`NOT_REQUIRED`, `MATCHED`, `EXCEPTION`, `OVERRIDDEN`), holdReason?, status (`DRAFT`, `ON_HOLD`, `PENDING_APPROVAL`, `APPROVED`, `PARTIALLY_PAID`, `PAID`, `VOID`), postingPeriod |
| `VendorInvoiceLine` | invoiceId, poLineId?, grLineId?, description, qty, unitPrice, netAmount, vatTaxCodeId?, vatAmount, whtTaxCodeId?, whtBaseAmount, whtAmount, categoryId, departmentId, budgetLineId, assetId?, glCodeOverride? |
| `Payment` | paymentNo, paymentDate, vendorId, method (`TRANSFER`, `CHEQUE`, `CARD`, `CASH`, `DIRECT_DEBIT`, `OTHER`), companyBankAccountId, currency, fxRate, amountPaid, bankCharges, whtTotal, reference (transfer ref / cheque no), chequeDate?, status (`DRAFT`, `RECORDED`, `VOID`), source (`MANUAL`, `IMPORT`), notes |
| `PaymentAllocation` | paymentId, invoiceId, grossApplied, whtApplied, cashApplied, fxDiffBase |
| `WhtCertificate` | paymentId, certNo, issueDate, formType, incomeType, baseAmount, rate, whtAmount, payeeTaxId, payeeName, payeeAddress (data for the 50 Tawi certificate and PND filing; no printing/filing in v1.1) |
| `AccountingExportProfile` | name, target (free text, e.g. "SAP FB60 upload"), docTypes, format (`CSV`, `XLSX`, `JSON`), columnMapping (JSON), journalMode (`DOCUMENT`, `JOURNAL_LINES`), dateFormat, decimalSeparator, delimiter, encoding (default UTF-8 with BOM), active |
| `AccountingExportBatch` | profileId, docType, periodFrom/To, filter, rowCount, fileAttachmentId, status (`CREATED`, `CONFIRMED`, `CANCELLED`), createdById |
| Accounting fields on every exportable document (PO, GR, invoice, payment, expense) | exportStatus (`NOT_EXPORTED`, `EXPORTED`, `POSTED`, `ERROR`), exportBatchId?, externalDocNo? (e.g. SAP document number), externalPostedAt?, externalMessage? |

Changes to doc 12 tables:
- `Commitment`: replace required `ticketId` with `sourceType` (`TICKET`, `PR`, `PO`) + `sourceId` + `sourceLineId?`; add status `SUPERSEDED`. M9c builds `ticketId` only; v1.1 migration copies it to `sourceType = TICKET`.
- `Expense`: add `vendorInvoiceId?`, `vendorInvoiceLineId?`, `paymentStatus` (`UNPAID`, `PARTIAL`, `PAID`, mirrored). Direct (non-PO) expenses from M9c stay valid.
- `Asset`: add `poLineId?`, `grLineId?`; cost and purchase date filled from PO/GR.
- `Attachment` owners: `prId`, `poId`, `grId`, `invoiceId`, `paymentId` (quotation, signed PO, DO scan, tax invoice, transfer slip).

## 3. Workflows

### 3.1 Purchase requisition (two sources)
- **From a ticket** (catalogue request with cost): after final approval (doc 12 §3.2) the agent clicks **Create PO**. The ticket is the requisition; no PR record. Ticket shows linked PO/GR/invoice status; requester sees "Ordered / Delivered" in the portal.
- **Standalone PR** (portal "Request purchase" or agent workspace): lines with estimate → budget check (`OFF`/`WARN`/`ENFORCE`, same rules as doc 12 §3.2) → approval chain (entity type `PR`, conditions `amount > X`, `overBudget`, `category`). Approved PR → commitment OPEN → **Create PO** (one PR can feed several POs, one PO can combine lines of several PRs from the same vendor).

### 3.2 Purchase order
- Create from ticket, PR lines, or direct (permission `purchase.manage`, direct PO needs a budget line).
- Vendor defaults fill terms, currency, tax codes. Price may differ from estimate; budget check runs again on PO amount.
- Approval chain (entity type `PO`); approval snapshot stores budget figures (as doc 12).
- **PO PDF** from a template (company branding, terms text), and **Send to vendor** by email (M10 channel) — user clicks send; sent copy attached.
- Change after approval: new `revision`; re-approval if gross rises above tolerance or vendor/currency changes. Old revision kept.
- Close: manually (reason) or automatically when all lines received and invoiced; remaining commitment released.

### 3.3 Goods receipt (record DO)
- Select PO → enter vendor DO no/date, qty received per line, rejected qty + reason, serial numbers; attach DO scan.
- `GOODS` lines with `assetTypeId`: create assets `IN_STOCK` (tag auto, serial, cost = unit price in base, vendor, purchase date, PO/GR link). Ticket fulfilment can then assign them.
- `SERVICE` lines: "confirm service received" (same record) — optional by setting `purchasing.serviceReceiptRequired`.
- Reverse a GR (reason) only if not yet invoiced; created assets go to `RETIRED` with note, or are blocked if already assigned.
- Event `purchasing.gr_posted` → notify requester ("your item has arrived").

### 3.4 Vendor invoice & matching
- Register from a PO (lines pre-filled with received-not-invoiced qty) or without PO (non-PO spend; needs category + budget line).
- Thai tax invoice fields: tax invoice no/date, vendor tax ID + branch; VAT and WHT per line by tax code; amounts are entered/checked, not filed.
- Duplicate check: vendor + vendorInvoiceNo, and vendor tax ID + taxInvoiceNo.
- **Matching** (per line): `GOODS` = 3-way (invoice qty ≤ received − invoiced; price within tolerance); `SERVICE` = 2-way (or 3-way if service receipt required). Exception → `ON_HOLD` with reason; resolve by GR, credit note, or **override** (`invoice.approve`, reason, audited).
- Approval (entity type `INVOICE`, optional by amount). On approval: create `Expense` rows `RECORDED` per budget line, release commitments, update `invoicedQty`.
- Credit/debit notes reference the original invoice and reverse/add expense and quantities.
- FX: invoice base amount uses invoice `fxRate`; payment difference goes to `fxDiffBase` (exported to `fxGainLossGl`).

### 3.5 Payment record
IT Desk **records** payments; money moves in the bank/accounting system.
- Select vendor → open approved invoices → choose amounts (partial allowed) → WHT per invoice line from tax codes → cash paid = gross − WHT − (bank charges if vendor-borne).
- Fields: payment date, method, company bank account, reference/cheque no, transfer slip attachment.
- WHT certificate data created per payment (number from sequence or typed).
- Invoice status → `PARTIALLY_PAID` / `PAID`; linked expenses mirror `paymentStatus`.
- **Import payments** from the accounting system (CSV/XLSX, mapping + dry run): match by vendorCode + invoice no or our internalNo; creates `RECORDED` payments with `source = IMPORT`. Use this when payment is done in SAP/bank first.
- Void payment (reason) reopens invoice balances.

### 3.6 Accounting export & connection
Three ways, all usable together:
1. **File export** — choose profile + period/filter → preview → file (CSV/XLSX/JSON). Built-in profiles: *Generic AP invoice (document)*, *Generic payment (document)*, *Generic journal lines (double entry)*, *GRNI accrual list*. Admin copies and edits a profile (column names, order, constants, date/number format) to match any target upload template. Confirming a batch sets `exportStatus = EXPORTED` (locks records).
2. **Write-back import** — CSV/XLSX with our document no → `externalDocNo`, posted date, status/message → `POSTED` or `ERROR`.
3. **API + webhooks** — REST endpoints `GET /api/v1/purchasing/{pos,receipts,invoices,payments}?exportStatus=&updatedSince=` and `PATCH .../{id}/accounting` (externalDocNo, status) with API-token scopes; events `purchasing.po_approved`, `.gr_posted`, `.invoice_approved`, `.payment_recorded`, `.document_voided` via the V1 signed outbound webhooks (off by default). Lets an integration (Power Automate, n8n, script, SAP middleware) pull or push.

Journal-lines mode builds balanced lines from master data (example, THB, VAT 7 %, WHT 3 % service):

| Document | Debit | Credit |
|---|---|---|
| Invoice (goods) | category GL (or asset/GR-IR GL) — net; `inputVatGl` — VAT | `apControlGl` + vendorCode — gross |
| Invoice (service, VAT not yet claimable) | category GL — net; `inputVatUndueGl` — VAT | `apControlGl` — gross |
| Payment | `apControlGl` — gross applied | bank GL — cash; `whtPayableGl` — WHT; `fxGainLossGl` ± diff |
| Payment (service VAT) | `inputVatGl` | `inputVatUndueGl` (VAT becomes claimable on payment) |

Each line carries: company tax ID, document type/no, document/posting date, period, vendorCode, vendor tax ID/branch, GL, cost centre code, budget line externalCode, tax code externalCode, currency, amount, fxRate, base amount, text, IT Desk ID (for write-back). The journal is a **proposal** for the accountant; IT Desk does not post or close periods.

### 3.7 Controls
- Segregation of duties setting (`OFF`/`WARN`/`ENFORCE`, default `WARN` for small teams): PO creator ≠ PO approver; invoice approver ≠ payment recorder; GR receiver ≠ PO creator (warn only). Overrides logged; listed in the IT audit report (doc 11).
- Period lock: setting `purchasing.lockedUntil` blocks new/changed documents dated in closed periods.
- Every status change, override, export and void → `AuditLog`.

## 4. Reports & screens

| Report | Content |
|---|---|
| Open POs | by vendor/requester/age; ordered vs received vs invoiced |
| GRNI (received not invoiced) | accrual list at period end, exportable |
| Invoices on hold | match exceptions with reason and age |
| AP aging | open payable by due bucket (not due, 1–30, 31–60, 61–90, > 90) |
| Payment register | by period, vendor, bank account, method |
| WHT summary | by month × form type × income type (data to prepare PND3/53; no filing) |
| Input VAT listing | by tax invoice date (data to prepare PP30; no filing) |
| Spend analysis | by vendor/category; PO vs non-PO spend %; PO cycle time (request → PO → GR → invoice → payment) |
| Export log | batches, rows, write-back status, errors |

Screens: Purchasing menu (Requisitions, Purchase orders, Receipts, Invoices, Payments, Exports), Admin → Purchasing (tax codes, bank accounts, sequences, payment terms, GL defaults, tolerances, export profiles), vendor form tabs (Purchasing, Bank, Accounting). Ticket side panel "Purchasing" shows linked PO/GR/invoice/payment.

## 5. Permissions & roles

| Permission | Allows |
|---|---|
| `purchase.request` | Create/submit own PR (portal) |
| `purchase.read` | View PR, PO, GR |
| `purchase.manage` | Create/edit PO, convert ticket/PR, send PO, record GR, close PO |
| `purchase.approve` | Approve PO (beyond approval-chain assignment), override match |
| `invoice.manage` / `invoice.approve` | Register / approve vendor invoices, credit notes |
| `payment.read` / `payment.manage` | View / record, import, void payments |
| `accounting.export` | Run exports, write-back import, manage export profiles |
| `vendor.bank.view` | See unmasked vendor bank account numbers |

Seed roles: **Purchasing officer** (purchase.*, invoice.manage), **AP / Finance** (invoice.*, payment.*, accounting.export, vendor.bank.view, purchase.read), **Finance viewer** (+ purchase.read, payment.read). All users get `purchase.request` by setting.

## 6. Security notes (add to doc 06 when built)
- New sensitive data: vendor bank account numbers → AES-256-GCM like channel secrets, masked (last 4) unless `vendor.bank.view`; reveal is audited.
- Exports contain financial data → `accounting.export` only, audited as "data export"; files kept as attachments with the batch.
- Webhook payloads exclude bank account numbers.

## 7. Out of scope (v1.1)
Posting to a ledger or live accounting API inside IT Desk; bank payment files for specific banks and payment execution (an admin can build a CSV profile); WHT certificate (50 Tawi) printing and e-filing; VAT/WHT tax filing; RFQ and quote comparison (quotations are attachments); vendor portal; stock/inventory beyond asset `IN_STOCK`; landed cost; multi-company; ETDA e-Tax invoice XML import (candidate for V2).

## 8. Build plan (v1.1, after v1.0.0) — estimate 13–15 days

### P1 — Masters & settings (2 days)
- [ ] Vendor fields (incl. encrypted bank account), `TaxCode`, `CompanyBankAccount`, `PaymentTerm`, `DocumentSequence`, `BudgetLine.externalCode`, `purchasing.*` settings, admin screens. Migration of `Commitment` to `sourceType/sourceId`.
### P2 — Requisitions & purchase orders (3 days)
- [ ] PR (portal + agent) with budget check and approval; ticket → PO; PR → PO (split/combine); PO approval, revision, commitments re-based; PO PDF template; send by email; close/cancel.
### P3 — Goods receipt (2 days)
- [ ] GR with DO data, partial/rejected qty, serials → assets, service confirmation, reversal; ticket/portal status; event + notification.
### P4 — Vendor invoices (3 days)
- [ ] Invoice/CN/DN, Thai tax-invoice fields, VAT/WHT by tax code, duplicate check, 2/3-way match with tolerances, hold/override, approval → expenses + commitment release. Table-driven tests for matching and amounts.
### P5 — Payments (2 days)
- [ ] Payment record with allocations, partial payment, WHT certificate data, FX difference, void; payment import with dry run; AP aging.
### P6 — Accounting export & reports (2–3 days)
- [ ] Export profiles (built-in + editable), journal-lines builder with balance check, batch confirm/lock, write-back import, API endpoints + webhook events, reports in §4, permissions + seed roles, SoD + period lock. Tests: every journal balances; exported records are read-only.
