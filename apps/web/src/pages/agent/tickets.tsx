import {
  IMPACT,
  PRIORITY,
  URGENCY,
  V1_TICKET_TYPES,
  type Impact,
  type Priority,
  type TicketDetail,
  type TicketStatus,
  type TicketSummary,
  type TicketType,
} from '@itdesk/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { Plus, Star, UserCheck } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { z } from 'zod';
import { Badge, ConfirmDialog, SelectField, UserPicker, type PickedUser } from '@/components/admin';
import { TicketApprovals } from '@/components/approvals';
import { TicketAccess, TicketLeaverCheck } from '@/components/ticket-access';
import { TicketAssets } from '@/components/ticket-assets';
import { CommentThread, FileList, UploadButton, useUploads } from '@/components/comment-thread';
import { FormError } from '@/components/form-error';
import { IdentityCheck } from '@/components/identity-check';
import { RichTextEditor } from '@/components/rich-text-editor';
import { SlaChip } from '@/components/sla-chip';
import { Field } from '@/components/field';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ApiError, apiSend } from '@/lib/api';
import { t } from '@/lib/i18n';
import { categoriesQuery, categoryOptions, statusesQuery } from '@/lib/servicedesk';
import { useSession } from '@/lib/session';
import { ExportButtons } from '@/components/export-buttons';
import { headlineClock } from '@/lib/sla';
import {
  levelLabel,
  priorityLabel,
  priorityTone,
  statusCategoryLabel,
  statusTone,
  typeLabel,
} from '@/lib/ticket-labels';
import { articleFromTicket } from '@/lib/kb';
import { isEmptyHtml } from '@/lib/tickets';
import { CostsPanel } from '@/pages/agent/expenses';
import { cn } from '@/lib/utils';
import {
  bulkChange,
  connectLive,
  isTyping,
  neighbour,
  teamQuery,
  teamsQuery,
  ticketHistoryQuery,
  ticketListQuery,
  ticketQuery,
  userQuery,
  viewLabel,
  viewQuery,
  type ViewId,
} from '@/lib/workspace';

// Agent workspace (FR-TKT, docs/05-ui-ux.md §3): views on the left rail, list + detail split,
// keyboard shortcuts j/k (move), r (reply), a (take), n (new), / (search), live updates (SSE).

export interface WorkspaceSearch {
  view: ViewId;
  q?: string | undefined;
  id?: string | undefined;
}

const when = (iso: string) => new Date(iso).toLocaleString();

export function TicketsPage({ search }: { search: WorkspaceSearch }) {
  const session = useSession();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const me = session.user.id;
  const [term, setTerm] = useState(search.q ?? '');
  const [checked, setChecked] = useState<ReadonlySet<string>>(new Set());
  const [creating, setCreating] = useState(false);
  const searchBox = useRef<HTMLInputElement>(null);
  const detailPane = useRef<HTMLDivElement>(null);

  const query = { ...viewQuery(search.view, me), search: search.q, pageSize: 100 };
  const list = useQuery(ticketListQuery(query));
  const items = list.data?.items ?? [];
  const ids = items.map((i) => i.id);

  const go = (next: Partial<WorkspaceSearch>) => {
    void navigate({ to: '/agent/tickets', search: { ...search, ...next } });
  };

  useEffect(() => connectLive(queryClient), [queryClient]);

  const take = useMutation({
    // Through bulk: it keeps the ticket's team.
    mutationFn: (id: string) =>
      bulkChange({ ids: [id], action: { kind: 'assign', assigneeId: me } }),
    onSuccess: async (_data, id) => {
      await queryClient.invalidateQueries({ queryKey: ['tickets', 'list'] });
      await queryClient.invalidateQueries({ queryKey: ['tickets', id] });
    },
  });

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey || isTyping(event.target)) return;
      const key = event.key;
      if (key === 'j' || key === 'k') {
        const next = neighbour(ids, search.id, key === 'j' ? 1 : -1);
        if (next) go({ id: next });
      } else if (key === '/') {
        searchBox.current?.focus();
      } else if (key === 'n') {
        setCreating(true);
      } else if (key === 'r' && search.id) {
        detailPane.current?.querySelector<HTMLElement>('.ProseMirror')?.focus();
      } else if (key === 'a' && search.id) {
        take.mutate(search.id);
      } else return;
      event.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  });

  const toggle = (id: string) => {
    setChecked((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-3 lg:flex-row">
      <section
        aria-label={viewLabel(search.view)}
        className="flex min-h-0 flex-col gap-2 lg:w-[26rem] lg:shrink-0"
      >
        <div className="flex items-center justify-between gap-2">
          <h1 className="text-lg font-semibold">{viewLabel(search.view)}</h1>
          <Button
            size="sm"
            onClick={() => {
              setCreating(true);
            }}
            title={t('common:workspace.shortcut.new')}
          >
            <Plus />
            {t('common:workspace.newTicket')}
          </Button>
        </div>
        {session.permissions.includes('report.export') && (
          <div className="flex gap-2">
            <ExportButtons
              path="/api/v1/tickets/export"
              params={{
                statusCategory: query.statusCategory,
                assigneeId: query.assigneeId,
                search: search.q,
              }}
              size="sm"
            />
          </div>
        )}
        <form
          role="search"
          onSubmit={(event) => {
            event.preventDefault();
            go({ q: term.trim() || undefined });
          }}
        >
          <Input
            ref={searchBox}
            type="search"
            aria-label={t('common:workspace.search')}
            placeholder={t('common:workspace.searchPlaceholder')}
            value={term}
            onChange={(event) => {
              setTerm(event.target.value);
            }}
          />
        </form>
        {checked.size > 0 && (
          <BulkBar
            ids={[...checked]}
            me={me}
            onDone={() => {
              setChecked(new Set());
            }}
          />
        )}
        {list.isError && <FormError error={list.error} />}
        {list.isPending && (
          <p className="text-sm text-muted-foreground">{t('common:status.loading')}</p>
        )}
        {list.data?.items.length === 0 && (
          <p className="text-sm text-muted-foreground">{t('common:workspace.emptyView')}</p>
        )}
        <ul className="min-h-0 flex-1 divide-y overflow-y-auto rounded-md border">
          {items.map((ticket) => (
            <TicketRow
              key={ticket.id}
              ticket={ticket}
              selected={ticket.id === search.id}
              checked={checked.has(ticket.id)}
              onToggle={() => {
                toggle(ticket.id);
              }}
              onOpen={() => {
                go({ id: ticket.id });
              }}
            />
          ))}
        </ul>
        {list.data && list.data.total > items.length && (
          <p className="text-xs text-muted-foreground">
            {t('common:workspace.showing', { shown: items.length, total: list.data.total })}
          </p>
        )}
      </section>
      <div ref={detailPane} className="min-h-0 min-w-0 flex-1 overflow-y-auto">
        {search.id ? (
          <TicketPane key={search.id} id={search.id} me={me} />
        ) : (
          <div className="grid h-full place-items-center rounded-md border border-dashed p-8 text-center text-sm text-muted-foreground">
            <div>
              <p>{t('common:workspace.pickTicket')}</p>
              <p className="mt-2">{t('common:workspace.shortcutsHint')}</p>
            </div>
          </div>
        )}
      </div>
      {creating && (
        <NewTicketDialog
          onClose={() => {
            setCreating(false);
          }}
          onCreated={(id) => {
            setCreating(false);
            go({ id });
          }}
        />
      )}
    </div>
  );
}

function TicketRow({
  ticket,
  selected,
  checked,
  onToggle,
  onOpen,
}: {
  ticket: TicketSummary;
  selected: boolean;
  checked: boolean;
  onToggle: () => void;
  onOpen: () => void;
}) {
  const ref = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (selected) ref.current?.scrollIntoView({ block: 'nearest' });
  }, [selected]);
  const headline = headlineClock(ticket.sla);
  return (
    <li
      ref={ref}
      className={cn('flex gap-2 px-2 py-2', selected ? 'bg-accent' : 'hover:bg-muted/50')}
      aria-current={selected ? 'true' : undefined}
    >
      <input
        type="checkbox"
        className="mt-1 size-4 accent-primary"
        checked={checked}
        onChange={onToggle}
        aria-label={t('common:workspace.select', { number: ticket.number })}
      />
      <button type="button" className="min-w-0 flex-1 text-left" onClick={onOpen}>
        <span className="flex items-center gap-2 text-xs text-muted-foreground">
          <span className="font-mono">{ticket.number}</span>
          <Badge tone={priorityTone(ticket.priority)}>{priorityLabel(ticket.priority)}</Badge>
          <Badge tone={statusTone(ticket.status.category)}>{ticket.status.label}</Badge>
          {headline ? <SlaChip clock={headline} /> : null}
        </span>
        <span className="block truncate text-sm font-medium">{ticket.title}</span>
        <span className="block truncate text-xs text-muted-foreground">
          {ticket.requester.displayName}
          {' · '}
          {ticket.assignee?.displayName ?? t('common:workspace.unassigned')}
          {' · '}
          {when(ticket.updatedAt)}
        </span>
      </button>
    </li>
  );
}

// --- bulk actions ---

function BulkBar({ ids, me, onDone }: { ids: string[]; me: string; onDone: () => void }) {
  const queryClient = useQueryClient();
  const statuses = useQuery(statusesQuery);
  const [priority, setPriority] = useState<Priority | null>(null);
  const [reason, setReason] = useState('');
  const [report, setReport] = useState<string | null>(null);
  const run = useMutation({
    mutationFn: bulkChange,
    onSuccess: async (result) => {
      const failed = result.results.filter((r) => !r.ok).length;
      setReport(
        failed === 0
          ? t('common:workspace.bulk.done', { count: result.results.length })
          : t('common:workspace.bulk.partly', { failed, count: result.results.length }),
      );
      setPriority(null);
      await queryClient.invalidateQueries({ queryKey: ['tickets'] });
      if (failed === 0) onDone();
    },
  });
  // Resolving needs a code and note per ticket: done one by one, not in bulk.
  const statusOptions = (statuses.data ?? []).filter(
    (s) => s.isActive && s.category !== 'RESOLVED',
  );

  return (
    <div
      role="region"
      aria-label={t('common:workspace.bulk.title')}
      className="flex flex-wrap items-center gap-2 rounded-md border bg-muted/50 p-2 text-sm"
    >
      <span className="font-medium">
        {t('common:workspace.bulk.selected', { count: ids.length })}
      </span>
      <Button
        size="sm"
        variant="outline"
        disabled={run.isPending}
        onClick={() => {
          run.mutate({ ids, action: { kind: 'assign', assigneeId: me } });
        }}
      >
        {t('common:workspace.takeIt')}
      </Button>
      <select
        aria-label={t('common:workspace.bulk.setStatus')}
        className="h-8 rounded-md border bg-background px-2"
        value=""
        disabled={run.isPending}
        onChange={(event) => {
          if (event.target.value) {
            run.mutate({ ids, action: { kind: 'status', statusId: event.target.value } });
          }
        }}
      >
        <option value="">{t('common:workspace.bulk.setStatus')}</option>
        {statusOptions.map((s) => (
          <option key={s.id} value={s.id}>
            {s.label}
          </option>
        ))}
      </select>
      <select
        aria-label={t('common:workspace.bulk.setPriority')}
        className="h-8 rounded-md border bg-background px-2"
        value=""
        disabled={run.isPending}
        onChange={(event) => {
          if (event.target.value) setPriority(event.target.value as Priority);
        }}
      >
        <option value="">{t('common:workspace.bulk.setPriority')}</option>
        {[...PRIORITY].reverse().map((p) => (
          <option key={p} value={p}>
            {priorityLabel(p)}
          </option>
        ))}
      </select>
      <Button size="sm" variant="ghost" onClick={onDone}>
        {t('common:action.cancel')}
      </Button>
      {report && <p role="status">{report}</p>}
      {run.isError && <FormError error={run.error} />}
      <ConfirmDialog
        open={priority !== null}
        onOpenChange={(open) => {
          if (!open) setPriority(null);
        }}
        title={t('common:workspace.priority.title')}
        confirmLabel={t('common:action.save')}
        pending={run.isPending}
        error={run.error}
        onConfirm={() => {
          if (priority) run.mutate({ ids, action: { kind: 'priority', priority, reason } });
        }}
      >
        <Field
          label={t('common:workspace.priority.reason')}
          required
          value={reason}
          onChange={(event) => {
            setReason(event.target.value);
          }}
        />
      </ConfirmDialog>
    </div>
  );
}

// --- detail ---

function TicketPane({ id, me }: { id: string; me: string }) {
  const ticket = useQuery(ticketQuery(id));
  const [tab, setTab] = useState<'conversation' | 'history'>('conversation');
  if (ticket.isPending) {
    return <p className="text-sm text-muted-foreground">{t('common:status.loading')}</p>;
  }
  if (ticket.isError) return <FormError error={ticket.error} />;
  const data = ticket.data;
  const closed =
    data.mergedInto !== null ||
    data.status.category === 'CLOSED' ||
    data.status.category === 'CANCELLED';

  return (
    <div className="grid gap-4 xl:grid-cols-[1fr_18rem]">
      <article className="grid min-w-0 content-start gap-4">
        <header className="grid gap-1">
          <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            <span className="font-mono">{data.number}</span>
            <Badge>{typeLabel(data.type)}</Badge>
            <Badge tone={statusTone(data.status.category)}>{data.status.label}</Badge>
            <Badge tone={priorityTone(data.priority)}>{priorityLabel(data.priority)}</Badge>
            {data.isMajorIncident && <Badge tone="bad">{t('common:workspace.major')}</Badge>}
            {data.sla.map((clock) => (
              <SlaChip key={clock.metric} clock={clock} />
            ))}
          </p>
          <h2 className="text-xl font-semibold">{data.title}</h2>
          {data.mergedInto && (
            <p className="text-sm text-muted-foreground">
              {t('common:workspace.mergedInto', { number: data.mergedInto.number })}
            </p>
          )}
        </header>
        <IdentityCheck key={id} ticket={data} />
        <TicketActions ticket={data} me={me} disabled={closed} />
        <KbFromTicket ticket={data} />
        {data.descriptionHtml !== '' && (
          // Sanitised on the server (core/html.ts).
          <div
            className="rich-text rounded-md border p-3 text-sm"
            dangerouslySetInnerHTML={{ __html: data.descriptionHtml }}
          />
        )}
        {data.attachments.length > 0 && <FileList files={data.attachments} />}
        <div className="flex gap-1 border-b" role="tablist">
          {(['conversation', 'history'] as const).map((name) => (
            <button
              key={name}
              type="button"
              role="tab"
              aria-selected={tab === name}
              className={cn(
                '-mb-px border-b-2 px-3 py-1.5 text-sm',
                tab === name
                  ? 'border-primary font-medium'
                  : 'border-transparent text-muted-foreground',
              )}
              onClick={() => {
                setTab(name);
              }}
            >
              {name === 'conversation'
                ? t('common:conversation.title')
                : t('common:workspace.history.title')}
            </button>
          ))}
        </div>
        {tab === 'conversation' ? (
          <CommentThread ticketId={id} desk readOnly={closed} />
        ) : (
          <History id={id} />
        )}
      </article>
      <RequesterPanel ticket={data} />
    </div>
  );
}

/** FR-KB-3: a draft article from a resolved or closed ticket (writers only). */
function KbFromTicket({ ticket }: { ticket: TicketDetail }) {
  const navigate = useNavigate();
  const canWrite = useSession().permissions.includes('kb.write');
  const create = useMutation({
    mutationFn: () => articleFromTicket(ticket.id),
    onSuccess: (articleId) => {
      void navigate({ to: '/agent/kb/$articleId', params: { articleId } });
    },
  });
  if (!canWrite || !['RESOLVED', 'CLOSED'].includes(ticket.status.category)) return null;
  return (
    <div className="grid gap-2">
      <div>
        <Button
          size="sm"
          variant="outline"
          disabled={create.isPending}
          onClick={() => {
            create.mutate();
          }}
        >
          {t('common:kb.fromTicket')}
        </Button>
      </div>
      <FormError error={create.error} />
    </div>
  );
}

function TicketActions({
  ticket,
  me,
  disabled,
}: {
  ticket: TicketDetail;
  me: string;
  disabled: boolean;
}) {
  const queryClient = useQueryClient();
  const statuses = useQuery(statusesQuery);
  const teams = useQuery(teamsQuery);
  const categories = useQuery(categoriesQuery);
  const team = useQuery({ ...teamQuery(ticket.teamId ?? ''), enabled: ticket.teamId !== null });
  const [resolveTo, setResolveTo] = useState<TicketStatus | null>(null);
  const [priority, setPriority] = useState<Priority | 'matrix' | null>(null);

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ['tickets'] });
  };
  const change = useMutation({
    mutationFn: ({ path, body }: { path: string | null; body: object }) =>
      path === null
        ? apiSend('PATCH', `/api/v1/tickets/${ticket.id}`, body)
        : apiSend('PUT', `/api/v1/tickets/${ticket.id}/${path}`, body),
    onSuccess: async () => {
      setResolveTo(null);
      setPriority(null);
      await refresh();
    },
  });

  const statusOptions = (statuses.data ?? []).filter(
    (s) => s.isActive || s.id === ticket.status.id,
  );
  const memberOptions = (team.data?.members ?? []).filter(
    (m) => m.isActive || m.userId === ticket.assignee?.id,
  );

  return (
    <div className="grid gap-3 rounded-md border p-3 sm:grid-cols-2 lg:grid-cols-4">
      <SelectField
        label={t('common:workspace.field.status')}
        value={ticket.status.id}
        disabled={disabled || change.isPending}
        options={statusOptions.map((s) => [
          s.id,
          `${s.label} (${statusCategoryLabel(s.category)})`,
        ])}
        onChange={(event) => {
          const next = statusOptions.find((s) => s.id === event.target.value);
          if (!next) return;
          if (next.category === 'RESOLVED') setResolveTo(next);
          else change.mutate({ path: 'status', body: { statusId: next.id } });
        }}
      />
      <SelectField
        label={t('common:workspace.field.priority')}
        value={ticket.priority}
        disabled={disabled || change.isPending}
        options={[
          ...[...PRIORITY].reverse().map((p) => [p, priorityLabel(p)] as const),
          ...(ticket.priorityOverrideReason
            ? [['matrix', t('common:workspace.priority.matrix')] as const]
            : []),
        ]}
        onChange={(event) => {
          setPriority(event.target.value as Priority | 'matrix');
        }}
      />
      <SelectField
        label={t('common:workspace.field.team')}
        value={ticket.teamId ?? ''}
        disabled={disabled || change.isPending}
        options={[
          ['', t('common:workspace.noTeam')],
          ...(teams.data ?? [])
            .filter((tm) => tm.isActive || tm.id === ticket.teamId)
            .map((tm) => [tm.id, tm.name] as const),
        ]}
        onChange={(event) => {
          change.mutate({
            path: 'assignment',
            body: { teamId: event.target.value || null, assigneeId: null },
          });
        }}
      />
      <div className="grid gap-2">
        <SelectField
          label={t('common:workspace.field.assignee')}
          value={ticket.assignee?.id ?? ''}
          disabled={disabled || change.isPending}
          options={[
            ['', t('common:workspace.unassigned')],
            ...memberOptions.map((m) => [m.userId, m.displayName] as const),
            ...(ticket.assignee && !memberOptions.some((m) => m.userId === ticket.assignee?.id)
              ? [[ticket.assignee.id, ticket.assignee.displayName] as const]
              : []),
          ]}
          onChange={(event) => {
            change.mutate({
              path: 'assignment',
              body: { teamId: ticket.teamId, assigneeId: event.target.value || null },
            });
          }}
        />
        {ticket.assignee?.id !== me && (
          <Button
            size="sm"
            variant="outline"
            disabled={disabled || change.isPending}
            title={t('common:workspace.shortcut.take')}
            onClick={() => {
              change.mutate({
                path: 'assignment',
                body: { teamId: ticket.teamId, assigneeId: me },
              });
            }}
          >
            <UserCheck />
            {t('common:workspace.takeIt')}
          </Button>
        )}
      </div>
      <div className="sm:col-span-2 lg:col-span-4">
        <SelectField
          label={t('common:workspace.field.category')}
          value={ticket.categoryId ?? ''}
          disabled={disabled || change.isPending}
          options={[['', '—'], ...categoryOptions(categories.data ?? [], ticket.categoryId)]}
          onChange={(event) => {
            change.mutate({ path: null, body: { categoryId: event.target.value || null } });
          }}
        />
      </div>
      {change.isError && !resolveTo && priority === null && (
        <div className="sm:col-span-2 lg:col-span-4">
          <FormError error={change.error} />
        </div>
      )}
      {resolveTo && (
        <ResolveDialog
          status={resolveTo}
          pending={change.isPending}
          error={change.error}
          onClose={() => {
            setResolveTo(null);
            change.reset();
          }}
          onResolve={(code, note) => {
            change.mutate({
              path: 'status',
              body: { statusId: resolveTo.id, resolutionCode: code, resolutionNote: note },
            });
          }}
        />
      )}
      {priority !== null && (
        <PriorityDialog
          priority={priority}
          pending={change.isPending}
          error={change.error}
          onClose={() => {
            setPriority(null);
            change.reset();
          }}
          onSave={(reason) => {
            change.mutate({
              path: 'priority',
              body: priority === 'matrix' ? { priority: null } : { priority, reason },
            });
          }}
        />
      )}
    </div>
  );
}

function ResolveDialog({
  status,
  pending,
  error,
  onClose,
  onResolve,
}: {
  status: TicketStatus;
  pending: boolean;
  error: unknown;
  onClose: () => void;
  onResolve: (code: string, note: string) => void;
}) {
  const [code, setCode] = useState('');
  const [note, setNote] = useState('');
  // The server lists the allowed codes when one is missing or wrong (`resolution_required`).
  const codes =
    error instanceof ApiError && Array.isArray(error.extensions.codes)
      ? error.extensions.codes.filter((c): c is string => typeof c === 'string')
      : [];
  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t('common:workspace.resolve.title', { status: status.label })}
      confirmLabel={t('common:workspace.resolve.confirm')}
      pending={pending}
      error={error}
      onConfirm={() => {
        onResolve(code.trim().toUpperCase(), note.trim());
      }}
    >
      <Field
        label={t('common:workspace.resolve.code')}
        list="resolution-codes"
        value={code}
        hint={codes.length > 0 ? codes.join(', ') : undefined}
        onChange={(event) => {
          setCode(event.target.value);
        }}
      />
      <datalist id="resolution-codes">
        {codes.map((c) => (
          <option key={c} value={c} />
        ))}
      </datalist>
      <label className="grid gap-2 text-sm font-medium">
        {t('common:workspace.resolve.note')}
        <textarea
          className="min-h-24 rounded-md border bg-background px-3 py-2 font-normal"
          value={note}
          onChange={(event) => {
            setNote(event.target.value);
          }}
        />
      </label>
    </ConfirmDialog>
  );
}

function PriorityDialog({
  priority,
  pending,
  error,
  onClose,
  onSave,
}: {
  priority: Priority | 'matrix';
  pending: boolean;
  error: unknown;
  onClose: () => void;
  onSave: (reason: string) => void;
}) {
  const [reason, setReason] = useState('');
  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={
        priority === 'matrix'
          ? t('common:workspace.priority.matrix')
          : t('common:workspace.priority.set', { priority: priorityLabel(priority) })
      }
      confirmLabel={t('common:action.save')}
      pending={pending}
      error={error}
      onConfirm={() => {
        onSave(reason.trim());
      }}
    >
      {priority !== 'matrix' && (
        <Field
          label={t('common:workspace.priority.reason')}
          required
          value={reason}
          onChange={(event) => {
            setReason(event.target.value);
          }}
        />
      )}
    </ConfirmDialog>
  );
}

function History({ id }: { id: string }) {
  const history = useQuery(ticketHistoryQuery(id));
  if (history.isError) return <FormError error={history.error} />;
  return (
    <ol className="grid gap-1 text-sm">
      {history.data?.map((event) => (
        <li key={event.id} className="flex flex-wrap gap-x-2 text-muted-foreground">
          <time dateTime={event.createdAt}>{when(event.createdAt)}</time>
          <span className="font-medium text-foreground">
            {event.actor?.displayName ?? t('common:conversation.system')}
          </span>
          <span>{event.kind.toLowerCase().replaceAll('_', ' ')}</span>
          {event.field && <span>{event.field}</span>}
          {(event.oldValue ?? event.newValue) && (
            <span>
              {event.oldValue ?? '—'} → {event.newValue ?? '—'}
            </span>
          )}
        </li>
      ))}
    </ol>
  );
}

// --- requester side panel ---

function RequesterPanel({ ticket }: { ticket: TicketDetail }) {
  const user = useQuery(userQuery(ticket.requester.id));
  const recent = useQuery(ticketListQuery({ requesterId: ticket.requester.id, pageSize: 6 }));
  const others = (recent.data?.items ?? []).filter((r) => r.id !== ticket.id).slice(0, 5);
  const data = user.data;
  return (
    <aside aria-label={t('common:workspace.requester.title')} className="grid content-start gap-3">
      <section className="grid gap-1 rounded-md border p-3 text-sm">
        <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
          {t('common:workspace.requester.title')}
        </h3>
        <p className="flex items-center gap-1 font-medium">
          {ticket.requester.displayName}
          {data?.isVip && (
            <span title={t('common:workspace.requester.vip')} className="text-amber-600">
              <Star
                className="size-4 fill-current"
                aria-label={t('common:workspace.requester.vip')}
              />
            </span>
          )}
        </p>
        {/* Without `user.read` only the name is shown. */}
        {data?.email && (
          <a href={`mailto:${data.email}`} className="text-link underline">
            {data.email}
          </a>
        )}
        {data?.phone && <p>{data.phone}</p>}
        {data?.jobTitle && <p className="text-muted-foreground">{data.jobTitle}</p>}
        {(data?.departmentName ?? data?.locationName) && (
          <p className="text-muted-foreground">
            {[data.departmentName, data.locationName].filter(Boolean).join(' · ')}
          </p>
        )}
        {ticket.onBehalfOf && (
          <p className="text-muted-foreground">
            {t('common:workspace.requester.onBehalfOf', { name: ticket.onBehalfOf.displayName })}
          </p>
        )}
      </section>
      <TicketApprovals ticketId={ticket.id} />
      <TicketAssets ticketId={ticket.id} />
      <TicketLeaverCheck ticketId={ticket.id} />
      <TicketAccess ticketId={ticket.id} />
      <section className="grid gap-1 rounded-md border p-3 text-sm">
        <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
          {t('common:workspace.requester.recent')}
        </h3>
        {others.length === 0 && (
          <p className="text-muted-foreground">{t('common:workspace.requester.none')}</p>
        )}
        <ul className="grid gap-1">
          {others.map((other) => (
            <li key={other.id}>
              <Link
                to="/agent/tickets"
                search={(prev: Partial<WorkspaceSearch>) => ({
                  view: prev.view ?? 'all',
                  q: prev.q,
                  id: other.id,
                })}
                className="block truncate hover:underline"
              >
                <span className="font-mono text-xs text-muted-foreground">{other.number}</span>{' '}
                {other.title}
              </Link>
            </li>
          ))}
        </ul>
      </section>
      <section className="grid gap-1 rounded-md border p-3 text-sm">
        <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
          {t('common:workspace.details')}
        </h3>
        <p>
          {t('common:workspace.field.impact')}: {levelLabel(ticket.impact)}
        </p>
        <p>
          {t('common:workspace.field.urgency')}: {levelLabel(ticket.urgency)}
        </p>
        {ticket.priorityOverrideReason && (
          <p className="text-muted-foreground">
            {t('common:workspace.priority.overridden', { reason: ticket.priorityOverrideReason })}
          </p>
        )}
        <p className="text-muted-foreground">
          {t('common:workspace.created', { when: when(ticket.createdAt) })}
        </p>
      </section>
      <CostsPanel ticketId={ticket.id} />
    </aside>
  );
}

// --- new ticket ---

function NewTicketDialog({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (id: string) => void;
}) {
  const categories = useQuery(categoriesQuery);
  const teams = useQuery(teamsQuery);
  const [requester, setRequester] = useState<PickedUser | null>(null);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [type, setType] = useState<TicketType>('INCIDENT');
  const [impact, setImpact] = useState<Impact>('LOW');
  const [urgency, setUrgency] = useState<Impact>('LOW');
  const [categoryId, setCategoryId] = useState('');
  const [teamId, setTeamId] = useState('');
  const uploads = useUploads();
  const create = useMutation({
    mutationFn: () =>
      apiSend(
        'POST',
        '/api/v1/tickets',
        {
          type,
          title,
          descriptionHtml: isEmptyHtml(body) ? '' : body,
          impact,
          urgency,
          categoryId: categoryId || null,
          teamId: teamId || null,
          requesterId: requester?.id ?? null,
          attachmentIds: uploads.files.map((f) => f.id),
        },
        ticketCreatedSchema,
      ),
    onSuccess: (created) => {
      onCreated(created.id);
    },
  });
  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t('common:workspace.newTicket')}
      confirmLabel={t('common:workspace.create')}
      pending={create.isPending || uploads.busy}
      error={create.error}
      onConfirm={() => {
        create.mutate();
      }}
    >
      <UserPicker
        label={t('common:workspace.field.requester')}
        hint={t('common:workspace.requesterHint')}
        value={requester}
        onChange={setRequester}
      />
      <Field
        label={t('common:workspace.field.title')}
        required
        maxLength={200}
        value={title}
        onChange={(event) => {
          setTitle(event.target.value);
        }}
      />
      <RichTextEditor
        value={body}
        onChange={setBody}
        ariaLabel={t('common:workspace.field.description')}
        placeholder={t('common:workspace.field.description')}
      />
      <UploadButton uploads={uploads} />
      <div className="grid gap-3 sm:grid-cols-2">
        <SelectField
          label={t('common:workspace.field.type')}
          value={type}
          options={V1_TICKET_TYPES.map((v) => [v, typeLabel(v)] as const)}
          onChange={(event) => {
            setType(event.target.value as TicketType);
          }}
        />
        <SelectField
          label={t('common:workspace.field.category')}
          value={categoryId}
          options={[['', '—'], ...categoryOptions(categories.data ?? [])]}
          onChange={(event) => {
            setCategoryId(event.target.value);
          }}
        />
        <SelectField
          label={t('common:workspace.field.impact')}
          value={impact}
          options={IMPACT.map((v) => [v, levelLabel(v)] as const)}
          onChange={(event) => {
            setImpact(event.target.value as Impact);
          }}
        />
        <SelectField
          label={t('common:workspace.field.urgency')}
          value={urgency}
          options={URGENCY.map((v) => [v, levelLabel(v)] as const)}
          onChange={(event) => {
            setUrgency(event.target.value as Impact);
          }}
        />
        <SelectField
          label={t('common:workspace.field.team')}
          value={teamId}
          options={[
            ['', t('common:workspace.noTeam')],
            ...(teams.data ?? [])
              .filter((tm) => tm.isActive)
              .map((tm) => [tm.id, tm.name] as const),
          ]}
          onChange={(event) => {
            setTeamId(event.target.value);
          }}
        />
      </div>
    </ConfirmDialog>
  );
}

const ticketCreatedSchema = z.object({ id: z.string(), number: z.string() });
