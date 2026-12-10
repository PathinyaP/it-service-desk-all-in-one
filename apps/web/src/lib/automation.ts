import {
  AUTOMATION_KIND_OPERATORS,
  automationChoices,
  automationFieldKind,
  automationRuleSchema,
  automationRunSchema,
  type AutomationAction,
  type AutomationActionType,
  type AutomationCondition,
  type AutomationField,
  type AutomationOperator,
} from '@itdesk/shared';
import { queryOptions } from '@tanstack/react-query';
import { z } from 'zod';
import { apiGet } from './api.ts';
import { t } from './i18n.ts';

// Admin → Automation (FR-ADM-8): rules and the run log.

export const automationRulesQuery = queryOptions({
  queryKey: ['automation-rules'],
  queryFn: ({ signal }) =>
    apiGet('/api/v1/automation-rules', z.array(automationRuleSchema), signal),
});

export const automationRunsQuery = (ruleId: string) =>
  queryOptions({
    queryKey: ['automation-runs', ruleId],
    queryFn: ({ signal }) =>
      apiGet(
        `/api/v1/automation-runs${ruleId ? `?ruleId=${ruleId}` : ''}`,
        z.array(automationRunSchema),
        signal,
      ),
  });

/** A condition with the field's default operator and an empty value of the right shape. */
export function newCondition(field: AutomationField): AutomationCondition {
  const op = AUTOMATION_KIND_OPERATORS[automationFieldKind(field)][0] ?? 'equals';
  return { field, op, value: emptyValue(field, op) };
}

/** The value a condition starts with after its field or operator changed. */
export function emptyValue(
  field: AutomationField,
  op: AutomationOperator,
): AutomationCondition['value'] {
  const kind = automationFieldKind(field);
  if (op === 'in' || op === 'notIn') return [];
  if (kind === 'choice') return automationChoices(field)[0] ?? '';
  if (kind === 'ref') return null;
  if (kind === 'flag') return true;
  if (kind === 'number') return 0;
  return '';
}

/** A new action of `type` with empty references (the form fills them in). */
export function newAction(type: AutomationActionType): AutomationAction {
  switch (type) {
    case 'setTeam':
      return { type, teamId: '' };
    case 'setAssignee':
    case 'addWatcher':
      return { type, userId: '' };
    case 'setCategory':
      return { type, categoryId: '' };
    case 'setPriority':
      return { type, priority: 'P1' };
    case 'addTag':
      return { type, tag: '' };
    case 'addNote':
      return { type, bodyHtml: '' };
    case 'notify':
      return { type, recipient: 'ASSIGNEE', userId: null, channel: 'IN_APP' };
  }
}

export const triggerLabel = (v: string): string => t(`admin:automation.trigger.${v}`);
export const fieldLabel = (v: string): string => t(`admin:automation.field.${v}`);
export const operatorLabel = (v: string): string => t(`admin:automation.op.${v}`);
export const actionLabel = (v: string): string => t(`admin:automation.action.${v}`);
export const runStatusLabel = (v: string): string => t(`admin:automation.status.${v}`);
export const sourceLabel = (v: string): string => t(`admin:automation.source.${v}`);
