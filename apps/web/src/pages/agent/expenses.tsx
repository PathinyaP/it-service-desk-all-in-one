import {
  EXPENSE_IMPORT_COLUMNS,
  expenseImportResultSchema,
  fiscalPeriodOf,
  fromCents,
  MONEY_PATTERN,
  toBaseCents,
  toCents,
  type CommitmentStatus,
  type Expense,
  type ExpenseCreate,
  type ExpenseImportColumn,
  type ExpenseImportRequest,
  type ExpenseStatus,
} from '@itdesk/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useId, useState } from 'react';
import {
  Badge,
  CheckboxField,
  ConfirmDialog,
  DataTable,
  PageHeader,
  SelectField,
  td,
  th,
} from '@/components/admin';
import { FileList, UploadButton, useUploads } from '@/components/comment-thread';
import { Field } from '@/components/field';
import { FormError } from '@/components/form-error';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { departmentsQuery } from '@/lib/admin';
import { apiSend } from '@/lib/api';
import {
  commitmentsQuery,
  costCategoriesQuery,
  expenseLinesQuery,
  expenseQuery,
  expenseSettingsQuery,
  expensesQuery,
  vendorsQuery,
} from '@/lib/budget';
import { t } from '@/lib/i18n';
import { useSession } from '@/lib/session';
import { readImportFile, type ImportFile } from './access';

// Agent → Expenses (docs/12-it-budget.md §3.3): the register, "Add cost" on tickets and assets,
// void (never delete), invoice attachments and CSV/XLSX import.

const STATUS: Record<ExpenseStatus, () => string> = {
  DRAFT: () => t('common:expense.status.DRAFT'),
  RECORDED: () => t('common:expense.status.RECORDED'),
  VOID: () => t('common:expense.status.VOID'),
};
const TONE: Record<ExpenseStatus, 'neutral' | 'good' | 'bad'> = {
  DRAFT: 'neutral',
  RECORDED: 'good',
  VOID: 'bad',
};
const money = (amount: string) =>
  new Intl.NumberFormat(undefined, { minimumFractionDigits: 2 }).format(Number(amount));
const today = () => new Date().toISOString().slice(0, 10);

function useCan() {
  const held = new Set(useSession().permissions);
  return {
    read: held.has('expense.read') || held.has('expense.manage'),
    manage: held.has('expense.manage'),
  };
}

type Preset = { ticketId?: string; assetId?: string; recurringCostId?: string };

// --- register ---

export function ExpensesPage(): React.JSX.Element {
  const can = useCan();
  const [filters, setFilters] = useState<{ fiscalYear: string; status: string; q: string }>({
    fiscalYear: '',
    status: '',
    q: '',
  });
  const list = useQuery(
    expensesQuery({
      ...(filters.fiscalYear ? { fiscalYear: Number(filters.fiscalYear) } : {}),
      ...(filters.status ? { status: filters.status as ExpenseStatus } : {}),
      ...(filters.q ? { q: filters.q } : {}),
    }),
  );
  const [editing, setEditing] = useState<Expense | 'new' | null>(null);
  const [importing, setImporting] = useState(false);
  return (
    <section className="grid gap-4 p-4">
      <PageHeader
        title={t('common:expense.title')}
        actions={
          <div className="flex gap-2">
            <Button variant="outline" asChild>
              <a
                href={`/api/v1/expenses/export?${new URLSearchParams(
                  Object.entries(filters).filter(([, v]) => v !== ''),
                ).toString()}`}
                download
              >
                {t('common:expense.export')}
              </a>
            </Button>
            {can.manage ? (
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  onClick={() => {
                    setImporting(true);
                  }}
                >
                  {t('common:expense.import.title')}
                </Button>
                <Button
                  onClick={() => {
                    setEditing('new');
                  }}
                >
                  {t('common:expense.new')}
                </Button>
              </div>
            ) : null}
          </div>
        }
      />
      <div className="grid max-w-3xl gap-3 sm:grid-cols-3">
        <Field
          label={t('common:budget.fiscalYear')}
          type="number"
          min={2000}
          max={2100}
          value={filters.fiscalYear}
          onChange={(e) => {
            setFilters((f) => ({ ...f, fiscalYear: e.target.value }));
          }}
        />
        <SelectField
          label={t('common:budget.statusLabel')}
          value={filters.status}
          options={[
            ['', t('common:expense.allStatuses')],
            ...(['DRAFT', 'RECORDED', 'VOID'] as const).map((s) => [s, STATUS[s]()] as const),
          ]}
          onChange={(e) => {
            setFilters((f) => ({ ...f, status: e.target.value }));
          }}
        />
        <Field
          label={t('common:expense.search')}
          type="search"
          value={filters.q}
          onChange={(e) => {
            setFilters((f) => ({ ...f, q: e.target.value }));
          }}
        />
      </div>
      <FormError error={list.error} />
      {list.data?.length === 0 ? (
        <p className="text-muted-foreground">{t('common:expense.empty')}</p>
      ) : null}
      {list.data && list.data.length > 0 ? (
        <ExpenseTable rows={list.data} onEdit={can.manage ? setEditing : null} />
      ) : null}
      {editing ? (
        <ExpenseDialog
          row={editing === 'new' ? null : editing}
          onClose={() => {
            setEditing(null);
          }}
        />
      ) : null}
      {importing ? (
        <ExpenseImportDialog
          onClose={() => {
            setImporting(false);
          }}
        />
      ) : null}
    </section>
  );
}

function ExpenseTable({
  rows,
  onEdit,
  compact = false,
}: {
  rows: readonly Expense[];
  onEdit: ((row: Expense) => void) | null;
  compact?: boolean;
}) {
  const queryClient = useQueryClient();
  const [voiding, setVoiding] = useState<Expense | null>(null);
  const [reason, setReason] = useState('');
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['expenses'] });
  const confirm = useMutation({
    mutationFn: (id: string) => apiSend('POST', `/api/v1/expenses/${id}/record`),
    onSuccess: refresh,
  });
  const voidIt = useMutation({
    mutationFn: () => apiSend('POST', `/api/v1/expenses/${voiding?.id ?? ''}/void`, { reason }),
    onSuccess: async () => {
      setVoiding(null);
      await refresh();
    },
  });
  return (
    <div className="overflow-x-auto">
      <FormError error={confirm.error} />
      <DataTable label={t('common:expense.title')}>
        <thead>
          <tr>
            <th className={th}>{t('common:expense.field.expenseDate')}</th>
            <th className={th}>{t('common:expense.field.vendor')}</th>
            <th className={th}>{t('common:expense.field.invoiceNo')}</th>
            <th className={th}>{t('common:expense.field.description')}</th>
            {compact ? null : (
              <>
                <th className={th}>{t('common:budget.line.category')}</th>
                <th className={th}>{t('common:budget.line.costCentre')}</th>
              </>
            )}
            <th className={`${th} text-right`}>{t('common:expense.field.amountBase')}</th>
            <th className={th}>{t('common:budget.statusLabel')}</th>
            {compact ? null : <th className={th}>{t('common:expense.linkedTo')}</th>}
            {onEdit ? <th className={th} /> : null}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id}>
              <td className={td}>{row.expenseDate}</td>
              <td className={td}>{row.vendorName}</td>
              <td className={td}>{row.invoiceNo}</td>
              <td className={td}>{row.description}</td>
              {compact ? null : (
                <>
                  <td className={td}>
                    {row.categoryCode} · {row.categoryName}
                  </td>
                  <td className={td}>{row.costCentreCode ?? row.departmentName}</td>
                </>
              )}
              <td className={`${td} text-right tabular-nums`}>
                {money(row.amountBase)}
                {row.currency !== '' && row.fxRate !== '1' ? (
                  <span className="block text-xs text-muted-foreground">
                    {row.currency} {money(row.amountNet)}
                  </span>
                ) : null}
              </td>
              <td className={td}>
                <Badge tone={TONE[row.status]}>{STATUS[row.status]()}</Badge>
                {row.voidReason ? (
                  <span className="block text-xs text-muted-foreground">{row.voidReason}</span>
                ) : null}
              </td>
              {compact ? null : (
                <td className={td}>
                  {row.ticketId ? (
                    <Link
                      to="/agent/tickets"
                      search={{ view: 'all', id: row.ticketId }}
                      className="hover:underline"
                    >
                      {row.ticketNumber}
                    </Link>
                  ) : null}{' '}
                  {row.assetId ? (
                    <Link
                      to="/agent/assets/$assetId"
                      params={{ assetId: row.assetId }}
                      className="hover:underline"
                    >
                      {row.assetTag}
                    </Link>
                  ) : null}
                </td>
              )}
              {onEdit ? (
                <td className={td}>
                  {row.status === 'VOID' ? null : (
                    <div className="flex justify-end gap-1">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          onEdit(row);
                        }}
                      >
                        {t('common:action.edit')}
                      </Button>
                      {row.status === 'DRAFT' ? (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={confirm.isPending}
                          onClick={() => {
                            confirm.mutate(row.id);
                          }}
                        >
                          {t('common:expense.record')}
                        </Button>
                      ) : null}
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          voidIt.reset();
                          setReason('');
                          setVoiding(row);
                        }}
                      >
                        {t('common:expense.void')}
                      </Button>
                    </div>
                  )}
                </td>
              ) : null}
            </tr>
          ))}
        </tbody>
      </DataTable>
      <ConfirmDialog
        open={voiding !== null}
        onOpenChange={() => {
          setVoiding(null);
        }}
        title={t('common:expense.void')}
        description={t('common:expense.voidText')}
        confirmLabel={t('common:expense.void')}
        destructive
        pending={voidIt.isPending}
        error={voidIt.error}
        onConfirm={() => {
          voidIt.mutate();
        }}
      >
        <Field
          label={t('common:expense.voidReason')}
          required
          maxLength={2000}
          autoFocus
          value={reason}
          onChange={(e) => {
            setReason(e.target.value);
          }}
        />
      </ConfirmDialog>
    </div>
  );
}

// --- one expense ---

/** `initial` prefills a new expense (e.g. a recurring cost's charge). */
export function ExpenseDialog({
  row,
  preset = {},
  initial = {},
  onClose,
}: {
  row: Expense | null;
  preset?: Preset;
  initial?: Partial<
    Record<
      | 'vendorId'
      | 'vendorName'
      | 'description'
      | 'categoryId'
      | 'departmentId'
      | 'amountNet'
      | 'currency'
      | 'fxRate',
      string
    >
  >;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const settings = useQuery(expenseSettingsQuery);
  const categories = useQuery(costCategoriesQuery);
  const departments = useQuery(departmentsQuery);
  const vendors = useQuery(vendorsQuery);
  const detail = useQuery({ ...expenseQuery(row?.id ?? ''), enabled: row !== null });
  const uploads = useUploads();
  const [draft, setDraft] = useState(false);
  const [form, setForm] = useState({
    expenseDate: row?.expenseDate ?? today(),
    vendorId: row?.vendorId ?? '',
    vendorName: row?.vendorId ? '' : (row?.vendorName ?? ''),
    invoiceNo: row?.invoiceNo ?? '',
    poNo: row?.poNo ?? '',
    description: row?.description ?? '',
    categoryId: row?.categoryId ?? '',
    departmentId: row?.departmentId ?? '',
    budgetLineId: row?.budgetLineId ?? '',
    amountNet: row?.amountNet ?? '',
    vatAmount: row?.vatAmount ?? '0',
    whtAmount: row?.whtAmount ?? '0',
    currency: row?.currency ?? '',
    fxRate: row?.fxRate ?? '1',
    ...(row ? {} : initial),
  });
  const set = (patch: Partial<typeof form>) => {
    setForm((f) => ({ ...f, ...patch }));
  };
  const base = settings.data?.baseCurrency ?? '';
  const foreign = form.currency !== '' && form.currency.toUpperCase() !== base;
  const fiscalYear = settings.data
    ? fiscalPeriodOf(new Date(`${form.expenseDate}T00:00:00Z`), settings.data.fiscalYearStartMonth)
        .fiscalYear
    : 0;
  const lines = useQuery({
    ...expenseLinesQuery(form.categoryId, form.departmentId, fiscalYear),
    enabled: fiscalYear > 0 && form.categoryId !== '' && form.departmentId !== '',
  });
  const netOk = MONEY_PATTERN.test(form.amountNet.trim());
  const baseCents = netOk
    ? toBaseCents(toCents(form.amountNet), foreign ? form.fxRate || '1' : '1')
    : 0;
  const line = lines.data?.find((l) => l.id === form.budgetLineId);
  // An edited recorded expense already counts in the line's actuals.
  const already =
    row?.status === 'RECORDED' && row.budgetLineId === form.budgetLineId
      ? toCents(row.amountBase)
      : 0;
  const left = line ? toCents(line.availableAmount) + already : null;
  const rateOf = (cents: number, rate: number) => fromCents(Math.round((cents * rate) / 100));

  const save = useMutation({
    mutationFn: () => {
      const body: ExpenseCreate = {
        ...form,
        ...preset,
        ticketId: row?.ticketId ?? preset.ticketId ?? '',
        assetId: row?.assetId ?? preset.assetId ?? '',
        recurringCostId: row?.recurringCostId ?? preset.recurringCostId ?? '',
        currency: foreign ? form.currency : '',
        fxRate: foreign ? form.fxRate : '1',
        attachmentIds: uploads.files.map((f) => f.id),
        ...(row ? {} : { status: draft ? 'DRAFT' : 'RECORDED' }),
      };
      return row
        ? apiSend('PUT', `/api/v1/expenses/${row.id}`, body)
        : apiSend('POST', '/api/v1/expenses', body);
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['expenses'] });
      onClose();
    },
  });

  return (
    <ConfirmDialog
      open
      onOpenChange={onClose}
      title={row ? t('common:expense.edit') : t('common:expense.new')}
      confirmLabel={t('common:action.save')}
      pending={save.isPending || uploads.busy}
      error={save.error}
      onConfirm={() => {
        save.mutate();
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field
          label={t('common:expense.field.expenseDate')}
          type="date"
          required
          value={form.expenseDate}
          hint={fiscalYear > 0 ? t('common:expense.postingHint', { fy: fiscalYear }) : undefined}
          onChange={(e) => {
            set({ expenseDate: e.target.value, budgetLineId: '' });
          }}
        />
        <SelectField
          label={t('common:expense.field.vendor')}
          value={form.vendorId}
          options={[
            ['', t('common:expense.otherVendor')],
            ...(vendors.data ?? [])
              .filter((v) => v.isActive || v.id === form.vendorId)
              .map((v) => [v.id, v.taxId ? `${v.name} (${v.taxId})` : v.name] as const),
          ]}
          onChange={(e) => {
            set({ vendorId: e.target.value });
          }}
        />
        {form.vendorId === '' ? (
          <Field
            label={t('common:expense.field.vendorName')}
            maxLength={200}
            value={form.vendorName}
            onChange={(e) => {
              set({ vendorName: e.target.value });
            }}
          />
        ) : null}
        <Field
          label={t('common:expense.field.invoiceNo')}
          maxLength={100}
          value={form.invoiceNo}
          onChange={(e) => {
            set({ invoiceNo: e.target.value });
          }}
        />
        <Field
          label={t('common:expense.field.poNo')}
          maxLength={100}
          value={form.poNo}
          onChange={(e) => {
            set({ poNo: e.target.value });
          }}
        />
      </div>
      <Field
        label={t('common:expense.field.description')}
        required
        maxLength={450}
        value={form.description}
        onChange={(e) => {
          set({ description: e.target.value });
        }}
      />
      <div className="grid gap-3 sm:grid-cols-2">
        <SelectField
          label={t('common:budget.line.category')}
          required
          value={form.categoryId}
          options={[
            ['', t('common:budget.line.choose')],
            ...(categories.data ?? [])
              .filter((c) => c.isActive || c.id === form.categoryId)
              .map((c) => [c.id, `${c.code} · ${c.name}`] as const),
          ]}
          onChange={(e) => {
            set({ categoryId: e.target.value, budgetLineId: '' });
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
            set({ departmentId: e.target.value, budgetLineId: '' });
          }}
        />
      </div>
      <SelectField
        label={t('common:expense.field.budgetLine')}
        value={form.budgetLineId}
        options={[
          ['', t('common:expense.noLine')],
          ...(lines.data ?? []).map(
            (l) =>
              [
                l.id,
                t('common:expense.lineOption', {
                  name: l.description ?? `FY${String(fiscalYear)}`,
                  left: money(l.availableAmount),
                }),
              ] as const,
          ),
        ]}
        onChange={(e) => {
          set({ budgetLineId: e.target.value });
        }}
      />
      {lines.data?.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('common:expense.noLines')}</p>
      ) : null}
      {left !== null && baseCents > left ? (
        <p role="alert" className="text-sm text-destructive">
          {t('common:expense.overBudget', { left: money(fromCents(left)) })}
        </p>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-3">
        <Field
          label={t('common:expense.field.currency')}
          hint={t('common:expense.currencyHint', { base })}
          maxLength={3}
          value={form.currency}
          onChange={(e) => {
            set({ currency: e.target.value.toUpperCase() });
          }}
        />
        {foreign ? (
          <Field
            label={t('common:expense.field.fxRate')}
            required
            inputMode="decimal"
            value={form.fxRate}
            onChange={(e) => {
              set({ fxRate: e.target.value });
            }}
          />
        ) : null}
        <Field
          label={t('common:expense.field.amountNet')}
          required
          inputMode="decimal"
          pattern="\d{1,13}(\.\d{1,2})?"
          value={form.amountNet}
          hint={foreign && netOk ? `${base} ${money(fromCents(baseCents))}` : undefined}
          onChange={(e) => {
            set({ amountNet: e.target.value });
          }}
        />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <TaxField
          label={t('common:expense.field.vatAmount')}
          rates={settings.data?.vatRates ?? []}
          value={form.vatAmount}
          onRate={(rate) => {
            if (netOk) set({ vatAmount: rateOf(toCents(form.amountNet), rate) });
          }}
          onChange={(vatAmount) => {
            set({ vatAmount });
          }}
        />
        <TaxField
          label={t('common:expense.field.whtAmount')}
          rates={settings.data?.whtRates ?? []}
          value={form.whtAmount}
          onRate={(rate) => {
            if (netOk) set({ whtAmount: rateOf(toCents(form.amountNet), rate) });
          }}
          onChange={(whtAmount) => {
            set({ whtAmount });
          }}
        />
      </div>
      {row ? null : (
        <CheckboxField
          label={t('common:expense.saveAsDraft')}
          checked={draft}
          onChange={(e) => {
            setDraft(e.target.checked);
          }}
        />
      )}
      <div className="grid gap-2">
        <Label>{t('common:expense.attachments')}</Label>
        {detail.data && detail.data.attachments.length > 0 ? (
          <FileList files={detail.data.attachments} />
        ) : null}
        <UploadButton uploads={uploads} />
      </div>
    </ConfirmDialog>
  );
}

function TaxField({
  label,
  rates,
  value,
  onRate,
  onChange,
}: {
  label: string;
  rates: readonly number[];
  value: string;
  onRate: (rate: number) => void;
  onChange: (value: string) => void;
}) {
  return (
    <div className="grid gap-1">
      <Field
        label={label}
        inputMode="decimal"
        pattern="\d{1,13}(\.\d{1,2})?"
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
        }}
      />
      <div className="flex flex-wrap gap-1">
        {rates.map((rate) => (
          <Button
            key={rate}
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              onRate(rate);
            }}
          >
            {rate}%
          </Button>
        ))}
      </div>
    </div>
  );
}

// --- costs of a ticket or an asset ---

/** "Costs" of a ticket or an asset with "Add cost"; nothing without expense permissions. */
export function CostsPanel(preset: Preset): React.JSX.Element | null {
  const can = useCan();
  const list = useQuery({ ...expensesQuery(preset), enabled: can.read });
  const [adding, setAdding] = useState(false);
  if (!can.read) return null;
  const total = (list.data ?? [])
    .filter((e) => e.status === 'RECORDED')
    .reduce((sum, e) => sum + toCents(e.amountBase), 0);
  return (
    <section
      aria-label={t('common:expense.costs')}
      className="grid gap-2 rounded-md border p-3 text-sm"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-medium">
          {t('common:expense.costs')}: {money(fromCents(total))}
        </h2>
        {can.manage ? (
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setAdding(true);
            }}
          >
            {t('common:expense.addCost')}
          </Button>
        ) : null}
      </div>
      <FormError error={list.error} />
      {list.data && list.data.length > 0 ? (
        <ExpenseTable rows={list.data} onEdit={null} compact />
      ) : null}
      {preset.ticketId ? <Commitments ticketId={preset.ticketId} manage={can.manage} /> : null}
      {adding ? (
        <ExpenseDialog
          row={null}
          preset={preset}
          onClose={() => {
            setAdding(false);
          }}
        />
      ) : null}
    </section>
  );
}

const COMMITMENT: Record<CommitmentStatus, () => string> = {
  OPEN: () => t('common:expense.commitment.status.OPEN'),
  RELEASED: () => t('common:expense.commitment.status.RELEASED'),
  CANCELLED: () => t('common:expense.commitment.status.CANCELLED'),
};

/** Money held on a budget line for an approved request (docs/12 §3.2). */
function Commitments({ ticketId, manage }: { ticketId: string; manage: boolean }) {
  const queryClient = useQueryClient();
  const list = useQuery(commitmentsQuery(ticketId));
  const [estimate, setEstimate] = useState<string | null>(null);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['expenses'] });
  const act = useMutation({
    mutationFn: ({ id, action }: { id: string; action: 'release' | 'cancel' }) =>
      apiSend('POST', `/api/v1/commitments/${id}/${action}`),
    onSuccess: refresh,
  });
  const saveEstimate = useMutation({
    mutationFn: (estimatedCost: string) =>
      apiSend('PUT', `/api/v1/tickets/${ticketId}/estimated-cost`, { estimatedCost }),
    onSuccess: async () => {
      setEstimate(null);
      await refresh();
    },
  });
  const rows = list.data ?? [];
  if (rows.length === 0 && !list.error) return null;
  const open = rows.find((c) => c.status === 'OPEN');
  return (
    <div className="grid gap-1">
      <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
        {t('common:expense.commitment.title')}
      </h3>
      <ul className="grid gap-1">
        {rows.map((c) => (
          <li key={c.id} className="grid gap-0.5">
            <span className="flex items-center justify-between gap-2">
              <span className="truncate">{c.lineName}</span>
              <Badge tone={c.status === 'OPEN' ? 'warn' : 'neutral'}>
                {COMMITMENT[c.status]()}
              </Badge>
            </span>
            <span className="text-muted-foreground">
              {t('common:expense.commitment.amounts', {
                amount: money(c.amountBase),
                outstanding: money(c.outstanding),
              })}
            </span>
            {manage && c.status === 'OPEN' ? (
              <span className="flex gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={act.isPending}
                  onClick={() => {
                    act.mutate({ id: c.id, action: 'release' });
                  }}
                >
                  {t('common:expense.commitment.release')}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={act.isPending}
                  onClick={() => {
                    act.mutate({ id: c.id, action: 'cancel' });
                  }}
                >
                  {t('common:expense.commitment.cancel')}
                </Button>
              </span>
            ) : null}
          </li>
        ))}
      </ul>
      {manage && open ? (
        <form
          className="flex items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (estimate !== null) saveEstimate.mutate(estimate);
          }}
        >
          <Field
            label={t('common:expense.commitment.estimate')}
            inputMode="decimal"
            pattern={MONEY_PATTERN.source}
            required
            value={estimate ?? open.amountBase}
            onChange={(e) => {
              setEstimate(e.target.value);
            }}
          />
          <Button size="sm" type="submit" disabled={estimate === null || saveEstimate.isPending}>
            {t('common:action.save')}
          </Button>
        </form>
      ) : null}
      <FormError error={list.error ?? act.error ?? saveEstimate.error} />
    </div>
  );
}

// --- import ---

const ISSUE: Record<string, () => string> = {
  date_invalid: () => t('common:expense.import.issue.date_invalid'),
  category_unknown: () => t('common:expense.import.issue.category_unknown'),
  department_unknown: () => t('common:expense.import.issue.department_unknown'),
  description_missing: () => t('common:expense.import.issue.description_missing'),
  amount_invalid: () => t('common:expense.import.issue.amount_invalid'),
  currency_invalid: () => t('common:expense.import.issue.currency_invalid'),
  fx_invalid: () => t('common:expense.import.issue.fx_invalid'),
  too_long: () => t('common:expense.import.issue.too_long'),
  duplicate: () => t('common:expense.import.issue.duplicate'),
};

function ExpenseImportDialog({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient();
  const fileId = useId();
  const [file, setFile] = useState<ImportFile | null>(null);
  const [fileError, setFileError] = useState(false);
  const [mapping, setMapping] = useState<Partial<Record<ExpenseImportColumn, string>>>();
  const run = useMutation({
    mutationFn: (dryRun: boolean) => {
      const body: ExpenseImportRequest = {
        format: file?.format ?? 'CSV',
        content: file?.content ?? '',
        fileName: file?.fileName ?? '',
        ...(mapping ? { mapping } : {}),
        dryRun,
      };
      return apiSend('POST', '/api/v1/expenses/import', body, expenseImportResultSchema);
    },
    onSuccess: async (result) => {
      setMapping(result.mapping);
      if (result.applied) {
        await queryClient.invalidateQueries({ queryKey: ['expenses'] });
        onClose();
      }
    },
  });
  const result = run.data;
  const ready = result?.dryRun === true && result.totals.error === 0 && result.totals.create > 0;
  return (
    <ConfirmDialog
      open
      onOpenChange={onClose}
      title={t('common:expense.import.title')}
      confirmLabel={
        ready
          ? t('common:expense.import.apply', { count: result.totals.create })
          : t('common:budget.import.check')
      }
      pending={run.isPending}
      error={run.error}
      onConfirm={() => {
        if (file) run.mutate(!ready);
      }}
    >
      <p className="text-sm text-muted-foreground">{t('common:expense.import.description')}</p>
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
          {EXPENSE_IMPORT_COLUMNS.map((column) => (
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
          {t('common:expense.import.summary', {
            create: result.totals.create,
            skip: result.totals.skip,
            error: result.totals.error,
          })}
        </p>
      ) : null}
      {result && result.rows.some((r) => r.issues.length > 0) ? (
        <ul className="grid max-h-48 gap-1 overflow-y-auto text-sm">
          {result.rows
            .filter((r) => r.issues.length > 0)
            .map((r) => (
              <li key={r.line} className={r.action === 'error' ? 'text-destructive' : ''}>
                {t('common:budget.import.row', { line: r.line })}:{' '}
                {r.issues.map((i) => `${i.column}: ${ISSUE[i.code]?.() ?? i.code}`).join('; ')}
              </li>
            ))}
        </ul>
      ) : null}
    </ConfirmDialog>
  );
}
