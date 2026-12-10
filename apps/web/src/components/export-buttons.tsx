import { EXPORT_FORMATS, type ExportFormat } from '@itdesk/shared';
import { Download } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { t } from '@/lib/i18n';
import { queryString } from '@/lib/kb';

const LABEL: Record<ExportFormat, () => string> = {
  csv: () => t('common:export.csv'),
  xlsx: () => t('common:export.xlsx'),
};

/** "Download CSV" and "Download XLSX" links to `path` with `params` + `format` (FR-RPT-3). */
export function ExportButtons({
  path,
  params,
  size,
}: {
  path: string;
  params: Readonly<Record<string, string | number | undefined>>;
  size?: 'sm';
}): React.JSX.Element {
  return (
    <>
      {EXPORT_FORMATS.map((format) => (
        <Button key={format} variant="outline" size={size} asChild>
          <a href={`${path}?${queryString({ ...params, format })}`} download>
            <Download aria-hidden="true" />
            {LABEL[format]()}
          </a>
        </Button>
      ))}
    </>
  );
}
