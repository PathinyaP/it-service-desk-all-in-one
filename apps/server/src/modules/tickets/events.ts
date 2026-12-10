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
  /** `EMAIL`: the requester wrote in, so they get the "we received it" mail although they are the actor. */
  source: string;
}

export interface TicketChangedEvent {
  ticketId: string;
  /** `null` for system changes (SLA escalations). */
  actorId: string | null;
  /** History kinds written by the change. */
  kinds: readonly TicketEventKind[];
  /** Set when the status category moved. */
  statusCategory?: { from: StatusCategory; to: StatusCategory };
}

export interface TicketCommentedEvent {
  ticketId: string;
  commentId: string;
  /** `null` for a system note (automation). */
  authorId: string | null;
  visibility: 'PUBLIC' | 'INTERNAL';
  /** Written by the requester side (portal), not the desk. */
  fromRequester: boolean;
  /** Active users @mentioned in the comment (notified in M10). */
  mentionedUserIds: readonly string[];
}

declare module '../../core/events/bus.ts' {
  interface DomainEvents {
    'ticket.created': TicketCreatedEvent;
    'ticket.changed': TicketChangedEvent;
    'ticket.commented': TicketCommentedEvent;
  }
}
