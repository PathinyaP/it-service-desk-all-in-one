import {
  accessImportResultSchema,
  leaverCheckSchema,
  systemAccountDetailSchema,
  systemAccountSummarySchema,
  systemDetailSchema,
  systemSummarySchema,
  ticketAccessGrantSchema,
  ticketPageSchema,
  type AccessGrantInput,
  type AccessImportRequest,
  type AccessReport,
  type AccessRevokeInput,
  type SystemAccountDetail,
  type SystemAccountInput,
  type SystemAccountListQuery,
  type SystemDetail,
  type SystemInput,
  type SystemListQuery,
  type SystemRoleInput,
} from '@itdesk/shared';
import { queryOptions } from '@tanstack/react-query';
import { z } from 'zod';
import { apiGet, apiSend } from './api.ts';
import { queryString } from './kb.ts';

// IT audit (docs/11-it-audit.md): system register, roles, accounts, grants.

export const systemsQuery = (filter: SystemListQuery) =>
  queryOptions({
    queryKey: ['systems', filter],
    queryFn: ({ signal }) =>
      apiGet(`/api/v1/systems?${queryString({ ...filter })}`, z.array(systemSummarySchema), signal),
  });

export const systemQuery = (id: string) =>
  queryOptions({
    queryKey: ['systems', id],
    queryFn: ({ signal }) => apiGet(`/api/v1/systems/${id}`, systemDetailSchema, signal),
  });

export const accountsQuery = (filter: SystemAccountListQuery) =>
  queryOptions({
    queryKey: ['system-accounts', filter],
    queryFn: ({ signal }) =>
      apiGet(
        `/api/v1/system-accounts?${queryString({ ...filter })}`,
        z.array(systemAccountSummarySchema),
        signal,
      ),
  });

export const accountQuery = (id: string) =>
  queryOptions({
    queryKey: ['system-accounts', id],
    queryFn: ({ signal }) =>
      apiGet(`/api/v1/system-accounts/${id}`, systemAccountDetailSchema, signal),
  });

export const ticketAccessQuery = (ticketId: string) =>
  queryOptions({
    queryKey: ['ticket-access', ticketId],
    queryFn: ({ signal }) =>
      apiGet(`/api/v1/tickets/${ticketId}/access-grants`, z.array(ticketAccessGrantSchema), signal),
  });

export const leaverCheckQuery = (ticketId: string) =>
  queryOptions({
    queryKey: ['ticket-access', ticketId, 'leaver'],
    queryFn: ({ signal }) =>
      apiGet(`/api/v1/tickets/${ticketId}/leaver-check`, leaverCheckSchema, signal),
  });

const created = z.object({ id: z.string() });

export async function saveSystem(id: string | null, input: SystemInput): Promise<string> {
  if (id) {
    await apiSend('PUT', `/api/v1/systems/${id}`, input);
    return id;
  }
  return (await apiSend('POST', '/api/v1/systems', input, created)).id;
}

export function deleteSystem(id: string): Promise<unknown> {
  return apiSend('DELETE', `/api/v1/systems/${id}`);
}

export function saveRole(
  systemId: string,
  roleId: string | null,
  input: SystemRoleInput,
): Promise<unknown> {
  return roleId
    ? apiSend('PUT', `/api/v1/system-roles/${roleId}`, input)
    : apiSend('POST', `/api/v1/systems/${systemId}/roles`, input);
}

export function deleteRole(id: string): Promise<unknown> {
  return apiSend('DELETE', `/api/v1/system-roles/${id}`);
}

export async function saveAccount(id: string | null, input: SystemAccountInput): Promise<string> {
  if (id) {
    await apiSend('PUT', `/api/v1/system-accounts/${id}`, input);
    return id;
  }
  return (await apiSend('POST', '/api/v1/system-accounts', input, created)).id;
}

export function deleteAccount(id: string): Promise<unknown> {
  return apiSend('DELETE', `/api/v1/system-accounts/${id}`);
}

export function grantAccess(input: AccessGrantInput): Promise<unknown> {
  return apiSend('POST', '/api/v1/access-grants', input);
}

export function revokeAccess(id: string, input: AccessRevokeInput): Promise<unknown> {
  return apiSend('POST', `/api/v1/access-grants/${id}/revoke`, input);
}

/** Form values of an existing system, ready to send back with changes. */
export function systemInputOf(s: SystemDetail): SystemInput {
  return {
    name: s.name,
    code: s.code,
    category: s.category,
    businessOwnerId: s.businessOwner?.id ?? null,
    technicalTeamId: s.technicalTeam?.id ?? null,
    criticality: s.criticality,
    dataClassification: s.dataClassification,
    hosting: s.hosting,
    authentication: s.authentication,
    reviewFrequencyMonths: s.reviewFrequencyMonths,
    privilegedReviewFrequencyMonths: s.privilegedReviewFrequencyMonths,
    status: s.status,
    notes: s.notes,
  };
}

/** Form values of an existing account. */
export function accountInputOf(a: SystemAccountDetail): SystemAccountInput {
  return {
    systemId: a.systemId,
    accountName: a.accountName,
    type: a.type,
    userId: a.user?.id ?? null,
    ownerUserId: a.owner?.id ?? null,
    status: a.status,
    lastLoginAt: a.lastLoginAt,
    expiresAt: a.expiresAt,
  };
}

/** One line for a history entry: the action without its `access.` prefix plus the main name. */
export function historySubject(details: unknown): string {
  if (typeof details !== 'object' || details === null) return '';
  const d = details as Record<string, unknown>;
  const parts = [d['accountName'], d['roleName'] ?? d['name']].filter(
    (v): v is string => typeof v === 'string' && v !== '',
  );
  return parts.join(' · ');
}

/**
 * Ticket id for a ticket number typed by the user (exact match, any case), or null. Uses the
 * ticket list, so it finds only tickets the caller may see.
 */
export async function ticketIdByNumber(number: string): Promise<string | null> {
  const wanted = number.trim().toUpperCase();
  const page = await apiGet(
    `/api/v1/tickets?${queryString({ search: wanted, pageSize: 20 })}`,
    ticketPageSchema,
  );
  return page.items.find((t) => t.number.toUpperCase() === wanted)?.id ?? null;
}

export function importAccess(request: AccessImportRequest) {
  return apiSend('POST', '/api/v1/access-imports', request, accessImportResultSchema);
}

// --- reports (docs/11 §4) ---

export type ReportFilter = Readonly<Record<string, string>>;

export const accessReportQuery = <T>(
  report: AccessReport,
  filter: ReportFilter,
  schema: z.ZodType<T>,
) =>
  queryOptions({
    queryKey: ['access-reports', report, filter],
    queryFn: ({ signal }) =>
      apiGet(`/api/v1/access-reports/${report}?${queryString({ ...filter })}`, schema, signal),
  });

/** The same report as a CSV download. */
export function accessReportCsvUrl(report: AccessReport, filter: ReportFilter): string {
  return `/api/v1/access-reports/${report}?${queryString({ ...filter, format: 'csv' })}`;
}
