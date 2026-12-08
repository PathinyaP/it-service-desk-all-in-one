import { BaseRepository, notDeleted, toJsonText } from '@itdesk/db';
import {
  workingHoursSchema,
  type BusinessCalendar,
  type calendarInputSchema,
  type holidayInputSchema,
} from '@itdesk/shared';
import type { z } from 'zod';
import { ConflictError, NotFoundError } from '../../core/errors.ts';
import type { AuditActor, AuditService } from '../audit/service.ts';
import { changes } from '../org/service.ts';
import type { CalendarSpec } from './time.ts';

type CalendarInput = z.infer<typeof calendarInputSchema>;
type HolidayInput = z.infer<typeof holidayInputSchema>;

/** `Holiday.date` is midnight UTC of the local calendar date. */
const toDate = (iso: string) => new Date(`${iso}T00:00:00Z`);
const toIso = (date: Date) => date.toISOString().slice(0, 10);

export class CalendarRepository extends BaseRepository {
  async list(): Promise<BusinessCalendar[]> {
    const rows = await this.db.businessCalendar.findMany({
      where: notDeleted,
      orderBy: { name: 'asc' },
      include: { holidays: { orderBy: { date: 'asc' } } },
    });
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      timeZone: r.timeZone,
      workingHours: workingHoursSchema.parse(JSON.parse(r.workingHours)),
      isDefault: r.isDefault,
      holidays: r.holidays.map((h) => ({ id: h.id, date: toIso(h.date), name: h.name })),
    }));
  }

  async create(input: CalendarInput): Promise<string> {
    const id = this.newId();
    await this.db.businessCalendar.create({
      data: {
        id,
        name: input.name,
        timeZone: input.timeZone,
        workingHours: toJsonText(input.workingHours),
      },
    });
    return id;
  }

  async update(id: string, input: CalendarInput): Promise<void> {
    await this.db.businessCalendar.update({
      where: { id },
      data: {
        name: input.name,
        timeZone: input.timeZone,
        workingHours: toJsonText(input.workingHours),
      },
    });
  }

  async setDefault(id: string): Promise<void> {
    await this.transaction(async (tx) => {
      await tx.businessCalendar.updateMany({
        where: { isDefault: true },
        data: { isDefault: false },
      });
      await tx.businessCalendar.update({ where: { id }, data: { isDefault: true } });
    });
  }

  async delete(id: string, at: Date): Promise<void> {
    await this.db.businessCalendar.update({ where: { id }, data: { deletedAt: at } });
  }

  /** SLA policies or locations use it. */
  async inUse(id: string): Promise<boolean> {
    const [policies, locations] = await Promise.all([
      this.db.slaPolicy.count({ where: { calendarId: id, ...notDeleted } }),
      this.db.location.count({ where: { calendarId: id, ...notDeleted } }),
    ]);
    return policies + locations > 0;
  }

  async holidayOn(calendarId: string, date: string): Promise<boolean> {
    return (await this.db.holiday.count({ where: { calendarId, date: toDate(date) } })) > 0;
  }

  async addHoliday(calendarId: string, input: HolidayInput): Promise<string> {
    const id = this.newId();
    await this.db.holiday.create({
      data: { id, calendarId, date: toDate(input.date), name: input.name },
    });
    return id;
  }

  async deleteHoliday(calendarId: string, holidayId: string): Promise<boolean> {
    const { count } = await this.db.holiday.deleteMany({ where: { id: holidayId, calendarId } });
    return count > 0;
  }
}

/** Business calendars and their holidays (FR-SLA-1, FR-ADM-5). Changes are audited. */
export class CalendarService {
  private readonly repo: CalendarRepository;
  private readonly audit: AuditService;
  private readonly now: () => Date;

  constructor(options: { repo: CalendarRepository; audit: AuditService; now?: () => Date }) {
    this.repo = options.repo;
    this.audit = options.audit;
    this.now = options.now ?? (() => new Date());
  }

  list(): Promise<BusinessCalendar[]> {
    return this.repo.list();
  }

  /** What `time.ts` needs for one calendar. */
  async spec(id: string): Promise<CalendarSpec> {
    const calendar = await this.get(id);
    return {
      timeZone: calendar.timeZone,
      workingHours: calendar.workingHours,
      holidays: new Set(calendar.holidays.map((h) => h.date)),
    };
  }

  async create(input: CalendarInput, actor: AuditActor): Promise<{ id: string }> {
    const all = await this.repo.list();
    assertNameFree(all, input.name);
    const id = await this.repo.create(input);
    if (input.isDefault || all.length === 0) await this.repo.setDefault(id);
    await this.record(actor, 'sla.calendar.created', id, { ...input });
    return { id };
  }

  async update(id: string, input: CalendarInput, actor: AuditActor): Promise<void> {
    const all = await this.repo.list();
    const before = all.find((c) => c.id === id);
    if (!before) throw new NotFoundError();
    assertNameFree(all, input.name, id);
    if (before.isDefault && !input.isDefault) {
      throw new ConflictError('calendar_default_required', 'Make another calendar the default');
    }
    await this.repo.update(id, input);
    if (input.isDefault && !before.isDefault) await this.repo.setDefault(id);
    const { name, timeZone, workingHours, isDefault } = before;
    await this.record(
      actor,
      'sla.calendar.updated',
      id,
      changes({ name, timeZone, workingHours, isDefault }, input),
    );
  }

  async delete(id: string, actor: AuditActor): Promise<void> {
    const before = await this.get(id);
    if (before.isDefault) {
      throw new ConflictError(
        'calendar_default_required',
        'The default calendar cannot be deleted',
      );
    }
    if (await this.repo.inUse(id)) {
      throw new ConflictError('in_use', 'SLA policies or locations use this calendar');
    }
    await this.repo.delete(id, this.now());
    await this.record(actor, 'sla.calendar.deleted', id, { name: before.name });
  }

  async addHoliday(id: string, input: HolidayInput, actor: AuditActor): Promise<{ id: string }> {
    await this.get(id);
    if (await this.repo.holidayOn(id, input.date)) {
      throw new ConflictError('holiday_exists', 'A holiday on this date exists');
    }
    const holidayId = await this.repo.addHoliday(id, input);
    await this.record(actor, 'sla.holiday.created', id, { ...input });
    return { id: holidayId };
  }

  async deleteHoliday(id: string, holidayId: string, actor: AuditActor): Promise<void> {
    const holiday = (await this.get(id)).holidays.find((h) => h.id === holidayId);
    if (!holiday || !(await this.repo.deleteHoliday(id, holidayId))) throw new NotFoundError();
    await this.record(actor, 'sla.holiday.deleted', id, { date: holiday.date, name: holiday.name });
  }

  private async get(id: string): Promise<BusinessCalendar> {
    const calendar = (await this.repo.list()).find((c) => c.id === id);
    if (!calendar) throw new NotFoundError();
    return calendar;
  }

  private record(
    actor: AuditActor,
    action: string,
    entityId: string,
    details: Record<string, unknown>,
  ): Promise<void> {
    return this.audit.record({
      action,
      actorId: actor.id,
      actorIp: actor.ip,
      entity: 'BusinessCalendar',
      entityId,
      details,
    });
  }
}

function assertNameFree(all: readonly BusinessCalendar[], name: string, self?: string): void {
  if (all.some((c) => c.id !== self && c.name.toLowerCase() === name.toLowerCase())) {
    throw new ConflictError('name_taken', 'A calendar with this name exists');
  }
}
