# Security policy

## Supported versions
Until `v1.0.0` is released, only the latest commit on `main` receives fixes.
After that, the latest minor release of the current major version is supported.

## Reporting a vulnerability
Please **do not open a public issue** for security problems.

Use GitHub's private reporting: **Security → Report a vulnerability** on
<https://github.com/PathinyaP/it-service-desk-all-in-one/security/advisories/new>.

Include: affected version/commit, steps to reproduce, impact, and any suggested fix.
We aim to acknowledge within 5 working days and to agree a disclosure date with you.

## Scope
In scope: this repository's server, web app, Docker image and install scripts.
Out of scope: third-party services you connect (mail servers, Microsoft 365, Teams) and
deployments that ignore the hardening guide.

## Baseline
IT Desk targets OWASP ASVS 5.0 Level 1 plus selected Level 2 controls — see
[`docs/06-security.md`](docs/06-security.md).
