import {
  CANNED_PLACEHOLDERS,
  cannedRenderedSchema,
  cannedResponseSchema,
  type CannedInput,
} from '@itdesk/shared';
import { queryOptions } from '@tanstack/react-query';
import { z } from 'zod';
import { apiGet, apiSend } from './api.ts';

// Canned responses (FR-TKT-8): pick one in the reply box; manage personal and shared ones.

export const cannedQuery = queryOptions({
  queryKey: ['canned-responses'],
  queryFn: ({ signal }) =>
    apiGet('/api/v1/canned-responses', z.array(cannedResponseSchema), signal),
  staleTime: 30_000,
});

export function renderCanned(id: string, ticketId: string): Promise<string> {
  return apiSend(
    'POST',
    `/api/v1/canned-responses/${id}/render`,
    { ticketId },
    cannedRenderedSchema,
  ).then((r) => r.html);
}

export function saveCanned(id: string | null, input: CannedInput): Promise<unknown> {
  return id
    ? apiSend('PUT', `/api/v1/canned-responses/${id}`, input)
    : apiSend('POST', '/api/v1/canned-responses', input, z.object({ id: z.string() }));
}

export function deleteCanned(id: string): Promise<unknown> {
  return apiSend('DELETE', `/api/v1/canned-responses/${id}`);
}

/** `{{requester.firstName}}` … for the help text. */
export const placeholderList = (): string => CANNED_PLACEHOLDERS.map((p) => `{{${p}}}`).join(', ');

/** Case-insensitive title filter for the picker. */
export function filterCanned<T extends { title: string }>(items: readonly T[], term: string): T[] {
  const needle = term.trim().toLowerCase();
  return needle === '' ? [...items] : items.filter((i) => i.title.toLowerCase().includes(needle));
}
