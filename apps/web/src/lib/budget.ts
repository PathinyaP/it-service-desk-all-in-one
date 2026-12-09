import {
  budgetPlanDetailSchema,
  budgetPlanSummarySchema,
  costCategorySchema,
  vendorSchema,
} from '@itdesk/shared';
import { queryOptions } from '@tanstack/react-query';
import { z } from 'zod';
import { apiGet } from './api.ts';

// Queries of the IT budget pages (docs/12-it-budget.md). Keys are the resource names so the
// admin lists (`useCrud`) invalidate them after a change.

export const costCategoriesQuery = queryOptions({
  queryKey: ['cost-categories'],
  queryFn: ({ signal }) => apiGet('/api/v1/cost-categories', z.array(costCategorySchema), signal),
});

export const budgetPlansQuery = queryOptions({
  queryKey: ['budget-plans'],
  queryFn: ({ signal }) => apiGet('/api/v1/budget-plans', z.array(budgetPlanSummarySchema), signal),
});

export const budgetPlanQuery = (id: string) =>
  queryOptions({
    queryKey: ['budget-plans', id],
    queryFn: ({ signal }) => apiGet(`/api/v1/budget-plans/${id}`, budgetPlanDetailSchema, signal),
  });

export const vendorsQuery = queryOptions({
  queryKey: ['vendors'],
  queryFn: ({ signal }) => apiGet('/api/v1/vendors', z.array(vendorSchema), signal),
});
