import type { SlaClockView } from '@itdesk/shared';
import { Badge } from '@/components/admin';
import { t } from '@/lib/i18n';
import { clockChip, formatDuration } from '@/lib/sla';

const METRIC_LABELS: Record<SlaClockView['metric'], () => string> = {
  FIRST_RESPONSE: () => t('common:sla.metric.firstResponse'),
  NEXT_RESPONSE: () => t('common:sla.metric.nextResponse'),
  RESOLUTION: () => t('common:sla.metric.resolution'),
};

/** Colour + time left for one SLA clock (FR-SLA-4). Re-renders with its parent's refetches. */
export function SlaChip({ clock }: { clock: SlaClockView }): React.JSX.Element {
  const chip = clockChip(clock, new Date());
  const time = formatDuration(chip.minutes);
  const metric = METRIC_LABELS[clock.metric]();
  const text = {
    left: () => t('common:sla.left', { metric, time }),
    overdue: () => t('common:sla.overdue', { metric, time }),
    paused: () => t('common:sla.paused', { metric }),
    met: () => t('common:sla.met', { metric }),
    missed: () => t('common:sla.missed', { metric }),
  }[chip.kind]();
  return (
    <span title={t('common:sla.due', { when: new Date(clock.dueAt).toLocaleString() })}>
      <Badge tone={chip.tone}>{text}</Badge>
    </span>
  );
}
