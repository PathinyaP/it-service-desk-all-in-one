import {
  APPROVAL_RULES,
  APPROVAL_STEP_CONDITIONS,
  APPROVER_TYPES,
  type ApprovalChain,
  type ApprovalRule,
  type ApprovalStep,
  type ApprovalStepCondition,
  type ApproverType,
} from '@itdesk/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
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
import { teamsQuery } from '@/lib/admin';
import { apiSend } from '@/lib/api';
import { approvalChainsQuery } from '@/lib/approvals';
import { t } from '@/lib/i18n';
import { settingsQuery } from '@/lib/servicedesk';
import { userQuery } from '@/lib/workspace';
import { ListState, NewButton, RowActions, useCrud } from './org';

// Admin → Approval chains (FR-APR-1) and the approval settings (ADR-010 fallback, link expiry).

// Keys written out in full so `pnpm i18n:check` sees them.
const APPROVER_TYPE: Record<ApproverType, () => string> = {
  USER: () => t('admin:approvals.type.USER'),
  REQUESTER_MANAGER: () => t('admin:approvals.type.REQUESTER_MANAGER'),
  TEAM: () => t('admin:approvals.type.TEAM'),
};
const RULE: Record<ApprovalRule, () => string> = {
  ANY: () => t('admin:approvals.rule.ANY'),
  ALL: () => t('admin:approvals.rule.ALL'),
};

const CONDITION: Record<ApprovalStepCondition, () => string> = {
  OVER_BUDGET: () => t('admin:approvals.condition.OVER_BUDGET'),
  COST_OVER: () => t('admin:approvals.condition.COST_OVER'),
};

function stepLabel(step: ApprovalStep): string {
  const name =
    step.approverType === 'REQUESTER_MANAGER'
      ? APPROVER_TYPE.REQUESTER_MANAGER()
      : step.approverType === 'TEAM'
        ? `${step.approverName ?? '?'} (${RULE[step.rule]()})`
        : (step.approverName ?? '?');
  if (step.condition === null) return name;
  const when =
    step.condition === 'COST_OVER'
      ? t('admin:approvals.whenCostOver', { amount: step.conditionAmount ?? '' })
      : CONDITION.OVER_BUDGET();
  return `${name} [${when}]`;
}

export function ApprovalChainsPage(): React.JSX.Element {
  const list = useQuery(approvalChainsQuery);
  const crud = useCrud<ApprovalChain>('approval-chains');
  const rows = list.data ?? [];
  return (
    <section>
      <PageHeader
        title={t('admin:approvals.title')}
        actions={<NewButton label={t('admin:approvals.new')} onClick={crud.startNew} />}
      />
      <ListState
        error={list.error}
        pending={list.isPending}
        empty={rows.length === 0}
        emptyText={t('admin:approvals.empty')}
      >
        <DataTable label={t('admin:approvals.title')}>
          <thead>
            <tr>
              <th className={th}>{t('admin:catalog.name')}</th>
              <th className={th}>{t('admin:approvals.steps')}</th>
              <th className={th}>{t('admin:approvals.items')}</th>
              <th className={th}>{t('admin:statuses.state')}</th>
              <th className={th} />
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                <td className={`${td} font-medium`}>{row.name}</td>
                <td className={td}>{row.steps.map(stepLabel).join(' → ')}</td>
                <td className={td}>{row.itemCount}</td>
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
      {crud.editing ? (
        <ChainDialog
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
        description={t('admin:approvals.delete', { name: crud.deleting?.name ?? '' })}
        confirmLabel={t('common:action.delete')}
        destructive
        pending={crud.remove.isPending}
        error={crud.remove.error}
        onConfirm={() => {
          if (crud.deleting) crud.remove.mutate(crud.deleting.id);
        }}
      />
      <ApprovalSettings />
    </section>
  );
}

const newStep = (): ApprovalStep => ({
  approverType: 'REQUESTER_MANAGER',
  approverRef: null,
  approverName: null,
  rule: 'ANY',
  condition: null,
  conditionAmount: null,
});

function ChainDialog({
  row,
  pending,
  error,
  onClose,
  onSave,
}: {
  row: ApprovalChain | null;
  pending: boolean;
  error: unknown;
  onClose: () => void;
  onSave: (body: object) => void;
}) {
  const teams = useQuery(teamsQuery);
  const [name, setName] = useState(row?.name ?? '');
  const [description, setDescription] = useState(row?.description ?? '');
  const [isActive, setActive] = useState(row?.isActive ?? true);
  const [steps, setSteps] = useState<ApprovalStep[]>(row?.steps ?? [newStep()]);
  const change = (index: number, patch: Partial<ApprovalStep>) => {
    setSteps((all) => all.map((s, i) => (i === index ? { ...s, ...patch } : s)));
  };
  const teamOptions = (teams.data ?? []).map((team) => [team.id, team.name] as const);
  return (
    <ConfirmDialog
      open
      onOpenChange={onClose}
      title={row ? t('admin:approvals.edit') : t('admin:approvals.new')}
      confirmLabel={t('common:action.save')}
      pending={pending}
      error={error}
      onConfirm={() => {
        onSave({
          name,
          description,
          isActive,
          steps: steps.map(({ approverType, approverRef, rule, condition, conditionAmount }) => ({
            approverType,
            approverRef,
            rule,
            condition,
            conditionAmount,
          })),
        });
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
      <CheckboxField
        label={t('admin:statuses.active')}
        checked={isActive}
        onChange={(e) => {
          setActive(e.target.checked);
        }}
      />
      <fieldset className="grid gap-3">
        <legend className="text-sm font-medium">{t('admin:approvals.steps')}</legend>
        {steps.map((step, index) => (
          <div key={index} className="grid gap-2 rounded-md border p-3">
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium">
                {t('admin:approvals.step', { n: index + 1 })}
              </span>
              {steps.length > 1 && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={t('admin:approvals.removeStep', { n: index + 1 })}
                  onClick={() => {
                    setSteps((all) => all.filter((_, i) => i !== index));
                  }}
                >
                  <Trash2 aria-hidden="true" />
                </Button>
              )}
            </div>
            <SelectField
              label={t('admin:approvals.approver')}
              value={step.approverType}
              onChange={(e) => {
                change(index, {
                  approverType: e.target.value as ApproverType,
                  approverRef: null,
                  approverName: null,
                });
              }}
              options={APPROVER_TYPES.map((type) => [type, APPROVER_TYPE[type]()] as const)}
            />
            {step.approverType === 'USER' && (
              <UserPicker
                label={t('admin:approvals.user')}
                value={
                  step.approverRef
                    ? { id: step.approverRef, displayName: step.approverName ?? '' }
                    : null
                }
                onChange={(user) => {
                  change(index, {
                    approverRef: user?.id ?? null,
                    approverName: user?.displayName ?? null,
                  });
                }}
              />
            )}
            {step.approverType === 'TEAM' && (
              <>
                <SelectField
                  label={t('admin:approvals.team')}
                  value={step.approverRef ?? ''}
                  onChange={(e) => {
                    change(index, { approverRef: e.target.value === '' ? null : e.target.value });
                  }}
                  options={[['', t('admin:user.none')], ...teamOptions]}
                />
                <SelectField
                  label={t('admin:approvals.ruleLabel')}
                  value={step.rule}
                  onChange={(e) => {
                    change(index, { rule: e.target.value as ApprovalRule });
                  }}
                  options={APPROVAL_RULES.map((rule) => [rule, RULE[rule]()] as const)}
                />
              </>
            )}
            <SelectField
              label={t('admin:approvals.conditionLabel')}
              value={step.condition ?? ''}
              onChange={(e) => {
                const condition =
                  e.target.value === '' ? null : (e.target.value as ApprovalStepCondition);
                change(index, { condition, conditionAmount: null });
              }}
              options={[
                ['', t('admin:approvals.condition.ALWAYS')],
                ...APPROVAL_STEP_CONDITIONS.map((c) => [c, CONDITION[c]()] as const),
              ]}
            />
            {step.condition === 'COST_OVER' && (
              <Field
                label={t('admin:approvals.conditionAmount')}
                inputMode="decimal"
                required
                value={step.conditionAmount ?? ''}
                onChange={(e) => {
                  change(index, { conditionAmount: e.target.value });
                }}
              />
            )}
          </div>
        ))}
        {steps.length < 10 && (
          <Button
            type="button"
            variant="outline"
            className="justify-self-start"
            onClick={() => {
              setSteps((all) => [...all, newStep()]);
            }}
          >
            <Plus aria-hidden="true" />
            {t('admin:approvals.addStep')}
          </Button>
        )}
      </fieldset>
    </ConfirmDialog>
  );
}

function ApprovalSettings() {
  const queryClient = useQueryClient();
  const settings = useQuery(settingsQuery);
  const value = (key: string) => settings.data?.find((s) => s.key === key)?.value;
  const storedFallback = (value('approvals.fallbackApproverId') as string | undefined) ?? '';
  const storedDays = (value('approvals.linkExpiryDays') as number | undefined) ?? 7;
  const fallbackUser = useQuery({ ...userQuery(storedFallback), enabled: storedFallback !== '' });
  // null = unchanged from the stored value.
  const [fallback, setFallback] = useState<{ id: string; displayName: string } | null>(null);
  const [cleared, setCleared] = useState(false);
  const [days, setDays] = useState<string | null>(null);
  const shownFallback =
    fallback ??
    (cleared || storedFallback === '' || !fallbackUser.data
      ? null
      : { id: storedFallback, displayName: fallbackUser.data.displayName });
  const save = useMutation({
    mutationFn: async () => {
      const put = (key: string, v: unknown) =>
        apiSend('PUT', `/api/v1/settings/${key}`, { value: v });
      if (fallback || cleared) await put('approvals.fallbackApproverId', fallback?.id ?? '');
      if (days !== null) await put('approvals.linkExpiryDays', Number(days));
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['settings'] });
      setFallback(null);
      setCleared(false);
      setDays(null);
    },
  });
  return (
    <form
      className="mt-8 grid max-w-2xl gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate();
      }}
    >
      <h2 className="text-lg font-semibold">{t('admin:approvals.settings')}</h2>
      <UserPicker
        label={t('admin:approvals.fallback')}
        hint={t('admin:approvals.fallbackHint')}
        value={shownFallback}
        onChange={(user) => {
          setFallback(user);
          setCleared(user === null);
        }}
      />
      <Field
        label={t('admin:approvals.linkExpiry')}
        type="number"
        min={1}
        max={30}
        required
        value={days ?? String(storedDays)}
        onChange={(e) => {
          setDays(e.target.value);
        }}
      />
      <FormError error={settings.error ?? save.error} />
      <div className="flex items-center gap-3">
        <Button type="submit" disabled={save.isPending}>
          {t('common:action.save')}
        </Button>
        <SavedNote show={save.isSuccess} text={t('admin:catalog.saved')} />
      </div>
    </form>
  );
}
