import {
  BUDGET_IMPORT_COLUMNS,
  fromCents,
  periodMonth,
  spreadEvenly,
  toCents,
  type BudgetImportColumn,
  type BudgetImportRequest,
  type BudgetLine,
  type BudgetLineInput,
  type BudgetPlanCreate,
  type BudgetPlanDetail,
  type BudgetPlanStatus,
  type BudgetTransferInput,
  type BudgetTransferStatus,
  budgetImportResultSchema,
} from '@itdesk/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useId, useState } from 'react';
import { z } from 'zod';
import {
  Badge,
  CheckboxField,
  ConfirmDialog,
  DataTable,
  PageHeader,
  SelectField,
  td,
  th,
  UserPicker,
  type PickedUser,
} from '@/components/admin';
import { Field } from '@/components/field';
import { FormError } from '@/components/form-error';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { departmentsQuery } from '@/lib/admin';
import { apiSend } from '@/lib/api';
import { budgetPlanQuery, budgetPlansQuery, costCategoriesQuery } from '@/lib/budget';
import { t } from '@/lib/i18n';
import { useSession } from '@/lib/session';
import { readImportFile, type ImportFile } from './access';
import { RowActions } from '../admin/org';

// Agent → Budget planning (docs/12-it-budget.md §3.1): plans per year, lines with monthly
// phasing, approval, year lock, transfers and line import.

const STATUS: Record<BudgetPlanStatus, () => string> = {
  DRAFT: () => t('common:budget.status.DRAFT'),
  SUBMITTED: () => t('common:budget.status.SUBMITTED'),
  APPROVED: () => t('common:budget.status.APPROVED'),
  LOCKED: () => t('common:budget.status.LOCKED'),
};
const TRANSFER_STATUS: Record<BudgetTransferStatus, () => string> = {
  PENDING: () => t('common:budget.transfer.status.PENDING'),
  APPROVED: () => t('common:budget.transfer.status.APPROVED'),
  REJECTED: () => t('common:budget.transfer.status.REJECTED'),
};
const money = (amount: string) =>
  new Intl.NumberFormat(undefined, { minimumFractionDigits: 2 }).format(Number(amount));
const monthName = (month: number) =>
  new Intl.DateTimeFormat(undefined, { month: 'short', timeZone: 'UTC' }).format(
    new Date(Date.UTC(2000, month - 1, 1)),
  );

function useCan() {
  const held = new Set(useSession().permissions);
  return { manage: held.has('budget.manage'), approve: held.has('budget.approve') };
}

// --- plan list ---

export function BudgetPlansPage(): React.JSX.Element {
  const list = useQuery(budgetPlansQuery);
  const can = useCan();
  const [creating, setCreating] = useState(false);
  return (
    <section className="grid gap-4 p-4">
      <PageHeader
        title={t('common:budget.title')}
        actions={
          can.manage ? (
            <Button
              onClick={() => {
                setCreating(true);
              }}
            >
              {t('common:budget.newPlan')}
            </Button>
          ) : null
        }
      />
      <FormError error={list.error} />
      {list.data && list.data.length === 0 ? (
        <p className="text-muted-foreground">{t('common:budget.empty')}</p>
      ) : null}
      {list.data && list.data.length > 0 ? (
        <DataTable label={t('common:budget.title')}>
          <thead>
            <tr>
              <th className={th}>{t('common:budget.fiscalYear')}</th>
              <th className={th}>{t('common:budget.version')}</th>
              <th className={th}>{t('common:budget.name')}</th>
              <th className={th}>{t('common:budget.statusLabel')}</th>
              <th className={`${th} text-right`}>{t('common:budget.total')}</th>
              <th className={`${th} text-right`}>{t('common:budget.lines')}</th>
            </tr>
          </thead>
          <tbody>
            {list.data.map((plan) => (
              <tr key={plan.id}>
                <td className={td}>FY{plan.fiscalYear}</td>
                <td className={td}>{plan.version}</td>
                <td className={td}>
                  <Link
                    to="/agent/budget/$planId"
                    params={{ planId: plan.id }}
                    className="font-medium hover:underline"
                  >
                    {plan.name}
                  </Link>{' '}
                  {plan.isActive ? <Badge tone="good">{t('common:budget.active')}</Badge> : null}
                </td>
                <td className={td}>{STATUS[plan.status]()}</td>
                <td className={`${td} text-right tabular-nums`}>{money(plan.totalAmount)}</td>
                <td className={`${td} text-right`}>{plan.lineCount}</td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      ) : null}
      {creating ? (
        <NewPlanDialog
          defaultYear={Math.max(
            new Date().getFullYear() + 1,
            ...(list.data ?? []).map((p) => p.fiscalYear),
          )}
          onClose={() => {
            setCreating(false);
          }}
        />
      ) : null}
    </section>
  );
}

function NewPlanDialog({ defaultYear, onClose }: { defaultYear: number; onClose: () => void }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [form, setForm] = useState<BudgetPlanCreate>({
    fiscalYear: defaultYear,
    name: '',
    source: 'EMPTY',
    copyAmounts: true,
  });
  const save = useMutation({
    mutationFn: () => apiSend('POST', '/api/v1/budget-plans', form, z.object({ id: z.string() })),
    onSuccess: async ({ id }) => {
      await queryClient.invalidateQueries({ queryKey: ['budget-plans'] });
      void navigate({ to: '/agent/budget/$planId', params: { planId: id } });
    },
  });
  return (
    <ConfirmDialog
      open
      onOpenChange={onClose}
      title={t('common:budget.newPlan')}
      confirmLabel={t('common:action.save')}
      pending={save.isPending}
      error={save.error}
      onConfirm={() => {
        save.mutate();
      }}
    >
      <Field
        label={t('common:budget.fiscalYear')}
        hint={t('common:budget.fiscalYearHint')}
        type="number"
        min={2000}
        max={2100}
        required
        value={form.fiscalYear}
        onChange={(e) => {
          setForm((f) => ({ ...f, fiscalYear: Number(e.target.value) }));
        }}
      />
      <Field
        label={t('common:budget.name')}
        required
        maxLength={200}
        autoFocus
        value={form.name}
        onChange={(e) => {
          setForm((f) => ({ ...f, name: e.target.value }));
        }}
      />
      <SelectField
        label={t('common:budget.source')}
        value={form.source ?? 'EMPTY'}
        options={[
          ['EMPTY', t('common:budget.sourceEmpty')],
          ['ACTIVE', t('common:budget.sourceActive')],
          ['PREVIOUS_YEAR', t('common:budget.sourcePrevious')],
        ]}
        onChange={(e) => {
          setForm((f) => ({ ...f, source: e.target.value as BudgetPlanCreate['source'] }));
        }}
      />
      {form.source === 'PREVIOUS_YEAR' ? (
        <CheckboxField
          label={t('common:budget.copyAmounts')}
          checked={form.copyAmounts ?? true}
          onChange={(e) => {
            setForm((f) => ({ ...f, copyAmounts: e.target.checked }));
          }}
        />
      ) : null}
    </ConfirmDialog>
  );
}

// --- one plan ---

export function BudgetPlanPage({ id }: { id: string }): React.JSX.Element {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const plan = useQuery(budgetPlanQuery(id));
  const can = useCan();
  const [editing, setEditing] = useState<BudgetLine | 'new' | null>(null);
  const [deleting, setDeleting] = useState<BudgetLine | null>(null);
  const [transferring, setTransferring] = useState(false);
  const [importing, setImporting] = useState(false);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['budget-plans'] });
  const action = useMutation({
    mutationFn: (path: string) => apiSend('POST', `/api/v1/${path}`),
    onSuccess: refresh,
  });
  const removePlan = useMutation({
    mutationFn: () => apiSend('DELETE', `/api/v1/budget-plans/${id}`),
    onSuccess: async () => {
      await refresh();
      void navigate({ to: '/agent/budget' });
    },
  });
  const removeLine = useMutation({
    mutationFn: (lineId: string) => apiSend('DELETE', `/api/v1/budget-lines/${lineId}`),
    onSuccess: async () => {
      setDeleting(null);
      await refresh();
    },
  });
  const data = plan.data;
  if (!data) return <FormError error={plan.error} />;
  const draft = data.status === 'DRAFT' && can.manage;
  const months = Array.from({ length: 12 }, (_, i) =>
    monthName(periodMonth(i + 1, data.fiscalYearStartMonth)),
  );
  const lineName = (lineId: string) => {
    const line = data.lines.find((l) => l.id === lineId);
    return line ? lineLabel(line) : lineId;
  };
  const step = (label: string, path: string) => (
    <Button
      key={path}
      variant="outline"
      disabled={action.isPending}
      onClick={() => {
        action.mutate(path);
      }}
    >
      {label}
    </Button>
  );

  return (
    <section className="grid gap-4 p-4">
      <Link to="/agent/budget" className="text-sm text-muted-foreground hover:underline">
        {t('common:budget.back')}
      </Link>
      <PageHeader
        title={`FY${String(data.fiscalYear)} · v${String(data.version)} · ${data.name}`}
        actions={
          <div className="flex flex-wrap gap-2">
            {draft ? (
              <>
                <Button
                  variant="outline"
                  onClick={() => {
                    setImporting(true);
                  }}
                >
                  {t('common:budget.import.title')}
                </Button>
                {step(t('common:budget.submit'), `budget-plans/${id}/submit`)}
                <Button
                  variant="outline"
                  disabled={removePlan.isPending}
                  onClick={() => {
                    removePlan.mutate();
                  }}
                >
                  {t('common:action.delete')}
                </Button>
              </>
            ) : null}
            {data.status === 'SUBMITTED' && can.approve ? (
              <>
                {step(t('common:budget.return'), `budget-plans/${id}/return`)}
                {step(t('common:budget.approve'), `budget-plans/${id}/approve`)}
              </>
            ) : null}
            {data.status === 'APPROVED' && data.isActive && can.approve
              ? step(t('common:budget.lock'), `budget-plans/${id}/lock`)
              : null}
          </div>
        }
      />
      <p className="text-sm text-muted-foreground">
        {STATUS[data.status]()}
        {data.isActive ? ` · ${t('common:budget.active')}` : ''}
        {data.approvedBy
          ? ` · ${t('common:budget.approvedBy', { name: data.approvedBy.displayName })}`
          : ''}
        {` · ${t('common:budget.total')}: ${money(data.totalAmount)}`}
      </p>
      <FormError error={action.error ?? removePlan.error} />

      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold">{t('common:budget.lines')}</h2>
        {draft ? (
          <Button
            onClick={() => {
              setEditing('new');
            }}
          >
            {t('common:budget.line.new')}
          </Button>
        ) : null}
      </div>
      {data.lines.length === 0 ? (
        <p className="text-muted-foreground">{t('common:budget.line.empty')}</p>
      ) : (
        <div className="overflow-x-auto">
          <DataTable label={t('common:budget.lines')}>
            <thead>
              <tr>
                <th className={th}>{t('common:budget.line.category')}</th>
                <th className={th}>{t('common:budget.line.costCentre')}</th>
                <th className={th}>{t('common:budget.line.description')}</th>
                <th className={th}>{t('common:budget.line.owner')}</th>
                <th className={`${th} text-right`}>{t('common:budget.line.annual')}</th>
                <th className={`${th} text-right`}>{t('common:budget.line.current')}</th>
                {months.map((m, i) => (
                  <th key={i} className={`${th} text-right`}>
                    {m}
                  </th>
                ))}
                {draft ? <th className={th} /> : null}
              </tr>
            </thead>
            <tbody>
              {data.lines.map((line) => (
                <tr key={line.id}>
                  <td className={td}>
                    {line.categoryCode} · {line.categoryName}
                  </td>
                  <td className={td}>
                    {line.costCentreCode ? `${line.costCentreCode} · ` : ''}
                    {line.departmentName}
                  </td>
                  <td className={td}>{line.description}</td>
                  <td className={td}>{line.owner?.displayName}</td>
                  <td className={`${td} text-right tabular-nums`}>{money(line.annualAmount)}</td>
                  <td className={`${td} text-right tabular-nums`}>{money(line.currentAmount)}</td>
                  {line.currentPeriods.map((amount, i) => (
                    <td key={i} className={`${td} text-right tabular-nums`}>
                      {money(amount)}
                    </td>
                  ))}
                  {draft ? (
                    <td className={td}>
                      <RowActions
                        name={lineLabel(line)}
                        onEdit={() => {
                          setEditing(line);
                        }}
                        onDelete={() => {
                          removeLine.reset();
                          setDeleting(line);
                        }}
                      />
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </DataTable>
        </div>
      )}

      {data.status !== 'DRAFT' && data.status !== 'SUBMITTED' ? (
        <>
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-semibold">{t('common:budget.transfer.title')}</h2>
            {data.status === 'APPROVED' && data.isActive && can.manage && data.lines.length > 1 ? (
              <Button
                onClick={() => {
                  setTransferring(true);
                }}
              >
                {t('common:budget.transfer.new')}
              </Button>
            ) : null}
          </div>
          {data.transfers.length === 0 ? (
            <p className="text-muted-foreground">{t('common:budget.transfer.empty')}</p>
          ) : (
            <DataTable label={t('common:budget.transfer.title')}>
              <thead>
                <tr>
                  <th className={th}>{t('common:budget.transfer.from')}</th>
                  <th className={th}>{t('common:budget.transfer.to')}</th>
                  <th className={th}>{t('common:budget.transfer.period')}</th>
                  <th className={`${th} text-right`}>{t('common:budget.transfer.amount')}</th>
                  <th className={th}>{t('common:budget.transfer.reason')}</th>
                  <th className={th}>{t('common:budget.statusLabel')}</th>
                  <th className={th} />
                </tr>
              </thead>
              <tbody>
                {data.transfers.map((tr) => (
                  <tr key={tr.id}>
                    <td className={td}>{lineName(tr.fromLineId)}</td>
                    <td className={td}>{lineName(tr.toLineId)}</td>
                    <td className={td}>{months[tr.period - 1]}</td>
                    <td className={`${td} text-right tabular-nums`}>{money(tr.amount)}</td>
                    <td className={td}>{tr.reason}</td>
                    <td className={td}>
                      {TRANSFER_STATUS[tr.status]()}
                      {tr.requestedBy ? ` · ${tr.requestedBy.displayName}` : ''}
                    </td>
                    <td className={td}>
                      {tr.status === 'PENDING' && can.approve && data.status === 'APPROVED' ? (
                        <div className="flex justify-end gap-1">
                          {step(t('common:budget.approve'), `budget-transfers/${tr.id}/approve`)}
                          {step(
                            t('common:budget.transfer.reject'),
                            `budget-transfers/${tr.id}/reject`,
                          )}
                        </div>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </DataTable>
          )}
        </>
      ) : null}

      {editing ? (
        <LineDialog
          planId={id}
          row={editing === 'new' ? null : editing}
          months={months}
          onClose={() => {
            setEditing(null);
          }}
        />
      ) : null}
      {transferring ? (
        <TransferDialog
          plan={data}
          months={months}
          onClose={() => {
            setTransferring(false);
          }}
        />
      ) : null}
      {importing ? (
        <ImportDialog
          planId={id}
          onClose={() => {
            setImporting(false);
          }}
        />
      ) : null}
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={() => {
          setDeleting(null);
        }}
        title={t('common:action.delete')}
        description={t('common:budget.line.deleteConfirm', {
          name: deleting ? lineLabel(deleting) : '',
        })}
        confirmLabel={t('common:action.delete')}
        destructive
        pending={removeLine.isPending}
        error={removeLine.error}
        onConfirm={() => {
          if (deleting) removeLine.mutate(deleting.id);
        }}
      />
    </section>
  );
}

function lineLabel(line: BudgetLine): string {
  return [line.categoryCode, line.costCentreCode ?? line.departmentName, line.description]
    .filter(Boolean)
    .join(' · ');
}

function LineDialog({
  planId,
  row,
  months,
  onClose,
}: {
  planId: string;
  row: BudgetLine | null;
  months: readonly string[];
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const categories = useQuery(costCategoriesQuery);
  const departments = useQuery(departmentsQuery);
  const [form, setForm] = useState({
    categoryId: row?.categoryId ?? '',
    departmentId: row?.departmentId ?? '',
    description: row?.description ?? '',
    annualAmount: row?.annualAmount ?? '',
    notes: row?.notes ?? '',
  });
  const [periods, setPeriods] = useState<string[]>(
    row?.periods ?? Array.from({ length: 12 }, () => ''),
  );
  const [owner, setOwner] = useState<PickedUser | null>(row?.owner ?? null);
  const save = useMutation({
    mutationFn: () => {
      const body: BudgetLineInput = {
        ...form,
        // Empty period boxes: the server spreads the annual amount evenly.
        ...(periods.every((p) => p.trim() === '')
          ? {}
          : { periods: periods.map((p) => p.trim() || '0') }),
        ownerUserId: owner?.id ?? '',
        systemId: row?.systemId ?? '',
      };
      return row
        ? apiSend('PUT', `/api/v1/budget-lines/${row.id}`, body)
        : apiSend('POST', `/api/v1/budget-plans/${planId}/lines`, body);
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['budget-plans'] });
      onClose();
    },
  });
  const valid = /^\d{1,13}(\.\d{1,2})?$/.test(form.annualAmount.trim());
  const periodSum = fromCents(
    periods.reduce((sum, p) => sum + (/^\d{1,13}(\.\d{1,2})?$/.test(p.trim()) ? toCents(p) : 0), 0),
  );
  const categoryOptions = (categories.data ?? []).filter(
    (c) => c.isActive || c.id === form.categoryId,
  );
  return (
    <ConfirmDialog
      open
      onOpenChange={onClose}
      title={row ? t('common:budget.line.edit') : t('common:budget.line.new')}
      confirmLabel={t('common:action.save')}
      pending={save.isPending}
      error={save.error}
      onConfirm={() => {
        save.mutate();
      }}
    >
      <SelectField
        label={t('common:budget.line.category')}
        required
        value={form.categoryId}
        options={[
          ['', t('common:budget.line.choose')],
          ...categoryOptions.map((c) => [c.id, `${c.code} · ${c.name}`] as const),
        ]}
        onChange={(e) => {
          setForm((f) => ({ ...f, categoryId: e.target.value }));
        }}
      />
      <SelectField
        label={t('common:budget.line.costCentre')}
        required
        value={form.departmentId}
        options={[
          ['', t('common:budget.line.choose')],
          ...(departments.data ?? []).map(
            (d) => [d.id, d.costCentreCode ? `${d.costCentreCode} · ${d.name}` : d.name] as const,
          ),
        ]}
        onChange={(e) => {
          setForm((f) => ({ ...f, departmentId: e.target.value }));
        }}
      />
      <Field
        label={t('common:budget.line.description')}
        maxLength={450}
        value={form.description}
        onChange={(e) => {
          setForm((f) => ({ ...f, description: e.target.value }));
        }}
      />
      <Field
        label={t('common:budget.line.annual')}
        required
        inputMode="decimal"
        pattern="\d{1,13}(\.\d{1,2})?"
        value={form.annualAmount}
        onChange={(e) => {
          setForm((f) => ({ ...f, annualAmount: e.target.value }));
        }}
      />
      <fieldset className="grid gap-2">
        <legend className="text-sm font-medium">{t('common:budget.line.phasing')}</legend>
        <p className="text-sm text-muted-foreground">
          {t('common:budget.line.phasingHint', { sum: periodSum })}
        </p>
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
          {periods.map((value, i) => (
            <Field
              key={i}
              label={months[i] ?? ''}
              inputMode="decimal"
              pattern="\d{1,13}(\.\d{1,2})?"
              value={value}
              onChange={(e) => {
                const next = [...periods];
                next[i] = e.target.value;
                setPeriods(next);
              }}
            />
          ))}
        </div>
        <Button
          type="button"
          variant="outline"
          disabled={!valid}
          onClick={() => {
            setPeriods(spreadEvenly(toCents(form.annualAmount)).map(fromCents));
          }}
        >
          {t('common:budget.line.spread')}
        </Button>
      </fieldset>
      <UserPicker label={t('common:budget.line.owner')} value={owner} onChange={setOwner} />
      <Field
        label={t('common:budget.line.notes')}
        maxLength={10_000}
        value={form.notes}
        onChange={(e) => {
          setForm((f) => ({ ...f, notes: e.target.value }));
        }}
      />
    </ConfirmDialog>
  );
}

function TransferDialog({
  plan,
  months,
  onClose,
}: {
  plan: BudgetPlanDetail;
  months: readonly string[];
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState<BudgetTransferInput>({
    fromLineId: plan.lines[0]?.id ?? '',
    toLineId: plan.lines[1]?.id ?? '',
    period: 1,
    amount: '',
    reason: '',
  });
  const save = useMutation({
    mutationFn: () => apiSend('POST', `/api/v1/budget-plans/${plan.id}/transfers`, form),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['budget-plans'] });
      onClose();
    },
  });
  const lineOptions = plan.lines.map((l) => [l.id, lineLabel(l)] as const);
  return (
    <ConfirmDialog
      open
      onOpenChange={onClose}
      title={t('common:budget.transfer.new')}
      confirmLabel={t('common:action.save')}
      pending={save.isPending}
      error={save.error}
      onConfirm={() => {
        save.mutate();
      }}
    >
      <SelectField
        label={t('common:budget.transfer.from')}
        value={form.fromLineId}
        options={lineOptions}
        onChange={(e) => {
          setForm((f) => ({ ...f, fromLineId: e.target.value }));
        }}
      />
      <SelectField
        label={t('common:budget.transfer.to')}
        value={form.toLineId}
        options={lineOptions}
        onChange={(e) => {
          setForm((f) => ({ ...f, toLineId: e.target.value }));
        }}
      />
      <SelectField
        label={t('common:budget.transfer.period')}
        value={String(form.period)}
        options={months.map((m, i) => [String(i + 1), m] as const)}
        onChange={(e) => {
          setForm((f) => ({ ...f, period: Number(e.target.value) }));
        }}
      />
      <Field
        label={t('common:budget.transfer.amount')}
        required
        inputMode="decimal"
        pattern="\d{1,13}(\.\d{1,2})?"
        value={form.amount}
        onChange={(e) => {
          setForm((f) => ({ ...f, amount: e.target.value }));
        }}
      />
      <Field
        label={t('common:budget.transfer.reason')}
        maxLength={2000}
        value={form.reason ?? ''}
        onChange={(e) => {
          setForm((f) => ({ ...f, reason: e.target.value }));
        }}
      />
    </ConfirmDialog>
  );
}

const ISSUE: Record<string, () => string> = {
  category_unknown: () => t('common:budget.import.issue.category_unknown'),
  department_unknown: () => t('common:budget.import.issue.department_unknown'),
  owner_unknown: () => t('common:budget.import.issue.owner_unknown'),
  system_unknown: () => t('common:budget.import.issue.system_unknown'),
  amount_invalid: () => t('common:budget.import.issue.amount_invalid'),
  periods_mismatch: () => t('common:budget.import.issue.periods_mismatch'),
  too_long: () => t('common:budget.import.issue.too_long'),
};

function ImportDialog({ planId, onClose }: { planId: string; onClose: () => void }) {
  const queryClient = useQueryClient();
  const fileId = useId();
  const [file, setFile] = useState<ImportFile | null>(null);
  const [fileError, setFileError] = useState(false);
  const [mapping, setMapping] = useState<Partial<Record<BudgetImportColumn, string>>>();
  const run = useMutation({
    mutationFn: async (dryRun: boolean) => {
      const body: BudgetImportRequest = {
        format: file?.format ?? 'CSV',
        content: file?.content ?? '',
        ...(mapping ? { mapping } : {}),
        dryRun,
      };
      return apiSend(
        'POST',
        `/api/v1/budget-plans/${planId}/import`,
        body,
        budgetImportResultSchema,
      );
    },
    onSuccess: async (result) => {
      setMapping(result.mapping);
      if (result.applied) {
        await queryClient.invalidateQueries({ queryKey: ['budget-plans'] });
        onClose();
      }
    },
  });
  const result = run.data;
  const errors = result?.rows.filter((r) => r.action === 'error') ?? [];
  const ready = result?.dryRun === true && errors.length === 0 && result.rows.length > 0;
  return (
    <ConfirmDialog
      open
      onOpenChange={onClose}
      title={t('common:budget.import.title')}
      confirmLabel={
        ready
          ? t('common:budget.import.apply', { count: result.rows.length })
          : t('common:budget.import.check')
      }
      pending={run.isPending}
      error={run.error}
      onConfirm={() => {
        if (file) run.mutate(!ready);
      }}
    >
      <p className="text-sm text-muted-foreground">{t('common:budget.import.description')}</p>
      <div className="grid gap-2">
        <Label htmlFor={fileId}>{t('common:budget.import.file')}</Label>
        <input
          id={fileId}
          type="file"
          accept=".csv,text/csv,.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          className="text-sm file:mr-3 file:rounded-md file:border file:bg-background file:px-3 file:py-1.5"
          onChange={(event) => {
            const chosen = event.target.files?.[0];
            run.reset();
            setFile(null);
            setMapping(undefined);
            setFileError(false);
            if (!chosen) return;
            void readImportFile(chosen).then((read) => {
              if (read) setFile(read);
              else setFileError(true);
            });
          }}
        />
        {fileError ? (
          <p role="alert" className="text-sm text-destructive">
            {t('common:access.import.badFile')}
          </p>
        ) : null}
      </div>
      {result && mapping ? (
        <fieldset className="grid gap-2 sm:grid-cols-3">
          <legend className="mb-1 text-sm font-medium">{t('common:access.import.mapping')}</legend>
          {BUDGET_IMPORT_COLUMNS.map((column) => (
            <SelectField
              key={column}
              label={column}
              value={mapping[column] ?? ''}
              options={[
                ['', t('common:access.import.skip')],
                ...result.header.map((h) => [h, h] as const),
              ]}
              onChange={(e) => {
                run.reset();
                const value = e.target.value;
                setMapping((old) => {
                  const rest = Object.fromEntries(
                    Object.entries(old ?? {}).filter(([key]) => key !== column),
                  );
                  return value ? { ...rest, [column]: value } : rest;
                });
              }}
            />
          ))}
        </fieldset>
      ) : null}
      {result ? (
        <p role="status" className="text-sm">
          {t('common:budget.import.summary', {
            ok: result.rows.length - errors.length,
            errors: errors.length,
          })}
        </p>
      ) : null}
      {errors.length > 0 ? (
        <ul className="grid max-h-48 gap-1 overflow-y-auto text-sm text-destructive">
          {errors.map((r) => (
            <li key={r.line}>
              {t('common:budget.import.row', { line: r.line })}:{' '}
              {r.issues.map((i) => `${i.column}: ${ISSUE[i.code]?.() ?? i.code}`).join('; ')}
            </li>
          ))}
        </ul>
      ) : null}
    </ConfirmDialog>
  );
}
