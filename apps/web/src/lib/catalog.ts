import {
  catalogItemSchema,
  catalogSystemSchema,
  contentTranslationSchema,
  itemTranslationSchema,
  personSchema,
  portalCatalogItemDetailSchema,
  portalCatalogSchema,
  serviceSchema,
  type FormField,
  type FormFieldType,
} from '@itdesk/shared';
import { queryOptions } from '@tanstack/react-query';
import { z } from 'zod';
import { apiGet } from './api.ts';

// Service catalogue: admin lists, portal view, and pure helpers of the form builder.

export const servicesQuery = queryOptions({
  queryKey: ['services'],
  queryFn: ({ signal }) => apiGet('/api/v1/services', z.array(serviceSchema), signal),
  staleTime: 60_000,
});

export const catalogItemsQuery = queryOptions({
  queryKey: ['catalog-items'],
  queryFn: ({ signal }) => apiGet('/api/v1/catalog-items', z.array(catalogItemSchema), signal),
});

export const catalogItemQuery = (id: string) =>
  queryOptions({
    queryKey: ['catalog-items', id],
    queryFn: ({ signal }) => apiGet(`/api/v1/catalog-items/${id}`, catalogItemSchema, signal),
  });

/** `base` is `/api/v1/services/<id>` or `/api/v1/catalog-items/<id>`. */
export const translationsQuery = (base: string) =>
  queryOptions({
    queryKey: ['translations', base],
    queryFn: ({ signal }) =>
      apiGet(
        `${base}/translations`,
        z.array(
          contentTranslationSchema.extend({
            formLabels: itemTranslationSchema.shape.formLabels.optional(),
          }),
        ),
        signal,
      ),
  });

const localeQuery = (locale: string) => `locale=${encodeURIComponent(locale)}`;

export const portalCatalogQuery = (locale: string) =>
  queryOptions({
    queryKey: ['catalog', locale],
    queryFn: ({ signal }) =>
      apiGet(`/api/v1/catalog?${localeQuery(locale)}`, portalCatalogSchema, signal),
  });

export const portalItemQuery = (id: string, locale: string) =>
  queryOptions({
    queryKey: ['catalog', locale, id],
    queryFn: ({ signal }) =>
      apiGet(
        `/api/v1/catalog/items/${id}?${localeQuery(locale)}`,
        portalCatalogItemDetailSchema,
        signal,
      ),
  });

export const peopleQuery = (search: string) =>
  queryOptions({
    queryKey: ['catalog-people', search],
    queryFn: ({ signal }) =>
      apiGet(
        `/api/v1/catalog/people?search=${encodeURIComponent(search)}`,
        z.array(personSchema),
        signal,
      ),
  });

export const catalogSystemsQuery = queryOptions({
  queryKey: ['catalog-systems'],
  queryFn: ({ signal }) => apiGet('/api/v1/catalog/systems', z.array(catalogSystemSchema), signal),
  staleTime: 60_000,
});

/** A new field of `type` with a key not used yet (`text1`, `text2` …). */
export function newField(
  type: FormFieldType,
  fields: readonly FormField[],
  label: string,
): FormField {
  const keys = new Set(fields.map((f) => f.key));
  let n = 1;
  while (keys.has(`${type}${String(n)}`)) n += 1;
  const choice = type === 'select' || type === 'multiselect';
  return {
    key: `${type}${String(n)}`,
    type,
    label,
    help: '',
    required: false,
    options: choice ? [{ value: 'option1', label }] : [],
    showIf: null,
  };
}

/** Swap a field with its neighbour (`delta` -1 up, +1 down); out of range leaves the list as is. */
export function moveField<T>(list: readonly T[], index: number, delta: -1 | 1): T[] {
  const target = index + delta;
  if (target < 0 || target >= list.length) return [...list];
  const out = [...list];
  [out[index], out[target]] = [out[target] as T, out[index] as T];
  return out;
}

/** Field key → first message, from client checks (`key`) or the server (`answers.key`). */
export function fieldErrors(
  issues: readonly { path: string | readonly PropertyKey[]; message: string }[],
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of issues) {
    const path = typeof issue.path === 'string' ? issue.path.split('.') : issue.path.map(String);
    const key = path[0] === 'answers' ? path[1] : path[0];
    if (key !== undefined && !(key in out)) out[key] = issue.message;
  }
  return out;
}
