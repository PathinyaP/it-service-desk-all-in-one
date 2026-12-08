import {
  approvalChainSchema,
  approvalDetailSchema,
  approvalSchema,
  type ApprovalDecision,
  type ApprovalListQuery,
} from '@itdesk/shared';
import { queryOptions } from '@tanstack/react-query';
import { z } from 'zod';
import { apiGet, apiSend } from './api.ts';
import { queryString } from './kb.ts';

// Approvals (FR-APR-1..3): chains (admin), my approvals, emailed links, a ticket's approvals.

export const approvalChainsQuery = queryOptions({
  queryKey: ['approval-chains'],
  queryFn: ({ signal }) => apiGet('/api/v1/approval-chains', z.array(approvalChainSchema), signal),
});

export const myApprovalsQuery = (filter: ApprovalListQuery) =>
  queryOptions({
    queryKey: ['approvals', filter],
    queryFn: ({ signal }) =>
      apiGet(`/api/v1/approvals?${queryString({ ...filter })}`, z.array(approvalSchema), signal),
  });

export const approvalQuery = (id: string) =>
  queryOptions({
    queryKey: ['approvals', id],
    queryFn: ({ signal }) => apiGet(`/api/v1/approvals/${id}`, approvalDetailSchema, signal),
  });

export const approvalLinkQuery = (token: string) =>
  queryOptions({
    queryKey: ['approval-links', token],
    queryFn: ({ signal }) =>
      apiGet(`/api/v1/approval-links/${token}`, approvalDetailSchema, signal),
    retry: false,
  });

export const ticketApprovalsQuery = (ticketId: string) =>
  queryOptions({
    queryKey: ['ticket-approvals', ticketId],
    queryFn: ({ signal }) =>
      apiGet(`/api/v1/tickets/${ticketId}/approvals`, z.array(approvalSchema), signal),
  });

export function decideApproval(id: string, input: ApprovalDecision): Promise<unknown> {
  return apiSend('POST', `/api/v1/approvals/${id}/decision`, input);
}

export function decideByLink(token: string, input: ApprovalDecision): Promise<unknown> {
  return apiSend('POST', `/api/v1/approval-links/${token}/decision`, input);
}
