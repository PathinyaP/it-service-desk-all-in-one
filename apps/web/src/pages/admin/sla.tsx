import { WEEKDAYS, type BusinessCalendar, type CalendarInput } from '@itdesk/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarDays, Trash2 } from 'lucide-react';
import { useState } from 'react';
import {
  Badge,
  CheckboxField,
  ConfirmDialog,
  DataTable,
  PageHeader,
  td,
  th,
} from '@/components/admin';
import { Field } from '@/components/field';
import { FormError } from '@/components/form-error';
import { Button } from '@/components/ui/button';
import { apiSend } from '@/lib/api';
import { t } from '@/lib/i18n';
import { calendarsQuery, formatDayHours, parseDayHours } from '@/lib/sla';
import { ListState, NewButton, RowActions, useCrud } from './org';

// Admin → Service desk → Business hours: calendars and holidays (FR-SLA-1, FR-ADM-5).

const DAY_LABELS: Record<(typeof WEEKDAYS)[number], () => string> = {
  mon: () => t('admin:calendars.day.mon'),
  tue: () => t('admin:calendars.day.tue'),
  wed: () => t('admin:calendars.day.wed'),
  thu: () => t('admin:calendars.day.thu'),
  fri: () => t('admin:calendars.day.fri'),
  sat: () => t('admin:calendars.day.sat'),
  sun: () => t('admin:calendars.day.sun'),
};
const dayLabel = (day: (typeof WEEKDAYS)[number]) => DAY_LABELS[day]();

export function CalendarsPage(): React.JSX.Element {
  const list = useQuery(calendarsQuery);
  const crud = useCrud<BusinessCalendar>('business-calendars');
  const [holidaysOf, setHolidaysOf] = useState<string | null>(null);
  const rows = list.data ?? [];
  const holidayCalendar = rows.find((c) => c.id === holidaysOf);
  return (
    <section>
      <PageHeader
        title={t('admin:calendars.title')}
        actions={<NewButton label={t('admin:calendars.new')} onClick={crud.startNew} />}
      />
      <p className="mb-4 max-w-3xl text-sm text-muted-foreground">{t('admin:calendars.intro')}</p>
      <ListState error={list.error} pending={list.isPending} empty={false} emptyText="">
        <DataTable label={t('admin:calendars.title')}>
          <thead>
            <tr>
              <th className={th}>{t('admin:calendars.name')}</th>
              <th className={th}>{t('admin:calendars.timeZone')}</th>
              <th className={th}>{t('admin:calendars.hours')}</th>
              <th className={th}>{t('admin:calendars.holidays')}</th>
              <th className={th} />
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                <td className={`${td} font-medium`}>
                  <div className="flex flex-wrap items-center gap-2">
                    {row.name}
                    {row.isDefault ? (
                      <Badge tone="good">{t('admin:calendars.default')}</Badge>
                    ) : null}
                  </div>
                </td>
                <td className={td}>{row.timeZone}</td>
                <td className={`${td} text-xs`}>
                  {WEEKDAYS.filter((d) => row.workingHours[d].length > 0)
                    .map((d) => `${dayLabel(d)} ${formatDayHours(row.workingHours[d])}`)
                    .join(' · ')}
                </td>
                <td className={td}>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setHolidaysOf(row.id);
                    }}
                  >
                    <CalendarDays aria-hidden="true" />
                    {t('admin:calendars.holidayCount', { count: row.holidays.length })}
                  </Button>
                </td>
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
        <CalendarDialog
          row={crud.editing === 'new' ? null : crud.editing}
          pending={crud.save.isPending}
          error={crud.save.error}
          onClose={crud.close}
          onSave={(body) => {
            crud.save.mutate(body);
          }}
        />
      ) : null}
      {holidayCalendar ? (
        <HolidaysDialog
          calendar={holidayCalendar}
          onClose={() => {
            setHolidaysOf(null);
          }}
        />
      ) : null}
      <ConfirmDialog
        open={crud.deleting !== null}
        onOpenChange={crud.closeDelete}
        title={t('common:action.delete')}
        description={t('admin:calendars.deleteConfirm', { name: crud.deleting?.name ?? '' })}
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

function CalendarDialog({
  row,
  pending,
  error,
  onClose,
  onSave,
}: {
  row: BusinessCalendar | null;
  pending: boolean;
  error: unknown;
  onClose: () => void;
  onSave: (body: CalendarInput) => void;
}) {
  const [name, setName] = useState(row?.name ?? '');
  const [timeZone, setTimeZone] = useState(row?.timeZone ?? 'Asia/Bangkok');
  const [isDefault, setDefault] = useState(row?.isDefault ?? false);
  const [days, setDays] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      WEEKDAYS.map((d) => [
        d,
        row ? formatDayHours(row.workingHours[d]) : d === 'sat' || d === 'sun' ? '' : '08:30-17:30',
      ]),
    ),
  );
  const parsed = WEEKDAYS.map((d) => [d, parseDayHours(days[d] ?? '')] as const);
  const invalid = parsed.some(([, periods]) => periods === null);
  return (
    <ConfirmDialog
      open
      onOpenChange={onClose}
      title={row ? t('admin:calendars.edit') : t('admin:calendars.new')}
      confirmLabel={t('common:action.save')}
      pending={pending || invalid}
      error={error}
      onConfirm={() => {
        if (invalid) return;
        onSave({
          name,
          timeZone,
          isDefault,
          workingHours: Object.fromEntries(parsed) as CalendarInput['workingHours'],
        });
      }}
    >
      <Field
        label={t('admin:calendars.name')}
        required
        maxLength={200}
        autoFocus
        value={name}
        onChange={(e) => {
          setName(e.target.value);
        }}
      />
      <Field
        label={t('admin:calendars.timeZone')}
        hint={t('admin:calendars.timeZoneHint')}
        required
        maxLength={64}
        value={timeZone}
        onChange={(e) => {
          setTimeZone(e.target.value);
        }}
      />
      <fieldset className="grid gap-2">
        <legend className="mb-1 text-sm font-medium">{t('admin:calendars.hours')}</legend>
        <p className="text-sm text-muted-foreground">{t('admin:calendars.hoursHint')}</p>
        {parsed.map(([day, periods]) => (
          <Field
            key={day}
            label={dayLabel(day)}
            placeholder={t('admin:calendars.closed')}
            aria-invalid={periods === null}
            value={days[day] ?? ''}
            onChange={(e) => {
              setDays({ ...days, [day]: e.target.value });
            }}
          />
        ))}
      </fieldset>
      <CheckboxField
        label={t('admin:calendars.makeDefault')}
        hint={t('admin:calendars.defaultHint')}
        checked={isDefault}
        disabled={row?.isDefault === true}
        onChange={(e) => {
          setDefault(e.target.checked);
        }}
      />
    </ConfirmDialog>
  );
}

function HolidaysDialog({
  calendar,
  onClose,
}: {
  calendar: BusinessCalendar;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [date, setDate] = useState('');
  const [name, setName] = useState('');
  const base = `/api/v1/business-calendars/${calendar.id}/holidays`;
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['business-calendars'] });
  const add = useMutation({
    mutationFn: () => apiSend('POST', base, { date, name }),
    onSuccess: () => {
      setDate('');
      setName('');
      void refresh();
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) => apiSend('DELETE', `${base}/${id}`),
    onSettled: refresh,
  });
  // Recent and coming holidays first matter most; older years stay listed for the record.
  const holidays = [...calendar.holidays].reverse();
  return (
    <ConfirmDialog
      open
      onOpenChange={onClose}
      title={t('admin:calendars.holidaysOf', { name: calendar.name })}
      description={t('admin:calendars.holidaysHint')}
      confirmLabel={t('admin:calendars.addHoliday')}
      pending={add.isPending || date === '' || name.trim() === ''}
      error={add.error}
      onConfirm={() => {
        add.mutate();
      }}
    >
      <div className="grid gap-3 sm:grid-cols-[auto_1fr]">
        <Field
          label={t('admin:calendars.date')}
          type="date"
          required
          value={date}
          onChange={(e) => {
            setDate(e.target.value);
          }}
        />
        <Field
          label={t('admin:calendars.holidayName')}
          required
          maxLength={200}
          value={name}
          onChange={(e) => {
            setName(e.target.value);
          }}
        />
      </div>
      <FormError error={remove.error} />
      <ul className="max-h-72 divide-y overflow-y-auto rounded-md border text-sm">
        {holidays.length === 0 ? (
          <li className="p-2 text-muted-foreground">{t('admin:calendars.noHolidays')}</li>
        ) : null}
        {holidays.map((h) => (
          <li key={h.id} className="flex items-center gap-3 p-2">
            <span className="font-mono text-xs">{h.date}</span>
            <span className="flex-1">{h.name}</span>
            <Button
              variant="ghost"
              size="icon"
              className="size-7"
              disabled={remove.isPending}
              aria-label={t('admin:calendars.removeHoliday', { name: h.name, date: h.date })}
              onClick={() => {
                remove.mutate(h.id);
              }}
            >
              <Trash2 aria-hidden="true" />
            </Button>
          </li>
        ))}
      </ul>
    </ConfirmDialog>
  );
}
