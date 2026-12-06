/**
 * In-process domain event bus (docs/02-architecture.md §4, §7). Modules publish facts
 * (`ticket.created`, `settings.changed` …) and other modules react, so no module calls another
 * module's repository. One process (ADR-003): no broker; multi-instance fan-out is V4.
 *
 * Modules add their events by augmenting `DomainEvents`:
 *   declare module '../../core/events/bus.ts' { interface DomainEvents { 'x.done': { id: string } } }
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type -- filled by module augmentation
export interface DomainEvents {}

export type EventName = Extract<keyof DomainEvents, string>;
export type EventHandler<E extends EventName> = (payload: DomainEvents[E]) => void | Promise<void>;

interface Logger {
  error(obj: object, msg: string): void;
}

export class EventBus {
  private readonly handlers = new Map<string, Set<(payload: unknown) => void | Promise<void>>>();
  private readonly log: Logger;

  constructor(log: Logger) {
    this.log = log;
  }

  /** Subscribe; returns an unsubscribe function. */
  on<E extends EventName>(event: E, handler: EventHandler<E>): () => void {
    let set = this.handlers.get(event);
    if (!set) {
      set = new Set();
      this.handlers.set(event, set);
    }
    const wrapped = handler as (payload: unknown) => void | Promise<void>;
    set.add(wrapped);
    return () => set.delete(wrapped);
  }

  /**
   * Run every handler in subscription order and wait for them. A failing handler is logged and
   * does not stop the others or the publisher: the fact already happened.
   */
  async emit<E extends EventName>(event: E, payload: DomainEvents[E]): Promise<void> {
    for (const handler of this.handlers.get(event) ?? []) {
      try {
        await handler(payload);
      } catch (error) {
        this.log.error({ err: error, event }, 'event handler failed');
      }
    }
  }
}
