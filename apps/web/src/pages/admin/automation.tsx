import {
  AUTOMATION_ACTION_TYPES,
  AUTOMATION_FIELDS,
  AUTOMATION_KIND_OPERATORS,
  AUTOMATION_NOTIFY_RECIPIENTS,
  AUTOMATION_TRIGGERS,
  PRIORITY,
  automationChoices,
  automationFieldKind,
  type AutomationAction,
  type AutomationActionType,
  type AutomationCondition,
  type AutomationConditions,
  type AutomationField,
  type AutomationOperator,
  type AutomationRule,
  type AutomationRuleInput,
  type AutomationTrigger,
  type Impact,
  type Priority,
  type StatusCategory,
  type TicketType,
} from '@itdesk/shared';
import { useQuery } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import {
  Badge,
  CheckboxField,
  ConfirmDialog,
  DataTable,
  formatDateTime,
  PageHeader,
  SelectField,
  td,
  th,
  UserPicker,
} from '@/components/admin';
import { Field } from '@/components/field';
import { FormError } from '@/components/form-error';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { departmentsQuery, teamsQuery } from '@/lib/admin';
import {
  actionLabel,
  automationRulesQuery,
  automationRunsQuery,
  emptyValue,
  fieldLabel,
  newAction,
  newCondition,
  operatorLabel,
  runStatusLabel,
  sourceLabel,
  triggerLabel,
} from '@/lib/automation';
import { servicesQuery } from '@/lib/catalog';
import { t } from '@/lib/i18n';
import { channelLabel, recipientLabel } from '@/lib/notifications';
import { categoriesQuery, categoryOptions } from '@/lib/servicedesk';
import { useSession } from '@/lib/session';
import { levelLabel, priorityLabel, statusCategoryLabel, typeLabel } from '@/lib/ticket-labels';
import { ListState, NewButton, RowActions, useCrud } from './org';

// Admin → Automation (FR-ADM-8, docs/04-workflows.md §7): rules and their run log.

export function AutomationRulesPage(): React.JSX.Element {
  const list = useQuery(automationRulesQuery);
  const crud = useCrud<AutomationRule>('automation-rules');
  const rows = list.data ?? [];
  if (crud.editing) {
    return (
      <RuleEditor
        row={crud.editing === 'new' ? null : crud.editing}
        pending={crud.save.isPending}
        error={crud.save.error}
        onClose={crud.close}
        onSave={(body) => {
          crud.save.mutate(body);
        }}
      />
    );
  }
  return (
    <section>
      <PageHeader
        title={t('admin:automation.title')}
        actions={<NewButton label={t('admin:automation.new')} onClick={crud.startNew} />}
      />
      <p className="mb-4 max-w-3xl text-sm text-muted-foreground">{t('admin:automation.intro')}</p>
      <ListState
        error={list.error}
        pending={list.isPending}
        empty={rows.length === 0}
        emptyText={t('admin:automation.empty')}
      >
        <DataTable label={t('admin:automation.title')}>
          <thead>
            <tr>
              <th className={th}>{t('admin:automation.name')}</th>
              <th className={th}>{t('admin:automation.trigger.label')}</th>
              <th className={th}>{t('admin:automation.actions')}</th>
              <th className={th} />
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                <td className={td}>
                  {row.name} {row.isActive ? null : <Badge>{t('admin:automation.inactive')}</Badge>}
                </td>
                <td className={td}>
                  {triggerLabel(row.trigger)}
                  {row.cron ? <code className="ml-2 text-xs">{row.cron}</code> : null}
                </td>
                <td className={td}>{row.actions.map((a) => actionLabel(a.type)).join(', ')}</td>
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
      <ConfirmDialog
        open={crud.deleting !== null}
        onOpenChange={crud.closeDelete}
        title={t('common:action.delete')}
        description={t('admin:automation.deleteConfirm', { name: crud.deleting?.name ?? '' })}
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

type Group = AutomationConditions['groups'][number];
const matchOptions = () =>
  [
    ['ALL', t('admin:automation.matchAll')],
    ['ANY', t('admin:automation.matchAny')],
  ] as const;

/** The rule form: a page section of its own (too large for a dialog). */
function RuleEditor({
  row,
  pending,
  error,
  onClose,
  onSave,
}: {
  row: AutomationRule | null;
  pending: boolean;
  error: unknown;
  onClose: () => void;
  onSave: (body: AutomationRuleInput) => void;
}) {
  const [name, setName] = useState(row?.name ?? '');
  const [trigger, setTrigger] = useState<AutomationTrigger>(row?.trigger ?? 'ticket.created');
  const [cron, setCron] = useState(row?.cron ?? '0 9 * * 1-5');
  const [match, setMatch] = useState(row?.conditions.match ?? 'ALL');
  const [groups, setGroups] = useState<Group[]>(row?.conditions.groups ?? []);
  const [actions, setActions] = useState<AutomationAction[]>(
    row?.actions ?? [newAction('setPriority')],
  );
  const [isActive, setActive] = useState(row?.isActive ?? true);
  const [sortOrder, setSortOrder] = useState(row?.sortOrder ?? 0);
  const names = row?.userNames ?? {};

  const setGroup = (i: number, group: Group | null) => {
    setGroups(groups.flatMap((g, j) => (j !== i ? [g] : group ? [group] : [])));
  };
  const setAction = (i: number, action: AutomationAction | null) => {
    setActions(actions.flatMap((a, j) => (j !== i ? [a] : action ? [action] : [])));
  };

  return (
    <section className="max-w-4xl">
      <PageHeader title={row ? t('admin:automation.edit') : t('admin:automation.new')} />
      <form
        className="grid gap-6"
        onSubmit={(event) => {
          event.preventDefault();
          onSave({
            name,
            trigger,
            cron: trigger === 'schedule' ? cron : null,
            conditions: { match, groups },
            actions,
            isActive,
            sortOrder,
          });
        }}
      >
        <FormError error={error} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label={t('admin:automation.name')}
            required
            maxLength={200}
            autoFocus
            value={name}
            onChange={(e) => {
              setName(e.target.value);
            }}
          />
          <Field
            label={t('admin:automation.sortOrder')}
            hint={t('admin:automation.sortOrderHint')}
            type="number"
            min={0}
            value={sortOrder}
            onChange={(e) => {
              setSortOrder(Number(e.target.value));
            }}
          />
          <SelectField
            label={t('admin:automation.trigger.label')}
            value={trigger}
            onChange={(e) => {
              setTrigger(e.target.value as AutomationTrigger);
            }}
            options={AUTOMATION_TRIGGERS.map((v) => [v, triggerLabel(v)] as const)}
          />
          {trigger === 'schedule' ? (
            <Field
              label={t('admin:automation.cron')}
              hint={t('admin:automation.cronHint')}
              required
              value={cron}
              onChange={(e) => {
                setCron(e.target.value);
              }}
            />
          ) : null}
        </div>
        <CheckboxField
          label={t('admin:automation.active')}
          checked={isActive}
          onChange={(e) => {
            setActive(e.target.checked);
          }}
        />

        <fieldset className="grid gap-4 rounded-md border p-4">
          <legend className="px-1 font-medium">{t('admin:automation.conditions')}</legend>
          <p className="text-sm text-muted-foreground">{t('admin:automation.conditionsHint')}</p>
          {groups.length > 1 ? (
            <SelectField
              label={t('admin:automation.groupsMatch')}
              value={match}
              onChange={(e) => {
                setMatch(e.target.value as 'ALL' | 'ANY');
              }}
              options={matchOptions()}
            />
          ) : null}
          {groups.map((group, gi) => (
            <div key={gi} className="grid gap-3 rounded-md border bg-muted/30 p-3">
              <div className="flex items-end justify-between gap-2">
                <SelectField
                  label={t('admin:automation.groupMatch', { n: gi + 1 })}
                  value={group.match}
                  onChange={(e) => {
                    setGroup(gi, { ...group, match: e.target.value as 'ALL' | 'ANY' });
                  }}
                  options={matchOptions()}
                />
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => {
                    setGroup(gi, null);
                  }}
                >
                  <Trash2 aria-hidden="true" />
                  {t('admin:automation.removeGroup')}
                </Button>
              </div>
              {group.conditions.map((condition, ci) => (
                <ConditionRow
                  key={ci}
                  condition={condition}
                  onChange={(next) => {
                    const conditions = group.conditions.flatMap((c, j) =>
                      j !== ci ? [c] : next ? [next] : [],
                    );
                    setGroup(gi, conditions.length > 0 ? { ...group, conditions } : null);
                  }}
                />
              ))}
              <div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setGroup(gi, {
                      ...group,
                      conditions: [...group.conditions, newCondition('priority')],
                    });
                  }}
                >
                  <Plus aria-hidden="true" />
                  {t('admin:automation.addCondition')}
                </Button>
              </div>
            </div>
          ))}
          <div>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setGroups([...groups, { match: 'ALL', conditions: [newCondition('priority')] }]);
              }}
            >
              <Plus aria-hidden="true" />
              {t('admin:automation.addGroup')}
            </Button>
          </div>
        </fieldset>

        <fieldset className="grid gap-4 rounded-md border p-4">
          <legend className="px-1 font-medium">{t('admin:automation.actions')}</legend>
          {actions.map((action, i) => (
            <ActionRow
              key={i}
              n={i + 1}
              action={action}
              names={names}
              onChange={(next) => {
                setAction(i, next);
              }}
            />
          ))}
          {actions.length < 10 ? (
            <div>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setActions([...actions, newAction('addNote')]);
                }}
              >
                <Plus aria-hidden="true" />
                {t('admin:automation.addAction')}
              </Button>
            </div>
          ) : null}
        </fieldset>

        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            {t('common:action.cancel')}
          </Button>
          <Button type="submit" disabled={pending}>
            {t('common:action.save')}
          </Button>
        </div>
      </form>
    </section>
  );
}

/** Label of one value of a choice field. */
function choiceLabel(field: AutomationField, value: string): string {
  switch (field) {
    case 'type':
      return typeLabel(value as TicketType);
    case 'priority':
      return priorityLabel(value as Priority);
    case 'impact':
    case 'urgency':
      return levelLabel(value as Impact);
    case 'statusCategory':
      return statusCategoryLabel(value as StatusCategory);
    default:
      return sourceLabel(value);
  }
}

/** `[id, name]` of the records a reference field points to. */
function useRefOptions(field: AutomationField): (readonly [string, string])[] {
  const teams = useQuery({ ...teamsQuery, enabled: field === 'teamId' });
  const categories = useQuery({ ...categoriesQuery, enabled: field === 'categoryId' });
  const services = useQuery({ ...servicesQuery, enabled: field === 'serviceId' });
  const departments = useQuery({ ...departmentsQuery, enabled: field === 'requesterDepartmentId' });
  switch (field) {
    case 'teamId':
      return (teams.data ?? []).map((r) => [r.id, r.name] as const);
    case 'categoryId':
      return categoryOptions(categories.data ?? []);
    case 'serviceId':
      return (services.data ?? []).map((r) => [r.id, r.name] as const);
    case 'requesterDepartmentId':
      return (departments.data ?? []).map((r) => [r.id, r.name] as const);
    default:
      return []; // assignee: only "nobody" here
  }
}

function ConditionRow({
  condition,
  onChange,
}: {
  condition: AutomationCondition;
  onChange: (condition: AutomationCondition | null) => void;
}) {
  const { field, op, value } = condition;
  const kind = automationFieldKind(field);
  const refs = useRefOptions(field);
  const options: (readonly [string, string])[] =
    kind === 'choice'
      ? automationChoices(field).map((v) => [v, choiceLabel(field, v)] as const)
      : refs;
  const list = op === 'in' || op === 'notIn';
  const valueLabel = t('admin:automation.value');

  let input: React.JSX.Element;
  if (kind === 'choice' || kind === 'ref') {
    if (list) {
      input = (
        <div className="grid gap-2">
          <Label>{valueLabel}</Label>
          <select
            multiple
            aria-label={valueLabel}
            className="min-h-20 rounded-md border border-input bg-background px-2 py-1 text-sm"
            value={Array.isArray(value) ? value : []}
            onChange={(e) => {
              onChange({ ...condition, value: [...e.target.selectedOptions].map((o) => o.value) });
            }}
          >
            {options.map(([v, text]) => (
              <option key={v} value={v}>
                {text}
              </option>
            ))}
          </select>
        </div>
      );
    } else {
      input = (
        <SelectField
          label={valueLabel}
          value={typeof value === 'string' ? value : ''}
          onChange={(e) => {
            onChange({ ...condition, value: e.target.value === '' ? null : e.target.value });
          }}
          options={[
            ...(kind === 'ref' ? [['', t('admin:automation.notSet')] as const] : []),
            ...options,
          ]}
        />
      );
    }
  } else if (kind === 'flag') {
    input = (
      <SelectField
        label={valueLabel}
        value={value === false ? 'false' : 'true'}
        onChange={(e) => {
          onChange({ ...condition, value: e.target.value === 'true' });
        }}
        options={[
          ['true', t('admin:automation.yes')],
          ['false', t('admin:automation.no')],
        ]}
      />
    );
  } else {
    input = (
      <Field
        label={valueLabel}
        required
        type={kind === 'number' ? 'number' : 'text'}
        min={0}
        max={field === 'hourOfDay' ? 23 : undefined}
        value={typeof value === 'number' || typeof value === 'string' ? value : ''}
        onChange={(e) => {
          onChange({
            ...condition,
            value: kind === 'number' ? Number(e.target.value) : e.target.value,
          });
        }}
      />
    );
  }

  return (
    <div className="grid items-end gap-2 sm:grid-cols-[1fr_1fr_2fr_auto]">
      <SelectField
        label={t('admin:automation.field.label')}
        value={field}
        onChange={(e) => {
          onChange(newCondition(e.target.value as AutomationField));
        }}
        options={AUTOMATION_FIELDS.map((v) => [v, fieldLabel(v)] as const)}
      />
      <SelectField
        label={t('admin:automation.op.label')}
        value={op}
        onChange={(e) => {
          const next = e.target.value as AutomationOperator;
          onChange({ field, op: next, value: emptyValue(field, next) });
        }}
        options={AUTOMATION_KIND_OPERATORS[kind].map((v) => [v, operatorLabel(v)] as const)}
      />
      {input}
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label={t('admin:automation.removeCondition')}
        onClick={() => {
          onChange(null);
        }}
      >
        <Trash2 aria-hidden="true" />
      </Button>
    </div>
  );
}

function ActionRow({
  n,
  action,
  names,
  onChange,
}: {
  n: number;
  action: AutomationAction;
  names: Readonly<Record<string, string>>;
  onChange: (action: AutomationAction | null) => void;
}) {
  const teams = useQuery({ ...teamsQuery, enabled: action.type === 'setTeam' });
  const categories = useQuery({ ...categoriesQuery, enabled: action.type === 'setCategory' });
  const user = (id: string | null) => (id ? { id, displayName: names[id] ?? id } : null);

  let detail: React.JSX.Element | null = null;
  switch (action.type) {
    case 'setTeam':
      detail = (
        <SelectField
          label={t('admin:automation.team')}
          required
          value={action.teamId}
          onChange={(e) => {
            onChange({ ...action, teamId: e.target.value });
          }}
          options={[['', ''], ...(teams.data ?? []).map((r) => [r.id, r.name] as const)]}
        />
      );
      break;
    case 'setCategory':
      detail = (
        <SelectField
          label={t('admin:automation.category')}
          required
          value={action.categoryId}
          onChange={(e) => {
            onChange({ ...action, categoryId: e.target.value });
          }}
          options={[['', ''], ...categoryOptions(categories.data ?? [], action.categoryId)]}
        />
      );
      break;
    case 'setPriority':
      detail = (
        <SelectField
          label={t('admin:automation.priority')}
          value={action.priority}
          onChange={(e) => {
            onChange({ ...action, priority: e.target.value as Priority });
          }}
          options={[...PRIORITY].reverse().map((v) => [v, priorityLabel(v)] as const)}
        />
      );
      break;
    case 'setAssignee':
    case 'addWatcher':
      detail = (
        <UserPicker
          label={t('admin:automation.user')}
          {...(action.type === 'setAssignee' ? { hint: t('admin:automation.assigneeHint') } : {})}
          value={user(action.userId)}
          onChange={(picked) => {
            onChange({ ...action, userId: picked?.id ?? '' });
          }}
        />
      );
      break;
    case 'addTag':
      detail = (
        <Field
          label={t('admin:automation.tag')}
          required
          maxLength={50}
          value={action.tag}
          onChange={(e) => {
            onChange({ ...action, tag: e.target.value });
          }}
        />
      );
      break;
    case 'addNote':
      detail = (
        <div className="grid gap-2">
          <Label htmlFor={`note-${String(n)}`}>{t('admin:automation.note')}</Label>
          <textarea
            id={`note-${String(n)}`}
            required
            maxLength={20_000}
            rows={3}
            className="rounded-md border border-input bg-background px-3 py-2 text-sm"
            value={action.bodyHtml}
            onChange={(e) => {
              onChange({ ...action, bodyHtml: e.target.value });
            }}
          />
        </div>
      );
      break;
    case 'notify':
      detail = (
        <div className="grid gap-3 sm:grid-cols-2">
          <SelectField
            label={t('admin:automation.recipient')}
            value={action.recipient}
            onChange={(e) => {
              const recipient = e.target.value as typeof action.recipient;
              onChange({
                ...action,
                recipient,
                userId: recipient === 'USER' ? action.userId : null,
              });
            }}
            options={AUTOMATION_NOTIFY_RECIPIENTS.map((v) => [v, recipientLabel(v)] as const)}
          />
          <SelectField
            label={t('admin:automation.channel')}
            hint={t('admin:automation.notifyHint')}
            value={action.channel}
            onChange={(e) => {
              onChange({ ...action, channel: e.target.value as 'IN_APP' | 'EMAIL' });
            }}
            options={(['IN_APP', 'EMAIL'] as const).map((v) => [v, channelLabel(v)] as const)}
          />
          {action.recipient === 'USER' ? (
            <UserPicker
              label={t('admin:automation.user')}
              value={user(action.userId)}
              onChange={(picked) => {
                onChange({ ...action, userId: picked?.id ?? null });
              }}
            />
          ) : null}
        </div>
      );
      break;
  }

  return (
    <div className="grid gap-3 rounded-md border bg-muted/30 p-3">
      <div className="flex items-end justify-between gap-2">
        <SelectField
          label={t('admin:automation.actionN', { n })}
          value={action.type}
          onChange={(e) => {
            onChange(newAction(e.target.value as AutomationActionType));
          }}
          options={AUTOMATION_ACTION_TYPES.map((v) => [v, actionLabel(v)] as const)}
        />
        <Button
          type="button"
          variant="ghost"
          onClick={() => {
            onChange(null);
          }}
        >
          <Trash2 aria-hidden="true" />
          {t('admin:automation.removeAction')}
        </Button>
      </div>
      {detail}
    </div>
  );
}

// --- run log ---

export function AutomationRunsPage(): React.JSX.Element {
  const session = useSession();
  const [ruleId, setRuleId] = useState('');
  const rules = useQuery(automationRulesQuery);
  const list = useQuery(automationRunsQuery(ruleId));
  const rows = list.data ?? [];
  return (
    <section>
      <PageHeader title={t('admin:automation.runs.title')} />
      <div className="mb-4 max-w-sm">
        <SelectField
          label={t('admin:automation.runs.rule')}
          value={ruleId}
          onChange={(e) => {
            setRuleId(e.target.value);
          }}
          options={[
            ['', t('admin:automation.runs.allRules')],
            ...(rules.data ?? []).map((r) => [r.id, r.name] as const),
          ]}
        />
      </div>
      <ListState
        error={list.error}
        pending={list.isPending}
        empty={rows.length === 0}
        emptyText={t('admin:automation.runs.empty')}
      >
        <DataTable label={t('admin:automation.runs.title')}>
          <thead>
            <tr>
              <th className={th}>{t('admin:automation.runs.time')}</th>
              <th className={th}>{t('admin:automation.runs.rule')}</th>
              <th className={th}>{t('admin:automation.runs.ticket')}</th>
              <th className={th}>{t('admin:automation.runs.status')}</th>
              <th className={th}>{t('admin:automation.runs.log')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                <td className={td}>{formatDateTime(row.startedAt, session.user.timeZone)}</td>
                <td className={td}>
                  {row.ruleName}
                  <div className="text-xs text-muted-foreground">{triggerLabel(row.trigger)}</div>
                </td>
                <td className={td}>{row.ticketNumber ?? ''}</td>
                <td className={td}>
                  <Badge
                    tone={row.status === 'DONE' ? 'good' : row.status === 'FAILED' ? 'bad' : 'warn'}
                  >
                    {runStatusLabel(row.status)}
                  </Badge>
                </td>
                <td className={td}>
                  <ul className="text-xs">
                    {row.log.map((entry, i) => (
                      <li key={i} className={entry.ok ? '' : 'text-destructive'}>
                        {entry.action === 'loopGuard'
                          ? t('admin:automation.runs.loopGuard')
                          : actionLabel(entry.action)}
                        {entry.error ? `: ${entry.error}` : ''}
                      </li>
                    ))}
                  </ul>
                </td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      </ListState>
    </section>
  );
}
