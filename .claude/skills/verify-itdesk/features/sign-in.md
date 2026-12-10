# Sign in with MFA

A user signs in with email and password; an admin must then enter a TOTP code and lands in the agent workspace.

## Sub-features

- `signin-password` accepts email and password on `/login`.
- `signin-mfa` asks for a TOTP code on `/login/mfa` and accepts a valid one.
- `signin-redirect` returns a signed-out visit to the page it asked for.
- `signin-out` signs the user out from the header.

## How to get to it (user POV)

- Open any page while signed out; the app sends you to `/login?redirect=<page>`.
- Open `/login` directly.

## Driving it with the browser pane

Preconditions:

- Baseline state; the pane is signed out (choose `Sign out` first if not).

- **Password.** `navigate` to `<url>/login`. `form_input` textbox `Email` with `admin@verify.test` and textbox `Password` with the password from `V creds`; click button `Sign in`. The URL becomes `/login/mfa`.
- **MFA.** Run `V totp`, `form_input` textbox `Code` with it, click button `Verify`. The URL becomes `/agent/tickets?view=mine` and the header shows links `Portal`, `Agent workspace`, `Administration` and button `Sign out`.
- **Redirect.** Sign out, `navigate` to `<url>/portal/new`. The URL becomes `/login?redirect=%2Fportal%2Fnew`; after password and MFA the page shows heading `Report a problem`.
- **Proof.** Save `get_page_text` after landing, plus `V api GET /api/v1/auth/session` (status `ok`, user `admin@verify.test`).

## Gotchas

- A TOTP code from a step already used (by the helper or an earlier sign-in) is rejected as not valid. Always take a new `V totp`; do not retry the same code.
- Button `Cancel and sign out` on the MFA page drops the half-finished sign-in.
- The checkbox `Keep me signed in` changes session length only; leave it off.
