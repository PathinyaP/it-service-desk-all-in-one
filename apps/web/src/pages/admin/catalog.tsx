import {
  BUDGET_CHECK_MODES,
  FORM_FIELD_TYPES,
  V1_TICKET_TYPES,
  isInputField,
  type CatalogItem,
  type CatalogItemInput,
  type FormField,
  type FormFieldType,
  type FormLabels,
  type FormSchema,
  type Service,
  type ServiceInput,
} from '@itdesk/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { ArrowDown, ArrowUp, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { z } from 'zod';
import {
  Badge,
  CheckboxField,
  ConfirmDialog,
  DataTable,
  PageHeader,
  SavedNote,
  SelectField,
  td,
  th,
} from '@/components/admin';
import { CatalogForm, type RawAnswers } from '@/components/catalog-form';
import { Field } from '@/components/field';
import { FormError } from '@/components/form-error';
import { Button } from '@/components/ui/button';
import { teamsQuery } from '@/lib/admin';
import { apiSend } from '@/lib/api';
import { approvalChainsQuery } from '@/lib/approvals';
import { costCategoriesQuery } from '@/lib/budget';
import {
  catalogItemQuery,
  catalogItemsQuery,
  moveField,
  newField,
  servicesQuery,
  translationsQuery,
} from '@/lib/catalog';
import { t } from '@/lib/i18n';
import { languagesQuery } from '@/lib/languages';
import { categoriesQuery, categoryOptions } from '@/lib/servicedesk';
import { typeLabel } from '@/lib/ticket-labels';
import { ListState, NewButton, RowActions, useCrud } from './org';

// Admin → Service catalogue: services, items and the form builder (FR-PRT-3, docs/05 form builder).

// Keys written out in full so `pnpm i18n:check` sees them.
const FIELD_TYPE: Record<FormFieldType, () => string> = {
  text: () => t('admin:catalog.fieldType.text'),
  textarea: () => t('admin:catalog.fieldType.textarea'),
  number: () => t('admin:catalog.fieldType.number'),
  date: () => t('admin:catalog.fieldType.date'),
  select: () => t('admin:catalog.fieldType.select'),
  multiselect: () => t('admin:catalog.fieldType.multiselect'),
  checkbox: () => t('admin:catalog.fieldType.checkbox'),
  user: () => t('admin:catalog.fieldType.user'),
  systems: () => t('admin:catalog.fieldType.systems'),
  leaver: () => t('admin:catalog.fieldType.leaver'),
  file: () => t('admin:catalog.fieldType.file'),
  section: () => t('admin:catalog.fieldType.section'),
  info: () => t('admin:catalog.fieldType.info'),
};
const fieldTypeLabel = (type: FormFieldType) => FIELD_TYPE[type]();

export function CatalogPage(): React.JSX.Element {
  const services = useQuery(servicesQuery);
  const items = useQuery(catalogItemsQuery);
  const teams = useQuery(teamsQuery);
  const crud = useCrud<Service>('services');
  const serviceRows = services.data ?? [];
  const serviceName = new Map(serviceRows.map((s) => [s.id, s.name]));
  const teamOptions = (teams.data ?? []).map((team) => [team.id, team.name] as const);
  return (
    <section className="grid gap-8">
      <div>
        <PageHeader
          title={t('admin:catalog.services')}
          actions={<NewButton label={t('admin:catalog.newService')} onClick={crud.startNew} />}
        />
        <ListState
          error={services.error}
          pending={services.isPending}
          empty={serviceRows.length === 0}
          emptyText={t('admin:catalog.noServices')}
        >
          <DataTable label={t('admin:catalog.services')}>
            <thead>
              <tr>
                <th className={th}>{t('admin:catalog.name')}</th>
                <th className={th}>{t('admin:catalog.order')}</th>
                <th className={th}>{t('admin:statuses.state')}</th>
                <th className={th} />
              </tr>
            </thead>
            <tbody>
              {serviceRows.map((row) => (
                <tr key={row.id}>
                  <td className={`${td} font-medium`}>{row.name}</td>
                  <td className={td}>{row.sortOrder}</td>
                  <td className={td}>
                    {row.isActive ? null : <Badge>{t('admin:statuses.inactive')}</Badge>}
                  </td>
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
      </div>
      <div>
        <PageHeader
          title={t('admin:catalog.items')}
          actions={
            <Button asChild>
              <Link to="/admin/catalog/$itemId" params={{ itemId: 'new' }}>
                {t('admin:catalog.newItem')}
              </Link>
            </Button>
          }
        />
        <ListState
          error={items.error}
          pending={items.isPending}
          empty={(items.data ?? []).length === 0}
          emptyText={t('admin:catalog.noItems')}
        >
          <DataTable label={t('admin:catalog.items')}>
            <thead>
              <tr>
                <th className={th}>{t('admin:catalog.name')}</th>
                <th className={th}>{t('admin:catalog.service')}</th>
                <th className={th}>{t('admin:catalog.questions')}</th>
                <th className={th}>{t('admin:statuses.state')}</th>
              </tr>
            </thead>
            <tbody>
              {(items.data ?? []).map((item) => (
                <tr key={item.id}>
                  <td className={`${td} font-medium`}>
                    <Link
                      to="/admin/catalog/$itemId"
                      params={{ itemId: item.id }}
                      className="underline-offset-4 hover:underline"
                    >
                      {item.name}
                    </Link>
                  </td>
                  <td className={td}>{item.serviceId ? serviceName.get(item.serviceId) : null}</td>
                  <td className={td}>{item.form.fields.filter(isInputField).length}</td>
                  <td className={td}>
                    {item.isActive ? null : <Badge>{t('admin:statuses.inactive')}</Badge>}
                  </td>
                </tr>
              ))}
            </tbody>
          </DataTable>
        </ListState>
      </div>
      {crud.editing ? (
        <ServiceDialog
          row={crud.editing === 'new' ? null : crud.editing}
          teams={teamOptions}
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
        description={t('admin:catalog.deleteService', { name: crud.deleting?.name ?? '' })}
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

function ServiceDialog({
  row,
  teams,
  pending,
  error,
  onClose,
  onSave,
}: {
  row: Service | null;
  teams: readonly (readonly [string, string])[];
  pending: boolean;
  error: unknown;
  onClose: () => void;
  onSave: (body: ServiceInput) => void;
}) {
  const [name, setName] = useState(row?.name ?? '');
  const [description, setDescription] = useState(row?.description ?? '');
  const [ownerTeamId, setOwner] = useState(row?.ownerTeamId ?? '');
  const [sortOrder, setSortOrder] = useState(String(row?.sortOrder ?? 0));
  const [isActive, setActive] = useState(row?.isActive ?? true);
  return (
    <ConfirmDialog
      open
      onOpenChange={onClose}
      title={row ? t('admin:catalog.editService') : t('admin:catalog.newService')}
      confirmLabel={t('common:action.save')}
      pending={pending}
      error={error}
      onConfirm={() => {
        onSave({ name, description, ownerTeamId, sortOrder: Number(sortOrder) || 0, isActive });
      }}
    >
      <Field
        label={t('admin:catalog.name')}
        required
        maxLength={200}
        autoFocus
        value={name}
        onChange={(e) => {
          setName(e.target.value);
        }}
      />
      <Field
        label={t('admin:catalog.description')}
        maxLength={2000}
        value={description}
        onChange={(e) => {
          setDescription(e.target.value);
        }}
      />
      <SelectField
        label={t('admin:catalog.ownerTeam')}
        value={ownerTeamId}
        onChange={(e) => {
          setOwner(e.target.value);
        }}
        options={[['', t('admin:user.none')], ...teams]}
      />
      <Field
        label={t('admin:catalog.order')}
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
      {row ? <TranslationEditor base={`/api/v1/services/${row.id}`} /> : null}
    </ConfirmDialog>
  );
}

// --- item editor ---

export function CatalogItemPage({ id }: { id: string }): React.JSX.Element {
  const isNew = id === 'new';
  const item = useQuery({ ...catalogItemQuery(id), enabled: !isNew });
  if (!isNew && !item.data) {
    return (
      <ListState error={item.error} pending={item.isPending} empty={false} emptyText="">
        {null}
      </ListState>
    );
  }
  return <ItemEditor key={id} item={item.data ?? null} />;
}

// Keys written out in full so `pnpm i18n:check` sees them.
const BUDGET_CHECK: Record<CatalogItem['budgetCheck'], () => string> = {
  OFF: () => t('admin:catalog.budgetCheckMode.OFF'),
  WARN: () => t('admin:catalog.budgetCheckMode.WARN'),
  ENFORCE: () => t('admin:catalog.budgetCheckMode.ENFORCE'),
};

function ItemEditor({ item }: { item: CatalogItem | null }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const services = useQuery(servicesQuery);
  const categories = useQuery(categoriesQuery);
  const teams = useQuery(teamsQuery);
  const chains = useQuery(approvalChainsQuery);
  const [name, setName] = useState(item?.name ?? '');
  const [description, setDescription] = useState(item?.description ?? '');
  const [serviceId, setService] = useState(item?.serviceId ?? '');
  const [categoryId, setCategory] = useState(item?.categoryId ?? '');
  const [defaultTeamId, setTeam] = useState(item?.defaultTeamId ?? '');
  const [approvalChainId, setChain] = useState(item?.approvalChainId ?? '');
  const costCategories = useQuery(costCategoriesQuery);
  const [costCategoryId, setCostCategory] = useState(item?.costCategoryId ?? '');
  const [defaultEstimatedCost, setEstimate] = useState(item?.defaultEstimatedCost ?? '');
  const [budgetCheck, setBudgetCheck] = useState<CatalogItem['budgetCheck']>(
    item?.budgetCheck ?? 'OFF',
  );
  const [ticketType, setType] = useState<CatalogItem['ticketType']>(
    item?.ticketType ?? 'SERVICE_REQUEST',
  );
  const [icon, setIcon] = useState(item?.icon ?? '');
  const [sortOrder, setSortOrder] = useState(String(item?.sortOrder ?? 0));
  const [isActive, setActive] = useState(item?.isActive ?? true);
  const [fields, setFields] = useState<FormField[]>(item?.form.fields ?? []);
  const [deleting, setDeleting] = useState(false);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['catalog-items'] });

  const save = useMutation({
    mutationFn: async (body: CatalogItemInput): Promise<{ id: string } | null> => {
      if (!item) return apiSend('POST', '/api/v1/catalog-items', body, idResponse);
      await apiSend('PUT', `/api/v1/catalog-items/${item.id}`, body);
      return null;
    },
    onSuccess: async (created) => {
      await refresh();
      if (created) {
        void navigate({ to: '/admin/catalog/$itemId', params: { itemId: created.id } });
      }
    },
  });
  const remove = useMutation({
    mutationFn: () => apiSend('DELETE', `/api/v1/catalog-items/${item?.id ?? ''}`),
    onSuccess: async () => {
      await refresh();
      void navigate({ to: '/admin/catalog' });
    },
  });

  return (
    <section className="grid gap-6">
      <PageHeader
        title={item ? item.name : t('admin:catalog.newItem')}
        actions={
          <>
            <Button asChild variant="outline">
              <Link to="/admin/catalog">{t('admin:catalog.back')}</Link>
            </Button>
            {item ? (
              <Button
                variant="destructive"
                onClick={() => {
                  remove.reset();
                  setDeleting(true);
                }}
              >
                {t('common:action.delete')}
              </Button>
            ) : null}
          </>
        }
      />
      <form
        className="grid gap-6"
        onSubmit={(event) => {
          event.preventDefault();
          save.mutate({
            name,
            description,
            serviceId,
            categoryId,
            defaultTeamId,
            approvalChainId,
            costCategoryId,
            defaultEstimatedCost,
            budgetCheck,
            ticketType,
            icon,
            sortOrder: Number(sortOrder) || 0,
            isActive,
            form: { fields },
          });
        }}
      >
        <div className="grid gap-4 md:grid-cols-2">
          <Field
            label={t('admin:catalog.name')}
            required
            maxLength={200}
            value={name}
            onChange={(e) => {
              setName(e.target.value);
            }}
          />
          <Field
            label={t('admin:catalog.description')}
            maxLength={2000}
            value={description}
            onChange={(e) => {
              setDescription(e.target.value);
            }}
          />
          <SelectField
            label={t('admin:catalog.service')}
            value={serviceId}
            onChange={(e) => {
              setService(e.target.value);
            }}
            options={[
              ['', t('admin:user.none')],
              ...(services.data ?? []).map((s) => [s.id, s.name] as const),
            ]}
          />
          <SelectField
            label={t('admin:catalog.category')}
            value={categoryId}
            onChange={(e) => {
              setCategory(e.target.value);
            }}
            options={[
              ['', t('admin:user.none')],
              ...categoryOptions(categories.data ?? [], item?.categoryId ?? null),
            ]}
          />
          <SelectField
            label={t('admin:catalog.team')}
            hint={t('admin:catalog.teamHint')}
            value={defaultTeamId}
            onChange={(e) => {
              setTeam(e.target.value);
            }}
            options={[
              ['', t('admin:user.none')],
              ...(teams.data ?? []).map((team) => [team.id, team.name] as const),
            ]}
          />
          <SelectField
            label={t('admin:catalog.approvalChain')}
            hint={t('admin:catalog.approvalChainHint')}
            value={approvalChainId}
            onChange={(e) => {
              setChain(e.target.value);
            }}
            options={[
              ['', t('admin:user.none')],
              ...(chains.data ?? [])
                .filter((c) => c.isActive || c.id === item?.approvalChainId)
                .map((c) => [c.id, c.name] as const),
            ]}
          />
          <SelectField
            label={t('admin:catalog.budgetCheck')}
            hint={t('admin:catalog.budgetCheckHint')}
            value={budgetCheck}
            onChange={(e) => {
              setBudgetCheck(e.target.value as CatalogItem['budgetCheck']);
            }}
            options={BUDGET_CHECK_MODES.map((m) => [m, BUDGET_CHECK[m]()] as const)}
          />
          <SelectField
            label={t('admin:catalog.costCategory')}
            value={costCategoryId}
            required={budgetCheck !== 'OFF'}
            onChange={(e) => {
              setCostCategory(e.target.value);
            }}
            options={[
              ['', t('admin:user.none')],
              ...(costCategories.data ?? [])
                .filter((c) => c.isActive || c.id === item?.costCategoryId)
                .map((c) => [c.id, `${c.code} ${c.name}`] as const),
            ]}
          />
          <Field
            label={t('admin:catalog.estimatedCost')}
            hint={t('admin:catalog.estimatedCostHint')}
            inputMode="decimal"
            value={defaultEstimatedCost}
            onChange={(e) => {
              setEstimate(e.target.value);
            }}
          />
          <SelectField
            label={t('admin:catalog.ticketType')}
            value={ticketType}
            onChange={(e) => {
              setType(e.target.value as CatalogItem['ticketType']);
            }}
            options={V1_TICKET_TYPES.map((type) => [type, typeLabel(type)] as const)}
          />
          <Field
            label={t('admin:categories.icon')}
            hint={t('admin:categories.iconHint')}
            pattern="[a-z0-9-]{0,50}"
            value={icon}
            onChange={(e) => {
              setIcon(e.target.value);
            }}
          />
          <Field
            label={t('admin:catalog.order')}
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
        </div>
        <div className="grid gap-6 lg:grid-cols-2">
          <FormBuilder fields={fields} onChange={setFields} />
          <Preview form={{ fields }} />
        </div>
        <FormError error={save.error} />
        <div className="flex items-center gap-3">
          <Button type="submit" disabled={save.isPending}>
            {t('common:action.save')}
          </Button>
          <SavedNote show={save.isSuccess} text={t('admin:catalog.saved')} />
        </div>
      </form>
      {item ? (
        <TranslationEditor base={`/api/v1/catalog-items/${item.id}`} form={item.form} />
      ) : null}
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title={t('common:action.delete')}
        description={t('admin:catalog.deleteItem', { name: item?.name ?? '' })}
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

const idResponse = z.object({ id: z.string() });

function FormBuilder({
  fields,
  onChange,
}: {
  fields: FormField[];
  onChange: (fields: FormField[]) => void;
}) {
  const [type, setType] = useState<FormFieldType>('text');
  const update = (index: number, patch: Partial<FormField>) => {
    onChange(fields.map((f, i) => (i === index ? { ...f, ...patch } : f)));
  };
  return (
    <div className="grid content-start gap-3">
      <h2 className="text-lg font-semibold">{t('admin:catalog.form')}</h2>
      {fields.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('admin:catalog.noQuestions')}</p>
      ) : null}
      {fields.map((field, index) => (
        <FieldEditor
          key={index}
          field={field}
          earlier={fields.slice(0, index).filter(isInputField)}
          first={index === 0}
          last={index === fields.length - 1}
          onChange={(patch) => {
            update(index, patch);
          }}
          onMove={(delta) => {
            onChange(moveField(fields, index, delta));
          }}
          onRemove={() => {
            onChange(fields.filter((_, i) => i !== index));
          }}
        />
      ))}
      <div className="flex items-end gap-2">
        <SelectField
          className="flex-1"
          label={t('admin:catalog.fieldTypeLabel')}
          value={type}
          onChange={(e) => {
            setType(e.target.value as FormFieldType);
          }}
          options={FORM_FIELD_TYPES.map((value) => [value, fieldTypeLabel(value)] as const)}
        />
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            onChange([...fields, newField(type, fields, t('admin:catalog.newQuestion'))]);
          }}
        >
          {t('admin:catalog.addQuestion')}
        </Button>
      </div>
    </div>
  );
}

function FieldEditor({
  field,
  earlier,
  first,
  last,
  onChange,
  onMove,
  onRemove,
}: {
  field: FormField;
  earlier: FormField[];
  first: boolean;
  last: boolean;
  onChange: (patch: Partial<FormField>) => void;
  onMove: (delta: -1 | 1) => void;
  onRemove: () => void;
}) {
  const choice = field.type === 'select' || field.type === 'multiselect';
  const source = earlier.find((f) => f.key === field.showIf?.field);
  return (
    <fieldset className="grid gap-3 rounded-md border p-3">
      <legend className="flex w-full items-center justify-between gap-2 px-1 text-sm font-medium">
        <span>{fieldTypeLabel(field.type)}</span>
        <span className="flex gap-1">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-7"
            disabled={first}
            aria-label={t('admin:statuses.moveUp', { name: field.label })}
            onClick={() => {
              onMove(-1);
            }}
          >
            <ArrowUp aria-hidden="true" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-7"
            disabled={last}
            aria-label={t('admin:statuses.moveDown', { name: field.label })}
            onClick={() => {
              onMove(1);
            }}
          >
            <ArrowDown aria-hidden="true" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-7"
            aria-label={t('admin:catalog.removeQuestion', { name: field.label })}
            onClick={onRemove}
          >
            <Trash2 aria-hidden="true" />
          </Button>
        </span>
      </legend>
      <Field
        label={isInputField(field) ? t('admin:catalog.label') : t('admin:catalog.text')}
        required
        maxLength={500}
        value={field.label}
        onChange={(e) => {
          onChange({ label: e.target.value });
        }}
      />
      {isInputField(field) ? (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field
              label={t('admin:catalog.key')}
              hint={t('admin:catalog.keyHint')}
              required
              pattern="[a-z][a-zA-Z0-9_]{0,49}"
              value={field.key}
              onChange={(e) => {
                onChange({ key: e.target.value });
              }}
            />
            <Field
              label={t('admin:catalog.help')}
              maxLength={500}
              value={field.help}
              onChange={(e) => {
                onChange({ help: e.target.value });
              }}
            />
          </div>
          <CheckboxField
            label={t('admin:catalog.required')}
            checked={field.required}
            onChange={(e) => {
              onChange({ required: e.target.checked });
            }}
          />
          {choice ? (
            <div className="grid gap-2">
              <label className="text-sm font-medium" htmlFor={`options-${field.key}`}>
                {t('admin:catalog.options')}
              </label>
              <textarea
                id={`options-${field.key}`}
                rows={3}
                className="rounded-md border bg-background px-3 py-2 text-sm"
                aria-describedby={`options-${field.key}-hint`}
                defaultValue={field.options.map((o) => `${o.value}=${o.label}`).join('\n')}
                onChange={(e) => {
                  onChange({ options: parseOptions(e.target.value) });
                }}
              />
              <p id={`options-${field.key}-hint`} className="text-sm text-muted-foreground">
                {t('admin:catalog.optionsHint')}
              </p>
            </div>
          ) : null}
        </>
      ) : null}
      {earlier.length > 0 ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <SelectField
            label={t('admin:catalog.showIf')}
            value={field.showIf?.field ?? ''}
            onChange={(e) => {
              onChange({ showIf: e.target.value ? { field: e.target.value, equals: '' } : null });
            }}
            options={[
              ['', t('admin:catalog.always')],
              ...earlier.map((f) => [f.key, f.label] as const),
            ]}
          />
          {field.showIf ? (
            source && source.options.length > 0 ? (
              <SelectField
                label={t('admin:catalog.equals')}
                value={field.showIf.equals}
                onChange={(e) => {
                  onChange({ showIf: { field: source.key, equals: e.target.value } });
                }}
                options={[['', ''], ...source.options.map((o) => [o.value, o.label] as const)]}
              />
            ) : (
              <Field
                label={t('admin:catalog.equals')}
                hint={source?.type === 'checkbox' ? t('admin:catalog.equalsCheckbox') : undefined}
                maxLength={100}
                value={field.showIf.equals}
                onChange={(e) => {
                  onChange({
                    showIf: { field: field.showIf?.field ?? '', equals: e.target.value },
                  });
                }}
              />
            )
          ) : null}
        </div>
      ) : null}
    </fieldset>
  );
}

/** One option per line: `value=Label`, or just `Label` (value = label). */
function parseOptions(text: string): FormField['options'] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '')
    .map((line) => {
      const at = line.indexOf('=');
      return at > 0
        ? { value: line.slice(0, at).trim(), label: line.slice(at + 1).trim() }
        : { value: line, label: line };
    });
}

function Preview({ form }: { form: FormSchema }) {
  const [answers, setAnswers] = useState<RawAnswers>({});
  return (
    <div className="grid content-start gap-3">
      <h2 className="text-lg font-semibold">{t('admin:catalog.preview')}</h2>
      <div className="rounded-lg border p-4 text-base">
        <CatalogForm form={form} answers={answers} errors={{}} onChange={setAnswers} />
      </div>
    </div>
  );
}

// --- translations ---

/**
 * Text in other languages (docs/07-i18n.md §1, content). Shown only when an admin enabled a
 * language besides the default one.
 */
function TranslationEditor({ base, form }: { base: string; form?: FormSchema }) {
  const languages = useQuery(languagesQuery);
  const others = (languages.data?.languages ?? []).filter(
    (l) => l.code !== languages.data?.defaultLocale,
  );
  const [locale, setLocale] = useState('');
  if (others.length === 0) return null;
  const current = locale || (others[0]?.code ?? '');
  return (
    <div className="grid gap-3 rounded-md border p-3">
      <h2 className="text-lg font-semibold">{t('admin:catalog.translations')}</h2>
      <SelectField
        label={t('admin:catalog.language')}
        value={current}
        onChange={(e) => {
          setLocale(e.target.value);
        }}
        options={others.map((l) => [l.code, l.nativeName] as const)}
      />
      <TranslationForm key={current} base={base} locale={current} form={form} />
    </div>
  );
}

function TranslationForm({
  base,
  locale,
  form,
}: {
  base: string;
  locale: string;
  form: FormSchema | undefined;
}) {
  const queryClient = useQueryClient();
  const list = useQuery(translationsQuery(base));
  if (!list.data)
    return (
      <ListState error={list.error} pending={list.isPending} empty={false} emptyText="">
        {null}
      </ListState>
    );
  const stored = list.data.find((row) => row.locale === locale) ?? null;
  return (
    <TranslationFields
      key={stored ? 'stored' : 'new'}
      stored={stored}
      form={form}
      onSaved={() => queryClient.invalidateQueries({ queryKey: ['translations', base] })}
      path={`${base}/translations/${locale}`}
    />
  );
}

function TranslationFields({
  stored,
  form,
  path,
  onSaved,
}: {
  stored: { name: string; description: string | null; formLabels?: FormLabels | undefined } | null;
  form: FormSchema | undefined;
  path: string;
  onSaved: () => Promise<void>;
}) {
  const [name, setName] = useState(stored?.name ?? '');
  const [description, setDescription] = useState(stored?.description ?? '');
  const [labels, setLabels] = useState<FormLabels>(stored?.formLabels ?? {});
  const save = useMutation({
    mutationFn: () =>
      apiSend('PUT', path, { name, description, ...(form ? { formLabels: labels } : {}) }),
    onSuccess: onSaved,
  });
  const remove = useMutation({ mutationFn: () => apiSend('DELETE', path), onSuccess: onSaved });
  const setLabel = (key: string, patch: FormLabels[string]) => {
    setLabels({ ...labels, [key]: { ...labels[key], ...patch } });
  };
  return (
    <div className="grid gap-3">
      <Field
        label={t('admin:catalog.name')}
        required
        maxLength={200}
        value={name}
        onChange={(e) => {
          setName(e.target.value);
        }}
      />
      <Field
        label={t('admin:catalog.description')}
        maxLength={2000}
        value={description}
        onChange={(e) => {
          setDescription(e.target.value);
        }}
      />
      {(form?.fields ?? []).map((field) => (
        <div key={field.key} className="grid gap-2 sm:grid-cols-2">
          <Field
            label={field.label}
            maxLength={500}
            value={labels[field.key]?.label ?? ''}
            onChange={(e) => {
              setLabel(field.key, { label: e.target.value });
            }}
          />
          {field.help ? (
            <Field
              label={field.help}
              maxLength={500}
              value={labels[field.key]?.help ?? ''}
              onChange={(e) => {
                setLabel(field.key, { help: e.target.value });
              }}
            />
          ) : null}
          {field.options.map((option) => (
            <Field
              key={option.value}
              label={option.label}
              maxLength={200}
              value={labels[field.key]?.options?.[option.value] ?? ''}
              onChange={(e) => {
                setLabel(field.key, {
                  options: { ...labels[field.key]?.options, [option.value]: e.target.value },
                });
              }}
            />
          ))}
        </div>
      ))}
      <FormError error={save.error ?? remove.error} />
      <div className="flex items-center gap-2">
        <Button
          type="button"
          disabled={save.isPending || name.trim() === ''}
          onClick={() => {
            save.mutate();
          }}
        >
          {t('admin:catalog.saveTranslation')}
        </Button>
        {stored ? (
          <Button
            type="button"
            variant="outline"
            disabled={remove.isPending}
            onClick={() => {
              remove.mutate();
            }}
          >
            {t('admin:catalog.removeTranslation')}
          </Button>
        ) : null}
        <SavedNote show={save.isSuccess} text={t('admin:catalog.saved')} />
      </div>
    </div>
  );
}
