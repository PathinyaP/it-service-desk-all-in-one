import type { ApprovalDecision, ApprovalDetail, ApprovalStatus } from '@itdesk/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { Badge, formatDateTime } from '@/components/admin';
import { FormError } from '@/components/form-error';
import { Button } from '@/components/ui/button';
import { ticketApprovalsQuery } from '@/lib/approvals';
import { t } from '@/lib/i18n';
import { useSession } from '@/lib/session';

// Keys written out in full so `pnpm i18n:check` sees them.
const STATUS: Record<ApprovalStatus, () => string> = {
  PENDING: () => t('common:approval.status.PENDING'),
  APPROVED: () => t('common:approval.status.APPROVED'),
  REJECTED: () => t('common:approval.status.REJECTED'),
  CANCELLED: () => t('common:approval.status.CANCELLED'),
};
const TONE: Record<ApprovalStatus, 'neutral' | 'good' | 'warn' | 'bad'> = {
  PENDING: 'warn',
  APPROVED: 'good',
  REJECTED: 'bad',
  CANCELLED: 'neutral',
};

export function ApprovalStatusBadge({ status }: { status: ApprovalStatus }) {
  return <Badge tone={TONE[status]}>{STATUS[status]()}</Badge>;
}

/** The request as the requester filled it in, and approve/reject while it is pending (FR-APR-2). */
export function ApprovalCard({
  approval,
  decide,
  onDecided,
}: {
  approval: ApprovalDetail;
  decide: (input: ApprovalDecision) => Promise<unknown>;
  onDecided: () => void;
}) {
  const timeZone = useSession().user.timeZone;
  const commentId = useId();
  const [comment, setComment] = useState('');
  const send = useMutation({ mutationFn: decide, onSuccess: onDecided });
  const pending = approval.status === 'PENDING';
  return (
    <article className="grid gap-4">
      <header className="grid gap-1">
        <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <span className="font-mono">{approval.ticket.number}</span>
          <ApprovalStatusBadge status={approval.status} />
          <span>{t('common:approval.step', { n: approval.stepOrder })}</span>
        </p>
        <h1 className="text-2xl font-semibold">{approval.ticket.title}</h1>
        <p className="text-sm text-muted-foreground">
          {t('common:approval.requestedBy', {
            name: approval.requester.displayName,
            when: formatDateTime(approval.createdAt, timeZone),
          })}
          {approval.catalogItemName ? ` · ${approval.catalogItemName}` : ''}
        </p>
      </header>
      {approval.descriptionHtml !== '' && (
        <div
          className="rich-text rounded-md border p-3 text-sm"
          // Sanitised on the server (core/html.ts).
          dangerouslySetInnerHTML={{ __html: approval.descriptionHtml }}
        />
      )}
      {pending ? (
        <form
          className="grid max-w-2xl gap-3"
          onSubmit={(event) => {
            event.preventDefault();
          }}
        >
          <label htmlFor={commentId} className="text-sm font-medium">
            {t('common:approval.comment')}
          </label>
          <textarea
            id={commentId}
            rows={3}
            maxLength={2000}
            className="rounded-md border bg-background px-3 py-2 text-sm"
            aria-describedby={`${commentId}-hint`}
            value={comment}
            onChange={(e) => {
              setComment(e.target.value);
            }}
          />
          <p id={`${commentId}-hint`} className="text-sm text-muted-foreground">
            {t('common:approval.commentHint')}
          </p>
          <FormError error={send.error} />
          <div className="flex gap-2">
            <Button
              type="button"
              disabled={send.isPending}
              onClick={() => {
                send.mutate({ decision: 'APPROVED', comment });
              }}
            >
              {t('common:approval.approve')}
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={send.isPending}
              onClick={() => {
                send.mutate({ decision: 'REJECTED', comment });
              }}
            >
              {t('common:approval.reject')}
            </Button>
          </div>
        </form>
      ) : (
        <p className="text-sm">
          {approval.decidedAt
            ? t('common:approval.decidedAt', { when: formatDateTime(approval.decidedAt, timeZone) })
            : null}
          {approval.comment ? ` · ${approval.comment}` : ''}
        </p>
      )}
    </article>
  );
}

/** Ticket side panel: the ticket's approvals by step; hidden when it has none. */
export function TicketApprovals({ ticketId }: { ticketId: string }) {
  const list = useQuery(ticketApprovalsQuery(ticketId));
  const rows = list.data ?? [];
  if (rows.length === 0 && !list.error) return null;
  return (
    <section className="grid gap-2 rounded-md border p-3 text-sm">
      <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
        {t('common:approval.title')}
      </h3>
      <ul className="grid gap-1">
        {rows.map((row) => (
          <li key={row.id} className="grid gap-0.5">
            <span className="flex items-center justify-between gap-2">
              <span className="truncate">
                {t('common:approval.step', { n: row.stepOrder })}: {row.approver.displayName}
              </span>
              <ApprovalStatusBadge status={row.status} />
            </span>
            {row.comment && <span className="text-muted-foreground">{row.comment}</span>}
          </li>
        ))}
      </ul>
      <FormError error={list.error} />
    </section>
  );
}

/** Refresh everything a decision changes. */
export function useApprovalRefresh() {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: ['approvals'] });
    void queryClient.invalidateQueries({ queryKey: ['approval-links'] });
    void queryClient.invalidateQueries({ queryKey: ['ticket-approvals'] });
    void queryClient.invalidateQueries({ queryKey: ['tickets'] });
  };
}
