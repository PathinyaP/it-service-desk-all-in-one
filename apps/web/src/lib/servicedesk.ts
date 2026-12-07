import {
  categorySchema,
  priorityMatrixSchema,
  settingViewSchema,
  ticketStatusSchema,
  type Category,
} from '@itdesk/shared';
import { queryOptions } from '@tanstack/react-query';
import { z } from 'zod';
import { apiGet } from './api.ts';

// Service desk lists: statuses, categories, priority matrix, ticket settings.

export const statusesQuery = queryOptions({
  queryKey: ['ticket-statuses'],
  queryFn: ({ signal }) => apiGet('/api/v1/ticket-statuses', z.array(ticketStatusSchema), signal),
  staleTime: 60_000,
});

export const categoriesQuery = queryOptions({
  queryKey: ['categories'],
  queryFn: ({ signal }) => apiGet('/api/v1/categories', z.array(categorySchema), signal),
  staleTime: 60_000,
});

export const priorityMatrixQuery = queryOptions({
  queryKey: ['priority-matrix'],
  queryFn: ({ signal }) => apiGet('/api/v1/priority-matrix', priorityMatrixSchema, signal),
});

export const settingsQuery = queryOptions({
  queryKey: ['settings'],
  queryFn: ({ signal }) => apiGet('/api/v1/settings', z.array(settingViewSchema), signal),
});

/** "Hardware › Laptop › Battery" for a category id. */
export function categoryPath(categories: readonly Category[], id: string | null): string {
  if (!id) return '';
  const byId = new Map(categories.map((c) => [c.id, c]));
  const names: string[] = [];
  let current = byId.get(id);
  while (current && names.length < 5) {
    names.unshift(current.name);
    current = current.parentId ? byId.get(current.parentId) : undefined;
  }
  return names.join(' › ');
}

/** `[id, path]` options for a category picker (active ones, plus `keep` if it is inactive). */
export function categoryOptions(
  categories: readonly Category[],
  keep: string | null = null,
): [string, string][] {
  return categories
    .filter((c) => c.isActive || c.id === keep)
    .map((c) => [c.id, categoryPath(categories, c.id)]);
}

/** Resolution codes from the comma-separated text box: trimmed, upper-case, no blanks or repeats. */
export function parseCodes(text: string): string[] {
  return [
    ...new Set(
      text
        .split(/[,\n]/)
        .map((code) => code.trim().toUpperCase().replace(/\s+/g, '_'))
        .filter((code) => code !== ''),
    ),
  ];
}
