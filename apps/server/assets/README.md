# apps/server/assets

Data files the server reads at start-up.

## common-passwords.txt
Breached passwords the password policy refuses (`too_common`), see `docs/adr/ADR-005-breached-password-list.md`.

- Source: [SecLists](https://github.com/danielmiessler/SecLists) (MIT licence, © Daniel Miessler and
  contributors), file `Passwords/Common-Credentials/100k-most-used-passwords-NCSC.txt`.
- Upstream: the UK National Cyber Security Centre's list of the 100,000 most used passwords (2019),
  built from Troy Hunt's Have I Been Pwned "Pwned Passwords" data.
- Changed for this project: only entries of 8 or more characters, lower-cased, duplicates removed.
- Rebuild: `node apps/server/scripts/password-list.ts <path to the SecLists file>`.
