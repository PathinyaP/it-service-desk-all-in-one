import type { StatusCategory, TicketType } from '@itdesk/shared';

/**
 * Status category moves (docs/04-workflows.md §1). Behaviour hangs on the category, not on the
 * status name. CLOSED and CANCELLED are final: a reply to a closed ticket opens a new one (M10).
 * Moving between two statuses of the same category ("Open" → "In progress") is always allowed.
 */
const ALLOWED: Readonly<Record<StatusCategory, readonly StatusCategory[]>> = {
  NEW: ['NEW', 'OPEN', 'PENDING', 'RESOLVED', 'CANCELLED'],
  OPEN: ['OPEN', 'PENDING', 'RESOLVED', 'CANCELLED'],
  PENDING: ['OPEN', 'PENDING', 'RESOLVED', 'CANCELLED'],
  RESOLVED: ['OPEN', 'RESOLVED', 'CLOSED'],
  CLOSED: [],
  CANCELLED: [],
};

export function canMove(from: StatusCategory, to: StatusCategory): boolean {
  return ALLOWED[from].includes(to);
}

export function isFinal(category: StatusCategory): boolean {
  return category === 'CLOSED' || category === 'CANCELLED';
}

/** `INC-2026-00042`. Five digits, more when a year passes 99 999 tickets of one type. */
export function formatTicketNumber(prefix: string, year: number, sequence: number): string {
  return `${prefix}-${String(year)}-${String(sequence).padStart(5, '0')}`;
}

/** Counter key per type and year (`Counter.key`). */
export function ticketCounterKey(type: TicketType, year: number): string {
  return `ticket:${type}:${String(year)}`;
}

/** Calendar year of `at` in the organisation's time zone (numbers restart on 1 January local). */
export function yearIn(timeZone: string, at: Date): number {
  const year = new Intl.DateTimeFormat('en', { timeZone, year: 'numeric' }).format(at);
  return Number(year);
}

/** Timestamps that follow a category change; `undefined` = keep. */
export function lifecycleStamps(
  from: StatusCategory,
  to: StatusCategory,
  now: Date,
): { resolvedAt?: Date | null; closedAt?: Date | null } {
  if (to === 'RESOLVED' && from !== 'RESOLVED') return { resolvedAt: now, closedAt: null };
  if (to === 'CLOSED' || to === 'CANCELLED') return { closedAt: now };
  // Reopened: the old resolution no longer holds.
  if (from === 'RESOLVED') return { resolvedAt: null };
  return {};
}
