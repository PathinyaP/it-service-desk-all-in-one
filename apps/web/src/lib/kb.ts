import {
  kbArticleDetailSchema,
  kbArticleSummarySchema,
  kbCategorySchema,
  kbReadArticleSchema,
  kbReadSummarySchema,
  kbVersionSchema,
  type KbArticleInput,
  type KbStatus,
  type KbTranslationInput,
} from '@itdesk/shared';
import { queryOptions } from '@tanstack/react-query';
import { z } from 'zod';
import { apiGet, apiSend } from './api.ts';

// Knowledge base (FR-KB): reading in the portal and desk, writing and publishing in the desk.

/** Query string without empty values. */
export function queryString(params: Readonly<Record<string, string | number | undefined>>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') search.set(key, String(value));
  }
  return search.toString();
}

/** Tags typed as "vpn, wifi" → ["vpn", "wifi"]. */
export function parseTags(text: string): string[] {
  return text
    .split(',')
    .map((tag) => tag.trim())
    .filter((tag) => tag !== '');
}

export const kbCategoriesQuery = queryOptions({
  queryKey: ['kb-categories'],
  queryFn: ({ signal }) => apiGet('/api/v1/kb-categories', z.array(kbCategorySchema), signal),
  staleTime: 60_000,
});

export interface KbReadQuery {
  search?: string;
  categoryId?: string | undefined;
  locale?: string;
  limit?: number;
}

export const kbReadListQuery = (query: KbReadQuery) =>
  queryOptions({
    queryKey: ['kb', 'read', query],
    queryFn: ({ signal }) =>
      apiGet(`/api/v1/kb?${queryString({ ...query })}`, z.array(kbReadSummarySchema), signal),
  });

export const kbReadArticleQuery = (id: string, locale: string) =>
  queryOptions({
    queryKey: ['kb', 'read', id, locale],
    queryFn: ({ signal }) =>
      apiGet(`/api/v1/kb/${id}?${queryString({ locale })}`, kbReadArticleSchema, signal),
  });

export const kbArticlesQuery = (filter: { search?: string; status?: KbStatus | '' }) =>
  queryOptions({
    queryKey: ['kb-articles', filter],
    queryFn: ({ signal }) =>
      apiGet(`/api/v1/kb-articles?${queryString(filter)}`, z.array(kbArticleSummarySchema), signal),
  });

export const kbArticleQuery = (id: string) =>
  queryOptions({
    queryKey: ['kb-articles', id],
    queryFn: ({ signal }) => apiGet(`/api/v1/kb-articles/${id}`, kbArticleDetailSchema, signal),
  });

export const kbVersionsQuery = (id: string) =>
  queryOptions({
    queryKey: ['kb-articles', id, 'versions'],
    queryFn: ({ signal }) =>
      apiGet(`/api/v1/kb-articles/${id}/versions`, z.array(kbVersionSchema), signal),
  });

const created = z.object({ id: z.string() });

export async function saveArticle(id: string | null, input: KbArticleInput): Promise<string> {
  if (id) {
    await apiSend('PUT', `/api/v1/kb-articles/${id}`, input);
    return id;
  }
  return (await apiSend('POST', '/api/v1/kb-articles', input, created)).id;
}

export function setArticleStatus(id: string, status: KbStatus): Promise<unknown> {
  return apiSend('POST', `/api/v1/kb-articles/${id}/status`, { status });
}

export function deleteArticle(id: string): Promise<unknown> {
  return apiSend('DELETE', `/api/v1/kb-articles/${id}`);
}

export function saveTranslation(
  id: string,
  locale: string,
  input: KbTranslationInput,
): Promise<unknown> {
  return apiSend('PUT', `/api/v1/kb-articles/${id}/translations/${locale}`, input);
}

export function deleteTranslation(id: string, locale: string): Promise<unknown> {
  return apiSend('DELETE', `/api/v1/kb-articles/${id}/translations/${locale}`);
}

export async function articleFromTicket(ticketId: string): Promise<string> {
  return (await apiSend('POST', '/api/v1/kb-articles/from-ticket', { ticketId }, created)).id;
}

export function sendFeedback(id: string, helpful: boolean): Promise<unknown> {
  return apiSend('POST', `/api/v1/kb/${id}/feedback`, { helpful });
}
