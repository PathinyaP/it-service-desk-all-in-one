import type { CannedResponse } from '@itdesk/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Badge, ConfirmDialog, DataTable, PageHeader, SelectField } from '@/components/admin';
import { Field } from '@/components/field';
import { RichTextEditor } from '@/components/rich-text-editor';
import { cannedQuery, deleteCanned, filterCanned, placeholderList, saveCanned } from '@/lib/canned';
import { t } from '@/lib/i18n';
import { useSession } from '@/lib/session';
import { isEmptyHtml } from '@/lib/tickets';
import { teamsQuery } from '@/lib/workspace';
import { ListState, NewButton, RowActions } from '@/pages/admin/org';

// Agent → Canned responses (FR-TKT-8): my personal replies; shared ones with `canned.manage`.

const th = 'px-3 py-2 font-medium';
const td = 'px-3 py-2 align-top';

type Editing = { row: CannedResponse | null };

export function CannedPage(): React.JSX.Element {
  const queryClient = useQueryClient();
  const list = useQuery(cannedQuery);
  const [term, setTerm] = useState('');
  const [editing, setEditing] = useState<Editing | null>(null);
  const [deleting, setDeleting] = useState<CannedResponse | null>(null);
  const remove = useMutation({
    mutationFn: (id: string) => deleteCanned(id),
    onSuccess: async () => {
      setDeleting(null);
      await queryClient.invalidateQueries({ queryKey: cannedQuery.queryKey });
    },
  });
  const rows = filterCanned(list.data ?? [], term);
  return (
    <section className="p-4">
      <PageHeader
        title={t('common:canned.title')}
        actions={
          <NewButton
            label={t('common:canned.new')}
            onClick={() => {
              setEditing({ row: null });
            }}
          />
        }
      />
      <p className="mb-4 max-w-3xl text-sm text-muted-foreground">{t('common:canned.intro')}</p>
      <div className="mb-4 max-w-sm">
        <Field
          label={t('common:canned.search')}
          type="search"
          value={term}
          onChange={(event) => {
            setTerm(event.target.value);
          }}
        />
      </div>
      <ListState
        error={list.error}
        pending={list.isPending}
        empty={rows.length === 0}
        emptyText={t('common:canned.empty')}
      >
        <DataTable label={t('common:canned.title')}>
          <thead>
            <tr>
              <th className={th}>{t('common:canned.field.title')}</th>
              <th className={th}>{t('common:canned.scope')}</th>
              <th className={th} />
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} className="border-t">
                <td className={td}>{row.title}</td>
                <td className={td}>
                  <Badge tone={row.isShared ? 'good' : 'neutral'}>
                    {row.isShared
                      ? (row.teamName ?? t('common:canned.everyone'))
                      : t('common:canned.personal')}
                  </Badge>
                </td>
                <td className={td}>
                  {row.canEdit && (
                    <RowActions
                      name={row.title}
                      onEdit={() => {
                        setEditing({ row });
                      }}
                      onDelete={() => {
                        setDeleting(row);
                      }}
                    />
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      </ListState>
      {editing && (
        <CannedDialog
          row={editing.row}
          onClose={() => {
            setEditing(null);
          }}
        />
      )}
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
        title={t('common:canned.deleteTitle', { name: deleting?.title ?? '' })}
        confirmLabel={t('common:canned.delete')}
        destructive
        pending={remove.isPending}
        error={remove.error}
        onConfirm={() => {
          if (deleting) remove.mutate(deleting.id);
        }}
      />
    </section>
  );
}

function CannedDialog({ row, onClose }: { row: CannedResponse | null; onClose: () => void }) {
  const queryClient = useQueryClient();
  const session = useSession();
  const manager = session.permissions.includes('canned.manage');
  const teams = useQuery({ ...teamsQuery, enabled: manager });
  const [title, setTitle] = useState(row?.title ?? '');
  const [body, setBody] = useState(row?.bodyHtml ?? '');
  const [isShared, setShared] = useState(row?.isShared ?? false);
  const [teamId, setTeamId] = useState(row?.teamId ?? '');
  const save = useMutation({
    mutationFn: () =>
      saveCanned(row?.id ?? null, {
        title,
        bodyHtml: isEmptyHtml(body) ? '' : body,
        isShared,
        teamId: isShared && teamId ? teamId : null,
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: cannedQuery.queryKey });
      onClose();
    },
  });
  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={row ? t('common:canned.edit') : t('common:canned.new')}
      confirmLabel={t('common:canned.save')}
      pending={save.isPending}
      error={save.error}
      onConfirm={() => {
        save.mutate();
      }}
    >
      <Field
        label={t('common:canned.field.title')}
        required
        maxLength={200}
        value={title}
        onChange={(event) => {
          setTitle(event.target.value);
        }}
      />
      <RichTextEditor
        value={body}
        onChange={setBody}
        ariaLabel={t('common:canned.field.body')}
        placeholder={t('common:canned.field.body')}
      />
      <p className="text-sm text-muted-foreground">
        {t('common:canned.placeholders', { list: placeholderList() })}
      </p>
      {manager && (
        <>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={isShared}
              onChange={(event) => {
                setShared(event.target.checked);
              }}
            />
            {t('common:canned.shared')}
          </label>
          {isShared && (
            <SelectField
              label={t('common:canned.team')}
              value={teamId}
              options={[
                ['', t('common:canned.everyone')],
                ...(teams.data ?? [])
                  .filter((tm) => tm.isActive)
                  .map((tm) => [tm.id, tm.name] as const),
              ]}
              onChange={(event) => {
                setTeamId(event.target.value);
              }}
            />
          )}
        </>
      )}
    </ConfirmDialog>
  );
}
