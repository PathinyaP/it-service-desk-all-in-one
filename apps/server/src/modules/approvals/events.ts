/** Facts for notifications (M10): who must decide, and what was decided. */
export interface ApprovalRequestedEvent {
  ticketId: string;
  approvalIds: readonly string[];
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
