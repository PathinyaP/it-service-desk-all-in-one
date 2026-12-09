import {
  ASSET_FIELD_KINDS,
  ASSET_IMPORT_MAX_CHARS,
  ASSET_STATUS,
  parseCsvRecords,
  type AssetDetail,
  type AssetFieldDef,
  type AssetImportIssue,
  type AssetImportResult,
  type AssetInput,
  type AssetStatus,
  type AssetType,
} from '@itdesk/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { Download, Upload } from 'lucide-react';
import { useId, useState } from 'react';
import {
  Badge,
  CheckboxField,
  ConfirmDialog,
  DataTable,
  PageHeader,
  SavedNote,
  SelectField,
  UserPicker,
  formatDateTime,
  td,
  th,
  type PickedUser,
} from '@/components/admin';
import { Field } from '@/components/field';
import { FormError } from '@/components/form-error';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { locationsQuery } from '@/lib/admin';
import { vendorsQuery } from '@/lib/budget';
import {
  assetInputOf,
  assetQuery,
  assetsQuery,
  assetTypesQuery,
  deleteAsset,
  exportUrl,
  guessMapping,
  importAssets,
  importColumns,
  saveAsset,
  saveAssetType,
} from '@/lib/assets';
import { t } from '@/lib/i18n';
import { useSession } from '@/lib/session';
import { ListState, NewButton, RowActions, useCrud } from '@/pages/admin/org';
import { CostsPanel } from '@/pages/agent/expenses';

// Agent → Assets (FR-AST): list with filters and warranty view, asset page with history and
// linked tickets, types with custom fields, CSV import (mapping + dry run) and export.

// Keys written out in full so `pnpm i18n:check` sees them.
const STATUS: Record<AssetStatus, () => string> = {
  IN_STOCK: () => t('common:asset.status.IN_STOCK'),
  IN_USE: () => t('common:asset.status.IN_USE'),
  REPAIR: () => t('common:asset.status.REPAIR'),
  RETIRED: () => t('common:asset.status.RETIRED'),
  LOST: () => t('common:asset.status.LOST'),
};
export const assetStatusLabel = (s: AssetStatus) => STATUS[s]();
export const assetStatusTone = (s: AssetStatus) =>
  s === 'IN_USE' ? 'good' : s === 'REPAIR' || s === 'LOST' ? 'warn' : 'neutral';
const KIND: Record<AssetFieldDef['kind'], () => string> = {
  text: () => t('common:asset.kind.text'),
  number: () => t('common:asset.kind.number'),
  date: () => t('common:asset.kind.date'),
  choice: () => t('common:asset.kind.choice'),
};

function useCanWrite(): boolean {
  return useSession().permissions.includes('asset.write');
}

/** Today + days as YYYY-MM-DD (UTC; a day's error does not matter for this list). */
function inDays(days: number): string {
  return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
}

export function AssetsPage(): React.JSX.Element {
  const [search, setSearch] = useState('');
  const [typeId, setTypeId] = useState('');
  const [status, setStatus] = useState<AssetStatus | ''>('');
  const [warranty, setWarranty] = useState(false);
  const canWrite = useCanWrite();
  const navigate = useNavigate();
  const types = useQuery(assetTypesQuery);
  const filter = {
    search: search.trim() || undefined,
    typeId: typeId || undefined,
    status: status || undefined,
    warrantyBefore: warranty ? inDays(90) : undefined,
  };
  const list = useQuery(assetsQuery(filter));
  return (
    <section className="p-4">
      <PageHeader
        title={t('common:asset.title')}
        actions={
          <>
            <Button variant="outline" asChild>
              <a href={exportUrl(filter)} download>
                <Download aria-hidden="true" />
                {t('common:asset.export')}
              </a>
            </Button>
            {canWrite && (
              <>
                <Button variant="outline" asChild>
                  <Link to="/agent/assets/import">
                    <Upload aria-hidden="true" />
                    {t('common:asset.import.title')}
                  </Link>
                </Button>
                <Button variant="outline" asChild>
                  <Link to="/agent/assets/types">{t('common:asset.types')}</Link>
                </Button>
                <NewButton
                  label={t('common:asset.new')}
                  onClick={() => {
                    void navigate({ to: '/agent/assets/$assetId', params: { assetId: 'new' } });
                  }}
                />
              </>
            )}
          </>
        }
      />
      <div className="mb-4 grid max-w-4xl items-end gap-3 sm:grid-cols-4">
        <Field
          label={t('common:asset.search')}
          type="search"
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
          }}
        />
        <SelectField
          label={t('common:asset.field.type')}
          value={typeId}
          options={[
            ['', t('common:asset.anyType')],
            ...(types.data ?? []).map((ty) => [ty.id, ty.name] as const),
          ]}
          onChange={(event) => {
            setTypeId(event.target.value);
          }}
        />
        <SelectField
          label={t('common:asset.field.status')}
          value={status}
          options={[
            ['', t('common:asset.anyStatus')],
            ...ASSET_STATUS.map((s) => [s, assetStatusLabel(s)] as const),
          ]}
          onChange={(event) => {
            setStatus(event.target.value as AssetStatus | '');
          }}
        />
        <CheckboxField
          className="pb-2"
          label={t('common:asset.warrantySoon')}
          checked={warranty}
          onChange={(event) => {
            setWarranty(event.target.checked);
          }}
        />
      </div>
      <ListState
        error={list.error}
        pending={list.isPending}
        empty={(list.data?.length ?? 0) === 0}
        emptyText={t('common:asset.none')}
      >
        <DataTable label={t('common:asset.title')}>
          <thead>
            <tr>
              <th className={th}>{t('common:asset.field.assetTag')}</th>
              <th className={th}>{t('common:asset.field.name')}</th>
              <th className={th}>{t('common:asset.field.type')}</th>
              <th className={th}>{t('common:asset.field.status')}</th>
              <th className={th}>{t('common:asset.field.assignedTo')}</th>
              <th className={th}>{t('common:asset.field.warrantyEnd')}</th>
            </tr>
          </thead>
          <tbody>
            {(list.data ?? []).map((row) => (
              <tr key={row.id}>
                <td className={td}>
                  <Link
                    to="/agent/assets/$assetId"
                    params={{ assetId: row.id }}
                    className="font-medium hover:underline"
                  >
                    {row.assetTag}
                  </Link>
                </td>
                <td className={td}>{row.name}</td>
                <td className={td}>{row.typeName}</td>
                <td className={td}>
                  <Badge tone={assetStatusTone(row.status)}>{assetStatusLabel(row.status)}</Badge>
                </td>
                <td className={td}>{row.assignedTo?.displayName ?? ''}</td>
                <td className={td}>{row.warrantyEnd ?? ''}</td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      </ListState>
    </section>
  );
}

/** `id` is `new` for a new asset. */
export function AssetPage({ id }: { id: string }): React.JSX.Element {
  const asset = useQuery({ ...assetQuery(id), enabled: id !== 'new' });
  if (id === 'new') return <AssetForm asset={null} />;
  if (!asset.data) return <FormError error={asset.error} />;
  return <AssetForm key={asset.data.updatedAt} asset={asset.data} />;
}

const EMPTY: AssetInput = {
  assetTag: '',
  name: '',
  typeId: '',
  status: 'IN_STOCK',
  currency: 'THB',
  customFields: {},
};

function AssetForm({ asset }: { asset: AssetDetail | null }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const canWrite = useCanWrite();
  const types = useQuery(assetTypesQuery);
  const locations = useQuery(locationsQuery);
  const vendors = useQuery({ ...vendorsQuery, enabled: canWrite });
  const [form, setForm] = useState<AssetInput>(asset ? assetInputOf(asset) : EMPTY);
  const [user, setUser] = useState<PickedUser | null>(asset?.assignedTo ?? null);
  const [saved, setSaved] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const set = (patch: Partial<AssetInput>) => {
    setSaved(false);
    setForm((f) => ({ ...f, ...patch }));
  };
  const text = (key: keyof AssetInput) => {
    const value = form[key];
    return typeof value === 'string' ? value : '';
  };
  const type = types.data?.find((ty) => ty.id === form.typeId);
  const save = useMutation({
    mutationFn: () => saveAsset(asset?.id ?? null, { ...form, assignedToId: user?.id ?? null }),
    onSuccess: (savedId) => {
      void queryClient.invalidateQueries({ queryKey: ['assets'] });
      setSaved(true);
      if (!asset) void navigate({ to: '/agent/assets/$assetId', params: { assetId: savedId } });
    },
  });
  const remove = useMutation({
    mutationFn: () => deleteAsset(asset?.id ?? ''),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['assets'] });
      void navigate({ to: '/agent/assets' });
    },
  });
  const typeOptions = (types.data ?? []).filter((ty) => ty.isActive || ty.id === form.typeId);

  return (
    <section className="grid max-w-4xl gap-4 p-4">
      <Link to="/agent/assets" className="text-sm text-muted-foreground hover:underline">
        {t('common:asset.back')}
      </Link>
      <PageHeader
        title={asset ? `${asset.assetTag} · ${asset.name}` : t('common:asset.new')}
        actions={
          asset && canWrite ? (
            <Button
              variant="outline"
              onClick={() => {
                setDeleting(true);
              }}
            >
              {t('common:action.delete')}
            </Button>
          ) : null
        }
      />
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          save.mutate();
        }}
      >
        <fieldset disabled={!canWrite} className="grid gap-4 sm:grid-cols-2">
          <Field
            label={t('common:asset.field.assetTag')}
            required
            maxLength={100}
            value={form.assetTag}
            onChange={(e) => {
              set({ assetTag: e.target.value });
            }}
          />
          <Field
            label={t('common:asset.field.name')}
            required
            maxLength={200}
            value={form.name}
            onChange={(e) => {
              set({ name: e.target.value });
            }}
          />
          <SelectField
            label={t('common:asset.field.type')}
            required
            value={form.typeId}
            options={[
              ['', t('common:asset.chooseType')],
              ...typeOptions.map((ty) => [ty.id, ty.name] as const),
            ]}
            onChange={(e) => {
              set({ typeId: e.target.value });
            }}
          />
          <SelectField
            label={t('common:asset.field.status')}
            value={form.status ?? 'IN_STOCK'}
            options={ASSET_STATUS.map((s) => [s, assetStatusLabel(s)] as const)}
            onChange={(e) => {
              set({ status: e.target.value as AssetStatus });
            }}
          />
          <UserPicker
            label={t('common:asset.field.assignedTo')}
            value={user}
            onChange={(picked) => {
              setSaved(false);
              setUser(picked);
            }}
          />
          <SelectField
            label={t('common:asset.field.location')}
            value={text('locationId')}
            options={[
              ['', t('common:asset.noLocation')],
              ...(locations.data ?? []).map((l) => [l.id, l.name] as const),
            ]}
            onChange={(e) => {
              set({ locationId: e.target.value });
            }}
          />
          {(
            [
              ['manufacturer', t('common:asset.field.manufacturer')],
              ['model', t('common:asset.field.model')],
              ['serialNumber', t('common:asset.field.serialNumber')],
              ['vendor', t('common:asset.field.vendor')],
            ] as const
          ).map(([key, label]) => (
            <Field
              key={key}
              label={label}
              maxLength={200}
              value={text(key)}
              onChange={(e) => {
                set({ [key]: e.target.value });
              }}
            />
          ))}
          <SelectField
            label={t('common:asset.field.vendorId')}
            value={text('vendorId')}
            options={[
              ['', t('common:asset.noVendor')],
              ...(vendors.data ?? [])
                .filter((v) => v.isActive || v.id === form.vendorId)
                .map((v) => [v.id, v.name] as const),
            ]}
            onChange={(e) => {
              const picked = vendors.data?.find((v) => v.id === e.target.value);
              // The vendor text follows the pick when it was empty.
              set({
                vendorId: e.target.value,
                ...(picked && !text('vendor') ? { vendor: picked.name } : {}),
              });
            }}
          />
          <Field
            label={t('common:asset.field.purchaseDate')}
            type="date"
            value={text('purchaseDate')}
            onChange={(e) => {
              set({ purchaseDate: e.target.value });
            }}
          />
          <Field
            label={t('common:asset.field.warrantyEnd')}
            type="date"
            value={text('warrantyEnd')}
            onChange={(e) => {
              set({ warrantyEnd: e.target.value });
            }}
          />
          <Field
            label={t('common:asset.field.cost')}
            inputMode="decimal"
            pattern="\d{1,13}(\.\d{1,2})?"
            value={text('cost')}
            onChange={(e) => {
              set({ cost: e.target.value });
            }}
          />
          <Field
            label={t('common:asset.field.currency')}
            maxLength={3}
            pattern="[A-Z]{3}"
            value={text('currency')}
            onChange={(e) => {
              set({ currency: e.target.value.toUpperCase() });
            }}
          />
          {type?.fields.map((field) => (
            <CustomFieldInput
              key={field.key}
              field={field}
              value={form.customFields?.[field.key] ?? ''}
              onChange={(value) => {
                set({ customFields: { ...form.customFields, [field.key]: value } });
              }}
            />
          ))}
          <NotesField
            value={text('notes')}
            onChange={(notes) => {
              set({ notes });
            }}
          />
        </fieldset>
        <FormError error={save.error} />
        <SavedNote show={saved && !save.isPending} text={t('common:asset.saved')} />
        {canWrite && (
          <div>
            <Button type="submit" disabled={save.isPending}>
              {t('common:action.save')}
            </Button>
          </div>
        )}
      </form>

      {asset && <CostsPanel assetId={asset.id} />}
      {asset && <AssetHistory asset={asset} />}

      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title={t('common:asset.deleteTitle')}
        description={t('common:asset.deleteText')}
        confirmLabel={t('common:action.delete')}
        destructive
        pending={remove.isPending}
        error={remove.error}
        onConfirm={() => {
          remove.mutate();
        }}
      />
    </section>
  );
}

function NotesField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const id = useId();
  return (
    <div className="grid gap-2 sm:col-span-2">
      <Label htmlFor={id}>{t('common:asset.field.notes')}</Label>
      <textarea
        id={id}
        rows={3}
        maxLength={10_000}
        className="rounded-md border border-input bg-background px-3 py-2 text-sm"
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
        }}
      />
    </div>
  );
}

function CustomFieldInput({
  field,
  value,
  onChange,
}: {
  field: AssetFieldDef;
  value: string;
  onChange: (value: string) => void;
}) {
  if (field.kind === 'choice') {
    return (
      <SelectField
        label={field.label}
        required={field.required}
        value={value}
        options={[['', ''], ...field.options.map((o) => [o, o] as const)]}
        onChange={(e) => {
          onChange(e.target.value);
        }}
      />
    );
  }
  return (
    <Field
      label={field.label}
      required={field.required}
      type={field.kind === 'date' ? 'date' : 'text'}
      {...(field.kind === 'number'
        ? { inputMode: 'decimal' as const, pattern: '-?\\d+(\\.\\d+)?' }
        : {})}
      maxLength={1000}
      value={value}
      onChange={(e) => {
        onChange(e.target.value);
      }}
    />
  );
}

const EVENT: Record<AssetDetail['events'][number]['kind'], () => string> = {
  CREATED: () => t('common:asset.event.CREATED'),
  ASSIGNED: () => t('common:asset.event.ASSIGNED'),
  RETURNED: () => t('common:asset.event.RETURNED'),
  STATUS_CHANGED: () => t('common:asset.event.STATUS_CHANGED'),
  FIELD_CHANGED: () => t('common:asset.event.FIELD_CHANGED'),
};

function AssetHistory({ asset }: { asset: AssetDetail }) {
  const timeZone = useSession().user.timeZone;
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <div>
        <h2 className="mb-2 font-semibold">{t('common:asset.tickets')}</h2>
        {asset.tickets.length === 0 ? (
          <p className="text-muted-foreground">{t('common:asset.noTickets')}</p>
        ) : (
          <ul className="grid gap-1">
            {asset.tickets.map((ticket) => (
              <li key={ticket.id}>
                <Link
                  to="/agent/tickets"
                  search={{ view: 'all', id: ticket.id }}
                  className="hover:underline"
                >
                  <span className="font-mono text-xs">{ticket.number}</span> {ticket.title}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div>
        <h2 className="mb-2 font-semibold">{t('common:asset.history')}</h2>
        <ul className="grid gap-2 text-sm">
          {asset.events.map((event) => (
            <li key={event.id}>
              <span className="font-medium">{EVENT[event.kind]()}</span>
              {event.field ? <span className="ml-1 font-mono text-xs">{event.field}</span> : null}
              {event.oldValue !== null || event.newValue !== null ? (
                <span className="ml-1">
                  {event.oldValue ?? '–'} → {event.newValue ?? '–'}
                </span>
              ) : null}
              <div className="text-xs text-muted-foreground">
                {formatDateTime(event.createdAt, timeZone)}
                {event.actor ? ` · ${event.actor.displayName}` : ''}
              </div>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

// --- types ---

type FieldRow = AssetFieldDef & { optionsText: string };

export function AssetTypesPage(): React.JSX.Element {
  const list = useQuery(assetTypesQuery);
  const crud = useCrud<AssetType>('asset-types');
  const editing = crud.editing;
  return (
    <section className="grid gap-4 p-4">
      <Link to="/agent/assets" className="text-sm text-muted-foreground hover:underline">
        {t('common:asset.back')}
      </Link>
      <PageHeader
        title={t('common:asset.types')}
        actions={
          <NewButton
            label={t('common:asset.newType')}
            onClick={() => {
              crud.startNew();
            }}
          />
        }
      />
      <ListState
        error={list.error ?? crud.remove.error}
        pending={list.isPending}
        empty={(list.data?.length ?? 0) === 0}
        emptyText={t('common:asset.none')}
      >
        <DataTable label={t('common:asset.types')}>
          <thead>
            <tr>
              <th className={th}>{t('common:asset.field.name')}</th>
              <th className={th}>{t('common:asset.typeKey')}</th>
              <th className={th}>{t('common:asset.customFields')}</th>
              <th className={th}>{t('common:asset.title')}</th>
              <th className={th}>
                <span className="sr-only">{t('common:action.edit')}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {(list.data ?? []).map((row) => (
              <tr key={row.id}>
                <td className={td}>
                  {row.name}
                  {!row.isActive && <Badge tone="neutral">{t('common:asset.inactive')}</Badge>}
                </td>
                <td className={`${td} font-mono text-xs`}>{row.key}</td>
                <td className={td}>{row.fields.map((f) => f.label).join(', ')}</td>
                <td className={td}>{row.assetCount}</td>
                <td className={td}>
                  <RowActions
                    name={row.name}
                    onEdit={() => {
                      crud.startEdit(row);
                    }}
                    onDelete={() => {
                      crud.remove.mutate(row.id);
                    }}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      </ListState>
      {editing && (
        <TypeDialog
          type={editing === 'new' ? null : editing}
          onClose={() => {
            crud.close();
          }}
        />
      )}
    </section>
  );
}

function TypeDialog({ type, onClose }: { type: AssetType | null; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [name, setName] = useState(type?.name ?? '');
  const [key, setKey] = useState(type?.key ?? '');
  const [isActive, setActive] = useState(type?.isActive ?? true);
  const [fields, setFields] = useState<FieldRow[]>(
    (type?.fields ?? []).map((f) => ({ ...f, optionsText: f.options.join(', ') })),
  );
  const save = useMutation({
    mutationFn: () =>
      saveAssetType(type?.id ?? null, {
        name,
        key,
        isActive,
        fields: fields.map(({ optionsText, ...f }) => ({
          ...f,
          options:
            f.kind === 'choice'
              ? optionsText
                  .split(',')
                  .map((o) => o.trim())
                  .filter((o) => o !== '')
              : [],
        })),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['asset-types'] });
      onClose();
    },
  });
  const patch = (i: number, change: Partial<FieldRow>) => {
    setFields((all) => all.map((f, j) => (j === i ? { ...f, ...change } : f)));
  };
  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={type ? type.name : t('common:asset.newType')}
      confirmLabel={t('common:action.save')}
      pending={save.isPending}
      error={save.error}
      onConfirm={() => {
        save.mutate();
      }}
    >
      <Field
        label={t('common:asset.field.name')}
        required
        maxLength={100}
        value={name}
        onChange={(e) => {
          setName(e.target.value);
        }}
      />
      <Field
        label={t('common:asset.typeKey')}
        hint={t('common:asset.typeKeyHint')}
        required
        maxLength={50}
        pattern="[a-z][a-z0-9_\-]*"
        value={key}
        onChange={(e) => {
          setKey(e.target.value);
        }}
      />
      <CheckboxField
        label={t('common:asset.active')}
        checked={isActive}
        onChange={(e) => {
          setActive(e.target.checked);
        }}
      />
      <fieldset className="grid gap-3">
        <legend className="mb-1 font-medium">{t('common:asset.customFields')}</legend>
        {fields.map((field, i) => (
          <div key={i} className="grid gap-2 rounded-md border p-2 sm:grid-cols-2">
            <Field
              label={t('common:asset.fieldLabel')}
              required
              maxLength={100}
              value={field.label}
              onChange={(e) => {
                patch(i, { label: e.target.value });
              }}
            />
            <Field
              label={t('common:asset.fieldKey')}
              required
              maxLength={50}
              pattern="[a-z][a-zA-Z0-9_]*"
              value={field.key}
              onChange={(e) => {
                patch(i, { key: e.target.value });
              }}
            />
            <SelectField
              label={t('common:asset.fieldKind')}
              value={field.kind}
              options={ASSET_FIELD_KINDS.map((k) => [k, KIND[k]()] as const)}
              onChange={(e) => {
                patch(i, { kind: e.target.value as AssetFieldDef['kind'] });
              }}
            />
            {field.kind === 'choice' ? (
              <Field
                label={t('common:asset.fieldOptions')}
                value={field.optionsText}
                onChange={(e) => {
                  patch(i, { optionsText: e.target.value });
                }}
              />
            ) : (
              <span />
            )}
            <CheckboxField
              label={t('common:asset.fieldRequired')}
              checked={field.required}
              onChange={(e) => {
                patch(i, { required: e.target.checked });
              }}
            />
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setFields((all) => all.filter((_, j) => j !== i));
              }}
            >
              {t('common:asset.removeField')}
            </Button>
          </div>
        ))}
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            setFields((all) => [
              ...all,
              { key: '', label: '', kind: 'text', required: false, options: [], optionsText: '' },
            ]);
          }}
        >
          {t('common:asset.addField')}
        </Button>
      </fieldset>
    </ConfirmDialog>
  );
}

// --- import ---

const ACTION_TONE = { create: 'good', update: 'warn', unchanged: 'neutral', error: 'bad' } as const;
const ACTION: Record<AssetImportResult['rows'][number]['action'], () => string> = {
  create: () => t('common:asset.import.action.create'),
  update: () => t('common:asset.import.action.update'),
  unchanged: () => t('common:asset.import.action.unchanged'),
  error: () => t('common:asset.import.action.error'),
};

const ISSUE: Record<AssetImportIssue, () => string> = {
  tag_missing: () => t('common:asset.import.issue.tag_missing'),
  tag_duplicate: () => t('common:asset.import.issue.tag_duplicate'),
  name_missing: () => t('common:asset.import.issue.name_missing'),
  type_unknown: () => t('common:asset.import.issue.type_unknown'),
  status_invalid: () => t('common:asset.import.issue.status_invalid'),
  user_unknown: () => t('common:asset.import.issue.user_unknown'),
  location_unknown: () => t('common:asset.import.issue.location_unknown'),
  date_invalid: () => t('common:asset.import.issue.date_invalid'),
  cost_invalid: () => t('common:asset.import.issue.cost_invalid'),
  currency_invalid: () => t('common:asset.import.issue.currency_invalid'),
  field_unknown: () => t('common:asset.import.issue.field_unknown'),
  field_invalid: () => t('common:asset.import.issue.field_invalid'),
  field_required: () => t('common:asset.import.issue.field_required'),
  too_long: () => t('common:asset.import.issue.too_long'),
};

export function AssetImportPage(): React.JSX.Element {
  const queryClient = useQueryClient();
  const fileId = useId();
  const types = useQuery(assetTypesQuery);
  const columns = importColumns(types.data ?? []);
  const [csv, setCsv] = useState<string | null>(null);
  const [header, setHeader] = useState<string[]>([]);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [fileError, setFileError] = useState(false);
  const run = useMutation({
    mutationFn: (dryRun: boolean) => importAssets({ csv: csv ?? '', mapping, dryRun }),
    onSuccess: (result) => {
      if (result.applied) void queryClient.invalidateQueries({ queryKey: ['assets'] });
    },
  });
  const result = run.data;
  const changes = result ? result.totals.create + result.totals.update : 0;

  return (
    <section className="grid gap-4 p-4">
      <Link to="/agent/assets" className="text-sm text-muted-foreground hover:underline">
        {t('common:asset.back')}
      </Link>
      <PageHeader title={t('common:asset.import.title')} />
      <p className="max-w-3xl text-muted-foreground">{t('common:asset.import.description')}</p>

      <div className="grid max-w-md gap-2">
        <Label htmlFor={fileId}>{t('common:asset.import.file')}</Label>
        <input
          id={fileId}
          type="file"
          accept=".csv,text/csv"
          className="text-sm file:mr-3 file:rounded-md file:border file:bg-background file:px-3 file:py-1.5"
          onChange={(event) => {
            const file = event.target.files?.[0];
            run.reset();
            setCsv(null);
            setHeader([]);
            setFileError(false);
            if (!file) return;
            void file.text().then((text) => {
              let head: string[];
              try {
                head = parseCsvRecords(text).header;
              } catch {
                head = [];
              }
              if (text.length > ASSET_IMPORT_MAX_CHARS || head.length === 0) {
                setFileError(true);
                return;
              }
              setCsv(text);
              setHeader(head);
              setMapping(guessMapping(head, columns));
            });
          }}
        />
        {fileError ? (
          <p role="alert" className="text-sm text-destructive">
            {t('common:asset.import.badFile')}
          </p>
        ) : null}
      </div>

      {csv !== null && (
        <fieldset className="grid max-w-4xl gap-3 sm:grid-cols-3">
          <legend className="mb-2 font-medium">{t('common:asset.import.mapping')}</legend>
          {columns.map((column) => (
            <SelectField
              key={column}
              label={column}
              value={mapping[column] ?? ''}
              options={[['', t('common:asset.import.skip')], ...header.map((h) => [h, h] as const)]}
              onChange={(e) => {
                run.reset();
                const value = e.target.value;
                setMapping((old) => {
                  const rest = Object.fromEntries(
                    Object.entries(old).filter(([key]) => key !== column),
                  );
                  return value ? { ...rest, [column]: value } : rest;
                });
              }}
            />
          ))}
        </fieldset>
      )}

      <div className="flex flex-wrap gap-2">
        <Button
          variant={result && !result.dryRun ? 'outline' : 'default'}
          disabled={csv === null || mapping.assetTag === undefined || run.isPending}
          onClick={() => {
            run.mutate(true);
          }}
        >
          {t('common:asset.import.check')}
        </Button>
        {result?.dryRun && result.totals.error === 0 && changes > 0 ? (
          <Button
            disabled={run.isPending}
            onClick={() => {
              run.mutate(false);
            }}
          >
            {t('common:asset.import.apply', { count: changes })}
          </Button>
        ) : null}
      </div>

      <FormError error={run.error} />
      {result ? (
        <div className="grid gap-3">
          <p role="status" className="font-medium">
            {result.applied
              ? t('common:asset.import.applied')
              : result.totals.error > 0
                ? t('common:asset.import.blocked')
                : t('common:asset.import.totals', { ...result.totals })}
          </p>
          <DataTable label={t('common:asset.import.title')}>
            <thead>
              <tr>
                <th className={th}>{t('common:asset.import.line')}</th>
                <th className={th}>{t('common:asset.field.assetTag')}</th>
                <th className={th}>{t('common:asset.import.result')}</th>
                <th className={th}>{t('common:asset.import.issues')}</th>
              </tr>
            </thead>
            <tbody>
              {/* Problems first: they are what the user has to fix. */}
              {[...result.rows]
                .sort(
                  (a, b) =>
                    Number(b.action === 'error') - Number(a.action === 'error') || a.line - b.line,
                )
                .map((row) => (
                  <tr key={row.line}>
                    <td className={td}>{row.line}</td>
                    <td className={td}>{row.assetTag}</td>
                    <td className={td}>
                      <Badge tone={ACTION_TONE[row.action]}>{ACTION[row.action]()}</Badge>
                    </td>
                    <td className={td}>
                      <ul className="grid gap-0.5">
                        {row.issues.map((issue) => (
                          <li key={`${issue.code}-${issue.column}`}>
                            <span className="font-mono text-xs text-muted-foreground">
                              {issue.column}
                            </span>{' '}
                            {ISSUE[issue.code]()}
                          </li>
                        ))}
                      </ul>
                    </td>
                  </tr>
                ))}
            </tbody>
          </DataTable>
        </div>
      ) : null}
    </section>
  );
}
