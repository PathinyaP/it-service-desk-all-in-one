# core/jobs

Background jobs in the database (ADR-003) and recurring schedules.

- **Job types** are typed: augment `JobTypes` in `runner.ts` with `'area.name': PayloadType`, then
  `runner.register(type, handler)` at boot and `runner.enqueue(type, payload, { runAt?, maxAttempts? })`
  from anywhere.
- **Runner** (`JobRunner`): polls every 2 s, claims one due job at a time and runs it in this process.
  The claim is a conditional `updateMany`, portable to SQLite, SQL Server and PostgreSQL, so two
  server processes never run the same job. A claim holds a 5-minute lease; a job whose worker died is
  claimed again after the lease.
- **Failures**: retried with back-off (30 s, 1 min, 2 min … capped at 1 h) up to `maxAttempts`
  (default 5), then `DEAD` with `lastError` kept. Throw `PermanentJobError` (bad payload, missing
  record) to go `DEAD` at once. An unknown job type is permanent too.
- **Scheduler**: `scheduler.every(type, everyMs, payload)`; at start and on each interval it enqueues
  the job unless one of that type is still queued or running.
- **Built-in schedules**: `jobs.cleanup` (daily: delete `DONE` jobs older than 7 days; `DEAD` stay for
  an admin), `identity.cleanup` (hourly: ended sessions and used/expired tokens older than 30 days),
  `files.cleanup` (every 6 h: uploads never attached within a day).
- `main.ts` starts the runner and scheduler after `listen`; `app.close()` stops them before the DB
  disconnects. Tests drive `runOnce()` / `tickAll()` with an injected clock.