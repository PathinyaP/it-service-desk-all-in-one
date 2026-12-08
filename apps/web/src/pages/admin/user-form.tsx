import {
  userDetailSchema,
  type Role,
  type UserCreate,
  type UserDetail,
  type UserUpdate,
} from '@itdesk/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { ArrowLeft } from 'lucide-react';
import { useState } from 'react';
import {
  Badge,
  CheckboxField,
  ConfirmDialog,
  formatDateTime,
  PageHeader,
  SavedNote,
  SelectField,
  UserPicker,
  type PickedUser,
} from '@/components/admin';
import { Field } from '@/components/field';
import { FormError } from '@/components/form-error';
import { Button } from '@/components/ui/button';
import { departmentsQuery, locationsQuery, rolesQuery, userQuery } from '@/lib/admin';
import { apiSend } from '@/lib/api';
import { t } from '@/lib/i18n';
import { languagesQuery } from '@/lib/languages';
import { useSession } from '@/lib/session';
import { timeZoneOptions } from '@/lib/setup';
import { PasswordIssueList } from '@/pages/auth/password';

interface FormState {
  email: string;
  displayName: string;
  firstName: string;
  lastName: string;
  jobTitle: string;
  phone: string;
  employeeId: string;
  departmentId: string;
  locationId: string;
  manager: PickedUser | null;
  isVip: boolean;
  accessUntil: string;
  locale: string;
  timeZone: string;
  roleIds: string[];
  password: string;
}

function initialState(user: UserDetail | undefined, locale: string, timeZone: string): FormState {
  return {
    email: user?.email ?? '',
    displayName: user?.displayName ?? '',
    firstName: user?.firstName ?? '',
    lastName: user?.lastName ?? '',
    jobTitle: user?.jobTitle ?? '',
    phone: user?.phone ?? '',
    employeeId: user?.employeeId ?? '',
    departmentId: user?.departmentId ?? '',
    locationId: user?.locationId ?? '',
    manager:
      user?.managerId && user.managerName
        ? { id: user.managerId, displayName: user.managerName }
        : null,
    isVip: user?.isVip ?? false,
    accessUntil: user?.accessUntil ?? '',
    locale: user?.locale ?? locale,
    timeZone: user?.timeZone ?? timeZone,
    roleIds: user?.roleIds ?? [],
    password: '',
  };
}

/** A role can be given or taken away only by someone holding all of its permissions. */
export function canGrantRole(role: Role, permissions: readonly string[]): boolean {
  return role.permissions.every((p) => permissions.includes(p));
}

export function NewUserPage(): React.JSX.Element {
  const session = useSession();
  return (
    <section>
      <BackLink />
      <PageHeader title={t('admin:user.newTitle')} />
      <UserForm
        user={undefined}
        defaults={{ locale: session.user.locale, timeZone: session.user.timeZone }}
      />
    </section>
  );
}

export function EditUserPage({ id }: { id: string }): React.JSX.Element {
  const session = useSession();
  const user = useQuery(userQuery(id));
  return (
    <section>
      <BackLink />
      {user.data ? (
        <>
          <PageHeader title={user.data.displayName} />
          <div className="grid gap-6 lg:grid-cols-[1fr_18rem]">
            <UserForm
              key={user.data.id}
              user={user.data}
              defaults={{ locale: session.user.locale, timeZone: session.user.timeZone }}
            />
            <UserSidePanel user={user.data} />
          </div>
        </>
      ) : (
        <>
          <FormError error={user.error} />
          {user.isPending ? <p role="status">{t('common:status.loading')}</p> : null}
        </>
      )}
    </section>
  );
}

function BackLink() {
  return (
    <Button asChild variant="link" className="mb-2 px-0">
      <Link to="/admin/users">
        <ArrowLeft aria-hidden="true" />
        {t('admin:user.back')}
      </Link>
    </Button>
  );
}

function UserForm({
  user,
  defaults,
}: {
  user: UserDetail | undefined;
  defaults: { locale: string; timeZone: string };
}) {
  const session = useSession();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [form, setForm] = useState(() => initialState(user, defaults.locale, defaults.timeZone));
  const departments = useQuery(departmentsQuery).data ?? [];
  const locations = useQuery(locationsQuery).data ?? [];
  const roles = useQuery(rolesQuery).data ?? [];
  const languages = useQuery(languagesQuery).data?.languages ?? [];

  const save = useMutation({
    mutationFn: () => {
      const body = {
        email: form.email,
        displayName: form.displayName,
        firstName: form.firstName,
        lastName: form.lastName,
        jobTitle: form.jobTitle,
        phone: form.phone,
        employeeId: form.employeeId,
        departmentId: form.departmentId,
        locationId: form.locationId,
        managerId: form.manager?.id ?? '',
        isVip: form.isVip,
        accessUntil: form.accessUntil,
        locale: form.locale,
        timeZone: form.timeZone,
        roleIds: form.roleIds,
      };
      return user
        ? apiSend('PATCH', `/api/v1/users/${user.id}`, body satisfies UserUpdate, userDetailSchema)
        : apiSend(
            'POST',
            '/api/v1/users',
            { ...body, ...(form.password ? { password: form.password } : {}) } satisfies UserCreate,
            userDetailSchema,
          );
    },
    onSuccess: (saved) => {
      void queryClient.invalidateQueries({ queryKey: ['users'] });
      if (!user) void navigate({ to: '/admin/users/$userId', params: { userId: saved.id } });
    },
  });

  const text =
    (key: keyof FormState) => (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
      setForm((current) => ({ ...current, [key]: event.target.value }));
      save.reset();
    };

  return (
    <form
      className="grid gap-6"
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate();
      }}
    >
      <FormError error={save.error} />
      <PasswordIssueList error={save.error} />
      <fieldset className="grid gap-4 sm:grid-cols-2">
        <legend className="mb-2 font-semibold">{t('admin:user.section.identity')}</legend>
        <Field
          label={t('admin:user.email')}
          type="email"
          required
          value={form.email}
          onChange={text('email')}
        />
        <Field
          label={t('admin:user.displayName')}
          required
          maxLength={200}
          value={form.displayName}
          onChange={text('displayName')}
        />
        <Field
          label={t('admin:user.firstName')}
          maxLength={100}
          value={form.firstName}
          onChange={text('firstName')}
        />
        <Field
          label={t('admin:user.lastName')}
          maxLength={100}
          value={form.lastName}
          onChange={text('lastName')}
        />
        <Field
          label={t('admin:user.jobTitle')}
          maxLength={200}
          value={form.jobTitle}
          onChange={text('jobTitle')}
        />
        <Field
          label={t('admin:user.phone')}
          type="tel"
          maxLength={50}
          value={form.phone}
          onChange={text('phone')}
        />
        <Field
          label={t('admin:user.employeeId')}
          maxLength={100}
          value={form.employeeId}
          onChange={text('employeeId')}
        />
        <Field
          label={t('admin:user.accessUntil')}
          hint={t('admin:user.accessUntilHint')}
          type="date"
          value={form.accessUntil}
          onChange={text('accessUntil')}
        />
        <CheckboxField
          className="self-end pb-2"
          label={t('admin:user.vip')}
          checked={form.isVip}
          onChange={(event) => {
            setForm((current) => ({ ...current, isVip: event.target.checked }));
          }}
        />
      </fieldset>

      <fieldset className="grid gap-4 sm:grid-cols-2">
        <legend className="mb-2 font-semibold">{t('admin:user.section.organisation')}</legend>
        <SelectField
          label={t('admin:user.department')}
          value={form.departmentId}
          onChange={text('departmentId')}
          options={[['', t('admin:user.none')], ...departments.map((d) => [d.id, d.name] as const)]}
        />
        <SelectField
          label={t('admin:user.location')}
          value={form.locationId}
          onChange={text('locationId')}
          options={[['', t('admin:user.none')], ...locations.map((l) => [l.id, l.name] as const)]}
        />
        <UserPicker
          label={t('admin:user.manager')}
          hint={t('admin:user.managerHint')}
          value={form.manager}
          excludeIds={user ? [user.id] : []}
          onChange={(manager) => {
            setForm((current) => ({ ...current, manager }));
          }}
        />
      </fieldset>

      <fieldset className="grid gap-4 sm:grid-cols-2">
        <legend className="mb-2 font-semibold">{t('admin:user.section.preferences')}</legend>
        <SelectField
          label={t('admin:user.language')}
          value={form.locale}
          onChange={text('locale')}
          options={languages.map((l) => [l.code, l.nativeName] as const)}
        />
        <SelectField
          label={t('admin:user.timeZone')}
          value={form.timeZone}
          onChange={text('timeZone')}
          options={timeZoneOptions(form.timeZone).map((z) => [z, z] as const)}
        />
      </fieldset>

      <fieldset className="grid gap-2">
        <legend className="mb-1 font-semibold">{t('admin:user.section.roles')}</legend>
        <p className="text-sm text-muted-foreground">{t('admin:user.rolesHint')}</p>
        <div className="grid gap-2 sm:grid-cols-2">
          {roles.map((role) => (
            <CheckboxField
              key={role.id}
              label={role.name}
              hint={role.description ?? undefined}
              disabled={!canGrantRole(role, session.permissions)}
              checked={form.roleIds.includes(role.id)}
              onChange={(event) => {
                const { checked } = event.target;
                setForm((current) => ({
                  ...current,
                  roleIds: checked
                    ? [...current.roleIds, role.id]
                    : current.roleIds.filter((r) => r !== role.id),
                }));
              }}
            />
          ))}
        </div>
      </fieldset>

      {user ? null : (
        <fieldset className="grid gap-4 sm:grid-cols-2">
          <legend className="mb-2 font-semibold">{t('admin:user.section.access')}</legend>
          <Field
            label={t('admin:user.password')}
            hint={t('admin:user.passwordHint')}
            type="password"
            autoComplete="new-password"
            value={form.password}
            onChange={text('password')}
          />
        </fieldset>
      )}

      <div className="flex items-center gap-3">
        <Button type="submit" disabled={save.isPending}>
          {user ? t('common:action.save') : t('common:action.create')}
        </Button>
        <SavedNote show={save.isSuccess && Boolean(user)} text={t('admin:user.saved')} />
      </div>
    </form>
  );
}

function UserSidePanel({ user }: { user: UserDetail }) {
  const session = useSession();
  const queryClient = useQueryClient();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [password, setPassword] = useState('');
  const done = () => {
    void queryClient.invalidateQueries({ queryKey: ['users'] });
  };
  const toggle = useMutation({
    mutationFn: () =>
      apiSend(
        'POST',
        `/api/v1/users/${user.id}/${user.isActive ? 'deactivate' : 'activate'}`,
        {},
        userDetailSchema,
      ),
    onSuccess: () => {
      setConfirmOpen(false);
      done();
    },
  });
  const unlock = useMutation({
    mutationFn: () => apiSend('POST', `/api/v1/users/${user.id}/unlock`, {}, userDetailSchema),
    onSuccess: done,
  });
  const setPw = useMutation({
    mutationFn: () => apiSend('POST', `/api/v1/users/${user.id}/password`, { password }),
    onSuccess: () => {
      setPasswordOpen(false);
      setPassword('');
      done();
    },
  });
  const locked = user.lockedUntil !== null && new Date(user.lockedUntil) > new Date();
  const zone = session.user.timeZone;

  return (
    <aside className="grid content-start gap-4 rounded-md border p-4 text-sm">
      <div className="flex flex-wrap gap-1">
        {user.isActive ? (
          <Badge tone="good">{t('admin:users.status.active')}</Badge>
        ) : (
          <Badge>{t('admin:users.status.inactive')}</Badge>
        )}
        {locked ? <Badge tone="bad">{t('admin:users.status.locked')}</Badge> : null}
      </div>
      <ul className="grid gap-1 text-muted-foreground">
        <li>{t('admin:user.info.lastLogin', { when: formatDateTime(user.lastLoginAt, zone) })}</li>
        <li>{t('admin:user.info.created', { when: formatDateTime(user.createdAt, zone) })}</li>
        <li>{user.mfaEnrolled ? t('admin:user.info.mfaOn') : t('admin:user.info.mfaOff')}</li>
        {user.hasPassword ? null : <li>{t('admin:user.info.noPassword')}</li>}
        {locked ? (
          <li>
            {t('admin:user.info.lockedUntil', { when: formatDateTime(user.lockedUntil, zone) })}
          </li>
        ) : null}
      </ul>
      <div>
        <h2 className="mb-1 font-semibold">{t('admin:user.section.teams')}</h2>
        {user.teams.length === 0 ? (
          <p className="text-muted-foreground">{t('admin:user.noTeams')}</p>
        ) : (
          <ul className="grid gap-1">
            {user.teams.map((team) => (
              <li key={team.id}>
                <Link
                  to="/admin/teams/$teamId"
                  params={{ teamId: team.id }}
                  className="text-primary underline-offset-4 hover:underline"
                >
                  {team.name}
                </Link>
                {team.isLead ? (
                  <span className="ml-1 text-muted-foreground">({t('admin:user.lead')})</span>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </div>
      <FormError error={unlock.error ?? (confirmOpen ? null : toggle.error)} />
      <div className="grid gap-2">
        <Button
          variant="outline"
          onClick={() => {
            setPw.reset();
            setPasswordOpen(true);
          }}
        >
          {t('admin:user.action.setPassword')}
        </Button>
        {locked ? (
          <Button
            variant="outline"
            disabled={unlock.isPending}
            onClick={() => {
              unlock.mutate();
            }}
          >
            {t('admin:user.action.unlock')}
          </Button>
        ) : null}
        {user.isActive ? (
          <Button
            variant="destructive"
            disabled={user.id === session.user.id}
            onClick={() => {
              toggle.reset();
              setConfirmOpen(true);
            }}
          >
            {t('admin:user.action.deactivate')}
          </Button>
        ) : (
          <Button
            variant="outline"
            disabled={toggle.isPending}
            onClick={() => {
              toggle.mutate();
            }}
          >
            {t('admin:user.action.activate')}
          </Button>
        )}
      </div>
      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={t('admin:user.action.deactivate')}
        description={t('admin:user.deactivateConfirm', { name: user.displayName })}
        confirmLabel={t('admin:user.action.deactivate')}
        destructive
        pending={toggle.isPending}
        error={toggle.error}
        onConfirm={() => {
          toggle.mutate();
        }}
      />
      <ConfirmDialog
        open={passwordOpen}
        onOpenChange={setPasswordOpen}
        title={t('admin:user.setPasswordTitle', { name: user.displayName })}
        description={t('admin:user.setPasswordHint')}
        confirmLabel={t('admin:user.action.setPassword')}
        pending={setPw.isPending}
        error={setPw.error}
        onConfirm={() => {
          setPw.mutate();
        }}
      >
        <PasswordIssueList error={setPw.error} />
        <Field
          label={t('common:auth.password')}
          hint={t('common:auth.passwordRules.hint')}
          type="password"
          autoComplete="new-password"
          required
          value={password}
          onChange={(event) => {
            setPassword(event.target.value);
          }}
        />
      </ConfirmDialog>
    </aside>
  );
}
