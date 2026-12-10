# Runtime: Node 26

Minimum is Node 26 LTS since 2026-12-10 ([ADR-001](../adr/ADR-001-stack.md)). Node 24 has no `Temporal`,
which `modules/sla/time.ts` and `modules/automation/conditions.ts` use for time zones and business hours.

The version is set in `package.json` (`engines`), `Dockerfile` (`NODE_IMAGE`) and
`.github/workflows/ci.yml`. Change all three together.
