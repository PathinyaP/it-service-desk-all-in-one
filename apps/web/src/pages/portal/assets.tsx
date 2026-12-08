import { useQuery } from '@tanstack/react-query';
import { Badge, DataTable, td, th } from '@/components/admin';
import { assetsQuery } from '@/lib/assets';
import { t } from '@/lib/i18n';
import { useSession } from '@/lib/session';
import { ListState } from '@/pages/admin/org';
import { assetStatusLabel, assetStatusTone } from '@/pages/agent/assets';

/** Portal → My assets: the equipment assigned to me (`asset.read.own`; read only). */
export function MyAssetsPage(): React.JSX.Element {
  // People who see every asset (agents) still get only their own here.
  const list = useQuery(assetsQuery({ assignedToId: useSession().user.id }));
  return (
    <section className="grid gap-4">
      <h1 className="text-2xl font-semibold">{t('common:asset.mine')}</h1>
      <ListState
        error={list.error}
        pending={list.isPending}
        empty={(list.data?.length ?? 0) === 0}
        emptyText={t('common:asset.noneMine')}
      >
        <DataTable label={t('common:asset.mine')}>
          <thead>
            <tr>
              <th className={th}>{t('common:asset.field.assetTag')}</th>
              <th className={th}>{t('common:asset.field.name')}</th>
              <th className={th}>{t('common:asset.field.type')}</th>
              <th className={th}>{t('common:asset.field.serialNumber')}</th>
              <th className={th}>{t('common:asset.field.status')}</th>
            </tr>
          </thead>
          <tbody>
            {(list.data ?? []).map((row) => (
              <tr key={row.id}>
                <td className={`${td} font-mono text-xs`}>{row.assetTag}</td>
                <td className={td}>{row.name}</td>
                <td className={td}>{row.typeName}</td>
                <td className={td}>{row.serialNumber ?? ''}</td>
                <td className={td}>
                  <Badge tone={assetStatusTone(row.status)}>{assetStatusLabel(row.status)}</Badge>
                </td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      </ListState>
    </section>
  );
}
