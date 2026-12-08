import {
  PRIORITY,
  V1_TICKET_TYPES,
  type SlaActions,
  type SlaPolicy,
  type SlaPolicyInput,
  type SlaTarget,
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
import { locationsQuery, teamsQuery } from '@/lib/admin';
import { apiSend } from '@/lib/api';
import { t } from '@/lib/i18n';
import { categoriesQuery, categoryPath, settingsQuery } from '@/lib/servicedesk';
import { calendarsQuery, formatDuration, policiesQuery } from '@/lib/sla';
import { priorityLabel, typeLabel } from '@/lib/ticket-labels';
import { ListState, NewButton, RowActions, useCrud } from './org';

// Admin → Service desk → SLA policies: conditions, targets, escalations (FR-SLA-2, FR-SLA-3).

const PRIORITIES = [...PRIORITY].reverse(); // P1 first
const METRICS = ['FIRST_RESPONSE', 'RESOLUTION'] as const;

export function SlaPoliciesPage(): React.JSX.Element {
  const queryClient = useQueryClient();
  const list = useQuery(policiesQuery);
  const calendars = useQuery(calendarsQuery);
  const crud = useCrud<SlaPolicy>('sla-policies');
  const rows = list.data ?? [];
  const reorder = useMutation({
    mutationFn: (ids: string[]) => apiSend('PUT', '/api/v1/sla-policies/order', { ids }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['sla-policies'] }),
  });
  const move = (index: number, by: -1 | 1) => {
    const ids = rows.map((r) => r.id);
    const [moved] = ids.splice(index, 1);
    if (moved) ids.splice(index + by, 0, moved);
    reorder.mutate(ids);
  };
  const calendarName = (id: string) => calendars.data?.find((c) => c.id === id)?.name ?? '';
  return (
    <section>
      <PageHeader
        title={t('admin:slaPolicies.title')}
        actions={<NewButton label={t('admin:slaPolicies.new')} onClick={crud.startNew} />}
      />
      <p className="mb-4 max-w-3xl text-sm text-muted-foreground">{t('admin:slaPolicies.intro')}</p>
      <FormError error={reorder.error} />
      <ListState error={list.error} pending={list.isPending} empty={false} emptyText="">
        <DataTable label={t('admin:slaPolicies.title')}>
          <thead>
            <tr>
              <th className={th}>{t('admin:statuses.order')}</th>
              <th className={th}>{t('admin:slaPolicies.name')}</th>
              <th className={th}>{t('admin:slaPolicies.calendar')}</th>
              <th className={th}>{t('admin:slaPolicies.targets')}</th>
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
                      aria-label={t('admin:statuses.moveUp', { name: row.name })}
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
                      aria-label={t('admin:statuses.moveDown', { name: row.name })}
                      onClick={() => {
                        move(index, 1);
                      }}
                    >
                      <ArrowDown aria-hidden="true" />
                    </Button>
                  </div>
                </td>
                <td className={`${td} font-medium`}>{row.name}</td>
                <td className={td}>{calendarName(row.calendarId)}</td>
                <td className={`${td} text-xs`}>
                  {PRIORITIES.map((p) => {
                    const res = row.targets.find(
                      (x) => x.priority === p && x.metric === 'RESOLUTION',
                    );
                    return res ? `${p} ${formatDuration(res.targetMinutes)}` : null;
                  })
                    .filter(Boolean)
                    .join(' · ')}
                </td>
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
      <RecalcSetting />
      {crud.editing ? (
        <PolicyDialog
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
        description={t('admin:slaPolicies.deleteConfirm', { name: crud.deleting?.name ?? '' })}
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

function RecalcSetting() {
  const queryClient = useQueryClient();
  const settings = useQuery(settingsQuery);
  const stored = settings.data?.find((s) => s.key === 'sla.recalcOnPriorityChange')?.value;
  const save = useMutation({
    mutationFn: (value: boolean) =>
      apiSend('PUT', '/api/v1/settings/sla.recalcOnPriorityChange', { value }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['settings'] }),
  });
  return (
    <div className="mt-6 grid max-w-2xl gap-2">
      <FormError error={save.error} />
      <CheckboxField
        label={t('admin:slaPolicies.recalc')}
        hint={t('admin:slaPolicies.recalcHint')}
        checked={stored !== false}
        disabled={settings.isPending || save.isPending}
        onChange={(e) => {
          save.mutate(e.target.checked);
        }}
      />
      <SavedNote show={save.isSuccess} text={t('admin:ticketSettings.saved')} />
    </div>
  );
}

type Targets = Record<string, { minutes: string; warn: string }>;
const key = (priority: string, metric: string) => `${priority}:${metric}`;

function PolicyDialog({
  row,
  pending,
  error,
  onClose,
  onSave,
}: {
  row: SlaPolicy | null;
  pending: boolean;
  error: unknown;
  onClose: () => void;
  onSave: (body: SlaPolicyInput) => void;
}) {
  const calendars = useQuery(calendarsQuery);
  const categories = useQuery(categoriesQuery);
  const locations = useQuery(locationsQuery);
  const teams = useQuery(teamsQuery);
  const defaultCalendar = calendars.data?.find((c) => c.isDefault)?.id ?? '';
  const [name, setName] = useState(row?.name ?? '');
  const [calendarId, setCalendarId] = useState(row?.calendarId ?? '');
  const [isActive, setActive] = useState(row?.isActive ?? true);
  const [conditions, setConditions] = useState(
    row?.conditions ?? {
      types: [],
      priorities: [],
      categoryIds: [],
      serviceIds: [],
      locationIds: [],
      vipOnly: false,
    },
  );
  const [targets, setTargets] = useState<Targets>(() =>
    Object.fromEntries(
      (row?.targets ?? []).map((x) => [
        key(x.priority, x.metric),
        { minutes: String(x.targetMinutes), warn: String(x.warnPercent) },
      ]),
    ),
  );
  const [escalations, setEscalations] = useState(
    row?.escalations ?? {
      warning: { raisePriority: false, reassignTeamId: null },
      breach: { raisePriority: false, reassignTeamId: null },
    },
  );
  const toggle = <T extends string>(list: readonly T[], value: T, on: boolean): T[] =>
    on ? [...list, value] : list.filter((v) => v !== value);
  const teamOptions: [string, string][] = [
    ['', t('admin:slaPolicies.noReassign')],
    ...(teams.data ?? []).map((team) => [team.id, team.name] as [string, string]),
  ];

  const build = (): SlaPolicyInput => ({
    name,
    calendarId: calendarId || defaultCalendar,
    isActive,
    conditions,
    escalations,
    targets: Object.entries(targets).flatMap(([k, v]): SlaTarget[] => {
      const [priority, metric] = k.split(':') as [SlaTarget['priority'], SlaTarget['metric']];
      const minutes = Number(v.minutes);
      if (v.minutes.trim() === '' || !Number.isInteger(minutes)) return [];
      return [{ priority, metric, targetMinutes: minutes, warnPercent: Number(v.warn) || 75 }];
    }),
  });

  const stage = (which: 'warning' | 'breach', label: string) => {
    const actions: SlaActions = escalations[which];
    const set = (next: SlaActions) => {
      setEscalations({ ...escalations, [which]: next });
    };
    return (
      <fieldset className="grid gap-2 rounded-md border p-3">
        <legend className="px-1 text-sm font-medium">{label}</legend>
        <CheckboxField
          label={t('admin:slaPolicies.raisePriority')}
          checked={actions.raisePriority}
          onChange={(e) => {
            set({ ...actions, raisePriority: e.target.checked });
          }}
        />
        <SelectField
          label={t('admin:slaPolicies.reassign')}
          value={actions.reassignTeamId ?? ''}
          onChange={(e) => {
            set({ ...actions, reassignTeamId: e.target.value || null });
          }}
          options={teamOptions}
        />
      </fieldset>
    );
  };

  return (
    <ConfirmDialog
      open
      onOpenChange={onClose}
      title={row ? t('admin:slaPolicies.edit') : t('admin:slaPolicies.new')}
      confirmLabel={t('common:action.save')}
      pending={pending}
      error={error}
      onConfirm={() => {
        onSave(build());
      }}
    >
      <Field
        label={t('admin:slaPolicies.name')}
        required
        maxLength={200}
        autoFocus
        value={name}
        onChange={(e) => {
          setName(e.target.value);
        }}
      />
      <SelectField
        label={t('admin:slaPolicies.calendar')}
        value={calendarId || defaultCalendar}
        onChange={(e) => {
          setCalendarId(e.target.value);
        }}
        options={(calendars.data ?? []).map((c) => [c.id, c.name] as const)}
      />
      <CheckboxField
        label={t('admin:statuses.active')}
        checked={isActive}
        onChange={(e) => {
          setActive(e.target.checked);
        }}
      />

      <fieldset className="grid gap-2">
        <legend className="text-sm font-medium">{t('admin:slaPolicies.conditions')}</legend>
        <p className="text-sm text-muted-foreground">{t('admin:slaPolicies.conditionsHint')}</p>
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          {V1_TICKET_TYPES.map((type) => (
            <CheckboxField
              key={type}
              label={typeLabel(type)}
              checked={conditions.types.includes(type)}
              onChange={(e) => {
                setConditions({
                  ...conditions,
                  types: toggle(conditions.types, type, e.target.checked),
                });
              }}
            />
          ))}
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          {PRIORITIES.map((p) => (
            <CheckboxField
              key={p}
              label={priorityLabel(p)}
              checked={conditions.priorities.includes(p)}
              onChange={(e) => {
                setConditions({
                  ...conditions,
                  priorities: toggle(conditions.priorities, p, e.target.checked),
                });
              }}
            />
          ))}
        </div>
        <MultiSelect
          label={t('admin:slaPolicies.categories')}
          value={conditions.categoryIds}
          options={(categories.data ?? []).map((c) => [
            c.id,
            categoryPath(categories.data ?? [], c.id),
          ])}
          onChange={(categoryIds) => {
            setConditions({ ...conditions, categoryIds });
          }}
        />
        <MultiSelect
          label={t('admin:slaPolicies.locations')}
          value={conditions.locationIds}
          options={(locations.data ?? []).map((l) => [l.id, l.name])}
          onChange={(locationIds) => {
            setConditions({ ...conditions, locationIds });
          }}
        />
        <CheckboxField
          label={t('admin:slaPolicies.vipOnly')}
          checked={conditions.vipOnly}
          onChange={(e) => {
            setConditions({ ...conditions, vipOnly: e.target.checked });
          }}
        />
      </fieldset>

      <fieldset className="grid gap-2">
        <legend className="text-sm font-medium">{t('admin:slaPolicies.targets')}</legend>
        <p className="text-sm text-muted-foreground">{t('admin:slaPolicies.targetsHint')}</p>
        <table className="text-sm">
          <thead>
            <tr>
              <th className="text-left font-medium">{t('common:workspace.field.priority')}</th>
              <th className="text-left font-medium">{t('common:sla.metric.firstResponse')}</th>
              <th className="text-left font-medium">{t('common:sla.metric.resolution')}</th>
              <th className="text-left font-medium">{t('admin:slaPolicies.warnPercent')}</th>
            </tr>
          </thead>
          <tbody>
            {PRIORITIES.map((p) => (
              <tr key={p}>
                <td className="pr-2">{priorityLabel(p)}</td>
                {METRICS.map((metric) => (
                  <td key={metric} className="pr-2 py-1">
                    <input
                      type="number"
                      min={1}
                      className="w-24 rounded-md border bg-background px-2 py-1"
                      aria-label={t('admin:slaPolicies.targetFor', {
                        priority: p,
                        metric:
                          metric === 'RESOLUTION'
                            ? t('common:sla.metric.resolution')
                            : t('common:sla.metric.firstResponse'),
                      })}
                      value={targets[key(p, metric)]?.minutes ?? ''}
                      onChange={(e) => {
                        const k = key(p, metric);
                        setTargets({
                          ...targets,
                          [k]: { minutes: e.target.value, warn: targets[k]?.warn ?? '75' },
                        });
                      }}
                    />
                  </td>
                ))}
                <td className="py-1">
                  <input
                    type="number"
                    min={1}
                    max={99}
                    className="w-16 rounded-md border bg-background px-2 py-1"
                    aria-label={t('admin:slaPolicies.warnFor', { priority: p })}
                    value={targets[key(p, 'RESOLUTION')]?.warn ?? '75'}
                    onChange={(e) => {
                      const next = { ...targets };
                      for (const metric of METRICS) {
                        const k = key(p, metric);
                        next[k] = { minutes: targets[k]?.minutes ?? '', warn: e.target.value };
                      }
                      setTargets(next);
                    }}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </fieldset>

      {stage('warning', t('admin:slaPolicies.atWarning'))}
      {stage('breach', t('admin:slaPolicies.atBreach'))}
    </ConfirmDialog>
  );
}

function MultiSelect({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: readonly string[];
  options: readonly (readonly [string, string])[];
  onChange: (ids: string[]) => void;
}) {
  const id = `ms-${label.replace(/\W+/g, '-')}`;
  return (
    <div className="grid gap-1">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <select
        id={id}
        multiple
        size={Math.min(6, Math.max(2, options.length))}
        className="rounded-md border bg-background px-2 py-1 text-sm"
        value={[...value]}
        onChange={(e) => {
          onChange([...e.target.selectedOptions].map((o) => o.value));
        }}
      >
        {options.map(([v, text]) => (
          <option key={v} value={v}>
            {text}
          </option>
        ))}
      </select>
      <p className="text-xs text-muted-foreground">{t('admin:slaPolicies.multiHint')}</p>
    </div>
  );
}
