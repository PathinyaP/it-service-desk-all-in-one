import {
  departmentSchema,
  locationSchema,
  roleSchema,
  teamDetailSchema,
  teamSchema,
  userDetailSchema,
  userPageSchema,
  USER_IMPORT_COLUMNS,
  type UserListQuery,
} from '@itdesk/shared';
import { queryOptions } from '@tanstack/react-query';
import { z } from 'zod';
import { apiGet } from './api.ts';

// Queries of the admin pages (people & organisation). Keys start with the resource so a change
// can invalidate everything about it (`['users']`, `['teams']` …).

export const departmentsQuery = queryOptions({
  queryKey: ['departments'],
  queryFn: ({ signal }) => apiGet('/api/v1/departments', z.array(departmentSchema), signal),
});

export const locationsQuery = queryOptions({
  queryKey: ['locations'],
  queryFn: ({ signal }) => apiGet('/api/v1/locations', z.array(locationSchema), signal),
});

export const teamsQuery = queryOptions({
  queryKey: ['teams'],
  queryFn: ({ signal }) => apiGet('/api/v1/teams', z.array(teamSchema), signal),
});

export function teamQuery(id: string) {
  return queryOptions({
    queryKey: ['teams', id],
    queryFn: ({ signal }) =>
      apiGet(`/api/v1/teams/${encodeURIComponent(id)}`, teamDetailSchema, signal),
  });
}

export const rolesQuery = queryOptions({
  queryKey: ['roles'],
  queryFn: ({ signal }) => apiGet('/api/v1/roles', z.array(roleSchema), signal),
});

export function roleQuery(id: string) {
  return queryOptions({
    queryKey: ['roles', id],
    queryFn: ({ signal }) => apiGet(`/api/v1/roles/${encodeURIComponent(id)}`, roleSchema, signal),
  });
}

/** `?a=1&b=x` from the set values only. */
export function toSearchParams(query: Readonly<Record<string, string | number | undefined>>) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== '') params.set(key, String(value));
  }
  const text = params.toString();
  return text ? `?${text}` : '';
}

/** The list filters as the page holds them (the schema's input types `page` as unknown: coerced). */
export type UserListFilters = Omit<UserListQuery, 'page' | 'pageSize'> & {
  page?: number;
  pageSize?: number;
};

export function usersQuery(query: UserListFilters) {
  return queryOptions({
    queryKey: ['users', 'list', query],
    queryFn: ({ signal }) =>
      apiGet(`/api/v1/users${toSearchParams({ ...query })}`, userPageSchema, signal),
    placeholderData: (previous) => previous,
  });
}

export function userQuery(id: string) {
  return queryOptions({
    queryKey: ['users', id],
    queryFn: ({ signal }) =>
      apiGet(`/api/v1/users/${encodeURIComponent(id)}`, userDetailSchema, signal),
  });
}

/** Number of pages for a total (at least 1). */
export function pageCount(total: number, pageSize: number): number {
  return Math.max(1, Math.ceil(total / pageSize));
}

/** A CSV template with every import column and one example row. */
export function importTemplate(): string {
  const example: Record<(typeof USER_IMPORT_COLUMNS)[number], string> = {
    email: 'somchai@example.com',
    displayName: 'Somchai K.',
    firstName: 'Somchai',
    lastName: 'K.',
    jobTitle: 'Accountant',
    phone: '',
    employeeId: 'E0042',
    department: 'FIN',
    location: 'HQ',
    manager: '',
    roles: 'requester',
    locale: 'en',
    timeZone: 'Asia/Bangkok',
    active: 'true',
  };
  return `${USER_IMPORT_COLUMNS.join(',')}\n${USER_IMPORT_COLUMNS.map((c) => example[c]).join(',')}\n`;
}

/** Permission keys grouped by module, in the order of `PERMISSIONS`. */
export function groupByModule<T extends { module: string }>(items: readonly T[]): [string, T[]][] {
  const groups = new Map<string, T[]>();
  for (const item of items) groups.set(item.module, [...(groups.get(item.module) ?? []), item]);
  return [...groups];
}
