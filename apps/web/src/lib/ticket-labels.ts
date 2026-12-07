import type { Impact, Priority, StatusCategory, TicketType } from '@itdesk/shared';
import { t } from './i18n.ts';

// Labels of the ticket value lists. Keys are written out in full so `pnpm i18n:check` sees them.

const STATUS_CATEGORY: Record<StatusCategory, () => string> = {
  NEW: () => t('common:ticket.statusCategory.NEW'),
  OPEN: () => t('common:ticket.statusCategory.OPEN'),
  PENDING: () => t('common:ticket.statusCategory.PENDING'),
  RESOLVED: () => t('common:ticket.statusCategory.RESOLVED'),
  CLOSED: () => t('common:ticket.statusCategory.CLOSED'),
  CANCELLED: () => t('common:ticket.statusCategory.CANCELLED'),
};

const PRIORITY_LABEL: Record<Priority, () => string> = {
  P1: () => t('common:ticket.priority.P1'),
  P2: () => t('common:ticket.priority.P2'),
  P3: () => t('common:ticket.priority.P3'),
  P4: () => t('common:ticket.priority.P4'),
};

const LEVEL: Record<Impact, () => string> = {
  LOW: () => t('common:ticket.level.LOW'),
  MEDIUM: () => t('common:ticket.level.MEDIUM'),
  HIGH: () => t('common:ticket.level.HIGH'),
};

const TYPE: Record<TicketType, () => string> = {
  INCIDENT: () => t('common:ticket.type.INCIDENT'),
  SERVICE_REQUEST: () => t('common:ticket.type.SERVICE_REQUEST'),
  PROBLEM: () => t('common:ticket.type.PROBLEM'),
  CHANGE: () => t('common:ticket.type.CHANGE'),
};

export const statusCategoryLabel = (category: StatusCategory): string =>
  STATUS_CATEGORY[category]();
export const priorityLabel = (priority: Priority): string => PRIORITY_LABEL[priority]();
/** Impact and urgency share the LOW / MEDIUM / HIGH scale. */
export const levelLabel = (level: Impact): string => LEVEL[level]();
export const typeLabel = (type: TicketType): string => TYPE[type]();

/** Badge colour per priority / status category. */
export function priorityTone(priority: Priority): 'bad' | 'warn' | 'neutral' {
  if (priority === 'P1') return 'bad';
  if (priority === 'P2') return 'warn';
  return 'neutral';
}

export function statusTone(category: StatusCategory): 'good' | 'warn' | 'neutral' {
  if (category === 'RESOLVED' || category === 'CLOSED') return 'good';
  if (category === 'PENDING') return 'warn';
  return 'neutral';
}
