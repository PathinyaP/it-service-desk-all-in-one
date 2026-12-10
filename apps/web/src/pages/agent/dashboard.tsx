import { REPORT_PERIODS, type AgeBucket, type Dashboard } from '@itdesk/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { DataTable, PageHeader, SelectField, td, th } from '@/components/admin';
import { ExportButtons } from '@/components/export-buttons';
import { FormError } from '@/components/form-error';
import { t } from '@/lib/i18n';
import { dashboardQuery, duration, performanceQuery } from '@/lib/reports';
import { useSession } from '@/lib/session';

// Agent → Dashboard (FR-RPT-1, FR-RPT-2, docs/12 §4 "IT budget used %").

const AGE: Record<AgeBucket, () => string> = {
  '1d': () => t('common:dashboard.age.1d'),
  '3d': () => t('common:dashboard.age.3d'),
  '7d': () => t('common:dashboard.age.7d'),
  '30d': () => t('common:dashboard.age.30d'),
  older: () => t('common:dashboard.age.older'),
};

function Tile({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="rounded-md border p-4">
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className="text-3xl font-semibold tabular-nums">{value}</p>
      {note ? <p className="text-xs text-muted-foreground">{note}</p> : null}
    </div>
  );
}

/** Label, count and a proportional bar (decorative; the number carries the value). */
function BarList({
  title,
  rows,
}: {
  title: string;
  rows: readonly { key: string; label: string; count: number }[];
}) {
  const max = Math.max(1, ...rows.map((r) => r.count));
  return (
    <div className="rounded-md border p-4">
      <h2 className="mb-2 font-medium">{title}</h2>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('common:dashboard.none')}</p>
      ) : (
        <ul className="grid gap-1.5 text-sm">
          {rows.map((r) => (
            <li
              key={r.key}
              className="grid grid-cols-[minmax(0,10rem)_1fr_3rem] items-center gap-2"
            >
              <span className="truncate">{r.label}</span>
              <span aria-hidden="true" className="h-2 rounded-sm bg-muted">
                <span
                  className="block h-2 rounded-sm bg-primary"
                  style={{ width: `${String((r.count / max) * 100)}%` }}
                />
              </span>
              <span className="text-right tabular-nums">{r.count}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Trend({ days }: { days: Dashboard['createdVsResolved'] }) {
  const max = Math.max(1, ...days.flatMap((d) => [d.created, d.resolved]));
  const bar = (n: number) => ({ height: `${String((n / max) * 100)}%` });
  return (
    <div className="rounded-md border p-4">
      <h2 className="mb-2 font-medium">{t('common:dashboard.createdVsResolved')}</h2>
      <div aria-hidden="true" className="flex h-32 items-end gap-px">
        {days.map((d) => (
          <div
            key={d.date}
            className="flex h-full flex-1 items-end gap-px"
            title={t('common:dashboard.dayTip', d)}
          >
            <span className="flex-1 rounded-t-sm bg-primary" style={bar(d.created)} />
            <span className="flex-1 rounded-t-sm bg-muted-foreground/50" style={bar(d.resolved)} />
          </div>
        ))}
      </div>
      <p className="mt-2 flex gap-4 text-xs text-muted-foreground">
        <span>
          <span aria-hidden="true" className="mr-1 inline-block size-2 rounded-sm bg-primary" />
          {t('common:dashboard.created')}
        </span>
        <span>
          <span
            aria-hidden="true"
            className="mr-1 inline-block size-2 rounded-sm bg-muted-foreground/50"
          />
          {t('common:dashboard.resolved')}
        </span>
      </p>
      <details className="mt-2 text-sm">
        <summary className="cursor-pointer">{t('common:dashboard.showTable')}</summary>
        <DataTable label={t('common:dashboard.createdVsResolved')}>
          <thead>
            <tr>
              <th className={th}>{t('common:dashboard.date')}</th>
              <th className={th}>{t('common:dashboard.created')}</th>
              <th className={th}>{t('common:dashboard.resolved')}</th>
            </tr>
          </thead>
          <tbody>
            {days.map((d) => (
              <tr key={d.date}>
                <td className={td}>{d.date}</td>
                <td className={`${td} tabular-nums`}>{d.created}</td>
                <td className={`${td} tabular-nums`}>{d.resolved}</td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      </details>
    </div>
  );
}

function Performance({ days }: { days: number }) {
  const canExport = useSession().permissions.includes('report.export');
  const [groupBy, setGroupBy] = useState<'agent' | 'team'>('agent');
  const rows = useQuery(performanceQuery(groupBy, days));
  const nobody =
    groupBy === 'agent' ? t('common:dashboard.unassigned') : t('common:dashboard.noTeam');
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <h2 className="text-lg font-semibold">{t('common:dashboard.performance')}</h2>
        <div className="flex flex-wrap items-end gap-2">
          <SelectField
            label={t('common:dashboard.groupBy')}
            value={groupBy}
            options={[
              ['agent', t('common:dashboard.byAgent')],
              ['team', t('common:dashboard.byTeam')],
            ]}
            onChange={(e) => {
              setGroupBy(e.target.value as 'agent' | 'team');
            }}
          />
          {canExport ? (
            <ExportButtons path="/api/v1/reports/performance" params={{ groupBy, days }} />
          ) : null}
        </div>
      </div>
      <FormError error={rows.error} />
      {rows.data?.length === 0 ? (
        <p className="text-muted-foreground">{t('common:dashboard.none')}</p>
      ) : null}
      {rows.data && rows.data.length > 0 ? (
        <DataTable label={t('common:dashboard.performance')}>
          <thead>
            <tr>
              <th className={th}>
                {groupBy === 'agent' ? t('common:dashboard.agent') : t('common:dashboard.team')}
              </th>
              <th className={th}>{t('common:dashboard.resolvedCount')}</th>
              <th className={th}>{t('common:dashboard.avgFirstResponse')}</th>
              <th className={th}>{t('common:dashboard.avgResolution')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.data.map((r) => (
              <tr key={r.id}>
                <td className={td}>{r.name || nobody}</td>
                <td className={`${td} tabular-nums`}>{r.resolved}</td>
                <td className={`${td} tabular-nums`}>{duration(r.avgFirstResponseMinutes)}</td>
                <td className={`${td} tabular-nums`}>{duration(r.avgResolutionMinutes)}</td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      ) : null}
    </div>
  );
}

export function DashboardPage(): React.JSX.Element {
  const [days, setDays] = useState(30);
  const data = useQuery(dashboardQuery(days));
  const d = data.data;
  const percent = (n: number | null) => (n === null ? '–' : `${String(n)}%`);
  return (
    <section className="grid gap-4 p-4">
      <PageHeader
        title={t('common:dashboard.title')}
        actions={
          <SelectField
            label={t('common:dashboard.period')}
            value={String(days)}
            options={REPORT_PERIODS.map(
              (p) => [String(p), t('common:dashboard.lastDays', { days: p })] as const,
            )}
            onChange={(e) => {
              setDays(Number(e.target.value));
            }}
          />
        }
      />
      <FormError error={data.error} />
      {d ? (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Tile label={t('common:dashboard.openTickets')} value={String(d.open.total)} />
            <Tile
              label={t('common:dashboard.slaMet')}
              value={percent(d.sla.percent)}
              note={t('common:dashboard.slaNote', { met: d.sla.met, total: d.sla.total })}
            />
            <Tile
              label={t('common:dashboard.csat')}
              value={d.csat.average === null ? '–' : String(d.csat.average)}
              note={t('common:dashboard.csatNote', { count: d.csat.responses })}
            />
            {d.budget ? (
              <Tile
                label={t('common:dashboard.budgetUsed')}
                value={percent(d.budget.usedPercent)}
                note={`FY${String(d.budget.fiscalYear)}`}
              />
            ) : null}
          </div>
          <Trend days={d.createdVsResolved} />
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            <BarList title={t('common:dashboard.byStatus')} rows={d.open.byStatus} />
            <BarList
              title={t('common:dashboard.byPriority')}
              rows={d.open.byPriority.map((p) => ({ ...p, label: p.key }))}
            />
            <BarList
              title={t('common:dashboard.openByTeam')}
              rows={d.open.byTeam.map((r) => ({
                ...r,
                label: r.label || t('common:dashboard.noTeam'),
              }))}
            />
            <BarList
              title={t('common:dashboard.ageing')}
              rows={d.open.byAge.map((a) => ({ ...a, label: AGE[a.key]() }))}
            />
            <BarList title={t('common:dashboard.topCategories')} rows={d.topCategories} />
          </div>
        </>
      ) : null}
      <Performance days={days} />
    </section>
  );
}
