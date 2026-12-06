import {
  USER_IMPORT_COLUMNS,
  USER_IMPORT_MAX_CHARS,
  userImportResultSchema,
  type UserImportRequest,
  type UserImportResult,
} from '@itdesk/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ArrowLeft, Download } from 'lucide-react';
import { useId, useState } from 'react';
import { Badge, DataTable, PageHeader, td, th } from '@/components/admin';
import { FormError } from '@/components/form-error';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { importTemplate } from '@/lib/admin';
import { apiSend } from '@/lib/api';
import { t } from '@/lib/i18n';

const ACTION_TONE = { create: 'good', update: 'warn', unchanged: 'neutral', error: 'bad' } as const;

function actionLabel(action: UserImportResult['rows'][number]['action']): string {
  switch (action) {
    case 'create':
      return t('admin:import.action.create');
    case 'update':
      return t('admin:import.action.update');
    case 'unchanged':
      return t('admin:import.action.unchanged');
    case 'error':
      return t('admin:import.action.error');
  }
}

function downloadTemplate(): void {
  const url = URL.createObjectURL(new Blob([importTemplate()], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'users-template.csv';
  link.click();
  URL.revokeObjectURL(url);
}

/** Admin → Users → Import CSV: pick a file, check it (dry run), then import. */
export function UserImportPage(): React.JSX.Element {
  const queryClient = useQueryClient();
  const fileId = useId();
  const [csv, setCsv] = useState<string | null>(null);
  const [fileError, setFileError] = useState(false);
  const run = useMutation({
    mutationFn: (dryRun: boolean) =>
      apiSend(
        'POST',
        '/api/v1/users/import',
        { csv: csv ?? '', dryRun } satisfies UserImportRequest,
        userImportResultSchema,
      ),
    onSuccess: (result) => {
      if (result.applied) void queryClient.invalidateQueries({ queryKey: ['users'] });
    },
  });
  const result = run.data;
  const changes = result ? result.totals.create + result.totals.update : 0;

  return (
    <section className="grid gap-4">
      <div>
        <Button asChild variant="link" className="mb-2 px-0">
          <Link to="/admin/users">
            <ArrowLeft aria-hidden="true" />
            {t('admin:import.back')}
          </Link>
        </Button>
        <PageHeader title={t('admin:import.title')} />
        <p className="max-w-3xl text-muted-foreground">{t('admin:import.description')}</p>
        <p className="mt-2 max-w-3xl text-sm text-muted-foreground">
          {t('admin:import.columns', { columns: USER_IMPORT_COLUMNS.join(', ') })}
        </p>
        <Button variant="link" className="px-0" onClick={downloadTemplate}>
          <Download aria-hidden="true" />
          {t('admin:import.template')}
        </Button>
      </div>

      <div className="grid max-w-md gap-2">
        <Label htmlFor={fileId}>{t('admin:import.file')}</Label>
        <input
          id={fileId}
          type="file"
          accept=".csv,text/csv"
          className="text-sm file:mr-3 file:rounded-md file:border file:bg-background file:px-3 file:py-1.5"
          onChange={(event) => {
            const file = event.target.files?.[0];
            run.reset();
            setCsv(null);
            setFileError(false);
            if (!file) return;
            void file.text().then((text) => {
              if (text.length > USER_IMPORT_MAX_CHARS) setFileError(true);
              else setCsv(text);
            });
          }}
        />
        {fileError ? (
          <p role="alert" className="text-sm text-destructive">
            {t('admin:import.tooBig')}
          </p>
        ) : null}
      </div>

      <div className="flex flex-wrap gap-2">
        <Button
          variant={result && !result.dryRun ? 'outline' : 'default'}
          disabled={csv === null || run.isPending}
          onClick={() => {
            run.mutate(true);
          }}
        >
          {t('admin:import.check')}
        </Button>
        {result?.dryRun && result.totals.error === 0 && changes > 0 ? (
          <Button
            disabled={run.isPending}
            onClick={() => {
              run.mutate(false);
            }}
          >
            {t('admin:import.apply', { count: changes })}
          </Button>
        ) : null}
      </div>

      <FormError error={run.error} />
      {result ? <ImportResult result={result} /> : null}
    </section>
  );
}

function ImportResult({ result }: { result: UserImportResult }) {
  const { totals } = result;
  const message = result.applied
    ? t('admin:import.result.applied')
    : totals.error > 0
      ? t('admin:import.result.blocked')
      : totals.create + totals.update === 0
        ? t('admin:import.result.nothing')
        : t('admin:import.result.checked', { rows: result.rows.length });
  return (
    <div className="grid gap-3">
      <div role="status" className="grid gap-1">
        <p className="font-medium">{message}</p>
        <p className="text-sm text-muted-foreground">{t('admin:import.totals', { ...totals })}</p>
      </div>
      <DataTable label={t('admin:import.title')}>
        <thead>
          <tr>
            <th className={th}>{t('admin:import.column.line')}</th>
            <th className={th}>{t('admin:import.column.email')}</th>
            <th className={th}>{t('admin:import.column.result')}</th>
            <th className={th}>{t('admin:import.column.issues')}</th>
          </tr>
        </thead>
        <tbody>
          {/* Problems first: they are what the admin has to fix. */}
          {[...result.rows]
            .sort(
              (a, b) =>
                Number(b.action === 'error') - Number(a.action === 'error') || a.line - b.line,
            )
            .map((row) => (
              <tr key={row.line}>
                <td className={td}>{row.line}</td>
                <td className={td}>{row.email}</td>
                <td className={td}>
                  <Badge tone={ACTION_TONE[row.action]}>{actionLabel(row.action)}</Badge>
                </td>
                <td className={td}>
                  {row.issues.length > 0 ? (
                    <ul className="grid gap-0.5">
                      {row.issues.map((issue) => (
                        <li key={`${issue.code}-${issue.column}`}>
                          <span className="font-mono text-xs text-muted-foreground">
                            {issue.column}
                          </span>{' '}
                          {t(`admin:import.issue.${issue.code}`)}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </td>
              </tr>
            ))}
        </tbody>
      </DataTable>
    </div>
  );
}
