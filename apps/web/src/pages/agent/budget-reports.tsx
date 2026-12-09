import {
  BUDGET_REPORT_GROUPS,
  BUDGET_REPORTS,
  budgetReportSchema,
  EXPENSE_READABLE_REPORTS,
  type BudgetReportGroup,
  type BudgetReportName,
} from '@itdesk/shared';
import { useQuery } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { useState } from 'react';
import { DataTable, PageHeader, SelectField, td, th } from '@/components/admin';
import { Field } from '@/components/field';
import { FormError } from '@/components/form-error';
import { Button } from '@/components/ui/button';
import { apiGet } from '@/lib/api';
import { t } from '@/lib/i18n';
import { queryString } from '@/lib/kb';
import { useSession } from '@/lib/session';

// Agent → Budget reports (docs/12-it-budget.md §4): one table per report, each as CSV too.

const REPORT: Record<BudgetReportName, () => string> = {
  'budget-vs-actual': () => t('common:budgetReport.name.budget-vs-actual'),
  variance: () => t('common:budgetReport.name.variance'),
  forecast: () => t('common:budgetReport.name.forecast'),
  renewals: () => t('common:budgetReport.name.renewals'),
  'top-vendors': () => t('common:budgetReport.name.top-vendors'),
  'cost-per-asset': () => t('common:budgetReport.name.cost-per-asset'),
  'cost-per-system': () => t('common:budgetReport.name.cost-per-system'),
};
const GROUP: Record<BudgetReportGroup, () => string> = {
  line: () => t('common:budgetReport.group.line'),
  category: () => t('common:budgetReport.group.category'),
  costCentre: () => t('common:budgetReport.group.costCentre'),
  month: () => t('common:budgetReport.group.month'),
};
const COLUMN: Record<string, () => string> = {
  category: () => t('common:budgetReport.column.category'),
  costCentre: () => t('common:budgetReport.column.costCentre'),
  line: () => t('common:budgetReport.column.line'),
  spendType: () => t('common:budgetReport.column.spendType'),
  period: () => t('common:budgetReport.column.period'),
  budget: () => t('common:budgetReport.column.budget'),
  actual: () => t('common:budgetReport.column.actual'),
  committed: () => t('common:budgetReport.column.committed'),
  available: () => t('common:budgetReport.column.available'),
  usedPercent: () => t('common:budgetReport.column.usedPercent'),
  original: () => t('common:budgetReport.column.original'),
  current: () => t('common:budgetReport.column.current'),
  change: () => t('common:budgetReport.column.change'),
  ytdBudget: () => t('common:budgetReport.column.ytdBudget'),
  ytdActual: () => t('common:budgetReport.column.ytdActual'),
  ytdVariance: () => t('common:budgetReport.column.ytdVariance'),
  recurring: () => t('common:budgetReport.column.recurring'),
  forecast: () => t('common:budgetReport.column.forecast'),
  variance: () => t('common:budgetReport.column.variance'),
  renewalDate: () => t('common:budgetReport.column.renewalDate'),
  name: () => t('common:budgetReport.column.name'),
  vendor: () => t('common:budgetReport.column.vendor'),
  owner: () => t('common:budgetReport.column.owner'),
  frequency: () => t('common:budgetReport.column.frequency'),
  amount: () => t('common:budgetReport.column.amount'),
  currency: () => t('common:budgetReport.column.currency'),
  amountBase: () => t('common:budgetReport.column.amountBase'),
  autoRenew: () => t('common:budgetReport.column.autoRenew'),
  status: () => t('common:budgetReport.column.status'),
  fySpend: () => t('common:budgetReport.column.fySpend'),
  last12Months: () => t('common:budgetReport.column.last12Months'),
  assetTag: () => t('common:budgetReport.column.assetTag'),
  asset: () => t('common:budgetReport.column.asset'),
  purchaseCost: () => t('common:budgetReport.column.purchaseCost'),
  expenses: () => t('common:budgetReport.column.expenses'),
  spentToDate: () => t('common:budgetReport.column.spentToDate'),
  recurringPerYear: () => t('common:budgetReport.column.recurringPerYear'),
  system: () => t('common:budgetReport.column.system'),
};
const NUMERIC = /^-?\d+(\.\d+)?$/;
const format = (value: string | number | null) =>
  typeof value === 'number'
    ? String(value)
    : value !== null && NUMERIC.test(value) && value.includes('.')
      ? new Intl.NumberFormat(undefined, { minimumFractionDigits: 2 }).format(Number(value))
      : (value ?? '');

export function BudgetReportsPage(): React.JSX.Element {
  const held = new Set(useSession().permissions);
  const budget = ['budget.read', 'budget.manage', 'budget.approve'].some((p) => held.has(p));
  const reports = BUDGET_REPORTS.filter((r) => budget || EXPENSE_READABLE_REPORTS.includes(r));
  const [report, setReport] = useState<BudgetReportName>(reports[0] ?? 'renewals');
  const [filter, setFilter] = useState({
    fiscalYear: '',
    groupBy: 'line',
    spendType: '',
    days: '90',
  });
  const params = {
    fiscalYear: filter.fiscalYear,
    ...(report === 'budget-vs-actual'
      ? { groupBy: filter.groupBy, spendType: filter.spendType }
      : {}),
    ...(report === 'renewals' ? { days: filter.days } : {}),
  };
  const url = `/api/v1/budget-reports/${report}?${queryString(params)}`;
  const data = useQuery({
    queryKey: ['budget-reports', report, params],
    queryFn: ({ signal }) => apiGet(url, budgetReportSchema, signal),
  });
  const set = (patch: Partial<typeof filter>) => {
    setFilter((f) => ({ ...f, ...patch }));
  };
  const columns = data.data?.columns ?? [];
  return (
    <section className="grid gap-4 p-4">
      <PageHeader
        title={t('common:budgetReport.title')}
        actions={
          <Button variant="outline" asChild>
            <a
              href={`/api/v1/budget-reports/${report}?${queryString({ ...params, format: 'csv' })}`}
              download
            >
              <Download aria-hidden="true" />
              {t('common:access.report.csv')}
            </a>
          </Button>
        }
      />
      <div className="grid max-w-5xl gap-3 sm:grid-cols-4">
        <SelectField
          label={t('common:budgetReport.report')}
          value={report}
          options={reports.map((r) => [r, REPORT[r]()] as const)}
          onChange={(e) => {
            setReport(e.target.value as BudgetReportName);
          }}
        />
        {report === 'renewals' ? (
          <SelectField
            label={t('common:budgetReport.days')}
            value={filter.days}
            options={['30', '60', '90'].map(
              (d) => [d, t('common:budgetReport.nextDays', { days: d })] as const,
            )}
            onChange={(e) => {
              set({ days: e.target.value });
            }}
          />
        ) : (
          <Field
            label={t('common:budget.fiscalYear')}
            hint={data.data?.fiscalYear ? `FY${String(data.data.fiscalYear)}` : undefined}
            type="number"
            min={2000}
            max={2100}
            value={filter.fiscalYear}
            onChange={(e) => {
              set({ fiscalYear: e.target.value });
            }}
          />
        )}
        {report === 'budget-vs-actual' ? (
          <>
            <SelectField
              label={t('common:budgetReport.groupBy')}
              value={filter.groupBy}
              options={BUDGET_REPORT_GROUPS.map((g) => [g, GROUP[g]()] as const)}
              onChange={(e) => {
                set({ groupBy: e.target.value });
              }}
            />
            <SelectField
              label={t('common:budgetReport.column.spendType')}
              value={filter.spendType}
              options={[
                ['', t('common:budgetReport.allSpend')],
                ['CAPEX', 'CAPEX'],
                ['OPEX', 'OPEX'],
              ]}
              onChange={(e) => {
                set({ spendType: e.target.value });
              }}
            />
          </>
        ) : null}
      </div>
      <FormError error={data.error} />
      {data.data ? (
        <p className="text-sm text-muted-foreground">
          {t('common:budgetReport.currency', { currency: data.data.baseCurrency })}
        </p>
      ) : null}
      {data.data?.rows.length === 0 ? (
        <p className="text-muted-foreground">{t('common:budgetReport.empty')}</p>
      ) : null}
      {data.data && data.data.rows.length > 0 ? (
        <DataTable label={REPORT[report]()}>
          <thead>
            <tr>
              {columns.map((c) => (
                <th key={c} className={th}>
                  {COLUMN[c]?.() ?? c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.data.rows.map((row, i) => (
              <tr key={i}>
                {columns.map((c) => (
                  <td key={c} className={`${td} tabular-nums`}>
                    {format(row[c] ?? null)}
                  </td>
                ))}
              </tr>
            ))}
            {data.data.totals ? (
              <tr className="font-medium">
                {columns.map((c, i) => (
                  <td key={c} className={`${td} tabular-nums`}>
                    {i === 0
                      ? t('common:budgetReport.total')
                      : format(data.data.totals?.[c] ?? null)}
                  </td>
                ))}
              </tr>
            ) : null}
          </tbody>
        </DataTable>
      ) : null}
    </section>
  );
}
