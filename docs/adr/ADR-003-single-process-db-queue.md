# ADR-003 — Single process with DB-backed job queue

- Status: Accepted (2026-12-06)

## Context
Easy install is a top requirement. Redis or a broker adds a second service to install and secure.

## Decision
API, static web, scheduler and job runner run in one Node process. Jobs live in the `Job` table; workers claim jobs with an atomic conditional update that works on SQLite, SQL Server and PostgreSQL. A `JobQueue` interface allows a BullMQ/Redis implementation later (V4).

## Consequences
- + `docker compose up` with one container (SQLite) is enough.
- + Jobs survive restarts.
- − SQLite write concurrency limits throughput (fine for target size; WAL mode on).
- − Multi-instance needs a different SSE fan-out and queue (V4).
