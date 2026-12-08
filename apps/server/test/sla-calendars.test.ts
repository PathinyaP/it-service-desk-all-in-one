// Business calendars and holidays (M6). Runs on all three databases in CI.
import { createDatabase, newId, seedDefaults, type Database } from '@itdesk/db';
import { businessCalendarSchema, type CalendarInput } from '@itdesk/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { z } from 'zod';
import { buildApp } from '../src/app.ts';
import { Actors, as, type Actor } from './actors.ts';
import { testConfig } from './helpers.ts';

const run = newId().slice(-6);
let database: Database;
let app: FastifyInstance;
let admin: Actor;
let reader: Actor;

const base = '/api/v1/business-calendars';
const send = (
  actor: Actor | null,
  method: 'POST' | 'PUT' | 'DELETE',
  url: string,
  payload?: object,
) => app.inject(as(actor, { method, url, ...(payload === undefined ? {} : { payload }) }));
const get = (actor: Actor | null, url: string) => app.inject(as(actor, { method: 'GET', url }));
const idOf = (res: { json: () => unknown }) => z.object({ id: z.string() }).parse(res.json()).id;
const list = async () => z.array(businessCalendarSchema).parse((await get(admin, base)).json());
const find = async (id: string) => {
  const found = (await list()).find((c) => c.id === id);
  if (!found) throw new Error(`calendar ${id} missing`);
  return found;
};

const hours = (periods: { start: string; end: string }[]): CalendarInput['workingHours'] => ({
  mon: periods,
  tue: periods,
  wed: periods,
  thu: periods,
  fri: periods,
  sat: [],
  sun: [],
});

beforeAll(async () => {
  database = await createDatabase({ provider: inject('dbProvider'), url: inject('dbUrl') });
  await seedDefaults(database);
  app = await buildApp(testConfig(), {
    database: await createDatabase({ provider: inject('dbProvider'), url: inject('dbUrl') }),
    authRateLimits: { login: 10_000, reset: 10_000 },
  });
  const actors = new Actors(app, database);
  admin = await actors.create(['settings.sla.write']);
  reader = await actors.create(['settings.read']);
});

afterAll(async () => {
  await app.close();
  await database.disconnect();
});

describe('business calendars', () => {
  it('the seeded default calendar has office hours and Thai holidays', async () => {
    const calendars = z.array(businessCalendarSchema).parse((await get(reader, base)).json());
    const office = calendars.find((c) => c.isDefault);
    expect(office?.timeZone).toBe('Asia/Bangkok');
    expect(office?.workingHours.mon).toEqual([{ start: '08:30', end: '17:30' }]);
    expect(office?.workingHours.sat).toEqual([]);
    expect(office?.holidays.some((h) => h.name === 'Songkran Festival')).toBe(true);
  });

  it('create, change, holidays, default rules, delete', async () => {
    const original = (await list()).find((c) => c.isDefault);
    if (!original) throw new Error('no default calendar');
    const input = {
      name: `Plant ${run}`,
      timeZone: 'Asia/Tokyo',
      workingHours: hours([
        { start: '13:00', end: '17:00' },
        { start: '08:00', end: '12:00' },
      ]),
    };
    const res = await send(admin, 'POST', base, input);
    expect(res.statusCode).toBe(201);
    const id = idOf(res);
    let plant = await find(id);
    expect(plant.isDefault).toBe(false);
    expect(plant.workingHours.mon[0]?.start).toBe('08:00'); // periods are sorted

    expect((await send(admin, 'POST', base, input)).json()).toMatchObject({ code: 'name_taken' });
    const bad = await send(admin, 'POST', base, {
      ...input,
      name: `Bad ${run}`,
      workingHours: hours([
        { start: '08:00', end: '12:00' },
        { start: '11:00', end: '13:00' },
      ]),
    });
    expect(bad.statusCode).toBe(400);
    const badZone = await send(admin, 'POST', base, {
      ...input,
      name: `Z ${run}`,
      timeZone: 'X/Y',
    });
    expect(badZone.statusCode).toBe(400);

    // Holidays: one per date; removal only within its calendar.
    const holiday = await send(admin, 'POST', `${base}/${id}/holidays`, {
      date: '2027-01-01',
      name: 'New Year',
    });
    expect(holiday.statusCode).toBe(201);
    const again = await send(admin, 'POST', `${base}/${id}/holidays`, {
      date: '2027-01-01',
      name: 'Again',
    });
    expect(again.json()).toMatchObject({ code: 'holiday_exists' });
    const holidayId = idOf(holiday);
    expect(
      (await send(admin, 'DELETE', `${base}/${original.id}/holidays/${holidayId}`)).statusCode,
    ).toBe(404);
    expect((await send(admin, 'DELETE', `${base}/${id}/holidays/${holidayId}`)).statusCode).toBe(
      204,
    );

    // Default moves to the new calendar; the old one cannot be unset directly.
    expect(
      (await send(admin, 'PUT', `${base}/${id}`, { ...input, isDefault: true })).statusCode,
    ).toBe(204);
    plant = await find(id);
    expect(plant.isDefault).toBe(true);
    expect((await list()).filter((c) => c.isDefault)).toHaveLength(1);
    expect((await send(admin, 'DELETE', `${base}/${id}`)).json()).toMatchObject({
      code: 'calendar_default_required',
    });
    expect((await send(admin, 'PUT', `${base}/${id}`, input)).json()).toMatchObject({
      code: 'calendar_default_required',
    });

    // Restore the seeded default, then delete.
    const back = {
      name: original.name,
      timeZone: original.timeZone,
      workingHours: original.workingHours,
      isDefault: true,
    };
    expect((await send(admin, 'PUT', `${base}/${original.id}`, back)).statusCode).toBe(204);
    expect((await send(admin, 'DELETE', `${base}/${id}`)).statusCode).toBe(204);
    expect((await list()).some((c) => c.id === id)).toBe(false);
  });

  it('refuses writes without settings.sla.write', async () => {
    const res = await send(reader, 'POST', base, {
      name: `Nope ${run}`,
      timeZone: 'UTC',
      workingHours: hours([{ start: '09:00', end: '17:00' }]),
    });
    expect(res.statusCode).toBe(403);
  });
});
