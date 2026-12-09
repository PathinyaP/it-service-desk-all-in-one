import {
  BUDGET_REPORTS,
  budgetReportQuerySchema,
  budgetReportSchema,
  EXPENSE_READABLE_REPORTS,
  type BudgetReportName,
} from '@itdesk/shared';
import type { FastifyInstance } from 'fastify';
import type { RouteDocs } from '../../core/openapi/docs.ts';
import { parseInput } from '../../core/validation.ts';
import type { RouteAccess } from '../rbac/guard.ts';
import type { BudgetReports } from './reports.ts';

const BUDGET: RouteAccess = { anyOf: ['budget.read', 'budget.manage', 'budget.approve'] };
const SPEND: RouteAccess = {
  anyOf: ['budget.read', 'budget.manage', 'budget.approve', 'expense.read', 'expense.manage'],
};
const doc = (docs: Omit<RouteDocs, 'tags'>): RouteDocs => ({ tags: ['budget'], ...docs });

const ABOUT: Record<BudgetReportName, [string, string]> = {
  'budget-vs-actual': [
    'Budget vs actual vs committed',
    'Active plan (with approved transfers) against RECORDED expenses of the year and open commitments; `groupBy` line, category, costCentre or month (month has no committed column); `spendType` keeps CAPEX or OPEX. Expenses without a line of the plan show as rows without `line`.',
  ],
  variance: [
    'Variance',
    'Each line of the active plan against the original (lowest approved) version, matched by category, cost centre and text, and the phased budget of the periods started so far against actuals.',
  ],
  forecast: [
    'Forecast to year end',
    'Per category and cost centre: actual + committed + charges of running recurring costs from tomorrow to the year end, against budget.',
  ],
  renewals: [
    'Renewals',
    'Recurring costs renewing within `days` (30/60/90) from today, with owner and amount.',
  ],
  'top-vendors': [
    'Top vendors',
    'RECORDED spend per vendor in the fiscal year and the last 12 months (top 50).',
  ],
  'cost-per-asset': [
    'Cost per asset',
    'Purchase cost, RECORDED expenses linked to the asset, and the yearly charges of running recurring costs.',
  ],
  'cost-per-system': [
    'Cost per system',
    'Budget of lines linked to the system, RECORDED expenses on those lines, and yearly charges of running recurring costs.',
  ],
};

export function registerBudgetReportRoutes(app: FastifyInstance, reports: BudgetReports): void {
  for (const name of BUDGET_REPORTS) {
    const [summary, description] = ABOUT[name];
    app.get(
      `/api/v1/budget-reports/${name}`,
      {
        config: {
          access: EXPENSE_READABLE_REPORTS.includes(name) ? SPEND : BUDGET,
          docs: doc({
            summary,
            description: `${description} Base currency. With \`format=csv\` the same rows come as a CSV file.`,
            query: budgetReportQuerySchema,
            responses: { 200: { description: 'Report', schema: budgetReportSchema } },
          }),
        },
      },
      async (request, reply) => {
        const query = parseInput(budgetReportQuerySchema, request.query);
        const report = await reports.build(name, query);
        if (query.format === 'json') return report;
        return reply
          .header('content-type', 'text/csv; charset=utf-8')
          .header('content-disposition', `attachment; filename="budget-${name}.csv"`)
          .send(reports.csv(report));
      },
    );
  }
}
