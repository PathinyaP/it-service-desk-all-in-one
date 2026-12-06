import { teamDetailSchema, type TeamDetail, type TeamMembersInput } from '@itdesk/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ArrowLeft, Pencil, X } from 'lucide-react';
import { useState } from 'react';
import {
  Badge,
  CheckboxField,
  DataTable,
  PageHeader,
  SavedNote,
  td,
  th,
  UserPicker,
} from '@/components/admin';
import { FormError } from '@/components/form-error';
import { Button } from '@/components/ui/button';
import { teamQuery } from '@/lib/admin';
import { apiSend } from '@/lib/api';
import { t } from '@/lib/i18n';
import { TeamDialog } from './org.tsx';

type Member = TeamDetail['members'][number];

/** One team: details and the member list with team leads. */
export function TeamPage({ id }: { id: string }): React.JSX.Element {
  const team = useQuery(teamQuery(id));
  return (
    <section>
      <Button asChild variant="link" className="mb-2 px-0">
        <Link to="/admin/teams">
          <ArrowLeft aria-hidden="true" />
          {t('admin:teams.back')}
        </Link>
      </Button>
      {team.data ? (
        <TeamView key={team.data.id} team={team.data} />
      ) : (
        <>
          <FormError error={team.error} />
          {team.isPending ? <p role="status">{t('common:status.loading')}</p> : null}
        </>
      )}
    </section>
  );
}

function TeamView({ team }: { team: TeamDetail }) {
  const queryClient = useQueryClient();
  const [members, setMembers] = useState<Member[]>(team.members);
  const [editOpen, setEditOpen] = useState(false);
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['teams'] });
    void queryClient.invalidateQueries({ queryKey: ['users'] });
  };
  const edit = useMutation({
    mutationFn: (body: object) => apiSend('PUT', `/api/v1/teams/${team.id}`, body),
    onSuccess: () => {
      setEditOpen(false);
      refresh();
    },
  });
  const saveMembers = useMutation({
    mutationFn: () =>
      apiSend(
        'PUT',
        `/api/v1/teams/${team.id}/members`,
        {
          members: members.map((m) => ({ userId: m.userId, isLead: m.isLead })),
        } satisfies TeamMembersInput,
        teamDetailSchema,
      ),
    onSuccess: refresh,
  });
  const change = (next: Member[]) => {
    saveMembers.reset();
    setMembers(next);
  };

  return (
    <div className="grid gap-6">
      <PageHeader
        title={team.name}
        actions={
          <Button
            variant="outline"
            onClick={() => {
              edit.reset();
              setEditOpen(true);
            }}
          >
            <Pencil aria-hidden="true" />
            {t('admin:teams.edit')}
          </Button>
        }
      />
      {team.email || team.description || !team.isActive ? (
        <div className="-mt-4 grid gap-1 text-sm text-muted-foreground">
          {team.email ? <p>{team.email}</p> : null}
          {team.description ? <p>{team.description}</p> : null}
          {team.isActive ? null : (
            <p>
              <Badge>{t('admin:teams.inactive')}</Badge>
            </p>
          )}
        </div>
      ) : null}

      <section className="grid max-w-3xl gap-3">
        <h2 className="text-lg font-semibold">{t('admin:teams.member.title')}</h2>
        <div className="max-w-md">
          <UserPicker
            label={t('admin:teams.member.add')}
            value={null}
            excludeIds={members.map((m) => m.userId)}
            onChange={(user) => {
              if (user) {
                change([
                  ...members,
                  {
                    userId: user.id,
                    displayName: user.displayName,
                    email: null,
                    isLead: false,
                    isActive: true,
                  },
                ]);
              }
            }}
          />
        </div>
        {members.length === 0 ? (
          <p className="text-muted-foreground">{t('admin:teams.member.empty')}</p>
        ) : (
          <DataTable label={t('admin:teams.member.title')}>
            <thead>
              <tr>
                <th className={th}>{t('admin:users.column.name')}</th>
                <th className={th}>{t('admin:teams.member.lead')}</th>
                <th className={th} />
              </tr>
            </thead>
            <tbody>
              {members.map((member) => (
                <tr key={member.userId}>
                  <td className={td}>
                    <Link
                      to="/admin/users/$userId"
                      params={{ userId: member.userId }}
                      className="text-primary underline-offset-4 hover:underline"
                    >
                      {member.displayName}
                    </Link>
                    {member.isActive ? null : (
                      <span className="ml-1 text-muted-foreground">
                        ({t('admin:teams.member.inactive')})
                      </span>
                    )}
                    {member.email ? (
                      <div className="text-xs text-muted-foreground">{member.email}</div>
                    ) : null}
                  </td>
                  <td className={td}>
                    <CheckboxField
                      label={<span className="sr-only">{t('admin:teams.member.lead')}</span>}
                      checked={member.isLead}
                      onChange={(event) => {
                        const { checked } = event.target;
                        change(
                          members.map((m) =>
                            m.userId === member.userId ? { ...m, isLead: checked } : m,
                          ),
                        );
                      }}
                    />
                  </td>
                  <td className={`${td} text-right`}>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={t('admin:teams.member.remove', { name: member.displayName })}
                      onClick={() => {
                        change(members.filter((m) => m.userId !== member.userId));
                      }}
                    >
                      <X aria-hidden="true" />
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </DataTable>
        )}
        <FormError error={saveMembers.error} />
        <div className="flex items-center gap-3">
          <Button
            disabled={saveMembers.isPending}
            onClick={() => {
              saveMembers.mutate();
            }}
          >
            {t('common:action.save')}
          </Button>
          <SavedNote show={saveMembers.isSuccess} text={t('admin:teams.member.saved')} />
        </div>
      </section>

      {editOpen ? (
        <TeamDialog
          row={team}
          pending={edit.isPending}
          error={edit.error}
          onClose={() => {
            setEditOpen(false);
          }}
          onSave={(body) => {
            edit.mutate(body);
          }}
        />
      ) : null}
    </div>
  );
}
