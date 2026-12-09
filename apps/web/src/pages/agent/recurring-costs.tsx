import {
  RECURRING_COST_STATUS,
  RECURRING_FREQUENCY,
  type RecurringCost,
  type RecurringCostInput,
  type RecurringCostStatus,
  type RecurringFrequency,
} from '@itdesk/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import {
  Badge,
  CheckboxField,
  ConfirmDialog,
  DataTable,
  PageHeader,
  SelectField,
  UserPicker,
  td,
  th,
  type PickedUser,
} from '@/components/admin';
import { Field } from '@/components/field';
import { FormError } from '@/components/form-error';
import { Button } from '@/components/ui/button';
import { departmentsQuery } from '@/lib/admin';
import {
  costCategoriesQuery,
  expenseSettingsQuery,
  recurringCostsQuery,
  vendorsQuery,
} from '@/lib/budget';
import { t } from '@/lib/i18n';
import { useSession } from '@/lib/session';
import { RowActions, useCrud } from '../admin/org';
import { ExpenseDialog } from './expenses';

// Agent → Recurring costs (docs/12-it-budget.md §3.4): subscriptions, maintenance, leases and lines
// that renew. A daily job sends renewal notices, renews or ends them and can draft expenses.

const STATUS: Record<RecurringCostStatus, () => string> = {
  ACTIVE: () => t('common:recurring.status.ACTIVE'),
  NOTICE_GIVEN: () => t('common:recurring.status.NOTICE_GIVEN'),
  ENDED: () => t('common:recurring.status.ENDED'),
};
const FREQUENCY: Record<RecurringFrequency, () => string> = {
  MONTHLY: () => t('common:recurring.frequency.MONTHLY'),
  QUARTERLY: () => t('common:recurring.frequency.QUARTERLY'),
  HALF_YEARLY: () => t('common:recurring.frequency.HALF_YEARLY'),
  YEARLY: () => t('common:recurring.frequency.YEARLY'),
};
const money = (amount: string) =>
  new Intl.NumberFormat(undefined, { minimumFractionDigits: 2 }).format(Number(amount));
const today = () => new Date().toISOString().slice(0, 10);
const daysUntil = (date: string) =>
  Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today()}T00:00:00Z`)) / 86_400_000);

/** Overdue (not renewed) or inside its notice period. */
function RenewalBadge({ row }: { row: RecurringCost }) {
  if (row.status !== 'ACTIVE') return null;
  const days = daysUntil(row.nextRenewalDate);
  if (days < 0) return <Badge tone="bad">{t('common:recurring.overdue')}</Badge>;
  if (days <= row.noticeDays) {
    return <Badge tone="warn">{t('common:recurring.dueIn', { days })}</Badge>;
  }
  return null;
}

export function RecurringCostsPage(): React.JSX.Element {
  const held = new Set(useSession().permissions);
  const manage = held.has('expense.manage');
  const list = useQuery(recurringCostsQuery);
  const crud = useCrud<RecurringCost>('recurring-costs');
  const [status, setStatus] = useState('');
  const [recording, setRecording] = useState<RecurringCost | null>(null);
  const rows = (list.data ?? []).filter((r) => status === '' || r.status === status);
  return (
    <section className="grid gap-4 p-4">
      <PageHeader
        title={t('common:recurring.title')}
        actions={
          manage ? <Button onClick={crud.startNew}>{t('common:recurring.new')}</Button> : null
        }
      />
      <div className="max-w-xs">
        <SelectField
          label={t('common:budget.statusLabel')}
          value={status}
          options={[
            ['', t('common:expense.allStatuses')],
            ...RECURRING_COST_STATUS.map((s) => [s, STATUS[s]()] as const),
          ]}
          onChange={(e) => {
            setStatus(e.target.value);
          }}
        />
      </div>
      <FormError error={list.error} />
      {list.data && rows.length === 0 ? (
        <p className="text-muted-foreground">{t('common:recurring.empty')}</p>
      ) : null}
      {rows.length > 0 ? (
        <DataTable label={t('common:recurring.title')}>
          <thead>
            <tr>
              <th className={th}>{t('common:recurring.field.name')}</th>
              <th className={th}>{t('common:budget.line.category')}</th>
              <th className={th}>{t('common:budget.line.costCentre')}</th>
              <th className={th}>{t('common:recurring.field.amount')}</th>
              <th className={th}>{t('common:recurring.field.nextRenewalDate')}</th>
              <th className={th}>{t('common:budget.line.owner')}</th>
              <th className={th}>{t('common:budget.statusLabel')}</th>
              <th className={th} />
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                <td className={`${td} font-medium`}>
                  {row.name}
                  {row.vendorName ? (
                    <span className="block text-xs text-muted-foreground">{row.vendorName}</span>
                  ) : null}
                </td>
                <td className={td}>{row.categoryCode}</td>
                <td className={td}>{row.costCentreCode ?? row.departmentName}</td>
                <td className={`${td} tabular-nums`}>
                  {row.currency} {money(row.amount)} · {FREQUENCY[row.frequency]()}
                </td>
                <td className={td}>
                  {row.nextRenewalDate} <RenewalBadge row={row} />
                  {row.autoRenew ? (
                    <span className="block text-xs text-muted-foreground">
                      {t('common:recurring.field.autoRenew')}
                    </span>
                  ) : null}
                </td>
                <td className={td}>{row.owner?.displayName}</td>
                <td className={td}>{STATUS[row.status]()}</td>
                <td className={td}>
                  {manage ? (
                    <div className="flex items-center justify-end gap-1">
                      {row.status === 'ENDED' ? null : (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setRecording(row);
                          }}
                        >
                          {t('common:recurring.recordPeriod')}
                        </Button>
                      )}
                      <RowActions
                        name={row.name}
                        onEdit={() => {
                          crud.startEdit(row);
                        }}
                        onDelete={() => {
                          crud.startDelete(row);
                        }}
                      />
                    </div>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      ) : null}
      {crud.editing ? (
        <RecurringDialog
          row={crud.editing === 'new' ? null : crud.editing}
          pending={crud.save.isPending}
          error={crud.save.error}
          onClose={crud.close}
          onSave={(body) => {
            crud.save.mutate(body);
          }}
        />
      ) : null}
      <ConfirmDialog
        open={crud.deleting !== null}
        onOpenChange={crud.closeDelete}
        title={t('common:action.delete')}
        description={t('common:recurring.deleteConfirm', { name: crud.deleting?.name ?? '' })}
        confirmLabel={t('common:action.delete')}
        destructive
        pending={crud.remove.isPending}
        error={crud.remove.error}
        onConfirm={() => {
          if (crud.deleting) crud.remove.mutate(crud.deleting.id);
        }}
      />
      {recording ? (
        <ExpenseDialog
          row={null}
          preset={{
            recurringCostId: recording.id,
            ...(recording.assetId ? { assetId: recording.assetId } : {}),
          }}
          initial={{
            vendorId: recording.vendorId ?? '',
            vendorName: recording.vendorId ? '' : (recording.vendorName ?? ''),
            description: recording.name,
            categoryId: recording.categoryId,
            departmentId: recording.departmentId,
            amountNet: recording.amount,
            currency: recording.currency,
            fxRate: recording.fxRate,
          }}
          onClose={() => {
            setRecording(null);
          }}
        />
      ) : null}
    </section>
  );
}

function RecurringDialog({
  row,
  pending,
  error,
  onClose,
  onSave,
}: {
  row: RecurringCost | null;
  pending: boolean;
  error: unknown;
  onClose: () => void;
  onSave: (body: RecurringCostInput) => void;
}) {
  const settings = useQuery(expenseSettingsQuery);
  const categories = useQuery(costCategoriesQuery);
  const departments = useQuery(departmentsQuery);
  const vendors = useQuery(vendorsQuery);
  const [form, setForm] = useState({
    name: row?.name ?? '',
    vendorId: row?.vendorId ?? '',
    vendorName: row?.vendorId ? '' : (row?.vendorName ?? ''),
    categoryId: row?.categoryId ?? '',
    departmentId: row?.departmentId ?? '',
    amount: row?.amount ?? '',
    currency: row?.currency ?? '',
    fxRate: row?.fxRate ?? '1',
    frequency: row?.frequency ?? 'YEARLY',
    startDate: row?.startDate ?? today(),
    endDate: row?.endDate ?? '',
    nextRenewalDate: row?.nextRenewalDate ?? '',
    noticeDays: String(row?.noticeDays ?? 60),
    status: row?.status ?? 'ACTIVE',
    notes: row?.notes ?? '',
  });
  const [autoRenew, setAutoRenew] = useState(row?.autoRenew ?? false);
  const [owner, setOwner] = useState<PickedUser | null>(row?.owner ?? null);
  const set = (patch: Partial<typeof form>) => {
    setForm((f) => ({ ...f, ...patch }));
  };
  const base = settings.data?.baseCurrency ?? '';
  const foreign = form.currency !== '' && form.currency.toUpperCase() !== base;
  return (
    <ConfirmDialog
      open
      onOpenChange={onClose}
      title={row ? t('common:recurring.edit') : t('common:recurring.new')}
      confirmLabel={t('common:action.save')}
      pending={pending}
      error={error}
      onConfirm={() => {
        onSave({
          ...form,
          currency: foreign ? form.currency : '',
          fxRate: foreign ? form.fxRate : '1',
          noticeDays: Number(form.noticeDays) || 0,
          autoRenew,
          ownerUserId: owner?.id ?? '',
          systemId: row?.systemId ?? '',
          assetId: row?.assetId ?? '',
        });
      }}
    >
      <Field
        label={t('common:recurring.field.name')}
        required
        autoFocus
        maxLength={200}
        value={form.name}
        onChange={(e) => {
          set({ name: e.target.value });
        }}
      />
      <div className="grid gap-3 sm:grid-cols-2">
        <SelectField
          label={t('common:expense.field.vendor')}
          value={form.vendorId}
          options={[
            ['', t('common:expense.otherVendor')],
            ...(vendors.data ?? [])
              .filter((v) => v.isActive || v.id === form.vendorId)
              .map((v) => [v.id, v.name] as const),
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
            set({ categoryId: e.target.value });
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
            set({ departmentId: e.target.value });
          }}
        />
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field
          label={t('common:recurring.field.amount')}
          hint={t('common:recurring.amountHint')}
          required
          inputMode="decimal"
          pattern="\d{1,13}(\.\d{1,2})?"
          value={form.amount}
          onChange={(e) => {
            set({ amount: e.target.value });
          }}
        />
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
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <SelectField
          label={t('common:recurring.field.frequency')}
          value={form.frequency}
          options={RECURRING_FREQUENCY.map((f) => [f, FREQUENCY[f]()] as const)}
          onChange={(e) => {
            set({ frequency: e.target.value as RecurringFrequency });
          }}
        />
        <SelectField
          label={t('common:budget.statusLabel')}
          value={form.status}
          options={RECURRING_COST_STATUS.map((s) => [s, STATUS[s]()] as const)}
          onChange={(e) => {
            set({ status: e.target.value as RecurringCostStatus });
          }}
        />
        <Field
          label={t('common:recurring.field.startDate')}
          hint={t('common:recurring.startHint')}
          type="date"
          required
          value={form.startDate}
          onChange={(e) => {
            set({ startDate: e.target.value });
          }}
        />
        <Field
          label={t('common:recurring.field.endDate')}
          type="date"
          value={form.endDate}
          onChange={(e) => {
            set({ endDate: e.target.value });
          }}
        />
        <Field
          label={t('common:recurring.field.nextRenewalDate')}
          type="date"
          required
          value={form.nextRenewalDate}
          onChange={(e) => {
            set({ nextRenewalDate: e.target.value });
          }}
        />
        <Field
          label={t('common:recurring.field.noticeDays')}
          type="number"
          min={0}
          max={365}
          value={form.noticeDays}
          onChange={(e) => {
            set({ noticeDays: e.target.value });
          }}
        />
      </div>
      <CheckboxField
        label={t('common:recurring.field.autoRenew')}
        checked={autoRenew}
        onChange={(e) => {
          setAutoRenew(e.target.checked);
        }}
      />
      <UserPicker label={t('common:budget.line.owner')} value={owner} onChange={setOwner} />
      <Field
        label={t('common:recurring.field.notes')}
        maxLength={10_000}
        value={form.notes}
        onChange={(e) => {
          set({ notes: e.target.value });
        }}
      />
    </ConfirmDialog>
  );
}
