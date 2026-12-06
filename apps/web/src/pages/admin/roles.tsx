import {
  PERMISSION_KEYS,
  PERMISSIONS,
  roleSchema,
  type Role,
  type RoleCreate,
  type RoleUpdate,
} from '@itdesk/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { ArrowLeft, Plus } from 'lucide-react';
import { useState } from 'react';
import {
  Badge,
  CheckboxField,
  ConfirmDialog,
  DataTable,
  PageHeader,
  SavedNote,
  td,
  th,
} from '@/components/admin';
import { Field } from '@/components/field';
import { FormError } from '@/components/form-error';
import { Button } from '@/components/ui/button';
import { groupByModule, roleQuery, rolesQuery } from '@/lib/admin';
import { apiSend } from '@/lib/api';
import { t } from '@/lib/i18n';
import { useSession } from '@/lib/session';

const PERMISSION_GROUPS = groupByModule(
  PERMISSION_KEYS.map((key) => ({ key, module: PERMISSIONS[key].module })),
);

/** Admin → People → Roles & permissions: the list. */
export function RolesPage(): React.JSX.Element {
  const roles = useQuery(rolesQuery);
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const create = useMutation({
    mutationFn: () => apiSend('POST', '/api/v1/roles', { name } satisfies RoleCreate, roleSchema),
    onSuccess: (role) => {
      void queryClient.invalidateQueries({ queryKey: ['roles'] });
      setOpen(false);
      void navigate({ to: '/admin/roles/$roleId', params: { roleId: role.id } });
    },
  });

  return (
    <section>
      <PageHeader
        title={t('admin:roles.title')}
        actions={
          <Button
            onClick={() => {
              setName('');
              create.reset();
              setOpen(true);
            }}
          >
            <Plus aria-hidden="true" />
            {t('admin:roles.new')}
          </Button>
        }
      />
      <FormError error={roles.error} />
      {roles.data ? (
        <DataTable label={t('admin:roles.title')}>
          <thead>
            <tr>
              <th className={th}>{t('admin:roles.name')}</th>
              <th className={th}>{t('admin:roles.description')}</th>
              <th className={th} />
            </tr>
          </thead>
          <tbody>
            {roles.data.map((role) => (
              <tr key={role.id} className="hover:bg-muted/40">
                <td className={td}>
                  <Link
                    to="/admin/roles/$roleId"
                    params={{ roleId: role.id }}
                    className="font-medium text-primary underline-offset-4 hover:underline"
                  >
                    {role.name}
                  </Link>
                  {role.isSystem ? (
                    <span className="ml-2">
                      <Badge>{t('admin:roles.system')}</Badge>
                    </span>
                  ) : null}
                </td>
                <td className={td}>{role.description}</td>
                <td className={`${td} whitespace-nowrap text-muted-foreground`}>
                  {t('admin:roles.users', { count: role.userCount })} ·{' '}
                  {t('admin:roles.permissions', { count: role.permissions.length })}
                </td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      ) : null}
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={t('admin:roles.new')}
        confirmLabel={t('common:action.create')}
        pending={create.isPending}
        error={create.error}
        onConfirm={() => {
          create.mutate();
        }}
      >
        <Field
          label={t('admin:roles.name')}
          required
          maxLength={200}
          autoFocus
          value={name}
          onChange={(event) => {
            setName(event.target.value);
          }}
        />
      </ConfirmDialog>
    </section>
  );
}

/** One role: name, description and the permission matrix. */
export function RolePage({ id }: { id: string }): React.JSX.Element {
  const role = useQuery(roleQuery(id));
  return (
    <section>
      <Button asChild variant="link" className="mb-2 px-0">
        <Link to="/admin/roles">
          <ArrowLeft aria-hidden="true" />
          {t('admin:roles.back')}
        </Link>
      </Button>
      {role.data ? (
        <RoleForm key={role.data.id} role={role.data} />
      ) : (
        <>
          <FormError error={role.error} />
          {role.isPending ? <p role="status">{t('common:status.loading')}</p> : null}
        </>
      )}
    </section>
  );
}

function RoleForm({ role }: { role: Role }) {
  const session = useSession();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [name, setName] = useState(role.name);
  const [description, setDescription] = useState(role.description ?? '');
  const [granted, setGranted] = useState<ReadonlySet<string>>(() => new Set(role.permissions));
  const [deleteOpen, setDeleteOpen] = useState(false);
  const save = useMutation({
    mutationFn: () =>
      apiSend(
        'PATCH',
        `/api/v1/roles/${role.id}`,
        {
          name,
          description,
          ...(role.isLocked ? {} : { permissions: [...granted] }),
        } satisfies RoleUpdate,
        roleSchema,
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['roles'] });
      void queryClient.invalidateQueries({ queryKey: ['session'] });
    },
  });
  const remove = useMutation({
    mutationFn: () => apiSend('DELETE', `/api/v1/roles/${role.id}`),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['roles'] });
      void navigate({ to: '/admin/roles' });
    },
  });
  const held = new Set(session.permissions);

  return (
    <form
      className="grid gap-6"
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate();
      }}
    >
      <PageHeader
        title={role.name}
        actions={
          role.isSystem ? null : (
            <Button
              type="button"
              variant="destructive"
              onClick={() => {
                remove.reset();
                setDeleteOpen(true);
              }}
            >
              {t('admin:roles.delete')}
            </Button>
          )
        }
      />
      <p className="-mt-4 font-mono text-xs text-muted-foreground">
        {t('admin:roles.key', { key: role.key })}
      </p>
      <FormError error={save.error} />
      <div className="grid max-w-2xl gap-4">
        <Field
          label={t('admin:roles.name')}
          required
          maxLength={200}
          value={name}
          onChange={(event) => {
            setName(event.target.value);
            save.reset();
          }}
        />
        <Field
          label={t('admin:roles.description')}
          maxLength={2000}
          value={description}
          onChange={(event) => {
            setDescription(event.target.value);
            save.reset();
          }}
        />
      </div>
      <p className="text-sm text-muted-foreground">
        {role.isLocked ? t('admin:roles.locked') : t('admin:roles.escalationHint')}
      </p>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {PERMISSION_GROUPS.map(([module, items]) => (
          <fieldset key={module} className="grid content-start gap-2 rounded-md border p-3">
            <legend className="px-1 font-semibold">{t(`admin:permissionModule.${module}`)}</legend>
            {items.map(({ key }) => (
              <CheckboxField
                key={key}
                label={t(`admin:permission.${key}`)}
                hint={<code>{key}</code>}
                disabled={role.isLocked || !held.has(key)}
                checked={granted.has(key)}
                onChange={(event) => {
                  const { checked } = event.target;
                  save.reset();
                  setGranted((current) => {
                    const next = new Set(current);
                    if (checked) next.add(key);
                    else next.delete(key);
                    return next;
                  });
                }}
              />
            ))}
          </fieldset>
        ))}
      </div>
      <div className="flex items-center gap-3">
        <Button type="submit" disabled={save.isPending}>
          {t('common:action.save')}
        </Button>
        <SavedNote show={save.isSuccess} text={t('admin:roles.saved')} />
      </div>
      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title={t('admin:roles.delete')}
        description={t('admin:roles.deleteConfirm', { name: role.name })}
        confirmLabel={t('common:action.delete')}
        destructive
        pending={remove.isPending}
        error={remove.error}
        onConfirm={() => {
          remove.mutate();
        }}
      />
    </form>
  );
}
