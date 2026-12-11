# ADR-012 — Identity check: checkbox on the category, two seeded sub-categories

- Status: Accepted (2026-12-11, owner — answer to open question Q-006, option A)

## Context
FR-TKT-12 asks for an "Identity check required" checkbox per **category**, pre-ticked on the seeded
"Password reset" and "Access request". Those two are seeded **catalogue items**, and both use the
category "Account & Access", which also covers onboarding and offboarding.

## Decision
- The checkbox stays on the **category** (`Category.identityCheckRequired`).
- Seed two sub-categories under "Account & Access": "Password reset" and "Access request", both ticked.
  The seeded catalogue items "Password reset" and "Access request" point to them.
- "Account & Access" itself and its other sub-categories (onboarding, offboarding) are not ticked.
- The check follows the ticket's category, so it also applies to tickets that arrive by phone or
  email once an agent sets one of those categories.
- Existing installs get no new seed data: an admin creates or ticks the categories by hand.

Options not taken: B) checkbox on the catalogue item (phone and email tickets never checked);
C) tick the whole "Account & Access" (onboarding and offboarding would need the check too).

## Consequences
- + Covers the phone/email path, where social-engineering requests usually come in.
- − On a phone or email ticket the check only runs if the agent picks the right sub-category.
- − Two more seeded categories.
