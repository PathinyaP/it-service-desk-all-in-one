# IT Desk verification map

This directory is the maintained source for verifying IT Desk's user-facing behavior. Read the index before driving the app, then use the matching feature file as the recipe.

## Baseline preconditions

- A run started with `V launch` and `V bootstrap` (see `../SKILL.md`); `V doctor` exits 0.
- The instance is at the `url` that `launch` printed (default `http://127.0.0.1:8090`).
- The only user is `Verify Admin` (`admin@verify.test`), role admin, MFA enrolled.
- Seed data from `pnpm db:seed`: ticket statuses, categories (`Hardware`, `Software`, `Printing`, ...), priorities, SLA defaults, the shipped `English` language. No tickets, no teams.
- Never drive an instance this run did not start.

## Driving conventions

- Browser actions go through `mcp__Claude_Browser__*`: `navigate`, `read_page` (filter `interactive`), `find`, `form_input`, `computer` with `ref`.
- Find elements by role and accessible name as written in the feature files. Refs change on every navigation: read the page again before clicking.
- Rich text fields (`Details`, `Message`) are editors: click them by ref, then `computer` `type`. `form_input` does not fill them.
- API calls (`V api ...`) are for readbacks and setup data only.

## Proof and skip reporting

- Save the page text after the action and the API readback in `.verify/<run-id>/evidence/<feature-id>/`.
- Record the feature ID and the entry point used in `notes.md`.
- Report an unreachable path with the attempted action and the unmet precondition. Do not report a skipped entry point as verified through a different one.

## Feature entry contract

Each feature file starts with an H1 title and one paragraph describing the user-visible behavior. It then uses exactly four H2 sections in this order: `Sub-features`, `How to get to it (user POV)`, `Driving it with the browser pane`, `Gotchas`.

## Features

- [Sign in with MFA](./sign-in.md) covers password sign-in, the TOTP step and the redirect.
- [Report a problem](./report-problem.md) covers the portal form that creates an incident.
- [Work a ticket](./agent-ticket.md) covers the agent queue, assign to me and a public reply.
- [Languages](./admin-languages.md) covers the Admin > Languages list and JSON export.
