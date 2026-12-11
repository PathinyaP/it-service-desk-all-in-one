import {
  IMPACT,
  PRIORITY,
  STATUS_CATEGORIES,
  URGENCY,
  type Category,
  type CategoryInput,
  type PriorityCell,
  type StatusInput,
  type TicketStatus,
} from '@itdesk/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { useState } from 'react';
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
import { Field } from '@/components/field';
import { FormError } from '@/components/form-error';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { teamsQuery } from '@/lib/admin';
import { apiSend } from '@/lib/api';
import { t } from '@/lib/i18n';
import {
  categoriesQuery,
  categoryOptions,
  parseCodes,
  priorityMatrixQuery,
  settingsQuery,
  statusesQuery,
} from '@/lib/servicedesk';
import { levelLabel, priorityLabel, statusCategoryLabel, typeLabel } from '@/lib/ticket-labels';
import { ListState, NewButton, RowActions, useCrud } from './org';

// Admin → Service desk: statuses, categories, priority matrix and ticket settings (FR-ADM-4).

// --- statuses ---

export function StatusesPage(): React.JSX.Element {
  const queryClient = useQueryClient();
  const list = useQuery(statusesQuery);
  const crud = useCrud<TicketStatus>('ticket-statuses');
  const rows = list.data ?? [];
  const reorder = useMutation({
    mutationFn: (ids: string[]) => apiSend('PUT', '/api/v1/ticket-statuses/order', { ids }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['ticket-statuses'] }),
  });
  const move = (index: number, by: -1 | 1) => {
    const ids = rows.map((r) => r.id);
    const [moved] = ids.splice(index, 1);
    if (moved) ids.splice(index + by, 0, moved);
    reorder.mutate(ids);
  };
  return (
    <section>
      <PageHeader
        title={t('admin:statuses.title')}
        actions={<NewButton label={t('admin:statuses.new')} onClick={crud.startNew} />}
      />
      <p className="mb-4 max-w-3xl text-sm text-muted-foreground">{t('admin:statuses.intro')}</p>
      <FormError error={reorder.error} />
      <ListState error={list.error} pending={list.isPending} empty={false} emptyText="">
        <DataTable label={t('admin:statuses.title')}>
          <thead>
            <tr>
              <th className={th}>{t('admin:statuses.order')}</th>
              <th className={th}>{t('admin:statuses.label')}</th>
              <th className={th}>{t('admin:statuses.key')}</th>
              <th className={th}>{t('admin:statuses.category')}</th>
              <th className={th}>{t('admin:statuses.state')}</th>
              <th className={th} />
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => (
              <tr key={row.id}>
                <td className={td}>
                  <div className="flex gap-1">
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-7"
                      disabled={index === 0 || reorder.isPending}
                      aria-label={t('admin:statuses.moveUp', { name: row.label })}
                      onClick={() => {
                        move(index, -1);
                      }}
                    >
                      <ArrowUp aria-hidden="true" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-7"
                      disabled={index === rows.length - 1 || reorder.isPending}
                      aria-label={t('admin:statuses.moveDown', { name: row.label })}
                      onClick={() => {
                        move(index, 1);
                      }}
                    >
                      <ArrowDown aria-hidden="true" />
                    </Button>
                  </div>
                </td>
                <td className={`${td} font-medium`}>{row.label}</td>
                <td className={`${td} font-mono text-xs`}>{row.key}</td>
                <td className={td}>{statusCategoryLabel(row.category)}</td>
                <td className={td}>
                  <div className="flex flex-wrap gap-1">
                    {row.isDefault ? (
                      <Badge tone="good">{t('admin:statuses.default')}</Badge>
                    ) : null}
                    {row.isActive ? null : <Badge>{t('admin:statuses.inactive')}</Badge>}
                  </div>
                </td>
                <td className={td}>
                  <RowActions
                    name={row.label}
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
        <StatusDialog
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
        description={t('admin:statuses.deleteConfirm', { name: crud.deleting?.label ?? '' })}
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

function StatusDialog({
  row,
  pending,
  error,
  onClose,
  onSave,
}: {
  row: TicketStatus | null;
  pending: boolean;
  error: unknown;
  onClose: () => void;
  onSave: (body: StatusInput & { key?: string }) => void;
}) {
  const [label, setLabel] = useState(row?.label ?? '');
  const [key, setKey] = useState(row?.key ?? '');
  const [category, setCategory] = useState<string>(row?.category ?? 'OPEN');
  const [isActive, setActive] = useState(row?.isActive ?? true);
  const [isDefault, setDefault] = useState(row?.isDefault ?? false);
  return (
    <ConfirmDialog
      open
      onOpenChange={onClose}
      title={row ? t('admin:statuses.edit') : t('admin:statuses.new')}
      confirmLabel={t('common:action.save')}
      pending={pending}
      error={error}
      onConfirm={() => {
        const body = {
          label,
          category: category as StatusInput['category'],
          isActive,
          isDefault,
        };
        onSave(row ? body : { ...body, key });
      }}
    >
      <Field
        label={t('admin:statuses.label')}
        required
        maxLength={100}
        autoFocus
        value={label}
        onChange={(e) => {
          setLabel(e.target.value);
        }}
      />
      {row ? null : (
        <Field
          label={t('admin:statuses.key')}
          hint={t('admin:statuses.keyHint')}
          required
          pattern="[a-z][a-z0-9_]{1,49}"
          value={key}
          onChange={(e) => {
            setKey(e.target.value);
          }}
        />
      )}
      <SelectField
        label={t('admin:statuses.category')}
        hint={t('admin:statuses.categoryHint')}
        value={category}
        onChange={(e) => {
          setCategory(e.target.value);
        }}
        options={STATUS_CATEGORIES.map((c) => [c, statusCategoryLabel(c)] as const)}
      />
      <CheckboxField
        label={t('admin:statuses.active')}
        checked={isActive}
        onChange={(e) => {
          setActive(e.target.checked);
        }}
      />
      {category === 'NEW' ? (
        <CheckboxField
          label={t('admin:statuses.makeDefault')}
          hint={t('admin:statuses.defaultHint')}
          checked={isDefault}
          onChange={(e) => {
            setDefault(e.target.checked);
          }}
        />
      ) : null}
    </ConfirmDialog>
  );
}

// --- categories ---

export function CategoriesPage(): React.JSX.Element {
  const list = useQuery(categoriesQuery);
  const teams = useQuery(teamsQuery);
  const crud = useCrud<Category>('categories');
  const rows = list.data ?? [];
  const teamName = new Map((teams.data ?? []).map((team) => [team.id, team.name]));
  return (
    <section>
      <PageHeader
        title={t('admin:categories.title')}
        actions={<NewButton label={t('admin:categories.new')} onClick={crud.startNew} />}
      />
      <ListState
        error={list.error}
        pending={list.isPending}
        empty={rows.length === 0}
        emptyText={t('admin:categories.empty')}
      >
        <DataTable label={t('admin:categories.title')}>
          <thead>
            <tr>
              <th className={th}>{t('admin:categories.name')}</th>
              <th className={th}>{t('admin:categories.defaultTeam')}</th>
              <th className={th}>{t('admin:categories.order')}</th>
              <th className={th}>{t('admin:statuses.state')}</th>
              <th className={th} />
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                <td className={`${td} font-medium`}>
                  <span style={{ paddingInlineStart: `${String((row.depth - 1) * 1.5)}rem` }}>
                    {row.depth > 1 ? '└ ' : ''}
                    {row.name}
                  </span>
                </td>
                <td className={td}>{row.defaultTeamId ? teamName.get(row.defaultTeamId) : null}</td>
                <td className={td}>{row.sortOrder}</td>
                <td className={td}>
                  <div className="flex flex-wrap gap-1">
                    {row.identityCheckRequired ? (
                      <Badge>{t('admin:categories.identityBadge')}</Badge>
                    ) : null}
                    {row.isActive ? null : <Badge>{t('admin:statuses.inactive')}</Badge>}
                  </div>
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
      {crud.editing ? (
        <CategoryDialog
          row={crud.editing === 'new' ? null : crud.editing}
          categories={rows}
          teams={(teams.data ?? []).map((team) => [team.id, team.name] as const)}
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
        description={t('admin:categories.deleteConfirm', { name: crud.deleting?.name ?? '' })}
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
  teams,
  pending,
  error,
  onClose,
  onSave,
}: {
  row: Category | null;
  categories: readonly Category[];
  teams: readonly (readonly [string, string])[];
  pending: boolean;
  error: unknown;
  onClose: () => void;
  onSave: (body: CategoryInput) => void;
}) {
  const [name, setName] = useState(row?.name ?? '');
  const [parentId, setParentId] = useState(row?.parentId ?? '');
  const [description, setDescription] = useState(row?.description ?? '');
  const [icon, setIcon] = useState(row?.icon ?? '');
  const [defaultTeamId, setTeam] = useState(row?.defaultTeamId ?? '');
  const [sortOrder, setSortOrder] = useState(String(row?.sortOrder ?? 0));
  const [isActive, setActive] = useState(row?.isActive ?? true);
  const [identityCheckRequired, setIdentityCheck] = useState(row?.identityCheckRequired ?? false);
  // Parents: levels 1–2 only (a third level cannot have children), never itself.
  const parents = categoryOptions(
    categories.filter((c) => c.depth < 3 && c.id !== row?.id),
    row?.parentId ?? null,
  );
  return (
    <ConfirmDialog
      open
      onOpenChange={onClose}
      title={row ? t('admin:categories.edit') : t('admin:categories.new')}
      confirmLabel={t('common:action.save')}
      pending={pending}
      error={error}
      onConfirm={() => {
        onSave({
          name,
          parentId,
          description,
          icon,
          defaultTeamId,
          sortOrder: Number(sortOrder) || 0,
          isActive,
          identityCheckRequired,
        });
      }}
    >
      <Field
        label={t('admin:categories.name')}
        required
        maxLength={200}
        autoFocus
        value={name}
        onChange={(e) => {
          setName(e.target.value);
        }}
      />
      <SelectField
        label={t('admin:categories.parent')}
        hint={t('admin:categories.parentHint')}
        value={parentId}
        onChange={(e) => {
          setParentId(e.target.value);
        }}
        options={[['', t('admin:categories.topLevel')], ...parents]}
      />
      <Field
        label={t('admin:categories.description')}
        maxLength={2000}
        value={description}
        onChange={(e) => {
          setDescription(e.target.value);
        }}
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
      <SelectField
        label={t('admin:categories.defaultTeam')}
        value={defaultTeamId}
        onChange={(e) => {
          setTeam(e.target.value);
        }}
        options={[['', t('admin:user.none')], ...teams]}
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
      <CheckboxField
        label={t('admin:categories.identity')}
        hint={t('admin:categories.identityHint')}
        checked={identityCheckRequired}
        onChange={(e) => {
          setIdentityCheck(e.target.checked);
        }}
      />
    </ConfirmDialog>
  );
}

// --- priority matrix + ticket settings ---

const priorityOptions = () => PRIORITY.map((p) => [p, priorityLabel(p)] as const);

export function TicketSettingsPage(): React.JSX.Element {
  return (
    <section className="grid gap-8">
      <PageHeader title={t('admin:ticketSettings.title')} />
      <PriorityMatrixForm />
      <NumberingForm />
      <LeaverCheckSetting />
    </section>
  );
}

/** FR-AUD-4: BLOCK refuses to resolve offboarding tickets while the leaver has access or assets. */
function LeaverCheckSetting() {
  const queryClient = useQueryClient();
  const settings = useQuery(settingsQuery);
  const stored = settings.data?.find((s) => s.key === 'access.leaverCheck')?.value;
  const save = useMutation({
    mutationFn: (block: boolean) =>
      apiSend('PUT', '/api/v1/settings/access.leaverCheck', { value: block ? 'BLOCK' : 'WARN' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['settings'] }),
  });
  return (
    <div className="grid max-w-2xl gap-2">
      <h2 className="text-lg font-semibold">{t('admin:ticketSettings.leaverTitle')}</h2>
      <FormError error={save.error} />
      <CheckboxField
        label={t('admin:ticketSettings.leaverBlock')}
        hint={t('admin:ticketSettings.leaverBlockHint')}
        checked={stored !== 'WARN'}
        disabled={settings.isPending || save.isPending}
        onChange={(e) => {
          save.mutate(e.target.checked);
        }}
      />
      <SavedNote show={save.isSuccess} text={t('admin:ticketSettings.saved')} />
    </div>
  );
}

function PriorityMatrixForm() {
  const queryClient = useQueryClient();
  const matrix = useQuery(priorityMatrixQuery);
  const [cells, setCells] = useState<PriorityCell[] | null>(null);
  const shown = cells ?? matrix.data?.cells ?? [];
  const save = useMutation({
    mutationFn: () => apiSend('PUT', '/api/v1/priority-matrix', { cells: shown }),
    onSuccess: async () => {
      setCells(null);
      await queryClient.invalidateQueries({ queryKey: ['priority-matrix'] });
    },
  });
  const cellOf = (impact: string, urgency: string) =>
    shown.find((c) => c.impact === impact && c.urgency === urgency);
  return (
    <form
      className="grid max-w-2xl gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate();
      }}
    >
      <h2 className="text-lg font-semibold">{t('admin:ticketSettings.matrix')}</h2>
      <p className="text-sm text-muted-foreground">{t('admin:ticketSettings.matrixHint')}</p>
      <FormError error={matrix.error ?? save.error} />
      <DataTable label={t('admin:ticketSettings.matrix')}>
        <thead>
          <tr>
            <th className={th}>{t('admin:ticketSettings.impactUrgency')}</th>
            {URGENCY.map((u) => (
              <th key={u} className={th}>
                {levelLabel(u)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {[...IMPACT].reverse().map((impact) => (
            <tr key={impact}>
              <th scope="row" className={`${td} font-medium`}>
                {levelLabel(impact)}
              </th>
              {URGENCY.map((urgency) => (
                <td key={urgency} className={td}>
                  <select
                    aria-label={t('admin:ticketSettings.cell', {
                      impact: levelLabel(impact),
                      urgency: levelLabel(urgency),
                    })}
                    className="h-8 rounded-md border bg-background px-2"
                    value={cellOf(impact, urgency)?.priority ?? 'P4'}
                    onChange={(e) => {
                      const priority = e.target.value as PriorityCell['priority'];
                      setCells(
                        shown.map((c) =>
                          c.impact === impact && c.urgency === urgency ? { ...c, priority } : c,
                        ),
                      );
                    }}
                  >
                    {priorityOptions().map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </DataTable>
      <div className="flex items-center gap-3">
        <Button type="submit" disabled={save.isPending || cells === null}>
          {t('common:action.save')}
        </Button>
        <SavedNote show={save.isSuccess && cells === null} text={t('admin:ticketSettings.saved')} />
      </div>
    </form>
  );
}

type Prefixes = Record<'INCIDENT' | 'SERVICE_REQUEST' | 'PROBLEM' | 'CHANGE', string>;

function NumberingForm() {
  const queryClient = useQueryClient();
  const settings = useQuery(settingsQuery);
  const value = (key: string) => settings.data?.find((s) => s.key === key)?.value;
  const stored = {
    prefixes: (value('tickets.numberPrefixes') ?? null) as Prefixes | null,
    required: value('tickets.resolution.required') as boolean | undefined,
    codes: (value('tickets.resolution.codes') ?? []) as string[],
  };
  const [prefixes, setPrefixes] = useState<Prefixes | null>(null);
  const [required, setRequired] = useState<boolean | null>(null);
  const [codes, setCodes] = useState<string | null>(null);
  const shownPrefixes = prefixes ?? stored.prefixes;
  const save = useMutation({
    mutationFn: async () => {
      const put = (key: string, v: unknown) =>
        apiSend('PUT', `/api/v1/settings/${key}`, { value: v });
      if (prefixes) await put('tickets.numberPrefixes', prefixes);
      if (required !== null) await put('tickets.resolution.required', required);
      if (codes !== null) await put('tickets.resolution.codes', parseCodes(codes));
    },
    onSuccess: async () => {
      setPrefixes(null);
      setRequired(null);
      setCodes(null);
      await queryClient.invalidateQueries({ queryKey: ['settings'] });
    },
  });
  if (settings.isPending) return <p role="status">{t('common:status.loading')}</p>;
  return (
    <form
      className="grid max-w-2xl gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate();
      }}
    >
      <h2 className="text-lg font-semibold">{t('admin:ticketSettings.numbering')}</h2>
      <FormError error={settings.error ?? save.error} />
      <div className="grid gap-3 sm:grid-cols-2">
        {(['INCIDENT', 'SERVICE_REQUEST'] as const).map((type) => (
          <Field
            key={type}
            label={typeLabel(type)}
            hint={t('admin:ticketSettings.prefixHint', {
              example: `${shownPrefixes?.[type] ?? ''}-${String(new Date().getFullYear())}-00042`,
            })}
            required
            pattern="[A-Z][A-Z0-9]{0,9}"
            value={shownPrefixes?.[type] ?? ''}
            onChange={(e) => {
              if (shownPrefixes) {
                setPrefixes({ ...shownPrefixes, [type]: e.target.value.toUpperCase() });
              }
            }}
          />
        ))}
      </div>
      <h2 className="text-lg font-semibold">{t('admin:ticketSettings.resolution')}</h2>
      <CheckboxField
        label={t('admin:ticketSettings.required')}
        checked={required ?? stored.required ?? true}
        onChange={(e) => {
          setRequired(e.target.checked);
        }}
      />
      <div className="grid gap-2">
        <Label htmlFor="resolution-codes">{t('admin:ticketSettings.codes')}</Label>
        <textarea
          id="resolution-codes"
          rows={4}
          className="rounded-md border bg-background px-3 py-2 text-sm"
          aria-describedby="resolution-codes-hint"
          value={codes ?? stored.codes.join(', ')}
          onChange={(e) => {
            setCodes(e.target.value);
          }}
        />
        <p id="resolution-codes-hint" className="text-sm text-muted-foreground">
          {t('admin:ticketSettings.codesHint')}
        </p>
      </div>
      <div className="flex items-center gap-3">
        <Button
          type="submit"
          disabled={save.isPending || (prefixes === null && required === null && codes === null)}
        >
          {t('common:action.save')}
        </Button>
        <SavedNote show={save.isSuccess && codes === null} text={t('admin:ticketSettings.saved')} />
      </div>
    </form>
  );
}
