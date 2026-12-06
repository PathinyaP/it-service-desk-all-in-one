import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Plus, Upload } from 'lucide-react';
import { useState } from 'react';
import {
  Badge,
  DataTable,
  formatDateTime,
  PageHeader,
  SelectField,
  td,
  th,
} from '@/components/admin';
import { Field } from '@/components/field';
import { FormError } from '@/components/form-error';
import { Button } from '@/components/ui/button';
import { departmentsQuery, pageCount, rolesQuery, usersQuery } from '@/lib/admin';
import { t } from '@/lib/i18n';
import { useSession } from '@/lib/session';

const PAGE_SIZE = 25;

/** Admin → People → Users: search, filter, page through users. */
export function UsersPage(): React.JSX.Element {
  const session = useSession();
  const [search, setSearch] = useState('');
  const [active, setActive] = useState<'' | 'true' | 'false'>('true');
  const [departmentId, setDepartmentId] = useState('');
  const [roleId, setRoleId] = useState('');
  const [page, setPage] = useState(1);
  const departments = useQuery(departmentsQuery).data ?? [];
  const roles = useQuery(rolesQuery).data ?? [];
  const users = useQuery(
    usersQuery({
      search: search.trim() || undefined,
      active: active || undefined,
      departmentId: departmentId || undefined,
      roleId: roleId || undefined,
      page,
      pageSize: PAGE_SIZE,
    }),
  );
  const roleName = new Map(roles.map((r) => [r.key, r.name]));
  const pages = pageCount(users.data?.total ?? 0, PAGE_SIZE);
  const reset =
    <T,>(set: (value: T) => void) =>
    (value: T) => {
      set(value);
      setPage(1);
    };

  return (
    <section>
      <PageHeader
        title={t('admin:users.title')}
        actions={
          <>
            <Button asChild variant="outline">
              <Link to="/admin/users/import">
                <Upload aria-hidden="true" />
                {t('admin:users.import')}
              </Link>
            </Button>
            <Button asChild>
              <Link to="/admin/users/new">
                <Plus aria-hidden="true" />
                {t('admin:users.new')}
              </Link>
            </Button>
          </>
        }
      />
      <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field
          label={t('common:action.search')}
          type="search"
          placeholder={t('admin:users.search')}
          value={search}
          onChange={(event) => {
            reset(setSearch)(event.target.value);
          }}
        />
        <SelectField
          label={t('admin:users.filter.status')}
          value={active}
          onChange={(event) => {
            reset(setActive)(event.target.value as '' | 'true' | 'false');
          }}
          options={[
            ['true', t('admin:users.filter.active')],
            ['false', t('admin:users.filter.inactive')],
            ['', t('admin:users.filter.all')],
          ]}
        />
        <SelectField
          label={t('admin:users.filter.department')}
          value={departmentId}
          onChange={(event) => {
            reset(setDepartmentId)(event.target.value);
          }}
          options={[
            ['', t('admin:users.filter.any')],
            ...departments.map((d) => [d.id, d.name] as const),
          ]}
        />
        <SelectField
          label={t('admin:users.filter.role')}
          value={roleId}
          onChange={(event) => {
            reset(setRoleId)(event.target.value);
          }}
          options={[
            ['', t('admin:users.filter.any')],
            ...roles.map((r) => [r.id, r.name] as const),
          ]}
        />
      </div>
      <FormError error={users.error} />
      {users.data ? (
        <>
          <DataTable label={t('admin:users.title')}>
            <thead>
              <tr>
                <th className={th}>{t('admin:users.column.name')}</th>
                <th className={th}>{t('admin:users.column.email')}</th>
                <th className={th}>{t('admin:users.column.department')}</th>
                <th className={th}>{t('admin:users.column.roles')}</th>
                <th className={th}>{t('admin:users.column.status')}</th>
                <th className={th}>{t('admin:users.column.lastLogin')}</th>
              </tr>
            </thead>
            <tbody>
              {users.data.items.length === 0 ? (
                <tr>
                  <td className={td} colSpan={6}>
                    {t('admin:users.empty')}
                  </td>
                </tr>
              ) : (
                users.data.items.map((user) => (
                  <tr key={user.id} className="hover:bg-muted/40">
                    <td className={td}>
                      <Link
                        to="/admin/users/$userId"
                        params={{ userId: user.id }}
                        className="font-medium text-primary underline-offset-4 hover:underline"
                      >
                        {user.displayName}
                      </Link>
                      {user.jobTitle ? (
                        <div className="text-xs text-muted-foreground">{user.jobTitle}</div>
                      ) : null}
                    </td>
                    <td className={td}>{user.email}</td>
                    <td className={td}>{user.departmentName}</td>
                    <td className={td}>
                      {user.roleKeys.map((key) => roleName.get(key) ?? key).join(', ')}
                    </td>
                    <td className={td}>
                      <div className="flex flex-wrap gap-1">
                        {user.isActive ? (
                          <Badge tone="good">{t('admin:users.status.active')}</Badge>
                        ) : (
                          <Badge>{t('admin:users.status.inactive')}</Badge>
                        )}
                        {user.lockedUntil && new Date(user.lockedUntil) > new Date() ? (
                          <Badge tone="bad">{t('admin:users.status.locked')}</Badge>
                        ) : null}
                        {user.isVip ? (
                          <Badge tone="warn">{t('admin:users.status.vip')}</Badge>
                        ) : null}
                      </div>
                    </td>
                    <td className={td}>
                      {formatDateTime(user.lastLoginAt, session.user.timeZone)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </DataTable>
          <nav
            className="mt-3 flex items-center justify-between gap-2 text-sm"
            aria-label={t('admin:users.title')}
          >
            <span className="text-muted-foreground">
              {t('admin:users.total', { count: users.data.total })}
            </span>
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={page <= 1}
                onClick={() => {
                  setPage((p) => p - 1);
                }}
              >
                {t('admin:users.previous')}
              </Button>
              <span>{t('admin:users.page', { page, pages })}</span>
              <Button
                variant="outline"
                size="sm"
                disabled={page >= pages}
                onClick={() => {
                  setPage((p) => p + 1);
                }}
              >
                {t('admin:users.next')}
              </Button>
            </div>
          </nav>
        </>
      ) : users.isPending ? (
        <p role="status">{t('common:status.loading')}</p>
      ) : null}
    </section>
  );
}
