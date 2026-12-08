import {
  IMPACT,
  URGENCY,
  type Impact,
  type TicketDetail,
  type TicketSummary,
} from '@itdesk/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { Plus, Star } from 'lucide-react';
import { useState } from 'react';
import { z } from 'zod';
import { Badge, ConfirmDialog, SelectField } from '@/components/admin';
import { TicketApprovals } from '@/components/approvals';
import { CommentThread, FileList, UploadButton, useUploads } from '@/components/comment-thread';
import { Field } from '@/components/field';
import { FormError } from '@/components/form-error';
import { RichTextEditor } from '@/components/rich-text-editor';
import { Button } from '@/components/ui/button';
import { apiSend } from '@/lib/api';
import { t } from '@/lib/i18n';
import { categoriesQuery, categoryOptions } from '@/lib/servicedesk';
import { useSession } from '@/lib/session';
import { levelLabel, statusCategoryLabel, statusTone } from '@/lib/ticket-labels';
import { isEmptyHtml } from '@/lib/tickets';
import { ticketListQuery, ticketQuery } from '@/lib/workspace';
import { cn } from '@/lib/utils';
import { KbPopular, KbSuggestions } from '@/pages/portal/kb';

// End-user portal (FR-PRT): report a problem, my tickets, reply, cancel, reopen, rate.
// Requesters see the status category ("Waiting on you"), not the desk's internal status names.

const ACTIVE = 'NEW,OPEN,PENDING';
const when = (iso: string) => new Date(iso).toLocaleString();

export function PortalHomePage() {
  const session = useSession();
  return (
    <div className="grid gap-6">
      <section className="grid gap-3 rounded-lg border p-6">
        <h1 className="text-2xl font-semibold">
          {t('common:portal.greeting', { name: session.user.displayName })}
        </h1>
        <p className="text-muted-foreground">{t('common:portal.intro')}</p>
        <div className="flex flex-wrap gap-2">
          <Button asChild>
            <Link to="/portal/new">
              <Plus />
              {t('common:portal.report')}
            </Link>
          </Button>
          <Button asChild variant="outline">
            <Link to="/portal/catalog">{t('common:portal.request')}</Link>
          </Button>
        </div>
      </section>
      <MyTickets title={t('common:portal.openTickets')} statusCategory={ACTIVE} compact />
      <KbPopular />
    </div>
  );
}

export function MyTicketsPage({ filter }: { filter: 'open' | 'all' }) {
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold">{t('common:portal.myTickets')}</h1>
        <Button asChild size="sm">
          <Link to="/portal/new">
            <Plus />
            {t('common:portal.report')}
          </Link>
        </Button>
      </div>
      <div className="flex gap-1" role="tablist">
        {(['open', 'all'] as const).map((value) => (
          <Button
            key={value}
            asChild
            size="sm"
            variant={filter === value ? 'secondary' : 'ghost'}
            role="tab"
            aria-selected={filter === value}
          >
            <Link to="/portal/tickets" search={{ filter: value }}>
              {value === 'open' ? t('common:portal.filter.open') : t('common:portal.filter.all')}
            </Link>
          </Button>
        ))}
      </div>
      <MyTickets statusCategory={filter === 'open' ? ACTIVE : undefined} />
    </div>
  );
}

function MyTickets({
  title,
  statusCategory,
  compact = false,
}: {
  title?: string;
  statusCategory?: string | undefined;
  compact?: boolean;
}) {
  const session = useSession();
  const list = useQuery(
    ticketListQuery({
      requesterId: session.user.id,
      ...(statusCategory ? { statusCategory } : {}),
      pageSize: compact ? 5 : 50,
    }),
  );
  return (
    <section className="grid gap-2">
      {title && <h2 className="text-lg font-semibold">{title}</h2>}
      {list.isError && <FormError error={list.error} />}
      {list.data?.items.length === 0 && (
        <p className="text-sm text-muted-foreground">{t('common:portal.noTickets')}</p>
      )}
      <ul className="divide-y rounded-md border">
        {list.data?.items.map((ticket) => (
          <TicketLine key={ticket.id} ticket={ticket} />
        ))}
      </ul>
      {compact && (list.data?.total ?? 0) > 0 && (
        <Link
          to="/portal/tickets"
          search={{ filter: 'all' }}
          className="text-sm text-primary underline"
        >
          {t('common:portal.allTickets')}
        </Link>
      )}
    </section>
  );
}

function TicketLine({ ticket }: { ticket: TicketSummary }) {
  return (
    <li>
      <Link
        to="/portal/tickets/$ticketId"
        params={{ ticketId: ticket.id }}
        className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-3 hover:bg-muted/50"
      >
        <span className="font-mono text-xs text-muted-foreground">{ticket.number}</span>
        <span className="min-w-0 flex-1 truncate font-medium">{ticket.title}</span>
        <Badge tone={statusTone(ticket.status.category)}>
          {requesterStatus(ticket.status.category)}
        </Badge>
        <span className="text-xs text-muted-foreground">{when(ticket.updatedAt)}</span>
      </Link>
    </li>
  );
}

/** What the requester reads for each category. */
function requesterStatus(category: TicketSummary['status']['category']): string {
  return category === 'PENDING' ? t('common:portal.waitingOnYou') : statusCategoryLabel(category);
}

// --- report a problem ---

export function ReportPage() {
  const navigate = useNavigate();
  const categories = useQuery(categoriesQuery);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [impact, setImpact] = useState<Impact>('LOW');
  const [urgency, setUrgency] = useState<Impact>('LOW');
  const uploads = useUploads();
  const create = useMutation({
    mutationFn: () =>
      apiSend(
        'POST',
        '/api/v1/tickets',
        {
          title,
          descriptionHtml: isEmptyHtml(body) ? '' : body,
          categoryId: categoryId || null,
          impact,
          urgency,
          attachmentIds: uploads.files.map((f) => f.id),
        },
        z.object({ id: z.string(), number: z.string() }),
      ),
    onSuccess: (created) => {
      void navigate({ to: '/portal/tickets/$ticketId', params: { ticketId: created.id } });
    },
  });

  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        create.mutate();
      }}
    >
      <h1 className="text-2xl font-semibold">{t('common:portal.report')}</h1>
      <Field
        label={t('common:portal.form.title')}
        hint={t('common:portal.form.titleHint')}
        required
        maxLength={250}
        value={title}
        onChange={(event) => {
          setTitle(event.target.value);
        }}
      />
      <KbSuggestions text={title} />
      <div className="grid gap-2">
        <span className="text-sm font-medium">{t('common:portal.form.description')}</span>
        <RichTextEditor
          value={body}
          onChange={setBody}
          ariaLabel={t('common:portal.form.description')}
          placeholder={t('common:portal.form.descriptionHint')}
        />
        <UploadButton uploads={uploads} />
      </div>
      <SelectField
        label={t('common:portal.form.category')}
        value={categoryId}
        options={[['', t('common:portal.form.notSure')], ...categoryOptions(categories.data ?? [])]}
        onChange={(event) => {
          setCategoryId(event.target.value);
        }}
      />
      <div className="grid gap-3 sm:grid-cols-2">
        <SelectField
          label={t('common:portal.form.impact')}
          hint={t('common:portal.form.impactHint')}
          value={impact}
          options={IMPACT.map((v) => [v, levelLabel(v)] as const)}
          onChange={(event) => {
            setImpact(event.target.value as Impact);
          }}
        />
        <SelectField
          label={t('common:portal.form.urgency')}
          hint={t('common:portal.form.urgencyHint')}
          value={urgency}
          options={URGENCY.map((v) => [v, levelLabel(v)] as const)}
          onChange={(event) => {
            setUrgency(event.target.value as Impact);
          }}
        />
      </div>
      <FormError error={create.error} />
      <div className="flex gap-2">
        <Button type="submit" disabled={create.isPending || uploads.busy || title.trim() === ''}>
          {t('common:portal.form.submit')}
        </Button>
        <Button asChild variant="outline">
          <Link to="/portal">{t('common:action.cancel')}</Link>
        </Button>
      </div>
    </form>
  );
}

// --- ticket detail ---

export function PortalTicketPage({ id }: { id: string }) {
  const ticket = useQuery(ticketQuery(id));
  if (ticket.isPending) {
    return <p className="text-sm text-muted-foreground">{t('common:status.loading')}</p>;
  }
  if (ticket.isError) return <FormError error={ticket.error} />;
  const data = ticket.data;
  const category = data.status.category;
  const final = category === 'CLOSED' || category === 'CANCELLED' || data.mergedInto !== null;
  return (
    <article className="grid gap-4">
      <Link
        to="/portal/tickets"
        search={{ filter: 'open' }}
        className="text-sm text-primary underline"
      >
        {t('common:portal.backToTickets')}
      </Link>
      <header className="grid gap-1">
        <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <span className="font-mono">{data.number}</span>
          <Badge tone={statusTone(category)}>{requesterStatus(category)}</Badge>
          <span>{t('common:portal.opened', { when: when(data.createdAt) })}</span>
        </p>
        <h1 className="text-2xl font-semibold">{data.title}</h1>
        {data.assignee && (
          <p className="text-sm text-muted-foreground">
            {t('common:portal.handledBy', { name: data.assignee.displayName })}
          </p>
        )}
      </header>
      {category === 'RESOLVED' && <ResolvedBox ticket={data} />}
      {(category === 'RESOLVED' || category === 'CLOSED') && <Survey ticket={data} />}
      {data.descriptionHtml !== '' && (
        <div
          className="rich-text rounded-md border p-3 text-sm"
          // Sanitised on the server (core/html.ts).
          dangerouslySetInnerHTML={{ __html: data.descriptionHtml }}
        />
      )}
      {data.attachments.length > 0 && <FileList files={data.attachments} />}
      <TicketApprovals ticketId={id} />
      <h2 className="text-lg font-semibold">{t('common:conversation.title')}</h2>
      <CommentThread ticketId={id} desk={false} readOnly={final || category === 'RESOLVED'} />
      {final && <p className="text-sm text-muted-foreground">{t('common:portal.closedNote')}</p>}
      {(category === 'NEW' || category === 'OPEN' || category === 'PENDING') && (
        <CancelButton id={id} />
      )}
    </article>
  );
}

function useTicketAction(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ action, body }: { action: string; body?: object }) =>
      apiSend('POST', `/api/v1/tickets/${id}/${action}`, body ?? {}),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['tickets'] });
    },
  });
}

function ResolvedBox({ ticket }: { ticket: TicketDetail }) {
  const action = useTicketAction(ticket.id);
  const [reopening, setReopening] = useState(false);
  const [reason, setReason] = useState('');
  return (
    <section className="grid gap-3 rounded-md border border-green-600/30 bg-green-600/5 p-4">
      <h2 className="font-semibold">{t('common:portal.resolved.title')}</h2>
      {ticket.resolutionNote && (
        <p className="text-sm whitespace-pre-wrap">{ticket.resolutionNote}</p>
      )}
      <p className="text-sm text-muted-foreground">{t('common:portal.resolved.question')}</p>
      <div className="flex flex-wrap gap-2">
        <Button
          disabled={action.isPending}
          onClick={() => {
            action.mutate({ action: 'accept' });
          }}
        >
          {t('common:portal.resolved.accept')}
        </Button>
        <Button
          variant="outline"
          onClick={() => {
            setReopening(true);
          }}
        >
          {t('common:portal.resolved.reopen')}
        </Button>
      </div>
      {action.isError && !reopening && <FormError error={action.error} />}
      <ConfirmDialog
        open={reopening}
        onOpenChange={setReopening}
        title={t('common:portal.resolved.reopen')}
        confirmLabel={t('common:portal.resolved.reopenConfirm')}
        pending={action.isPending}
        error={action.error}
        onConfirm={() => {
          action.mutate(
            { action: 'reopen', body: { bodyHtml: reason } },
            {
              onSuccess: () => {
                setReopening(false);
                setReason('');
              },
            },
          );
        }}
      >
        <RichTextEditor
          value={reason}
          onChange={setReason}
          ariaLabel={t('common:portal.resolved.reason')}
          placeholder={t('common:portal.resolved.reason')}
        />
      </ConfirmDialog>
    </section>
  );
}

function CancelButton({ id }: { id: string }) {
  const action = useTicketAction(id);
  const [open, setOpen] = useState(false);
  return (
    <div>
      <Button
        variant="ghost"
        size="sm"
        onClick={() => {
          setOpen(true);
        }}
      >
        {t('common:portal.cancel.button')}
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={t('common:portal.cancel.title')}
        description={t('common:portal.cancel.description')}
        confirmLabel={t('common:portal.cancel.confirm')}
        destructive
        pending={action.isPending}
        error={action.error}
        onConfirm={() => {
          action.mutate(
            { action: 'cancel' },
            {
              onSuccess: () => {
                setOpen(false);
              },
            },
          );
        }}
      />
    </div>
  );
}

function Survey({ ticket }: { ticket: TicketDetail }) {
  const queryClient = useQueryClient();
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState('');
  const send = useMutation({
    mutationFn: () => apiSend('PUT', `/api/v1/tickets/${ticket.id}/survey`, { rating, comment }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['tickets', ticket.id] });
    },
  });
  if (ticket.survey) {
    return (
      <p className="text-sm text-muted-foreground">
        {t('common:portal.survey.thanks', { rating: ticket.survey.rating })}
      </p>
    );
  }
  return (
    <form
      className="grid gap-3 rounded-md border p-4"
      onSubmit={(event) => {
        event.preventDefault();
        send.mutate();
      }}
    >
      <fieldset className="grid gap-2">
        <legend className="font-semibold">{t('common:portal.survey.question')}</legend>
        <div className="flex gap-1">
          {[1, 2, 3, 4, 5].map((value) => (
            <button
              key={value}
              type="button"
              aria-label={t('common:portal.survey.stars', { count: value })}
              aria-pressed={rating === value}
              className="rounded p-1 hover:bg-accent"
              onClick={() => {
                setRating(value);
              }}
            >
              <Star
                className={cn(
                  'size-7',
                  value <= rating ? 'fill-amber-400 text-amber-500' : 'text-muted-foreground',
                )}
                aria-hidden
              />
            </button>
          ))}
        </div>
      </fieldset>
      <Field
        label={t('common:portal.survey.comment')}
        value={comment}
        maxLength={2000}
        onChange={(event) => {
          setComment(event.target.value);
        }}
      />
      <FormError error={send.error} />
      <div>
        <Button type="submit" disabled={rating === 0 || send.isPending}>
          {t('common:portal.survey.send')}
        </Button>
      </div>
    </form>
  );
}
