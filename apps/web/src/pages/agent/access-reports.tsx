import {
  accessAccountReportSchema,
  accessGrantReportSchema,
  accessLeaverReportSchema,
  accessMatrixSchema,
  type AccessReport,
} from '@itdesk/shared';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Download } from 'lucide-react';
import { useState } from 'react';
import {
  Badge,
  CheckboxField,
  DataTable,
  PageHeader,
  SelectField,
  UserPicker,
  formatDateTime,
  td,
  th,
  type PickedUser,
} from '@/components/admin';
import { Field } from '@/components/field';
import { FormError } from '@/components/form-error';
import { Button } from '@/components/ui/button';
import {
  accessReportCsvUrl,
  accessReportQuery,
  systemsQuery,
  type ReportFilter,
} from '@/lib/access';
import { departmentsQuery } from '@/lib/admin';
import { t } from '@/lib/i18n';
import { useSession } from '@/lib/session';

// Agent → Access reports (docs/11 §4, FR-AUD-6): read-only, each one downloadable as CSV.

// Keys written out in full so `pnpm i18n:check` sees them.
const REPORT: Record<AccessReport, () => string> = {
  grants: () => t('common:access.report.grants'),
  matrix: () => t('common:access.report.matrix'),
  accounts: () => t('common:access.report.accounts'),
  leavers: () => t('common:access.report.leavers'),
};
const REPORT_HELP: Record<AccessReport, () => string> = {
  grants: () => t('common:access.report.grantsHelp'),
  matrix: () => t('common:access.report.matrixHelp'),
  accounts: () => t('common:access.report.accountsHelp'),
  leavers: () => t('common:access.report.leaversHelp'),
};
/** Filters each report takes (others are dropped when switching). */
const FILTERS: Record<AccessReport, readonly string[]> = {
  grants: [
    'systemId',
    'departmentId',
    'userId',
    'privileged',
    'withoutApproval',
    'includeRevoked',
    'from',
    'to',
  ],
  matrix: ['systemId', 'departmentId', 'privileged'],
  accounts: ['systemId', 'type'],
  leavers: ['from', 'to'],
};

export function AccessReportsPage(): React.JSX.Element {
  const [report, setReport] = useState<AccessReport>('grants');
  const [filter, setFilter] = useState<Record<string, string>>({});
  const [person, setPerson] = useState<PickedUser | null>(null);
  const systems = useQuery(systemsQuery({}));
  const departments = useQuery(departmentsQuery);
  const has = (key: string) => FILTERS[report].includes(key);
  const set = (key: string, value: string) => {
    setFilter((old) => ({ ...old, [key]: value }));
  };
  const active: ReportFilter = Object.fromEntries(
    Object.entries(filter).filter(([key, value]) => has(key) && value !== ''),
  );

  return (
    <section className="grid gap-4 p-4">
      <PageHeader
        title={t('common:access.report.title')}
        actions={
          <Button variant="outline" asChild>
            <a href={accessReportCsvUrl(report, active)} download>
              <Download aria-hidden="true" />
              {t('common:access.report.csv')}
            </a>
          </Button>
        }
      />
      <div className="grid max-w-5xl gap-3 sm:grid-cols-3">
        <SelectField
          label={t('common:access.report.kind')}
          value={report}
          options={(Object.keys(REPORT) as AccessReport[]).map((k) => [k, REPORT[k]()] as const)}
          onChange={(e) => {
            setReport(e.target.value as AccessReport);
          }}
        />
        {has('systemId') && (
          <SelectField
            label={t('common:access.report.system')}
            value={filter.systemId ?? ''}
            options={[
              ['', t('common:access.any')],
              ...(systems.data ?? []).map((s) => [s.id, `${s.code} · ${s.name}`] as const),
            ]}
            onChange={(e) => {
              set('systemId', e.target.value);
            }}
          />
        )}
        {has('departmentId') && (
          <SelectField
            label={t('common:access.report.department')}
            value={filter.departmentId ?? ''}
            options={[
              ['', t('common:access.any')],
              ...(departments.data ?? []).map((d) => [d.id, d.name] as const),
            ]}
            onChange={(e) => {
              set('departmentId', e.target.value);
            }}
          />
        )}
        {has('userId') && (
          <UserPicker
            label={t('common:access.report.user')}
            value={person}
            onChange={(picked) => {
              setPerson(picked);
              set('userId', picked?.id ?? '');
            }}
          />
        )}
        {has('type') && (
          <SelectField
            label={t('common:access.field.type')}
            value={filter.type ?? ''}
            options={[
              ['', t('common:access.report.nonPersonal')],
              ['SHARED', t('common:access.accountType.SHARED')],
              ['SERVICE', t('common:access.accountType.SERVICE')],
              ['VENDOR', t('common:access.accountType.VENDOR')],
              ['TEST', t('common:access.accountType.TEST')],
            ]}
            onChange={(e) => {
              set('type', e.target.value);
            }}
          />
        )}
        {has('from') && (
          <Field
            label={
              report === 'leavers'
                ? t('common:access.report.requestedFrom')
                : t('common:access.report.grantedFrom')
            }
            type="date"
            value={filter.from ?? ''}
            onChange={(e) => {
              set('from', e.target.value);
            }}
          />
        )}
        {has('to') && (
          <Field
            label={t('common:access.report.to')}
            type="date"
            value={filter.to ?? ''}
            onChange={(e) => {
              set('to', e.target.value);
            }}
          />
        )}
      </div>
      <div className="flex flex-wrap gap-4">
        {(['privileged', 'withoutApproval', 'includeRevoked'] as const).map(
          (key) =>
            has(key) && (
              <CheckboxField
                key={key}
                label={
                  key === 'privileged'
                    ? t('common:access.report.privileged')
                    : key === 'withoutApproval'
                      ? t('common:access.report.withoutApproval')
                      : t('common:access.report.includeRevoked')
                }
                checked={filter[key] === 'true'}
                onChange={(e) => {
                  set(key, e.target.checked ? 'true' : '');
                }}
              />
            ),
        )}
      </div>
      <p className="max-w-3xl text-muted-foreground">{REPORT_HELP[report]()}</p>
      {report === 'grants' && <GrantsTable filter={active} />}
      {report === 'matrix' && <MatrixTable filter={active} />}
      {report === 'accounts' && <AccountsTable filter={active} />}
      {report === 'leavers' && <LeaversTable filter={active} />}
    </section>
  );
}

function Truncated({ truncated }: { truncated: boolean }) {
  return truncated ? (
    <p role="status" className="text-sm text-muted-foreground">
      {t('common:access.report.truncated')}
    </p>
  ) : null;
}

function Empty() {
  return <p className="text-muted-foreground">{t('common:access.report.empty')}</p>;
}

const day = (iso: string | null) => iso?.slice(0, 10) ?? '';

function TicketLink({ ticket }: { ticket: { id: string; number: string } | null }) {
  if (!ticket) return null;
  return (
    <Link
      to="/agent/tickets"
      search={{ view: 'all', id: ticket.id }}
      className="font-mono text-xs hover:underline"
    >
      {ticket.number}
    </Link>
  );
}

function GrantsTable({ filter }: { filter: ReportFilter }) {
  const timeZone = useSession().user.timeZone;
  const report = useQuery(accessReportQuery('grants', filter, accessGrantReportSchema));
  if (!report.data) return <FormError error={report.error} />;
  if (report.data.rows.length === 0) return <Empty />;
  return (
    <div className="grid gap-2">
      <Truncated truncated={report.data.truncated} />
      <DataTable label={t('common:access.report.grants')}>
        <thead>
          <tr>
            <th className={th}>{t('common:access.report.system')}</th>
            <th className={th}>{t('common:access.field.accountName')}</th>
            <th className={th}>{t('common:access.field.user')}</th>
            <th className={th}>{t('common:access.report.role')}</th>
            <th className={th}>{t('common:access.report.grantedAt')}</th>
            <th className={th}>{t('common:access.report.requestTicket')}</th>
            <th className={th}>{t('common:access.report.revokedAt')}</th>
          </tr>
        </thead>
        <tbody>
          {report.data.rows.map((r) => (
            <tr key={r.grantId}>
              <td className={td}>{r.systemCode}</td>
              <td className={td}>
                <Link
                  to="/agent/system-accounts/$accountId"
                  params={{ accountId: r.accountId }}
                  className="hover:underline"
                >
                  {r.accountName}
                </Link>
              </td>
              <td className={td}>
                {r.user?.displayName ?? ''}
                {r.department ? (
                  <span className="block text-xs text-muted-foreground">{r.department}</span>
                ) : null}
              </td>
              <td className={td}>
                {r.roleName}{' '}
                {r.isPrivileged ? (
                  <Badge tone="warn">{t('common:access.report.privilegedBadge')}</Badge>
                ) : null}
              </td>
              <td className={td}>{formatDateTime(r.grantedAt, timeZone)}</td>
              <td className={td}>
                {r.requestTicket ? (
                  <TicketLink ticket={r.requestTicket} />
                ) : (
                  <Badge tone="bad">{t('common:access.report.noApproval')}</Badge>
                )}
              </td>
              <td className={td}>
                {r.revokedAt ? formatDateTime(r.revokedAt, timeZone) : ''}{' '}
                <TicketLink ticket={r.revokeTicket} />
              </td>
            </tr>
          ))}
        </tbody>
      </DataTable>
    </div>
  );
}

function MatrixTable({ filter }: { filter: ReportFilter }) {
  const report = useQuery(accessReportQuery('matrix', filter, accessMatrixSchema));
  if (!report.data) return <FormError error={report.error} />;
  if (report.data.rows.length === 0) return <Empty />;
  const { systems, rows } = report.data;
  return (
    <div className="grid gap-2">
      <Truncated truncated={report.data.truncated} />
      <DataTable label={t('common:access.report.matrix')}>
        <thead>
          <tr>
            <th className={th}>{t('common:access.field.user')}</th>
            {systems.map((s) => (
              <th key={s.id} className={th} title={s.name}>
                {s.code}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.user.id}>
              <td className={td}>
                {r.user.displayName}{' '}
                {r.isActive ? null : <Badge tone="bad">{t('common:access.report.inactive')}</Badge>}
                {r.department ? (
                  <span className="block text-xs text-muted-foreground">{r.department}</span>
                ) : null}
              </td>
              {systems.map((s) => (
                <td key={s.id} className={td}>
                  {(r.cells[s.id] ?? []).join(', ')}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </DataTable>
    </div>
  );
}

function AccountsTable({ filter }: { filter: ReportFilter }) {
  const timeZone = useSession().user.timeZone;
  const report = useQuery(accessReportQuery('accounts', filter, accessAccountReportSchema));
  if (!report.data) return <FormError error={report.error} />;
  if (report.data.rows.length === 0) return <Empty />;
  return (
    <div className="grid gap-2">
      <Truncated truncated={report.data.truncated} />
      <DataTable label={t('common:access.report.accounts')}>
        <thead>
          <tr>
            <th className={th}>{t('common:access.report.system')}</th>
            <th className={th}>{t('common:access.field.accountName')}</th>
            <th className={th}>{t('common:access.field.type')}</th>
            <th className={th}>{t('common:access.report.owner')}</th>
            <th className={th}>{t('common:access.report.expires')}</th>
            <th className={th}>{t('common:access.report.lastLogin')}</th>
            <th className={th}>{t('common:access.report.roles')}</th>
          </tr>
        </thead>
        <tbody>
          {report.data.rows.map((r) => (
            <tr key={r.accountId}>
              <td className={td}>{r.systemCode}</td>
              <td className={td}>
                <Link
                  to="/agent/system-accounts/$accountId"
                  params={{ accountId: r.accountId }}
                  className="hover:underline"
                >
                  {r.accountName}
                </Link>
              </td>
              <td className={td}>{r.type}</td>
              <td className={td}>
                {r.owner?.displayName ?? (
                  <Badge tone="bad">{t('common:access.report.noOwner')}</Badge>
                )}{' '}
                {r.ownerActive === false ? (
                  <Badge tone="bad">{t('common:access.report.inactive')}</Badge>
                ) : null}
              </td>
              <td className={td}>{r.expiresAt ?? ''}</td>
              <td className={td}>{r.lastLoginAt ? formatDateTime(r.lastLoginAt, timeZone) : ''}</td>
              <td className={td}>
                {r.roles.join(', ')}{' '}
                {r.isPrivileged ? (
                  <Badge tone="warn">{t('common:access.report.privilegedBadge')}</Badge>
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </DataTable>
    </div>
  );
}

function LeaversTable({ filter }: { filter: ReportFilter }) {
  const report = useQuery(accessReportQuery('leavers', filter, accessLeaverReportSchema));
  if (!report.data) return <FormError error={report.error} />;
  if (report.data.tickets.length === 0) return <Empty />;
  return (
    <div className="grid gap-2">
      <Truncated truncated={report.data.truncated} />
      <DataTable label={t('common:access.report.leavers')}>
        <thead>
          <tr>
            <th className={th}>{t('common:access.report.ticket')}</th>
            <th className={th}>{t('common:access.report.leaver')}</th>
            <th className={th}>{t('common:access.report.requestedAt')}</th>
            <th className={th}>{t('common:access.report.system')}</th>
            <th className={th}>{t('common:access.report.role')}</th>
            <th className={th}>{t('common:access.report.revokedAt')}</th>
            <th className={th}>{t('common:access.report.days')}</th>
          </tr>
        </thead>
        <tbody>
          {report.data.tickets.flatMap((tk) => {
            const head = (
              <>
                <td className={td}>
                  <TicketLink ticket={tk.ticket} />
                </td>
                <td className={td}>{tk.leaver?.displayName ?? ''}</td>
                <td className={td}>{day(tk.requestedAt)}</td>
              </>
            );
            if (tk.grants.length === 0) {
              return [
                <tr key={tk.ticket.id}>
                  {head}
                  <td className={td} colSpan={4}>
                    {t('common:access.report.noGrants')}
                  </td>
                </tr>,
              ];
            }
            return tk.grants.map((g, i) => (
              <tr key={`${tk.ticket.id}-${String(i)}`}>
                {head}
                <td className={td}>
                  {g.systemName}
                  <span className="block text-xs text-muted-foreground">{g.accountName}</span>
                </td>
                <td className={td}>{g.roleName}</td>
                <td className={td}>
                  {g.revokedAt ? (
                    day(g.revokedAt)
                  ) : (
                    <Badge tone="bad">{t('common:access.report.stillActive')}</Badge>
                  )}{' '}
                  <TicketLink ticket={g.revokeTicket} />
                </td>
                <td className={td}>{g.days ?? ''}</td>
              </tr>
            ));
          })}
        </tbody>
      </DataTable>
    </div>
  );
}
