import type { EventBus } from '../../core/events/bus.ts';
import type { Principal } from '../rbac/principal.ts';
import './events.ts';
import type { TicketRepository } from './repo.ts';
import { ownership } from './service.ts';

/** What a live client hears: which ticket moved, never its content (it refetches with its rights). */
export interface FeedMessage {
  ticketId: string;
  kind: 'created' | 'changed' | 'commented';
}

/**
 * Live ticket updates for the agent workspace (server-sent events). Every listener gets only the
 * ids of tickets its principal may see; internal notes are reported to those who may read them.
 */
export class TicketFeed {
  private readonly listeners = new Set<{
    principal: Principal;
    send: (message: FeedMessage) => void;
  }>();
  private readonly repo: TicketRepository;

  constructor(options: { repo: TicketRepository; bus: EventBus }) {
    this.repo = options.repo;
    options.bus.on('ticket.created', (e) =>
      this.publish({ ticketId: e.ticketId, kind: 'created' }),
    );
    options.bus.on('ticket.changed', (e) =>
      this.publish({ ticketId: e.ticketId, kind: 'changed' }),
    );
    options.bus.on('ticket.commented', (e) =>
      this.publish({ ticketId: e.ticketId, kind: 'commented' }, e.visibility === 'INTERNAL'),
    );
  }

  get size(): number {
    return this.listeners.size;
  }

  /** Returns the unsubscribe function. */
  subscribe(principal: Principal, send: (message: FeedMessage) => void): () => void {
    const listener = { principal, send };
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** One row lookup per event; the publisher does not wait for slow sockets. */
  private async publish(message: FeedMessage, internal = false): Promise<void> {
    if (this.listeners.size === 0) return;
    const row = await this.repo.find(message.ticketId);
    if (!row) return;
    const owner = ownership(row);
    for (const { principal, send } of this.listeners) {
      if (internal && !principal.has('ticket.internal.read')) continue;
      if (principal.canReach('ticket.read', owner) || principal.canReach('ticket.update', owner)) {
        send(message);
      }
    }
  }
}
