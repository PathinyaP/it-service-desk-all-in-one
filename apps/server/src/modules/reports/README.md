# Module: reports

Dashboard queries and the agent/team performance table (FR-RPT-1, FR-RPT-2). Read only.

- `GET /api/v1/dashboard?days=7|30|90&teamId=` — open tickets by status, priority, team and age;
  created vs resolved per day (org time zone); SLA targets met % (clocks stopped in the period);
  CSAT average; top 5 categories of new tickets; "IT budget used %" (actual + committed of the
  active plan, current fiscal year) only for users with a budget permission.
- `GET /api/v1/reports/performance?groupBy=agent|team&days=&teamId=&format=json|csv|xlsx` —
  tickets resolved in the period, average first response and resolution (wall-clock minutes from
  creation). Files need `report.export`.

Scope: `report.read.all` = whole desk, `report.read.team` = tickets of your teams (another team: 404).

`repo.ts` reads the ticket, SLA clock, survey, team, category and user tables (docs/02 §4 gives
this module the dashboard queries). Counting happens in `service.ts`, so the code is the same on
SQLite, SQL Server and PostgreSQL.

Exports: `core/table-export.ts` `sendTable()` sends any header + rows as CSV (`toCsv`, BOM,
formula-safe) or XLSX (exceljs, numbers as numbers, nothing as a formula). Used by tickets, assets,
expenses, budget reports and this module.
