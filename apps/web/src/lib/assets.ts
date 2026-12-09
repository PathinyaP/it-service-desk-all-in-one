import {
  ASSET_CUSTOM_COLUMN_PREFIX,
  ASSET_IMPORT_COLUMNS,
  assetDetailSchema,
  assetImportResultSchema,
  assetSummarySchema,
  assetTypeSchema,
  type AssetDetail,
  type AssetImportRequest,
  type AssetInput,
  type AssetListQuery,
  type AssetType,
  type AssetTypeInput,
} from '@itdesk/shared';
import { queryOptions } from '@tanstack/react-query';
import { z } from 'zod';
import { apiGet, apiSend } from './api.ts';
import { queryString } from './kb.ts';

// Assets (FR-AST): types, assets, ticket links, CSV import/export.

export const assetTypesQuery = queryOptions({
  queryKey: ['asset-types'],
  queryFn: ({ signal }) => apiGet('/api/v1/asset-types', z.array(assetTypeSchema), signal),
  staleTime: 60_000,
});

export const assetsQuery = (filter: AssetListQuery) =>
  queryOptions({
    queryKey: ['assets', filter],
    queryFn: ({ signal }) =>
      apiGet(`/api/v1/assets?${queryString({ ...filter })}`, z.array(assetSummarySchema), signal),
  });

export const assetQuery = (id: string) =>
  queryOptions({
    queryKey: ['assets', id],
    queryFn: ({ signal }) => apiGet(`/api/v1/assets/${id}`, assetDetailSchema, signal),
  });

export const ticketAssetsQuery = (ticketId: string) =>
  queryOptions({
    queryKey: ['ticket-assets', ticketId],
    queryFn: ({ signal }) =>
      apiGet(`/api/v1/tickets/${ticketId}/assets`, z.array(assetSummarySchema), signal),
  });

/** Download link for the CSV export with the list's filters. */
export function exportUrl(filter: AssetListQuery): string {
  return `/api/v1/assets/export?${queryString({ ...filter })}`;
}

const created = z.object({ id: z.string() });

export async function saveAsset(id: string | null, input: AssetInput): Promise<string> {
  if (id) {
    await apiSend('PUT', `/api/v1/assets/${id}`, input);
    return id;
  }
  return (await apiSend('POST', '/api/v1/assets', input, created)).id;
}

export function deleteAsset(id: string): Promise<unknown> {
  return apiSend('DELETE', `/api/v1/assets/${id}`);
}

export async function saveAssetType(id: string | null, input: AssetTypeInput): Promise<unknown> {
  return id
    ? apiSend('PUT', `/api/v1/asset-types/${id}`, input)
    : apiSend('POST', '/api/v1/asset-types', input);
}

export function linkAsset(ticketId: string, assetId: string): Promise<unknown> {
  return apiSend('POST', `/api/v1/tickets/${ticketId}/assets`, { assetId });
}

export function unlinkAsset(ticketId: string, assetId: string): Promise<unknown> {
  return apiSend('DELETE', `/api/v1/tickets/${ticketId}/assets/${assetId}`);
}

export function importAssets(request: AssetImportRequest) {
  return apiSend('POST', '/api/v1/assets/import', request, assetImportResultSchema);
}

/** Form values of an existing asset, ready to send back with changes. */
export function assetInputOf(asset: AssetDetail): AssetInput {
  return {
    assetTag: asset.assetTag,
    name: asset.name,
    typeId: asset.typeId,
    status: asset.status,
    manufacturer: asset.manufacturer,
    model: asset.model,
    serialNumber: asset.serialNumber,
    assignedToId: asset.assignedTo?.id ?? null,
    locationId: asset.locationId,
    purchaseDate: asset.purchaseDate,
    warrantyEnd: asset.warrantyEnd,
    vendor: asset.vendor,
    vendorId: asset.vendorId,
    cost: asset.cost,
    currency: asset.currency ?? 'THB',
    notes: asset.notes,
    customFields: asset.customFields,
  };
}

/** Import columns: the fixed ones, then `cf.<key>` of every type's custom fields. */
export function importColumns(types: readonly AssetType[]): string[] {
  const keys = [...new Set(types.flatMap((t) => t.fields.map((f) => f.key)))].sort();
  return [...ASSET_IMPORT_COLUMNS, ...keys.map((k) => `${ASSET_CUSTOM_COLUMN_PREFIX}${k}`)];
}

const squash = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * First guess at the mapping: a header whose letters and digits match a column name (any case,
 * spaces and punctuation ignored, `cf.` optional for custom fields). The user can change it.
 */
export function guessMapping(
  header: readonly string[],
  columns: readonly string[],
): Record<string, string> {
  const mapping: Record<string, string> = {};
  for (const column of columns) {
    const plain = squash(column.replace(ASSET_CUSTOM_COLUMN_PREFIX, ''));
    const found = header.find((h) => squash(h) === squash(column) || squash(h) === plain);
    if (found !== undefined) mapping[column] = found;
  }
  return mapping;
}
