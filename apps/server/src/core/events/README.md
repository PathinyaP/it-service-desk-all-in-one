# core/events

In-process event bus (docs/02-architecture.md §6). Modules publish what happened; other modules react
without importing each other.

- Event names and payloads are typed: a module declares its events by augmenting `DomainEvents`
  (see `core/settings/events.ts`, `modules/identity/events.ts`).
- `bus.on(event, handler)` returns an unsubscribe function. `await bus.emit(event, payload)` runs the
  handlers one after another and waits for them; a failing handler is logged and does not stop the
  others or the caller.
- Handlers must be quick (an audit row, an enqueue). Slow or retryable work goes to the job queue
  (`core/jobs`) from inside the handler.