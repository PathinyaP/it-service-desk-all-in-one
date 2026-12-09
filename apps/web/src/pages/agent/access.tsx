import type {
  AccessFindingKind,
  AccessImportColumn,
  AccessImportIssue,
  AccessImportResult,
  SYSTEM_ACCOUNT_STATUS,
  SYSTEM_ACCOUNT_TYPES,
  SYSTEM_AUTHENTICATION,
  SYSTEM_CATEGORIES,
  SYSTEM_CRITICALITY,
  SYSTEM_HOSTING,
  SYSTEM_STATUS,
} from '@itdesk/shared';
import {
  ACCESS_IMPORT_COLUMNS,
  ACCESS_IMPORT_MAX_CHARS,
  SYSTEM_ROLE_RISK,
  type AccessGrant,
  type SystemAccountDetail,
  type SystemAccountInput,
  type SystemDetail,
  type SystemInput,
  type SystemRole,
  type SystemRoleInput,
} from '@itdesk/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { Upload } from 'lucide-react';
import { useId, useState } from 'react';
import {
  Badge,
  CheckboxField,
  ConfirmDialog,
  DataTable,
  PageHeader,
  SavedNote,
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
import { Label } from '@/components/ui/label';
import {
  accountInputOf,
  accountQuery,
  accountsQuery,
  deleteAccount,
  deleteRole,
  deleteSystem,
  grantAccess,
  historySubject,
  importAccess,
  revokeAccess,
  saveAccount,
  saveRole,
  saveSystem,
  systemInputOf,
  systemQuery,
  systemsQuery,
  ticketIdByNumber,
} from '@/lib/access';
import { teamsQuery } from '@/lib/admin';
import { ApiError } from '@/lib/api';
import { t } from '@/lib/i18n';
import { useSession } from '@/lib/session';
import { ListState, NewButton, RowActions } from '@/pages/admin/org';

// Agent → Systems (docs/11-it-audit.md): system register with roles, accounts and their access
// grants; every change shows in the system history (audit log).

// Keys written out in full so `pnpm i18n:check` sees them.
const CATEGORY: Record<(typeof SYSTEM_CATEGORIES)[number], () => string> = {
  ERP: () => t('common:access.category.ERP'),
  EMAIL: () => t('common:access.category.EMAIL'),
  FILE_SHARE: () => t('common:access.category.FILE_SHARE'),
  VPN: () => t('common:access.category.VPN'),
  SAAS: () => t('common:access.category.SAAS'),
  NETWORK_DEVICE: () => t('common:access.category.NETWORK_DEVICE'),
  DATABASE: () => t('common:access.category.DATABASE'),
  IN_HOUSE: () => t('common:access.category.IN_HOUSE'),
  OTHER: () => t('common:access.category.OTHER'),
};
const LEVEL: Record<(typeof SYSTEM_CRITICALITY)[number], () => string> = {
  LOW: () => t('common:access.level.LOW'),
  MEDIUM: () => t('common:access.level.MEDIUM'),
  HIGH: () => t('common:access.level.HIGH'),
};
const SYSTEM_STATUS_LABEL: Record<(typeof SYSTEM_STATUS)[number], () => string> = {
  ACTIVE: () => t('common:access.systemStatus.ACTIVE'),
  RETIRED: () => t('common:access.systemStatus.RETIRED'),
};
const HOSTING: Record<(typeof SYSTEM_HOSTING)[number], () => string> = {
  ON_PREM: () => t('common:access.hosting.ON_PREM'),
  SAAS: () => t('common:access.hosting.SAAS'),
  CLOUD: () => t('common:access.hosting.CLOUD'),
};
const AUTH: Record<(typeof SYSTEM_AUTHENTICATION)[number], () => string> = {
  LOCAL: () => t('common:access.auth.LOCAL'),
  AD: () => t('common:access.auth.AD'),
  ENTRA_SSO: () => t('common:access.auth.ENTRA_SSO'),
  OTHER: () => t('common:access.auth.OTHER'),
};
const ACCOUNT_TYPE: Record<(typeof SYSTEM_ACCOUNT_TYPES)[number], () => string> = {
  PERSONAL: () => t('common:access.accountType.PERSONAL'),
  SHARED: () => t('common:access.accountType.SHARED'),
  SERVICE: () => t('common:access.accountType.SERVICE'),
  VENDOR: () => t('common:access.accountType.VENDOR'),
  TEST: () => t('common:access.accountType.TEST'),
};
const ACCOUNT_STATUS: Record<(typeof SYSTEM_ACCOUNT_STATUS)[number], () => string> = {
  ACTIVE: () => t('common:access.accountStatus.ACTIVE'),
  DISABLED: () => t('common:access.accountStatus.DISABLED'),
  REMOVED: () => t('common:access.accountStatus.REMOVED'),
};
const ACTION: Record<string, () => string> = {
  'access.system.created': () => t('common:access.history.systemCreated'),
  'access.system.updated': () => t('common:access.history.systemUpdated'),
  'access.system.deleted': () => t('common:access.history.systemDeleted'),
  'access.role.created': () => t('common:access.history.roleCreated'),
  'access.role.updated': () => t('common:access.history.roleUpdated'),
  'access.role.deleted': () => t('common:access.history.roleDeleted'),
  'access.account.created': () => t('common:access.history.accountCreated'),
  'access.account.updated': () => t('common:access.history.accountUpdated'),
  'access.account.deleted': () => t('common:access.history.accountDeleted'),
  'access.grant.created': () => t('common:access.history.grantCreated'),
  'access.grant.revoked': () => t('common:access.history.grantRevoked'),
  'access.import': () => t('common:access.history.imported'),
};

const options = <K extends string>(labels: Record<K, () => string>) =>
  (Object.keys(labels) as K[]).map((k) => [k, labels[k]()] as const);
const levelTone = (level: string) => (level === 'HIGH' ? 'warn' : 'neutral');

function useCan(permission: string): boolean {
  return useSession().permissions.includes(permission);
}

// --- systems list ---

export function SystemsPage(): React.JSX.Element {
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [status, setStatus] = useState('');
  const navigate = useNavigate();
  const canWrite = useCan('audit.system.write');
  const list = useQuery(
    systemsQuery({
      search: search.trim() || undefined,
      category: (category || undefined) as SystemInput['category'] | undefined,
      status: (status || undefined) as SystemInput['status'],
    }),
  );
  return (
    <section className="p-4">
      <PageHeader
        title={t('common:access.title')}
        actions={
          canWrite && (
            <NewButton
              label={t('common:access.newSystem')}
              onClick={() => {
                void navigate({ to: '/agent/systems/$systemId', params: { systemId: 'new' } });
              }}
            />
          )
        }
      />
      <div className="mb-4 grid max-w-3xl items-end gap-3 sm:grid-cols-3">
        <Field
          label={t('common:access.search')}
          type="search"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
          }}
        />
        <SelectField
          label={t('common:access.field.category')}
          value={category}
          options={[['', t('common:access.any')], ...options(CATEGORY)]}
          onChange={(e) => {
            setCategory(e.target.value);
          }}
        />
        <SelectField
          label={t('common:access.field.status')}
          value={status}
          options={[['', t('common:access.any')], ...options(SYSTEM_STATUS_LABEL)]}
          onChange={(e) => {
            setStatus(e.target.value);
          }}
        />
      </div>
      <ListState
        error={list.error}
        pending={list.isPending}
        empty={(list.data?.length ?? 0) === 0}
        emptyText={t('common:access.none')}
      >
        <DataTable label={t('common:access.title')}>
          <thead>
            <tr>
              <th className={th}>{t('common:access.field.code')}</th>
              <th className={th}>{t('common:access.field.name')}</th>
              <th className={th}>{t('common:access.field.category')}</th>
              <th className={th}>{t('common:access.field.criticality')}</th>
              <th className={th}>{t('common:access.field.businessOwner')}</th>
              <th className={th}>{t('common:access.roles')}</th>
              <th className={th}>{t('common:access.accounts')}</th>
            </tr>
          </thead>
          <tbody>
            {(list.data ?? []).map((row) => (
              <tr key={row.id}>
                <td className={`${td} font-mono text-xs`}>{row.code}</td>
                <td className={td}>
                  <Link
                    to="/agent/systems/$systemId"
                    params={{ systemId: row.id }}
                    className="font-medium hover:underline"
                  >
                    {row.name}
                  </Link>
                  {row.status === 'RETIRED' && (
                    <Badge tone="neutral">{SYSTEM_STATUS_LABEL.RETIRED()}</Badge>
                  )}
                </td>
                <td className={td}>{CATEGORY[row.category]()}</td>
                <td className={td}>
                  <Badge tone={levelTone(row.criticality)}>{LEVEL[row.criticality]()}</Badge>
                </td>
                <td className={td}>{row.businessOwner?.displayName ?? ''}</td>
                <td className={td}>{row.roleCount}</td>
                <td className={td}>{row.accountCount}</td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      </ListState>
    </section>
  );
}

// --- one system ---

/** `id` is `new` for a new system. */
export function SystemPage({ id }: { id: string }): React.JSX.Element {
  const system = useQuery({ ...systemQuery(id), enabled: id !== 'new' });
  if (id === 'new') return <SystemForm system={null} />;
  if (!system.data) return <FormError error={system.error} />;
  return (
    <section className="grid max-w-5xl gap-6 p-4">
      <SystemForm key={system.data.updatedAt} system={system.data} />
      <RolesSection system={system.data} />
      <AccountsSection system={system.data} />
      <HistorySection system={system.data} />
    </section>
  );
}

const EMPTY_SYSTEM: SystemInput = { name: '', code: '', category: 'SAAS' };

function SystemForm({ system }: { system: SystemDetail | null }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const canWrite = useCan('audit.system.write');
  const teams = useQuery(teamsQuery);
  const [form, setForm] = useState<SystemInput>(system ? systemInputOf(system) : EMPTY_SYSTEM);
  const [owner, setOwner] = useState<PickedUser | null>(system?.businessOwner ?? null);
  const [saved, setSaved] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const set = (patch: Partial<SystemInput>) => {
    setSaved(false);
    setForm((f) => ({ ...f, ...patch }));
  };
  const save = useMutation({
    mutationFn: () =>
      saveSystem(system?.id ?? null, { ...form, businessOwnerId: owner?.id ?? null }),
    onSuccess: (savedId) => {
      void queryClient.invalidateQueries({ queryKey: ['systems'] });
      setSaved(true);
      if (!system) void navigate({ to: '/agent/systems/$systemId', params: { systemId: savedId } });
    },
  });
  const remove = useMutation({
    mutationFn: () => deleteSystem(system?.id ?? ''),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['systems'] });
      void navigate({ to: '/agent/systems' });
    },
  });
  return (
    <div className={system ? 'grid gap-4' : 'grid max-w-5xl gap-4 p-4'}>
      <Link to="/agent/systems" className="text-sm text-muted-foreground hover:underline">
        {t('common:access.back')}
      </Link>
      <PageHeader
        title={system ? `${system.code} · ${system.name}` : t('common:access.newSystem')}
        actions={
          system && canWrite ? (
            <Button
              variant="outline"
              onClick={() => {
                setDeleting(true);
              }}
            >
              {t('common:action.delete')}
            </Button>
          ) : null
        }
      />
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          save.mutate();
        }}
      >
        <fieldset disabled={!canWrite} className="grid gap-4 sm:grid-cols-2">
          <Field
            label={t('common:access.field.name')}
            required
            maxLength={200}
            value={form.name}
            onChange={(e) => {
              set({ name: e.target.value });
            }}
          />
          <Field
            label={t('common:access.field.code')}
            hint={t('common:access.codeHint')}
            required
            maxLength={50}
            pattern="[A-Za-z0-9][A-Za-z0-9_.\-]*"
            value={form.code}
            onChange={(e) => {
              set({ code: e.target.value });
            }}
          />
          <SelectField
            label={t('common:access.field.category')}
            value={form.category}
            options={options(CATEGORY)}
            onChange={(e) => {
              set({ category: e.target.value as SystemInput['category'] });
            }}
          />
          <SelectField
            label={t('common:access.field.criticality')}
            value={form.criticality ?? 'MEDIUM'}
            options={options(LEVEL)}
            onChange={(e) => {
              set({ criticality: e.target.value as SystemInput['criticality'] });
            }}
          />
          <UserPicker
            label={t('common:access.field.businessOwner')}
            value={owner}
            onChange={(picked) => {
              setSaved(false);
              setOwner(picked);
            }}
          />
          <SelectField
            label={t('common:access.field.technicalTeam')}
            value={form.technicalTeamId ?? ''}
            options={[
              ['', t('common:access.none_')],
              ...(teams.data ?? []).map((team) => [team.id, team.name] as const),
            ]}
            onChange={(e) => {
              set({ technicalTeamId: e.target.value });
            }}
          />
          <SelectField
            label={t('common:access.field.hosting')}
            value={form.hosting ?? ''}
            options={[['', t('common:access.none_')], ...options(HOSTING)]}
            onChange={(e) => {
              set({ hosting: e.target.value as SystemInput['hosting'] });
            }}
          />
          <SelectField
            label={t('common:access.field.authentication')}
            value={form.authentication ?? ''}
            options={[['', t('common:access.none_')], ...options(AUTH)]}
            onChange={(e) => {
              set({ authentication: e.target.value as SystemInput['authentication'] });
            }}
          />
          <Field
            label={t('common:access.field.dataClassification')}
            maxLength={100}
            value={form.dataClassification ?? ''}
            onChange={(e) => {
              set({ dataClassification: e.target.value });
            }}
          />
          <SelectField
            label={t('common:access.field.status')}
            value={form.status ?? 'ACTIVE'}
            options={options(SYSTEM_STATUS_LABEL)}
            onChange={(e) => {
              set({ status: e.target.value as SystemInput['status'] });
            }}
          />
          <Field
            label={t('common:access.field.reviewFrequencyMonths')}
            type="number"
            min={1}
            max={60}
            required
            value={String(form.reviewFrequencyMonths ?? 12)}
            onChange={(e) => {
              set({ reviewFrequencyMonths: Number(e.target.value) });
            }}
          />
          <Field
            label={t('common:access.field.privilegedReviewFrequencyMonths')}
            type="number"
            min={1}
            max={60}
            required
            value={String(form.privilegedReviewFrequencyMonths ?? 6)}
            onChange={(e) => {
              set({ privilegedReviewFrequencyMonths: Number(e.target.value) });
            }}
          />
          <TextArea
            label={t('common:access.field.notes')}
            value={form.notes ?? ''}
            onChange={(notes) => {
              set({ notes });
            }}
          />
        </fieldset>
        <FormError error={save.error} />
        <SavedNote show={saved && !save.isPending} text={t('common:access.saved')} />
        {canWrite && (
          <div>
            <Button type="submit" disabled={save.isPending}>
              {t('common:action.save')}
            </Button>
          </div>
        )}
      </form>
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title={t('common:access.deleteSystemTitle')}
        description={t('common:access.deleteSystemText')}
        confirmLabel={t('common:action.delete')}
        destructive
        pending={remove.isPending}
        error={remove.error}
        onConfirm={() => {
          remove.mutate();
        }}
      />
    </div>
  );
}

function TextArea({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const id = useId();
  return (
    <div className="grid gap-2 sm:col-span-2">
      <Label htmlFor={id}>{label}</Label>
      <textarea
        id={id}
        className="min-h-20 rounded-md border bg-transparent px-3 py-2 text-sm"
        maxLength={10_000}
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
        }}
      />
    </div>
  );
}

// --- roles ---

function RolesSection({ system }: { system: SystemDetail }) {
  const queryClient = useQueryClient();
  const canWrite = useCan('audit.system.write');
  const [editing, setEditing] = useState<SystemRole | 'new' | null>(null);
  const remove = useMutation({
    mutationFn: (id: string) => deleteRole(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['systems'] });
    },
  });
  return (
    <div className="grid gap-2">
      <PageHeader
        title={t('common:access.roles')}
        actions={
          canWrite && (
            <NewButton
              label={t('common:access.newRole')}
              onClick={() => {
                setEditing('new');
              }}
            />
          )
        }
      />
      <FormError error={remove.error} />
      {system.roles.length === 0 ? (
        <p className="text-muted-foreground">{t('common:access.noRoles')}</p>
      ) : (
        <DataTable label={t('common:access.roles')}>
          <thead>
            <tr>
              <th className={th}>{t('common:access.field.name')}</th>
              <th className={th}>{t('common:access.field.riskLevel')}</th>
              <th className={th}>{t('common:access.activeGrants')}</th>
              <th className={th}>
                <span className="sr-only">{t('common:action.edit')}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {system.roles.map((role) => (
              <tr key={role.id}>
                <td className={td}>
                  {role.name}
                  {role.isPrivileged && <Badge tone="warn">{t('common:access.privileged')}</Badge>}
                  {role.description && (
                    <div className="text-xs text-muted-foreground">{role.description}</div>
                  )}
                </td>
                <td className={td}>{LEVEL[role.riskLevel]()}</td>
                <td className={td}>{role.activeGrantCount}</td>
                <td className={td}>
                  {canWrite && (
                    <RowActions
                      name={role.name}
                      onEdit={() => {
                        setEditing(role);
                      }}
                      onDelete={() => {
                        remove.mutate(role.id);
                      }}
                    />
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      )}
      {editing && (
        <RoleDialog
          systemId={system.id}
          role={editing === 'new' ? null : editing}
          onClose={() => {
            setEditing(null);
          }}
        />
      )}
    </div>
  );
}

function RoleDialog({
  systemId,
  role,
  onClose,
}: {
  systemId: string;
  role: SystemRole | null;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState<SystemRoleInput>({
    name: role?.name ?? '',
    description: role?.description ?? '',
    isPrivileged: role?.isPrivileged ?? false,
    riskLevel: role?.riskLevel ?? 'LOW',
  });
  const save = useMutation({
    mutationFn: () => saveRole(systemId, role?.id ?? null, form),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['systems'] });
      onClose();
    },
  });
  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={role ? role.name : t('common:access.newRole')}
      confirmLabel={t('common:action.save')}
      pending={save.isPending}
      error={save.error}
      onConfirm={() => {
        save.mutate();
      }}
    >
      <Field
        label={t('common:access.field.name')}
        required
        maxLength={200}
        value={form.name}
        onChange={(e) => {
          setForm({ ...form, name: e.target.value });
        }}
      />
      <Field
        label={t('common:access.field.description')}
        maxLength={2000}
        value={form.description ?? ''}
        onChange={(e) => {
          setForm({ ...form, description: e.target.value });
        }}
      />
      <SelectField
        label={t('common:access.field.riskLevel')}
        value={form.riskLevel ?? 'LOW'}
        options={SYSTEM_ROLE_RISK.map((r) => [r, LEVEL[r]()] as const)}
        onChange={(e) => {
          setForm({ ...form, riskLevel: e.target.value as SystemRoleInput['riskLevel'] });
        }}
      />
      <CheckboxField
        label={t('common:access.privilegedHint')}
        checked={form.isPrivileged ?? false}
        onChange={(e) => {
          setForm({ ...form, isPrivileged: e.target.checked });
        }}
      />
    </ConfirmDialog>
  );
}

// --- accounts ---

function AccountsSection({ system }: { system: SystemDetail }) {
  const navigate = useNavigate();
  const canRead = useCan('audit.access.read');
  const canWrite = useCan('audit.access.write');
  const [adding, setAdding] = useState(false);
  const list = useQuery({ ...accountsQuery({ systemId: system.id }), enabled: canRead });
  if (!canRead) return null;
  return (
    <div className="grid gap-2">
      <PageHeader
        title={t('common:access.accounts')}
        actions={
          canWrite && (
            <>
              <Button variant="outline" asChild>
                <Link to="/agent/systems/$systemId/import" params={{ systemId: system.id }}>
                  <Upload aria-hidden="true" />
                  {t('common:access.import.title')}
                </Link>
              </Button>
              <NewButton
                label={t('common:access.newAccount')}
                onClick={() => {
                  setAdding(true);
                }}
              />
            </>
          )
        }
      />
      <ListState
        error={list.error}
        pending={list.isPending}
        empty={(list.data?.length ?? 0) === 0}
        emptyText={t('common:access.noAccounts')}
      >
        <DataTable label={t('common:access.accounts')}>
          <thead>
            <tr>
              <th className={th}>{t('common:access.field.accountName')}</th>
              <th className={th}>{t('common:access.field.type')}</th>
              <th className={th}>{t('common:access.field.user')}</th>
              <th className={th}>{t('common:access.field.status')}</th>
              <th className={th}>{t('common:access.activeGrants')}</th>
            </tr>
          </thead>
          <tbody>
            {(list.data ?? []).map((row) => (
              <tr key={row.id}>
                <td className={td}>
                  <Link
                    to="/agent/system-accounts/$accountId"
                    params={{ accountId: row.id }}
                    className="font-medium hover:underline"
                  >
                    {row.accountName}
                  </Link>
                </td>
                <td className={td}>{ACCOUNT_TYPE[row.type]()}</td>
                <td className={td}>{(row.user ?? row.owner)?.displayName ?? ''}</td>
                <td className={td}>
                  <Badge tone={row.status === 'ACTIVE' ? 'good' : 'neutral'}>
                    {ACCOUNT_STATUS[row.status]()}
                  </Badge>
                </td>
                <td className={td}>{row.activeGrantCount}</td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      </ListState>
      {adding && (
        <NewAccountDialog
          systemId={system.id}
          onClose={() => {
            setAdding(false);
          }}
          onCreated={(accountId) => {
            void navigate({ to: '/agent/system-accounts/$accountId', params: { accountId } });
          }}
        />
      )}
    </div>
  );
}

function NewAccountDialog({
  systemId,
  onClose,
  onCreated,
}: {
  systemId: string;
  onClose: () => void;
  onCreated: (id: string) => void;
}) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState<AccountFormState>(accountState(null, systemId));
  const save = useMutation({
    mutationFn: () => saveAccount(null, accountInput(form)),
    onSuccess: (id) => {
      void queryClient.invalidateQueries({ queryKey: ['system-accounts'] });
      void queryClient.invalidateQueries({ queryKey: ['systems'] });
      onCreated(id);
    },
  });
  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t('common:access.newAccount')}
      confirmLabel={t('common:action.create')}
      pending={save.isPending}
      error={save.error}
      onConfirm={() => {
        save.mutate();
      }}
    >
      <AccountFields form={form} onChange={setForm} />
    </ConfirmDialog>
  );
}

interface AccountFormState {
  input: SystemAccountInput;
  user: PickedUser | null;
  owner: PickedUser | null;
}

function accountState(account: SystemAccountDetail | null, systemId: string): AccountFormState {
  return account
    ? { input: accountInputOf(account), user: account.user, owner: account.owner }
    : { input: { systemId, accountName: '', type: 'PERSONAL' }, user: null, owner: null };
}

function accountInput(form: AccountFormState): SystemAccountInput {
  return { ...form.input, userId: form.user?.id ?? null, ownerUserId: form.owner?.id ?? null };
}

function AccountFields({
  form,
  onChange,
}: {
  form: AccountFormState;
  onChange: (form: AccountFormState) => void;
}) {
  const set = (patch: Partial<SystemAccountInput>) => {
    onChange({ ...form, input: { ...form.input, ...patch } });
  };
  const personal = (form.input.type ?? 'PERSONAL') === 'PERSONAL';
  return (
    <>
      <Field
        label={t('common:access.field.accountName')}
        required
        maxLength={200}
        value={form.input.accountName}
        onChange={(e) => {
          set({ accountName: e.target.value });
        }}
      />
      <SelectField
        label={t('common:access.field.type')}
        value={form.input.type ?? 'PERSONAL'}
        options={options(ACCOUNT_TYPE)}
        onChange={(e) => {
          set({ type: e.target.value as SystemAccountInput['type'] });
        }}
      />
      <UserPicker
        label={t('common:access.field.user')}
        hint={personal ? t('common:access.userRequired') : undefined}
        value={form.user}
        onChange={(user) => {
          onChange({ ...form, user });
        }}
      />
      <UserPicker
        label={t('common:access.field.owner')}
        hint={personal ? undefined : t('common:access.ownerRequired')}
        value={form.owner}
        onChange={(owner) => {
          onChange({ ...form, owner });
        }}
      />
      <SelectField
        label={t('common:access.field.status')}
        value={form.input.status ?? 'ACTIVE'}
        options={options(ACCOUNT_STATUS)}
        onChange={(e) => {
          set({ status: e.target.value as SystemAccountInput['status'] });
        }}
      />
      <Field
        label={t('common:access.field.expiresAt')}
        type="date"
        value={form.input.expiresAt ?? ''}
        onChange={(e) => {
          set({ expiresAt: e.target.value });
        }}
      />
    </>
  );
}

// --- one account ---

export function AccountPage({ id }: { id: string }): React.JSX.Element {
  const account = useQuery(accountQuery(id));
  if (!account.data) return <FormError error={account.error} />;
  return (
    <section className="grid max-w-5xl gap-6 p-4">
      <AccountForm key={account.data.updatedAt} account={account.data} />
      <GrantsSection account={account.data} />
    </section>
  );
}

function AccountForm({ account }: { account: SystemAccountDetail }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const canWrite = useCan('audit.access.write');
  const [form, setForm] = useState(accountState(account, account.systemId));
  const [saved, setSaved] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const save = useMutation({
    mutationFn: () => saveAccount(account.id, accountInput(form)),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['system-accounts'] });
      void queryClient.invalidateQueries({ queryKey: ['systems'] });
      setSaved(true);
    },
  });
  const remove = useMutation({
    mutationFn: () => deleteAccount(account.id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['system-accounts'] });
      void queryClient.invalidateQueries({ queryKey: ['systems'] });
      void navigate({ to: '/agent/systems/$systemId', params: { systemId: account.systemId } });
    },
  });
  return (
    <div className="grid gap-4">
      <Link
        to="/agent/systems/$systemId"
        params={{ systemId: account.systemId }}
        className="text-sm text-muted-foreground hover:underline"
      >
        {account.systemName}
      </Link>
      <PageHeader
        title={`${account.accountName} · ${account.systemName}`}
        actions={
          canWrite ? (
            <Button
              variant="outline"
              onClick={() => {
                setDeleting(true);
              }}
            >
              {t('common:action.delete')}
            </Button>
          ) : null
        }
      />
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          save.mutate();
        }}
      >
        <fieldset disabled={!canWrite} className="grid gap-4 sm:grid-cols-2">
          <AccountFields
            form={form}
            onChange={(next) => {
              setSaved(false);
              setForm(next);
            }}
          />
        </fieldset>
        <FormError error={save.error} />
        <SavedNote show={saved && !save.isPending} text={t('common:access.saved')} />
        {canWrite && (
          <div>
            <Button type="submit" disabled={save.isPending}>
              {t('common:action.save')}
            </Button>
          </div>
        )}
      </form>
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title={t('common:access.deleteAccountTitle')}
        description={t('common:access.deleteAccountText')}
        confirmLabel={t('common:action.delete')}
        destructive
        pending={remove.isPending}
        error={remove.error}
        onConfirm={() => {
          remove.mutate();
        }}
      />
    </div>
  );
}

// --- grants ---

function GrantsSection({ account }: { account: SystemAccountDetail }) {
  const canWrite = useCan('audit.access.write');
  const timeZone = useSession().user.timeZone;
  const [granting, setGranting] = useState(false);
  const [revoking, setRevoking] = useState<AccessGrant | null>(null);
  const ticketLink = (ticket: AccessGrant['requestTicket']) =>
    ticket ? (
      <Link
        to="/agent/tickets"
        search={{ view: 'all', id: ticket.id }}
        className="font-mono text-xs hover:underline"
      >
        {ticket.number}
      </Link>
    ) : null;
  return (
    <div className="grid gap-2">
      <PageHeader
        title={t('common:access.grants')}
        actions={
          canWrite &&
          account.status !== 'REMOVED' && (
            <NewButton
              label={t('common:access.grant')}
              onClick={() => {
                setGranting(true);
              }}
            />
          )
        }
      />
      {account.grants.length === 0 ? (
        <p className="text-muted-foreground">{t('common:access.noGrants')}</p>
      ) : (
        <DataTable label={t('common:access.grants')}>
          <thead>
            <tr>
              <th className={th}>{t('common:access.field.role')}</th>
              <th className={th}>{t('common:access.field.granted')}</th>
              <th className={th}>{t('common:access.field.requestTicket')}</th>
              <th className={th}>{t('common:access.field.validUntil')}</th>
              <th className={th}>{t('common:access.field.revoked')}</th>
              <th className={th}>
                <span className="sr-only">{t('common:access.revoke')}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {account.grants.map((g) => (
              <tr key={g.id} className={g.revokedAt ? 'text-muted-foreground' : undefined}>
                <td className={td}>
                  {g.roleName}
                  {g.isPrivileged && <Badge tone="warn">{t('common:access.privileged')}</Badge>}
                  {g.reason && <div className="text-xs">{g.reason}</div>}
                </td>
                <td className={td}>
                  {formatDateTime(g.grantedAt, timeZone)}
                  {g.grantedBy && <div className="text-xs">{g.grantedBy.displayName}</div>}
                </td>
                <td className={td}>
                  {ticketLink(g.requestTicket) ?? (
                    <Badge tone="warn">{t('common:access.noApproval')}</Badge>
                  )}
                </td>
                <td className={td}>{g.validUntil ?? ''}</td>
                <td className={td}>
                  {g.revokedAt && formatDateTime(g.revokedAt, timeZone)}
                  {g.revokedBy && <div className="text-xs">{g.revokedBy.displayName}</div>}
                  {ticketLink(g.revokeTicket)}
                </td>
                <td className={td}>
                  {canWrite && !g.revokedAt && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setRevoking(g);
                      }}
                    >
                      {t('common:access.revoke')}
                    </Button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      )}
      {granting && (
        <GrantDialog
          account={account}
          onClose={() => {
            setGranting(false);
          }}
        />
      )}
      {revoking && (
        <RevokeDialog
          grant={revoking}
          onClose={() => {
            setRevoking(null);
          }}
        />
      )}
    </div>
  );
}

/** Resolve a typed ticket number to its id; empty → null. */
async function ticketId(number: string): Promise<string | null> {
  if (number.trim() === '') return null;
  const id = await ticketIdByNumber(number);
  if (!id) {
    throw new ApiError(
      400,
      undefined,
      t('common:access.ticketNotFound', { number: number.trim() }),
    );
  }
  return id;
}

function GrantDialog({ account, onClose }: { account: SystemAccountDetail; onClose: () => void }) {
  const queryClient = useQueryClient();
  const system = useQuery(systemQuery(account.systemId));
  const [roleId, setRoleId] = useState('');
  const [ticket, setTicket] = useState('');
  const [validUntil, setValidUntil] = useState('');
  const [reason, setReason] = useState('');
  const save = useMutation({
    mutationFn: async () =>
      grantAccess({
        accountId: account.id,
        roleId,
        requestTicketId: await ticketId(ticket),
        validUntil,
        reason,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['system-accounts'] });
      void queryClient.invalidateQueries({ queryKey: ['systems'] });
      onClose();
    },
  });
  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t('common:access.grant')}
      confirmLabel={t('common:access.grant')}
      pending={save.isPending}
      error={save.error}
      onConfirm={() => {
        save.mutate();
      }}
    >
      <SelectField
        label={t('common:access.field.role')}
        required
        value={roleId}
        options={[
          ['', t('common:access.chooseRole')],
          ...(system.data?.roles ?? []).map((r) => [r.id, r.name] as const),
        ]}
        onChange={(e) => {
          setRoleId(e.target.value);
        }}
      />
      <Field
        label={t('common:access.field.requestTicket')}
        hint={t('common:access.ticketHint')}
        maxLength={50}
        value={ticket}
        onChange={(e) => {
          setTicket(e.target.value);
        }}
      />
      <Field
        label={t('common:access.field.validUntil')}
        type="date"
        value={validUntil}
        onChange={(e) => {
          setValidUntil(e.target.value);
        }}
      />
      <Field
        label={t('common:access.field.reason')}
        maxLength={2000}
        value={reason}
        onChange={(e) => {
          setReason(e.target.value);
        }}
      />
    </ConfirmDialog>
  );
}

function RevokeDialog({ grant, onClose }: { grant: AccessGrant; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [ticket, setTicket] = useState('');
  const [reason, setReason] = useState('');
  const save = useMutation({
    mutationFn: async () =>
      revokeAccess(grant.id, { revokeTicketId: await ticketId(ticket), reason }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['system-accounts'] });
      void queryClient.invalidateQueries({ queryKey: ['systems'] });
      onClose();
    },
  });
  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={`${t('common:access.revoke')} · ${grant.roleName}`}
      confirmLabel={t('common:access.revoke')}
      destructive
      pending={save.isPending}
      error={save.error}
      onConfirm={() => {
        save.mutate();
      }}
    >
      <Field
        label={t('common:access.field.revokeTicket')}
        hint={t('common:access.ticketHint')}
        maxLength={50}
        value={ticket}
        onChange={(e) => {
          setTicket(e.target.value);
        }}
      />
      <Field
        label={t('common:access.field.reason')}
        maxLength={2000}
        value={reason}
        onChange={(e) => {
          setReason(e.target.value);
        }}
      />
    </ConfirmDialog>
  );
}

// --- history ---

function HistorySection({ system }: { system: SystemDetail }) {
  const timeZone = useSession().user.timeZone;
  return (
    <div className="grid gap-2">
      <h2 className="font-semibold">{t('common:access.historyTitle')}</h2>
      <ul className="grid gap-2 text-sm">
        {system.history.map((entry) => (
          <li key={entry.id}>
            <span className="font-medium">{ACTION[entry.action]?.() ?? entry.action}</span>
            {historySubject(entry.details) && (
              <span className="ml-1">{historySubject(entry.details)}</span>
            )}
            <div className="text-xs text-muted-foreground">
              {formatDateTime(entry.at, timeZone)}
              {entry.actor ? ` · ${entry.actor.displayName}` : ''}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

// --- import (docs/11 §3.3) ---

const IMPORT_COLUMN: Record<AccessImportColumn, () => string> = {
  accountName: () => t('common:access.import.column.accountName'),
  email: () => t('common:access.import.column.email'),
  employeeId: () => t('common:access.import.column.employeeId'),
  roles: () => t('common:access.import.column.roles'),
  status: () => t('common:access.import.column.status'),
  lastLogin: () => t('common:access.import.column.lastLogin'),
};
const IMPORT_TONE = {
  create: 'good',
  update: 'warn',
  unchanged: 'neutral',
  skip: 'neutral',
  error: 'bad',
} as const;
const IMPORT_ACTION: Record<AccessImportResult['rows'][number]['action'], () => string> = {
  create: () => t('common:access.import.action.create'),
  update: () => t('common:access.import.action.update'),
  unchanged: () => t('common:access.import.action.unchanged'),
  skip: () => t('common:access.import.action.skip'),
  error: () => t('common:access.import.action.error'),
};
const IMPORT_ISSUE: Record<AccessImportIssue, () => string> = {
  account_missing: () => t('common:access.import.issue.account_missing'),
  account_duplicate: () => t('common:access.import.issue.account_duplicate'),
  role_unknown: () => t('common:access.import.issue.role_unknown'),
  status_invalid: () => t('common:access.import.issue.status_invalid'),
  date_invalid: () => t('common:access.import.issue.date_invalid'),
  too_long: () => t('common:access.import.issue.too_long'),
};
const FINDING: Record<AccessFindingKind, (detail: string) => string> = {
  not_in_register: () => t('common:access.import.finding.not_in_register'),
  not_in_file: () => t('common:access.import.finding.not_in_file'),
  role_not_in_file: (detail) => t('common:access.import.finding.role_not_in_file', { detail }),
  orphan: (detail) => t('common:access.import.finding.orphan', { detail }),
  dormant: (detail) => t('common:access.import.finding.dormant', { detail }),
};

export interface ImportFile {
  format: 'CSV' | 'XLSX';
  content: string;
  fileName: string;
}

/** CSV as text, XLSX as base64; null when larger than the import limit. */
export async function readImportFile(file: File): Promise<ImportFile | null> {
  const fileName = file.name.slice(0, 255);
  if (/\.xlsx$/i.test(file.name)) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) {
      binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    }
    const content = btoa(binary);
    return content.length > ACCESS_IMPORT_MAX_CHARS ? null : { format: 'XLSX', content, fileName };
  }
  const content = await file.text();
  return content.length > ACCESS_IMPORT_MAX_CHARS ? null : { format: 'CSV', content, fileName };
}

export function SystemImportPage({ id }: { id: string }): React.JSX.Element {
  const queryClient = useQueryClient();
  const fileId = useId();
  const system = useQuery(systemQuery(id));
  const [file, setFile] = useState<ImportFile | null>(null);
  const [fileError, setFileError] = useState(false);
  const [mapping, setMapping] = useState<Partial<Record<AccessImportColumn, string>>>();
  const [dormantDays, setDormantDays] = useState(90);
  const run = useMutation({
    mutationFn: (dryRun: boolean) =>
      importAccess({ systemId: id, ...(file ?? { content: '' }), mapping, dormantDays, dryRun }),
    onSuccess: (result) => {
      setMapping(result.mapping);
      if (result.applied) {
        void queryClient.invalidateQueries({ queryKey: ['systems'] });
        void queryClient.invalidateQueries({ queryKey: ['system-accounts'] });
      }
    },
  });
  const result = run.data;
  const changes = result ? result.totals.create + result.totals.update : 0;

  return (
    <section className="grid gap-4 p-4">
      <Link
        to="/agent/systems/$systemId"
        params={{ systemId: id }}
        className="text-sm text-muted-foreground hover:underline"
      >
        {system.data ? `${system.data.code} · ${system.data.name}` : t('common:access.back')}
      </Link>
      <PageHeader title={t('common:access.import.title')} />
      <p className="max-w-3xl text-muted-foreground">{t('common:access.import.description')}</p>

      <div className="grid max-w-4xl gap-3 sm:grid-cols-2">
        <div className="grid gap-2">
          <Label htmlFor={fileId}>{t('common:access.import.file')}</Label>
          <input
            id={fileId}
            type="file"
            accept=".csv,text/csv,.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            className="text-sm file:mr-3 file:rounded-md file:border file:bg-background file:px-3 file:py-1.5"
            onChange={(event) => {
              const chosen = event.target.files?.[0];
              run.reset();
              setFile(null);
              setMapping(undefined);
              setFileError(false);
              if (!chosen) return;
              void readImportFile(chosen).then((read) => {
                if (read) setFile(read);
                else setFileError(true);
              });
            }}
          />
          {fileError ? (
            <p role="alert" className="text-sm text-destructive">
              {t('common:access.import.badFile')}
            </p>
          ) : null}
        </div>
        <Field
          label={t('common:access.import.dormantDays')}
          type="number"
          min={1}
          max={3650}
          value={dormantDays}
          onChange={(e) => {
            run.reset();
            setDormantDays(Number(e.target.value) || 90);
          }}
        />
      </div>

      {result && mapping ? (
        <fieldset className="grid max-w-4xl gap-3 sm:grid-cols-3">
          <legend className="mb-2 font-medium">{t('common:access.import.mapping')}</legend>
          {ACCESS_IMPORT_COLUMNS.map((column) => (
            <SelectField
              key={column}
              label={IMPORT_COLUMN[column]()}
              value={mapping[column] ?? ''}
              options={[
                ['', t('common:access.import.skip')],
                ...result.header.map((h) => [h, h] as const),
              ]}
              onChange={(e) => {
                run.reset();
                const value = e.target.value;
                setMapping((old) => {
                  const rest = Object.fromEntries(
                    Object.entries(old ?? {}).filter(([key]) => key !== column),
                  );
                  return value ? { ...rest, [column]: value } : rest;
                });
              }}
            />
          ))}
        </fieldset>
      ) : null}

      <div className="flex flex-wrap gap-2">
        <Button
          variant={result && !result.dryRun ? 'outline' : 'default'}
          disabled={file === null || run.isPending}
          onClick={() => {
            run.mutate(true);
          }}
        >
          {t('common:access.import.check')}
        </Button>
        {result?.dryRun && result.totals.error === 0 && changes > 0 ? (
          <Button
            disabled={run.isPending}
            onClick={() => {
              run.mutate(false);
            }}
          >
            {t('common:access.import.apply', { count: changes })}
          </Button>
        ) : null}
      </div>

      <FormError error={run.error} />
      {result ? (
        <div className="grid gap-4">
          <p role="status" className="font-medium">
            {result.applied
              ? t('common:access.import.applied')
              : result.totals.error > 0
                ? t('common:access.import.blocked')
                : t('common:access.import.totals', { ...result.totals })}
          </p>
          <DataTable label={t('common:access.import.title')}>
            <thead>
              <tr>
                <th className={th}>{t('common:access.import.line')}</th>
                <th className={th}>{t('common:access.field.accountName')}</th>
                <th className={th}>{t('common:access.field.user')}</th>
                <th className={th}>{t('common:access.import.result')}</th>
                <th className={th}>{t('common:access.import.addRoles')}</th>
                <th className={th}>{t('common:access.import.issues')}</th>
              </tr>
            </thead>
            <tbody>
              {/* Problems first: they are what the user has to fix. */}
              {[...result.rows]
                .sort(
                  (a, b) =>
                    Number(b.action === 'error') - Number(a.action === 'error') || a.line - b.line,
                )
                .map((row) => (
                  <tr key={row.line}>
                    <td className={td}>{row.line}</td>
                    <td className={td}>{row.accountName}</td>
                    <td className={td}>{row.user?.displayName ?? ''}</td>
                    <td className={td}>
                      <Badge tone={IMPORT_TONE[row.action]}>{IMPORT_ACTION[row.action]()}</Badge>
                    </td>
                    <td className={td}>{row.addRoles.join(', ')}</td>
                    <td className={td}>
                      <ul className="grid gap-0.5">
                        {row.issues.map((issue) => (
                          <li key={`${issue.code}-${issue.column}`}>
                            <span className="font-mono text-xs text-muted-foreground">
                              {issue.column}
                            </span>{' '}
                            {IMPORT_ISSUE[issue.code]()}
                          </li>
                        ))}
                      </ul>
                    </td>
                  </tr>
                ))}
            </tbody>
          </DataTable>

          <h2 className="font-medium">{t('common:access.import.findings')}</h2>
          {result.findings.length === 0 ? (
            <p className="text-muted-foreground">{t('common:access.import.noFindings')}</p>
          ) : (
            <ul className="grid gap-1">
              {result.findings.map((finding, i) => (
                <li key={`${finding.kind}-${finding.accountName}-${String(i)}`}>
                  {finding.accountId ? (
                    <Link
                      to="/agent/system-accounts/$accountId"
                      params={{ accountId: finding.accountId }}
                      className="font-medium hover:underline"
                    >
                      {finding.accountName}
                    </Link>
                  ) : (
                    <span className="font-medium">{finding.accountName}</span>
                  )}{' '}
                  <span className="text-muted-foreground">
                    {FINDING[finding.kind](finding.detail ?? '')}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </section>
  );
}
