import {
  accessReviewDetailSchema,
  accessReviewItemSchema,
  accessReviewSummarySchema,
  type AccessReviewDecideInput,
  type AccessReviewInput,
} from '@itdesk/shared';
import { queryOptions } from '@tanstack/react-query';
import { z } from 'zod';
import { apiGet, apiSend } from './api.ts';

// Access review campaigns (docs/11 §3.2).

export const reviewsQuery = queryOptions({
  queryKey: ['access-reviews'],
  queryFn: ({ signal }) =>
    apiGet('/api/v1/access-reviews', z.array(accessReviewSummarySchema), signal),
});

export const reviewQuery = (id: string) =>
  queryOptions({
    queryKey: ['access-reviews', id],
    queryFn: ({ signal }) =>
      apiGet(`/api/v1/access-reviews/${id}`, accessReviewDetailSchema, signal),
  });

export const myReviewsQuery = queryOptions({
  queryKey: ['my-access-reviews'],
  queryFn: ({ signal }) =>
    apiGet('/api/v1/my-access-reviews', z.array(accessReviewItemSchema), signal),
});

export async function saveReview(id: string | null, input: AccessReviewInput): Promise<string> {
  if (id) {
    await apiSend('PUT', `/api/v1/access-reviews/${id}`, input);
    return id;
  }
  return (await apiSend('POST', '/api/v1/access-reviews', input, z.object({ id: z.string() }))).id;
}

export function reviewAction(id: string, action: 'start' | 'cancel' | 'close') {
  return apiSend('POST', `/api/v1/access-reviews/${id}/${action}`);
}

export function decideReviews(input: AccessReviewDecideInput) {
  return apiSend('POST', '/api/v1/access-review-decisions', input);
}

export const evidenceUrl = (id: string) => `/api/v1/access-reviews/${id}/evidence`;
