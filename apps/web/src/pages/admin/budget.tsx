import {
  COST_SPEND_TYPES,
  type CostCategory,
  type CostCategoryInput,
  type CostSpendType,
  type Vendor,
  type VendorInput,
} from '@itdesk/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import {
  Badge,
  CheckboxField,
  ConfirmDialog,
  DataTable,
  PageHeader,
  SavedNote,
  SelectField,
  UserPicker,
  td,
  th,
} from '@/components/admin';
import { Field } from '@/components/field';
import { FormError } from '@/components/form-error';
import { Button } from '@/components/ui/button';
import { apiSend } from '@/lib/api';
import { costCategoriesQuery, vendorsQuery } from '@/lib/budget';
import { t } from '@/lib/i18n';
import { settingsQuery } from '@/lib/servicedesk';
import { userQuery } from '@/lib/workspace';
import { ListState, NewButton, RowActions, useCrud } from './org';

// Admin → Budget: cost categories, vendors and budget settings (docs/12-it-budget.md §1–2).

const spendTypeLabel = (type: CostSpendType) =>
  type === 'CAPEX' ? t('admin:budget.spendType.CAPEX') : t('admin:budget.spendType.OPEX');

// --- cost categories ---

export function CostCategoriesPage(): React.JSX.Element {
  const list = useQuery(costCategoriesQuery);
  const crud = useCrud<CostCategory>('cost-categories');
  const rows = list.data ?? [];
  const nameOf = new Map(rows.map((c) => [c.id, c.name]));
  return (
    <section>
      <PageHeader
        title={t('admin:budget.categories.title')}
        actions={<NewButton label={t('admin:budget.categories.new')} onClick={crud.startNew} />}
      />
      <ListState
        error={list.error}
        pending={list.isPending}
        empty={rows.length === 0}
        emptyText={t('admin:budget.categories.empty')}
      >
        <DataTable label={t('admin:budget.categories.title')}>
          <thead>
            <tr>
              <th className={th}>{t('admin:budget.categories.code')}</th>
              <th className={th}>{t('admin:budget.categories.name')}</th>
              <th className={th}>{t('admin:budget.categories.spendType')}</th>
              <th className={th}>{t('admin:budget.categories.glCode')}</th>
              <th className={th}>{t('admin:budget.categories.parent')}</th>
              <th className={th} />
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                <td className={`${td} font-mono`}>{row.code}</td>
                <td className={`${td} font-medium`}>
                  {row.name} {row.isActive ? null : <Badge>{t('admin:budget.inactive')}</Badge>}
                </td>
                <td className={td}>{spendTypeLabel(row.spendType)}</td>
                <td className={td}>{row.glCode}</td>
                <td className={td}>{row.parentId ? nameOf.get(row.parentId) : null}</td>
                <td className={td}>
                  <RowActions
                    name={row.name}
                    onEdit={() => {
                      crud.startEdit(row);
                    }}
                    onDelete={() => {
                      crud.startDelete(row);
                    }}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      </ListState>
      {crud.editing ? (
        <CategoryDialog
          row={crud.editing === 'new' ? null : crud.editing}
          categories={rows}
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
        description={t('admin:budget.categories.deleteConfirm', {
          name: crud.deleting?.name ?? '',
        })}
        confirmLabel={t('common:action.delete')}
        destructive
        pending={crud.remove.isPending}
        error={crud.remove.error}
        onConfirm={() => {
          if (crud.deleting) crud.remove.mutate(crud.deleting.id);
        }}
      />
    </section>
  );
}

function CategoryDialog({
  row,
  categories,
  pending,
  error,
  onClose,
  onSave,
}: {
  row: CostCategory | null;
  categories: readonly CostCategory[];
  pending: boolean;
  error: unknown;
  onClose: () => void;
  onSave: (body: CostCategoryInput) => void;
}) {
  const [name, setName] = useState(row?.name ?? '');
  const [code, setCode] = useState(row?.code ?? '');
  const [spendType, setSpendType] = useState<CostSpendType>(row?.spendType ?? 'OPEX');
  const [glCode, setGlCode] = useState(row?.glCode ?? '');
  const [parentId, setParentId] = useState(row?.parentId ?? '');
  const [sortOrder, setSortOrder] = useState(String(row?.sortOrder ?? 0));
  const [isActive, setActive] = useState(row?.isActive ?? true);
  // One level: only top categories other than this one can be a parent.
  const parents = categories.filter((c) => c.parentId === null && c.id !== row?.id);
  return (
    <ConfirmDialog
      open
      onOpenChange={onClose}
      title={row ? t('admin:budget.categories.edit') : t('admin:budget.categories.new')}
      confirmLabel={t('common:action.save')}
      pending={pending}
      error={error}
      onConfirm={() => {
        onSave({
          name,
          code,
          spendType,
          glCode,
          parentId,
          sortOrder: Number(sortOrder) || 0,
          isActive,
        });
      }}
    >
      <Field
        label={t('admin:budget.categories.code')}
        required
        maxLength={30}
        pattern="[A-Za-z0-9][A-Za-z0-9_\-]{0,29}"
        autoFocus
        value={code}
        onChange={(e) => {
          setCode(e.target.value.toUpperCase());
        }}
      />
      <Field
        label={t('admin:budget.categories.name')}
        required
        maxLength={200}
        value={name}
        onChange={(e) => {
          setName(e.target.value);
        }}
      />
      <SelectField
        label={t('admin:budget.categories.spendType')}
        value={spendType}
        options={COST_SPEND_TYPES.map((s) => [s, spendTypeLabel(s)] as const)}
        onChange={(e) => {
          setSpendType(e.target.value as CostSpendType);
        }}
      />
      <Field
        label={t('admin:budget.categories.glCode')}
        hint={t('admin:budget.categories.glCodeHint')}
        maxLength={50}
        value={glCode}
        onChange={(e) => {
          setGlCode(e.target.value);
        }}
      />
      <SelectField
        label={t('admin:budget.categories.parent')}
        value={parentId}
        options={[
          ['', t('admin:user.none')],
          ...parents.map((c) => [c.id, `${c.code} · ${c.name}`] as const),
        ]}
        onChange={(e) => {
          setParentId(e.target.value);
        }}
      />
      <Field
        label={t('admin:categories.order')}
        type="number"
        min={0}
        value={sortOrder}
        onChange={(e) => {
          setSortOrder(e.target.value);
        }}
      />
      <CheckboxField
        label={t('admin:statuses.active')}
        checked={isActive}
        onChange={(e) => {
          setActive(e.target.checked);
        }}
      />
    </ConfirmDialog>
  );
}

// --- vendors ---

export function VendorsPage(): React.JSX.Element {
  const list = useQuery(vendorsQuery);
  const crud = useCrud<Vendor>('vendors');
  const rows = list.data ?? [];
  return (
    <section>
      <PageHeader
        title={t('admin:budget.vendors.title')}
        actions={<NewButton label={t('admin:budget.vendors.new')} onClick={crud.startNew} />}
      />
      <ListState
        error={list.error}
        pending={list.isPending}
        empty={rows.length === 0}
        emptyText={t('admin:budget.vendors.empty')}
      >
        <DataTable label={t('admin:budget.vendors.title')}>
          <thead>
            <tr>
              <th className={th}>{t('admin:budget.vendors.name')}</th>
              <th className={th}>{t('admin:budget.vendors.taxId')}</th>
              <th className={th}>{t('admin:budget.vendors.contactName')}</th>
              <th className={th}>{t('admin:budget.vendors.contactEmail')}</th>
              <th className={th}>{t('admin:budget.vendors.contactPhone')}</th>
              <th className={th} />
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                <td className={`${td} font-medium`}>
                  {row.name} {row.isActive ? null : <Badge>{t('admin:budget.inactive')}</Badge>}
                </td>
                <td className={td}>
                  {row.taxId}
                  {row.branch ? ` (${row.branch})` : null}
                </td>
                <td className={td}>{row.contactName}</td>
                <td className={td}>{row.contactEmail}</td>
                <td className={td}>{row.contactPhone}</td>
                <td className={td}>
                  <RowActions
                    name={row.name}
                    onEdit={() => {
                      crud.startEdit(row);
                    }}
                    onDelete={() => {
                      crud.startDelete(row);
                    }}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      </ListState>
      {crud.editing ? (
        <VendorDialog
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
        description={t('admin:budget.vendors.deleteConfirm', { name: crud.deleting?.name ?? '' })}
        confirmLabel={t('common:action.delete')}
        destructive
        pending={crud.remove.isPending}
        error={crud.remove.error}
        onConfirm={() => {
          if (crud.deleting) crud.remove.mutate(crud.deleting.id);
        }}
      />
    </section>
  );
}

type VendorText = Exclude<keyof VendorInput, 'isActive'>;

function VendorDialog({
  row,
  pending,
  error,
  onClose,
  onSave,
}: {
  row: Vendor | null;
  pending: boolean;
  error: unknown;
  onClose: () => void;
  onSave: (body: VendorInput) => void;
}) {
  const [form, setForm] = useState<Record<VendorText, string>>({
    name: row?.name ?? '',
    taxId: row?.taxId ?? '',
    branch: row?.branch ?? '',
    contactName: row?.contactName ?? '',
    contactEmail: row?.contactEmail ?? '',
    contactPhone: row?.contactPhone ?? '',
    address: row?.address ?? '',
    notes: row?.notes ?? '',
  });
  const [isActive, setActive] = useState(row?.isActive ?? true);
  const fields: [VendorText, string, number][] = [
    ['name', t('admin:budget.vendors.name'), 200],
    ['taxId', t('admin:budget.vendors.taxId'), 50],
    ['branch', t('admin:budget.vendors.branch'), 50],
    ['contactName', t('admin:budget.vendors.contactName'), 200],
    ['contactEmail', t('admin:budget.vendors.contactEmail'), 320],
    ['contactPhone', t('admin:budget.vendors.contactPhone'), 50],
    ['address', t('admin:budget.vendors.address'), 2000],
    ['notes', t('admin:budget.vendors.notes'), 10_000],
  ];
  return (
    <ConfirmDialog
      open
      onOpenChange={onClose}
      title={row ? t('admin:budget.vendors.edit') : t('admin:budget.vendors.new')}
      confirmLabel={t('common:action.save')}
      pending={pending}
      error={error}
      onConfirm={() => {
        onSave({ ...form, isActive });
      }}
    >
      {fields.map(([key, label, max]) => (
        <Field
          key={key}
          label={label}
          required={key === 'name'}
          autoFocus={key === 'name'}
          type={key === 'contactEmail' ? 'email' : 'text'}
          maxLength={max}
          value={form[key]}
          onChange={(e) => {
            setForm((f) => ({ ...f, [key]: e.target.value }));
          }}
        />
      ))}
      <CheckboxField
        label={t('admin:statuses.active')}
        checked={isActive}
        onChange={(e) => {
          setActive(e.target.checked);
        }}
      />
    </ConfirmDialog>
  );
}

// --- settings ---

const months = () =>
  Array.from(
    { length: 12 },
    (_, i) =>
      [
        String(i + 1),
        new Intl.DateTimeFormat(undefined, { month: 'long', timeZone: 'UTC' }).format(
          new Date(Date.UTC(2000, i, 1)),
        ),
      ] as const,
  );

/** "7, 0" → [7, 0]; the server checks the range. */
const parseRates = (text: string) =>
  text
    .split(/[,\s]+/)
    .filter((v) => v !== '')
    .map(Number);

export function BudgetSettingsPage(): React.JSX.Element {
  const queryClient = useQueryClient();
  const settings = useQuery(settingsQuery);
  const value = (key: string) => settings.data?.find((s) => s.key === key)?.value;
  const stored = {
    startMonth: String((value('budget.fiscalYearStartMonth') as number | undefined) ?? 4),
    currency: (value('budget.baseCurrency') as string | undefined) ?? 'THB',
    vat: ((value('budget.vatRates') as number[] | undefined) ?? []).join(', '),
    wht: ((value('budget.whtRates') as number[] | undefined) ?? []).join(', '),
    renewalTickets: (value('budget.renewalTickets') as boolean | undefined) ?? false,
    recurringDrafts: (value('budget.recurringDrafts') as boolean | undefined) ?? false,
  };
  const [edits, setEdits] = useState<Partial<typeof stored>>({});
  const shown = { ...stored, ...edits };
  const storedFallback = (value('budget.fallbackApproverId') as string | undefined) ?? '';
  const fallbackUser = useQuery({ ...userQuery(storedFallback), enabled: storedFallback !== '' });
  // undefined = unchanged, null = cleared.
  const [fallback, setFallback] = useState<{ id: string; displayName: string } | null>();
  const shownFallback =
    fallback !== undefined
      ? fallback
      : fallbackUser.data
        ? { id: storedFallback, displayName: fallbackUser.data.displayName }
        : null;
  const save = useMutation({
    mutationFn: async () => {
      const put = (key: string, v: unknown) =>
        apiSend('PUT', `/api/v1/settings/${key}`, { value: v });
      if (edits.startMonth !== undefined) {
        await put('budget.fiscalYearStartMonth', Number(edits.startMonth));
      }
      if (edits.currency !== undefined) await put('budget.baseCurrency', edits.currency);
      if (edits.vat !== undefined) await put('budget.vatRates', parseRates(edits.vat));
      if (edits.wht !== undefined) await put('budget.whtRates', parseRates(edits.wht));
      if (fallback !== undefined) await put('budget.fallbackApproverId', fallback?.id ?? '');
      if (edits.renewalTickets !== undefined) {
        await put('budget.renewalTickets', edits.renewalTickets);
      }
      if (edits.recurringDrafts !== undefined) {
        await put('budget.recurringDrafts', edits.recurringDrafts);
      }
    },
    onSuccess: async () => {
      setEdits({});
      setFallback(undefined);
      await queryClient.invalidateQueries({ queryKey: ['settings'] });
    },
  });
  if (settings.isPending) return <p role="status">{t('common:status.loading')}</p>;
  return (
    <section>
      <PageHeader title={t('admin:budget.settings.title')} />
      <form
        className="grid max-w-2xl gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          save.mutate();
        }}
      >
        <FormError error={settings.error ?? save.error} />
        <SelectField
          label={t('admin:budget.settings.startMonth')}
          hint={t('admin:budget.settings.startMonthHint')}
          value={shown.startMonth}
          options={months()}
          onChange={(e) => {
            setEdits((s) => ({ ...s, startMonth: e.target.value }));
          }}
        />
        <Field
          label={t('admin:budget.settings.currency')}
          required
          maxLength={3}
          pattern="[A-Z]{3}"
          value={shown.currency}
          onChange={(e) => {
            setEdits((s) => ({ ...s, currency: e.target.value.toUpperCase() }));
          }}
        />
        <Field
          label={t('admin:budget.settings.vatRates')}
          hint={t('admin:budget.settings.vatRatesHint')}
          required
          value={shown.vat}
          onChange={(e) => {
            setEdits((s) => ({ ...s, vat: e.target.value }));
          }}
        />
        <Field
          label={t('admin:budget.settings.whtRates')}
          hint={t('admin:budget.settings.whtRatesHint')}
          required
          value={shown.wht}
          onChange={(e) => {
            setEdits((s) => ({ ...s, wht: e.target.value }));
          }}
        />
        <UserPicker
          label={t('admin:budget.settings.fallbackApprover')}
          hint={t('admin:budget.settings.fallbackApproverHint')}
          value={shownFallback}
          onChange={setFallback}
        />
        <CheckboxField
          label={t('admin:budget.settings.renewalTickets')}
          checked={shown.renewalTickets}
          onChange={(e) => {
            setEdits((s) => ({ ...s, renewalTickets: e.target.checked }));
          }}
        />
        <CheckboxField
          label={t('admin:budget.settings.recurringDrafts')}
          checked={shown.recurringDrafts}
          onChange={(e) => {
            setEdits((s) => ({ ...s, recurringDrafts: e.target.checked }));
          }}
        />
        <div className="flex items-center gap-3">
          <Button type="submit" disabled={save.isPending}>
            {t('common:action.save')}
          </Button>
          <SavedNote show={save.isSuccess} text={t('admin:ticketSettings.saved')} />
        </div>
      </form>
    </section>
  );
}
