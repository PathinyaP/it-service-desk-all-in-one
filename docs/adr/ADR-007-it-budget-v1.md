# ADR-007 — IT budget & expense control in V1 (milestone M9c)

- Status: Accepted (2026-12-07, owner — design Project)

## Context
IT managers need to show budget vs actual and control spending from requests. The V1 design had
only cost fields on assets; contracts and licences were planned for V3.

## Decision
- Add the module described in [12-it-budget](../12-it-budget.md) to **V1** as milestone **M9c**
  (after M9b, estimate 4–5 days): budget plan, expense register, budget check in approvals,
  recurring costs with renewal alerts.
- Fiscal year start is an admin setting, **default April** (April–March). Base currency setting, default THB.
- FX rates are entered by hand; no external rate service.
- Full contracts and licence compliance stay in V3 and extend `RecurringCost`.

## Consequences
- + Approvals can show remaining budget and stop over-budget requests; audit evidence kept.
- − v1.0.0 moves out by about 4–5 days of build; M10 gets renewal notification templates, M11 a budget widget.
