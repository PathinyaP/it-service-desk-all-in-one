import type {
  Department,
  DepartmentInput,
  Location,
  LocationInput,
  Team,
  TeamInput,
} from '@itdesk/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import {
  Badge,
  CheckboxField,
  ConfirmDialog,
  DataTable,
  PageHeader,
  SelectField,
  td,
  th,
  UserPicker,
  type PickedUser,
} from '@/components/admin';
import { Field } from '@/components/field';
import { FormError } from '@/components/form-error';
import { Button } from '@/components/ui/button';
import { departmentsQuery, locationsQuery, teamsQuery } from '@/lib/admin';
import { apiSend } from '@/lib/api';
import { t } from '@/lib/i18n';
import { useSession } from '@/lib/session';
import { timeZoneOptions } from '@/lib/setup';

// Admin → Organisation: departments, locations, teams. Lists with a dialog to add or edit a row.

/** Shared state of "edit in a dialog" + "delete with confirmation" for one list. */
export function useCrud<Row extends { id: string }>(resource: string) {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<Row | 'new' | null>(null);
  const [deleting, setDeleting] = useState<Row | null>(null);
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: [resource] });
    void queryClient.invalidateQueries({ queryKey: ['users'] });
  };
  const save = useMutation({
    mutationFn: (body: object) =>
      editing === 'new' || editing === null
        ? apiSend('POST', `/api/v1/${resource}`, body)
        : apiSend('PUT', `/api/v1/${resource}/${editing.id}`, body),
    onSuccess: () => {
      setEditing(null);
      refresh();
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) => apiSend('DELETE', `/api/v1/${resource}/${id}`),
    onSuccess: () => {
      setDeleting(null);
      refresh();
    },
  });
  return {
    editing,
    deleting,
    save,
    remove,
    startNew: () => {
      save.reset();
      setEditing('new');
    },
    startEdit: (row: Row) => {
      save.reset();
      setEditing(row);
    },
    startDelete: (row: Row) => {
      remove.reset();
      setDeleting(row);
    },
    close: () => {
      setEditing(null);
    },
    closeDelete: () => {
      setDeleting(null);
    },
  };
}

export function RowActions({
  name,
  onEdit,
  onDelete,
}: {
  name: string;
  onEdit: () => void;
  onDelete: () => void;
}) {
  return (
    <div className="flex justify-end gap-1">
      <Button
        variant="ghost"
        size="icon"
        aria-label={`${t('common:action.edit')} ${name}`}
        onClick={onEdit}
      >
        <Pencil aria-hidden="true" />
      </Button>
      <Button
        variant="ghost"
        size="icon"
        aria-label={`${t('common:action.delete')} ${name}`}
        onClick={onDelete}
      >
        <Trash2 aria-hidden="true" />
      </Button>
    </div>
  );
}

export function NewButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <Button onClick={onClick}>
      <Plus aria-hidden="true" />
      {label}
    </Button>
  );
}

export function ListState({
  error,
  pending,
  empty,
  emptyText,
  children,
}: {
  error: unknown;
  pending: boolean;
  empty: boolean;
  emptyText: string;
  children: ReactNode;
}) {
  if (error) return <FormError error={error} />;
  if (pending) return <p role="status">{t('common:status.loading')}</p>;
  if (empty) return <p className="text-muted-foreground">{emptyText}</p>;
  return <>{children}</>;
}

// --- departments ---

export function DepartmentsPage(): React.JSX.Element {
  const list = useQuery(departmentsQuery);
  const crud = useCrud<Department>('departments');
  const rows = list.data ?? [];
  const nameOf = new Map(rows.map((d) => [d.id, d.name]));
  return (
    <section>
      <PageHeader
        title={t('admin:departments.title')}
        actions={<NewButton label={t('admin:departments.new')} onClick={crud.startNew} />}
      />
      <ListState
        error={list.error}
        pending={list.isPending}
        empty={rows.length === 0}
        emptyText={t('admin:departments.empty')}
      >
        <DataTable label={t('admin:departments.title')}>
          <thead>
            <tr>
              <th className={th}>{t('admin:departments.name')}</th>
              <th className={th}>{t('admin:departments.code')}</th>
              <th className={th}>{t('admin:departments.costCentre')}</th>
              <th className={th}>{t('admin:departments.parent')}</th>
              <th className={th}>{t('admin:departments.manager')}</th>
              <th className={th}>{t('admin:departments.users')}</th>
              <th className={th} />
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                <td className={`${td} font-medium`}>{row.name}</td>
                <td className={td}>{row.code}</td>
                <td className={td}>{row.costCentreCode}</td>
                <td className={td}>{row.parentId ? nameOf.get(row.parentId) : null}</td>
                <td className={td}>{row.managerName}</td>
                <td className={td}>{row.userCount}</td>
                <td className={td}>
                  <RowActions
                    name={row.name}
                    onEdit={() => {
                      crud.startEdit(row);
                    }}
                    onDelete={() => {
                      crud.startDelete(row);
                    }}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      </ListState>
      {crud.editing ? (
        <DepartmentDialog
          row={crud.editing === 'new' ? null : crud.editing}
          departments={rows}
          pending={crud.save.isPending}
          error={crud.save.error}
          onClose={crud.close}
          onSave={(body) => {
            crud.save.mutate(body);
          }}
        />
      ) : null}
      <ConfirmDialog
        open={crud.deleting !== null}
        onOpenChange={crud.closeDelete}
        title={t('common:action.delete')}
        description={t('admin:departments.deleteConfirm', { name: crud.deleting?.name ?? '' })}
        confirmLabel={t('common:action.delete')}
        destructive
        pending={crud.remove.isPending}
        error={crud.remove.error}
        onConfirm={() => {
          if (crud.deleting) crud.remove.mutate(crud.deleting.id);
        }}
      />
    </section>
  );
}

function DepartmentDialog({
  row,
  departments,
  pending,
  error,
  onClose,
  onSave,
}: {
  row: Department | null;
  departments: readonly Department[];
  pending: boolean;
  error: unknown;
  onClose: () => void;
  onSave: (body: DepartmentInput) => void;
}) {
  const [name, setName] = useState(row?.name ?? '');
  const [code, setCode] = useState(row?.code ?? '');
  const [costCentreCode, setCostCentreCode] = useState(row?.costCentreCode ?? '');
  const [parentId, setParentId] = useState(row?.parentId ?? '');
  const [manager, setManager] = useState<PickedUser | null>(
    row?.managerId && row.managerName ? { id: row.managerId, displayName: row.managerName } : null,
  );
  return (
    <ConfirmDialog
      open
      onOpenChange={onClose}
      title={row ? t('admin:departments.edit') : t('admin:departments.new')}
      confirmLabel={t('common:action.save')}
      pending={pending}
      error={error}
      onConfirm={() => {
        onSave({ name, code, costCentreCode, parentId, managerId: manager?.id ?? '' });
      }}
    >
      <Field
        label={t('admin:departments.name')}
        required
        maxLength={200}
        autoFocus
        value={name}
        onChange={(e) => {
          setName(e.target.value);
        }}
      />
      <Field
        label={t('admin:departments.code')}
        maxLength={50}
        value={code}
        onChange={(e) => {
          setCode(e.target.value);
        }}
      />
      <Field
        label={t('admin:departments.costCentre')}
        maxLength={50}
        value={costCentreCode}
        onChange={(e) => {
          setCostCentreCode(e.target.value);
        }}
      />
      <SelectField
        label={t('admin:departments.parent')}
        value={parentId}
        onChange={(e) => {
          setParentId(e.target.value);
        }}
        options={[
          ['', t('admin:user.none')],
          ...departments.filter((d) => d.id !== row?.id).map((d) => [d.id, d.name] as const),
        ]}
      />
      <UserPicker label={t('admin:departments.manager')} value={manager} onChange={setManager} />
    </ConfirmDialog>
  );
}

// --- locations ---

export function LocationsPage(): React.JSX.Element {
  const list = useQuery(locationsQuery);
  const crud = useCrud<Location>('locations');
  const rows = list.data ?? [];
  return (
    <section>
      <PageHeader
        title={t('admin:locations.title')}
        actions={<NewButton label={t('admin:locations.new')} onClick={crud.startNew} />}
      />
      <ListState
        error={list.error}
        pending={list.isPending}
        empty={rows.length === 0}
        emptyText={t('admin:locations.empty')}
      >
        <DataTable label={t('admin:locations.title')}>
          <thead>
            <tr>
              <th className={th}>{t('admin:locations.name')}</th>
              <th className={th}>{t('admin:locations.code')}</th>
              <th className={th}>{t('admin:locations.timeZone')}</th>
              <th className={th}>{t('admin:locations.address')}</th>
              <th className={th}>{t('admin:locations.users')}</th>
              <th className={th} />
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                <td className={`${td} font-medium`}>{row.name}</td>
                <td className={td}>{row.code}</td>
                <td className={td}>{row.timeZone}</td>
                <td className={`${td} whitespace-pre-line`}>{row.address}</td>
                <td className={td}>{row.userCount}</td>
                <td className={td}>
                  <RowActions
                    name={row.name}
                    onEdit={() => {
                      crud.startEdit(row);
                    }}
                    onDelete={() => {
                      crud.startDelete(row);
                    }}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      </ListState>
      {crud.editing ? (
        <LocationDialog
          row={crud.editing === 'new' ? null : crud.editing}
          pending={crud.save.isPending}
          error={crud.save.error}
          onClose={crud.close}
          onSave={(body) => {
            crud.save.mutate(body);
          }}
        />
      ) : null}
      <ConfirmDialog
        open={crud.deleting !== null}
        onOpenChange={crud.closeDelete}
        title={t('common:action.delete')}
        description={t('admin:locations.deleteConfirm', { name: crud.deleting?.name ?? '' })}
        confirmLabel={t('common:action.delete')}
        destructive
        pending={crud.remove.isPending}
        error={crud.remove.error}
        onConfirm={() => {
          if (crud.deleting) crud.remove.mutate(crud.deleting.id);
        }}
      />
    </section>
  );
}

function LocationDialog({
  row,
  pending,
  error,
  onClose,
  onSave,
}: {
  row: Location | null;
  pending: boolean;
  error: unknown;
  onClose: () => void;
  onSave: (body: LocationInput) => void;
}) {
  const session = useSession();
  const [name, setName] = useState(row?.name ?? '');
  const [code, setCode] = useState(row?.code ?? '');
  const [address, setAddress] = useState(row?.address ?? '');
  const [timeZone, setTimeZone] = useState(row?.timeZone ?? session.user.timeZone);
  return (
    <ConfirmDialog
      open
      onOpenChange={onClose}
      title={row ? t('admin:locations.edit') : t('admin:locations.new')}
      confirmLabel={t('common:action.save')}
      pending={pending}
      error={error}
      onConfirm={() => {
        onSave({ name, code, address, timeZone });
      }}
    >
      <Field
        label={t('admin:locations.name')}
        required
        maxLength={200}
        autoFocus
        value={name}
        onChange={(e) => {
          setName(e.target.value);
        }}
      />
      <Field
        label={t('admin:locations.code')}
        maxLength={50}
        value={code}
        onChange={(e) => {
          setCode(e.target.value);
        }}
      />
      <Field
        label={t('admin:locations.address')}
        maxLength={2000}
        value={address}
        onChange={(e) => {
          setAddress(e.target.value);
        }}
      />
      <SelectField
        label={t('admin:locations.timeZone')}
        value={timeZone}
        onChange={(e) => {
          setTimeZone(e.target.value);
        }}
        options={timeZoneOptions(timeZone).map((z) => [z, z] as const)}
      />
    </ConfirmDialog>
  );
}

// --- teams ---

export function TeamsPage(): React.JSX.Element {
  const list = useQuery(teamsQuery);
  const crud = useCrud<Team>('teams');
  const rows = list.data ?? [];
  return (
    <section>
      <PageHeader
        title={t('admin:teams.title')}
        actions={<NewButton label={t('admin:teams.new')} onClick={crud.startNew} />}
      />
      <ListState
        error={list.error}
        pending={list.isPending}
        empty={rows.length === 0}
        emptyText={t('admin:teams.empty')}
      >
        <DataTable label={t('admin:teams.title')}>
          <thead>
            <tr>
              <th className={th}>{t('admin:teams.name')}</th>
              <th className={th}>{t('admin:teams.email')}</th>
              <th className={th}>{t('admin:teams.leads')}</th>
              <th className={th}>{t('admin:teams.members')}</th>
              <th className={th} />
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                <td className={td}>
                  <Link
                    to="/admin/teams/$teamId"
                    params={{ teamId: row.id }}
                    className="font-medium text-primary underline-offset-4 hover:underline"
                  >
                    {row.name}
                  </Link>
                  {row.isActive ? null : (
                    <span className="ml-2">
                      <Badge>{t('admin:teams.inactive')}</Badge>
                    </span>
                  )}
                </td>
                <td className={td}>{row.email}</td>
                <td className={td}>{row.leads.join(', ')}</td>
                <td className={td}>{row.memberCount}</td>
                <td className={td}>
                  <RowActions
                    name={row.name}
                    onEdit={() => {
                      crud.startEdit(row);
                    }}
                    onDelete={() => {
                      crud.startDelete(row);
                    }}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      </ListState>
      {crud.editing ? (
        <TeamDialog
          row={crud.editing === 'new' ? null : crud.editing}
          pending={crud.save.isPending}
          error={crud.save.error}
          onClose={crud.close}
          onSave={(body) => {
            crud.save.mutate(body);
          }}
        />
      ) : null}
      <ConfirmDialog
        open={crud.deleting !== null}
        onOpenChange={crud.closeDelete}
        title={t('common:action.delete')}
        description={t('admin:teams.deleteConfirm', { name: crud.deleting?.name ?? '' })}
        confirmLabel={t('common:action.delete')}
        destructive
        pending={crud.remove.isPending}
        error={crud.remove.error}
        onConfirm={() => {
          if (crud.deleting) crud.remove.mutate(crud.deleting.id);
        }}
      />
    </section>
  );
}

export function TeamDialog({
  row,
  pending,
  error,
  onClose,
  onSave,
}: {
  row: Pick<Team, 'name' | 'email' | 'description' | 'isActive'> | null;
  pending: boolean;
  error: unknown;
  onClose: () => void;
  onSave: (body: TeamInput) => void;
}) {
  const [name, setName] = useState(row?.name ?? '');
  const [email, setEmail] = useState(row?.email ?? '');
  const [description, setDescription] = useState(row?.description ?? '');
  const [isActive, setIsActive] = useState(row?.isActive ?? true);
  return (
    <ConfirmDialog
      open
      onOpenChange={onClose}
      title={row ? t('admin:teams.edit') : t('admin:teams.new')}
      confirmLabel={t('common:action.save')}
      pending={pending}
      error={error}
      onConfirm={() => {
        onSave({ name, email, description, isActive });
      }}
    >
      <Field
        label={t('admin:teams.name')}
        required
        maxLength={200}
        autoFocus
        value={name}
        onChange={(e) => {
          setName(e.target.value);
        }}
      />
      <Field
        label={t('admin:teams.email')}
        type="email"
        maxLength={320}
        value={email}
        onChange={(e) => {
          setEmail(e.target.value);
        }}
      />
      <Field
        label={t('admin:teams.description')}
        maxLength={2000}
        value={description}
        onChange={(e) => {
          setDescription(e.target.value);
        }}
      />
      <CheckboxField
        label={t('admin:teams.active')}
        checked={isActive}
        onChange={(e) => {
          setIsActive(e.target.checked);
        }}
      />
    </ConfirmDialog>
  );
}
