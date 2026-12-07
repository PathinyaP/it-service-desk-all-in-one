import type { StatusCategory, TicketEventKind, TicketType } from '@itdesk/shared';

/** Facts other modules react to (SLA clocks M6, notifications M10, live updates in the workspace). */
export interface TicketCreatedEvent {
  ticketId: string;
  number: string;
  type: TicketType;
  actorId: string;
  requesterId: string;
  teamId: string | null;
  assigneeId: string | null;
  statusCategory: StatusCategory;
}

export interface TicketChangedEvent {
  ticketId: string;
  actorId: string;
  /** History kinds written by the change. */
  kinds: readonly TicketEventKind[];
  /** Set when the status category moved. */
  statusCategory?: { from: StatusCategory; to: StatusCategory };
}

declare module '../../core/events/bus.ts' {
  interface DomainEvents {
    'ticket.created': TicketCreatedEvent;
    'ticket.changed': TicketChangedEvent;
  }
}
