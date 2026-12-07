import {
  teamDetailSchema,
  teamSchema,
  ticketBulkResultSchema,
  ticketDetailSchema,
  ticketEventSchema,
  ticketPageSchema,
  userDetailSchema,
  type StatusCategory,
  type TicketBulkInput,
  type TicketBulkResult,
  type TicketListQuery,
} from '@itdesk/shared';
import { queryOptions, type QueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { apiGet, apiSend } from './api.ts';
import { t } from './i18n.ts';

// Agent workspace: queues ("views"), ticket queries, keyboard navigation, live updates.

export const VIEW_IDS = ['mine', 'unassigned', 'open', 'pending', 'resolved', 'all'] as const;
export type ViewId = (typeof VIEW_IDS)[number];

const ACTIVE: StatusCategory[] = ['NEW', 'OPEN', 'PENDING'];

/** List filter of a view; `me` is the signed-in user id. */
export function viewQuery(view: ViewId, me: string): TicketListQuery {
  switch (view) {
    case 'mine':
      return { assigneeId: me, statusCategory: ACTIVE.join(',') };
    case 'unassigned':
      return { assigneeId: 'none', statusCategory: ACTIVE.join(',') };
    case 'open':
      return { statusCategory: ACTIVE.join(',') };
    case 'pending':
      return { statusCategory: 'PENDING' };
    case 'resolved':
      return { statusCategory: 'RESOLVED' };
    case 'all':
      return {};
  }
}

const VIEW_LABEL: Record<ViewId, () => string> = {
  mine: () => t('common:workspace.view.mine'),
  unassigned: () => t('common:workspace.view.unassigned'),
  open: () => t('common:workspace.view.open'),
  pending: () => t('common:workspace.view.pending'),
  resolved: () => t('common:workspace.view.resolved'),
  all: () => t('common:workspace.view.all'),
};
export const viewLabel = (view: ViewId): string => VIEW_LABEL[view]();

function toParams(query: TicketListQuery): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (typeof value === 'string' || typeof value === 'number') params.set(key, String(value));
  }
  return params.toString();
}

export const ticketListQuery = (query: TicketListQuery) =>
  queryOptions({
    queryKey: ['tickets', 'list', query],
    queryFn: ({ signal }) => apiGet(`/api/v1/tickets?${toParams(query)}`, ticketPageSchema, signal),
  });

export const ticketQuery = (id: string) =>
  queryOptions({
    queryKey: ['tickets', id, 'detail'],
    queryFn: ({ signal }) => apiGet(`/api/v1/tickets/${id}`, ticketDetailSchema, signal),
  });

export const ticketHistoryQuery = (id: string) =>
  queryOptions({
    queryKey: ['tickets', id, 'history'],
    queryFn: ({ signal }) =>
      apiGet(`/api/v1/tickets/${id}/history`, z.array(ticketEventSchema), signal),
  });

export const teamsQuery = queryOptions({
  queryKey: ['teams'],
  queryFn: ({ signal }) => apiGet('/api/v1/teams', z.array(teamSchema), signal),
  staleTime: 60_000,
});

export const teamQuery = (id: string) =>
  queryOptions({
    queryKey: ['teams', id],
    queryFn: ({ signal }) => apiGet(`/api/v1/teams/${id}`, teamDetailSchema, signal),
    staleTime: 60_000,
  });

export const userQuery = (id: string) =>
  queryOptions({
    queryKey: ['users', id],
    queryFn: ({ signal }) => apiGet(`/api/v1/users/${id}`, userDetailSchema, signal),
    staleTime: 60_000,
  });

export function bulkChange(input: TicketBulkInput): Promise<TicketBulkResult> {
  return apiSend('POST', '/api/v1/tickets/bulk', input, ticketBulkResultSchema);
}

/** The id `step` rows away from `current` (j/k); stays inside the list. */
export function neighbour(ids: readonly string[], current: string | undefined, step: 1 | -1) {
  if (ids.length === 0) return undefined;
  const index = current === undefined ? -1 : ids.indexOf(current);
  if (index < 0) return ids[0];
  return ids[Math.min(ids.length - 1, Math.max(0, index + step))];
}

/** Keys typed into fields, editors and dialogs are not shortcuts. */
export function isTyping(target: EventTarget | null): boolean {
  if (typeof HTMLElement === 'undefined' || !(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) ||
    target.closest('[role="dialog"]') !== null
  );
}

const liveMessage = z.object({
  ticketId: z.string(),
  kind: z.enum(['created', 'changed', 'commented']),
});

/**
 * Listen to `/api/v1/tickets/live` and refetch what moved. The browser reconnects by itself
 * (`retry:`); the returned function closes the stream.
 */
export function connectLive(queryClient: QueryClient): () => void {
  if (typeof EventSource === 'undefined') return () => undefined;
  const source = new EventSource('/api/v1/tickets/live');
  source.addEventListener('ticket', (event) => {
    const parsed = liveMessage.safeParse(JSON.parse(String(event.data)));
    if (!parsed.success) return;
    void queryClient.invalidateQueries({ queryKey: ['tickets', 'list'] });
    void queryClient.invalidateQueries({ queryKey: ['tickets', parsed.data.ticketId] });
  });
  return () => {
    source.close();
  };
}
