import {
  LANGUAGE_IMPORT_MAX_CHARS,
  languageImportResultSchema,
  missingKeyListSchema,
  type AdminLanguage,
  type LanguageImport,
  type LanguageImportResult,
} from '@itdesk/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import {
  Badge,
  CheckboxField,
  ConfirmDialog,
  DataTable,
  PageHeader,
  SelectField,
  td,
  th,
} from '@/components/admin';
import { Field } from '@/components/field';
import { Button } from '@/components/ui/button';
import { apiGet, apiSend } from '@/lib/api';
import { t } from '@/lib/i18n';
import { adminLanguagesQuery, languagesQuery } from '@/lib/languages';
import { ListState, NewButton, RowActions, useCrud } from './org';

// Admin → Languages (docs/07-i18n.md §3): add a language from English, export/import its UI text
// as JSON or a language-pack ZIP, see missing keys, turn it on, make it the default.

type Row = AdminLanguage & { id: string };

/** JSON as text, ZIP as base64; null when larger than the import limit. */
export async function readLanguageFile(file: File): Promise<LanguageImport | null> {
  let read: LanguageImport;
  if (/\.zip$/i.test(file.name)) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) {
      binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    }
    read = { format: 'ZIP', content: btoa(binary) };
  } else {
    read = { format: 'JSON', content: await file.text() };
  }
  return read.content.length > LANGUAGE_IMPORT_MAX_CHARS ? null : read;
}

export function LanguagesPage(): React.JSX.Element {
  const queryClient = useQueryClient();
  const list = useQuery(adminLanguagesQuery);
  const crud = useCrud<Row>('languages');
  const fileInput = useRef<HTMLInputElement>(null);
  const [importTo, setImportTo] = useState<string | null>(null);
  const [result, setResult] = useState<{ code: string; result: LanguageImportResult } | null>(null);
  const [fileError, setFileError] = useState(false);
  const [missingOf, setMissingOf] = useState<Row | null>(null);
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: adminLanguagesQuery.queryKey });
    void queryClient.invalidateQueries({ queryKey: languagesQuery.queryKey });
  };
  const upload = useMutation({
    mutationFn: ({ code, body }: { code: string; body: LanguageImport }) =>
      apiSend('POST', `/api/v1/languages/${code}/import`, body, languageImportResultSchema),
    onSuccess: (data, { code }) => {
      setResult({ code, result: data });
      refresh();
    },
  });
  const makeDefault = useMutation({
    mutationFn: (code: string) => apiSend('POST', `/api/v1/languages/${code}/default`),
    onSuccess: refresh,
  });
  const rows: Row[] = (list.data ?? []).map((row) => ({ ...row, id: row.code }));

  return (
    <section>
      <PageHeader
        title={t('admin:languages.title')}
        actions={<NewButton label={t('admin:languages.new')} onClick={crud.startNew} />}
      />
      <p className="mb-4 max-w-3xl text-sm text-muted-foreground">{t('admin:languages.intro')}</p>
      <input
        ref={fileInput}
        type="file"
        accept=".json,application/json,.zip,application/zip"
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(event) => {
          const chosen = event.target.files?.[0];
          event.target.value = '';
          if (!chosen || !importTo) return;
          const code = importTo;
          void readLanguageFile(chosen).then((body) => {
            if (body) upload.mutate({ code, body });
            else setFileError(true);
          });
        }}
      />
      {fileError ? (
        <p role="alert" className="mb-4 text-sm text-destructive">
          {t('admin:languages.fileTooLarge')}
        </p>
      ) : null}
      {result ? <ImportResult code={result.code} result={result.result} /> : null}
      <ListState
        error={list.error ?? upload.error ?? makeDefault.error}
        pending={list.isPending}
        empty={rows.length === 0}
        emptyText={t('admin:languages.title')}
      >
        <DataTable label={t('admin:languages.title')}>
          <thead>
            <tr>
              <th className={th}>{t('admin:languages.name')}</th>
              <th className={th}>{t('admin:languages.code')}</th>
              <th className={th}>{t('admin:languages.translated')}</th>
              <th className={th}>{t('admin:languages.status')}</th>
              <th className={th} />
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.code}>
                <td className={td} dir={row.direction}>
                  {row.nativeName}
                  <span className="block text-xs text-muted-foreground" dir="ltr">
                    {row.englishName}
                  </span>
                </td>
                <td className={td}>{row.code}</td>
                <td className={td}>
                  {t('admin:languages.progress', {
                    done: row.translated,
                    total: row.total,
                    percent: row.total ? Math.floor((row.translated * 100) / row.total) : 100,
                  })}
                </td>
                <td className={td}>
                  <div className="flex flex-wrap gap-1">
                    {row.source === 'FILE' ? <Badge>{t('admin:languages.shipped')}</Badge> : null}
                    {row.isEnabled ? (
                      <Badge tone="good">{t('admin:languages.on')}</Badge>
                    ) : (
                      <Badge>{t('admin:languages.off')}</Badge>
                    )}
                    {row.isDefault ? (
                      <Badge tone="warn">{t('admin:languages.default')}</Badge>
                    ) : null}
                  </div>
                </td>
                <td className={td}>
                  <div className="flex flex-wrap justify-end gap-2">
                    <Button size="sm" variant="outline" asChild>
                      <a href={`/api/v1/languages/${row.code}/export`} download>
                        {t('admin:languages.export')}
                      </a>
                    </Button>
                    {row.translated < row.total ? (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setMissingOf(row);
                        }}
                      >
                        {t('admin:languages.missing')}
                      </Button>
                    ) : null}
                    {row.source === 'DB' ? (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={upload.isPending}
                        onClick={() => {
                          setResult(null);
                          setFileError(false);
                          upload.reset();
                          setImportTo(row.code);
                          fileInput.current?.click();
                        }}
                      >
                        {t('admin:languages.import')}
                      </Button>
                    ) : null}
                    {row.isEnabled && !row.isDefault ? (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={makeDefault.isPending}
                        onClick={() => {
                          makeDefault.mutate(row.code);
                        }}
                      >
                        {t('admin:languages.makeDefault')}
                      </Button>
                    ) : null}
                    {row.source === 'DB' ? (
                      <RowActions
                        name={row.nativeName}
                        onEdit={() => {
                          crud.startEdit(row);
                        }}
                        onDelete={() => {
                          crud.startDelete(row);
                        }}
                      />
                    ) : null}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      </ListState>
      {crud.editing ? (
        <LanguageDialog
          row={crud.editing === 'new' ? null : crud.editing}
          pending={crud.save.isPending}
          error={crud.save.error}
          onClose={crud.close}
          onSave={(body) => {
            crud.save.mutate(body, { onSuccess: refresh });
          }}
        />
      ) : null}
      {missingOf ? (
        <MissingDialog
          row={missingOf}
          onClose={() => {
            setMissingOf(null);
          }}
        />
      ) : null}
      <ConfirmDialog
        open={crud.deleting !== null}
        onOpenChange={crud.closeDelete}
        title={t('common:action.delete')}
        description={t('admin:languages.deleteConfirm', { name: crud.deleting?.nativeName ?? '' })}
        confirmLabel={t('common:action.delete')}
        destructive
        pending={crud.remove.isPending}
        error={crud.remove.error}
        onConfirm={() => {
          if (crud.deleting) crud.remove.mutate(crud.deleting.id, { onSuccess: refresh });
        }}
      />
    </section>
  );
}

function ImportResult({ code, result }: { code: string; result: LanguageImportResult }) {
  const skipped = [...result.unknownKeys, ...result.placeholderMismatch];
  return (
    <div role="status" className="mb-4 max-w-3xl text-sm">
      <p className="text-primary">
        {t('admin:languages.imported', {
          code,
          imported: result.imported,
          unchanged: result.unchanged,
        })}
      </p>
      {result.unknownKeys.length > 0 ? (
        <p className="text-destructive">
          {t('admin:languages.unknownKeys', { keys: result.unknownKeys.join(', ') })}
        </p>
      ) : null}
      {result.placeholderMismatch.length > 0 ? (
        <p className="text-destructive">
          {t('admin:languages.placeholderMismatch', {
            keys: result.placeholderMismatch.join(', '),
          })}
        </p>
      ) : null}
      {skipped.length === 0 ? null : (
        <p className="text-muted-foreground">{t('admin:languages.skippedHint')}</p>
      )}
    </div>
  );
}

function MissingDialog({ row, onClose }: { row: Row; onClose: () => void }) {
  const missing = useQuery({
    queryKey: ['languages', row.code, 'missing'],
    queryFn: ({ signal }) =>
      apiGet(`/api/v1/languages/${row.code}/missing`, missingKeyListSchema, signal),
  });
  const items = missing.data?.items ?? [];
  return (
    <ConfirmDialog
      open
      onOpenChange={onClose}
      title={t('admin:languages.missingTitle', { name: row.nativeName, count: items.length })}
      confirmLabel={t('common:action.close')}
      error={missing.error}
      onConfirm={onClose}
    >
      <ul className="max-h-96 overflow-y-auto text-sm">
        {items.map((item) => (
          <li key={`${item.namespace}:${item.key}`} className="border-b py-1">
            <code className="text-xs">
              {item.namespace}:{item.key}
            </code>
            <span className="block text-muted-foreground">{item.english}</span>
          </li>
        ))}
      </ul>
    </ConfirmDialog>
  );
}

function LanguageDialog({
  row,
  pending,
  error,
  onClose,
  onSave,
}: {
  row: Row | null;
  pending: boolean;
  error: unknown;
  onClose: () => void;
  onSave: (body: object) => void;
}) {
  const [code, setCode] = useState(row?.code ?? '');
  const [nativeName, setNativeName] = useState(row?.nativeName ?? '');
  const [englishName, setEnglishName] = useState(row?.englishName ?? '');
  const [direction, setDirection] = useState<string>(row?.direction ?? 'ltr');
  const [isEnabled, setEnabled] = useState(row?.isEnabled ?? false);
  return (
    <ConfirmDialog
      open
      onOpenChange={onClose}
      title={row ? t('admin:languages.edit') : t('admin:languages.new')}
      description={row ? undefined : t('admin:languages.newHint')}
      confirmLabel={t('common:action.save')}
      pending={pending}
      error={error}
      onConfirm={() => {
        onSave(
          row
            ? { nativeName, englishName, direction, isEnabled }
            : { code: code.trim(), nativeName, englishName, direction },
        );
      }}
    >
      {row ? null : (
        <Field
          label={t('admin:languages.code')}
          hint={t('admin:languages.codeHint')}
          value={code}
          required
          onChange={(e) => {
            setCode(e.target.value);
          }}
        />
      )}
      <Field
        label={t('admin:languages.nativeName')}
        value={nativeName}
        required
        onChange={(e) => {
          setNativeName(e.target.value);
        }}
      />
      <Field
        label={t('admin:languages.englishName')}
        value={englishName}
        required
        onChange={(e) => {
          setEnglishName(e.target.value);
        }}
      />
      <SelectField
        label={t('admin:languages.direction')}
        value={direction}
        options={[
          ['ltr', t('admin:languages.ltr')],
          ['rtl', t('admin:languages.rtl')],
        ]}
        onChange={(e) => {
          setDirection(e.target.value);
        }}
      />
      {row ? (
        <CheckboxField
          label={t('admin:languages.enabled')}
          hint={t('admin:languages.enabledHint')}
          checked={isEnabled}
          onChange={(e) => {
            setEnabled(e.target.checked);
          }}
        />
      ) : null}
    </ConfirmDialog>
  );
}
