import {
  budgetPlanDetailSchema,
  commitmentSchema,
  budgetPlanSummarySchema,
  costCategorySchema,
  expenseDetailSchema,
  expenseLineOptionSchema,
  expenseSchema,
  expenseSettingsSchema,
  recurringCostSchema,
  vendorSchema,
  type ExpenseListQuery,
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

export const expensesQuery = (filters: Partial<ExpenseListQuery>) =>
  queryOptions({
    queryKey: ['expenses', filters],
    queryFn: ({ signal }) => {
      const params = new URLSearchParams(
        Object.entries(filters).flatMap(([k, v]) => (v === '' ? [] : [[k, String(v)]])),
      );
      return apiGet(`/api/v1/expenses?${params.toString()}`, z.array(expenseSchema), signal);
    },
  });

export const expenseQuery = (id: string) =>
  queryOptions({
    queryKey: ['expenses', 'one', id],
    queryFn: ({ signal }) => apiGet(`/api/v1/expenses/${id}`, expenseDetailSchema, signal),
  });

export const expenseSettingsQuery = queryOptions({
  queryKey: ['expense-settings'],
  queryFn: ({ signal }) => apiGet('/api/v1/expense-settings', expenseSettingsSchema, signal),
});

export const expenseLinesQuery = (categoryId: string, departmentId: string, fiscalYear: number) =>
  queryOptions({
    queryKey: ['expenses', 'lines', categoryId, departmentId, fiscalYear],
    enabled: categoryId !== '' && departmentId !== '',
    queryFn: ({ signal }) =>
      apiGet(
        `/api/v1/expense-budget-lines?categoryId=${categoryId}&departmentId=${departmentId}&fiscalYear=${String(fiscalYear)}`,
        z.array(expenseLineOptionSchema),
        signal,
      ),
  });

/** Under `expenses` so recording an expense refreshes what is still held. */
export const commitmentsQuery = (ticketId: string) =>
  queryOptions({
    queryKey: ['expenses', 'commitments', ticketId],
    queryFn: ({ signal }) =>
      apiGet(`/api/v1/commitments?ticketId=${ticketId}`, z.array(commitmentSchema), signal),
  });

export const recurringCostsQuery = queryOptions({
  queryKey: ['recurring-costs'],
  queryFn: ({ signal }) =>
    apiGet('/api/v1/recurring-costs', z.array(recurringCostSchema), signal),
});
