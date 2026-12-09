import type { RequestBudget } from '@itdesk/shared';

/** Facts for notifications (M10): who must decide, and what was decided. */
export interface ApprovalRequestedEvent {
  ticketId: string;
  approvalIds: readonly string[];
  /** The extra budget step of an over-budget request (docs/12 §3.2). */
  overBudget: boolean;
  /** The request's budget check, when it has one. */
  budget: RequestBudget | null;
}

export interface ApprovalDecidedEvent {
  ticketId: string;
  approvalId: string;
  approverId: string;
  decision: 'APPROVED' | 'REJECTED';
}

declare module '../../core/events/bus.ts' {
  interface DomainEvents {
    'approval.requested': ApprovalRequestedEvent;
    'approval.decided': ApprovalDecidedEvent;
  }
}
