import type { WorkingHours } from '@itdesk/shared';
import { describe, expect, it } from 'vitest';
import { addBusinessMinutes, businessMinutesBetween, type CalendarSpec } from './time.ts';

const week = (periods: WorkingHours['mon'], weekend: WorkingHours['sat'] = []): WorkingHours => ({
  mon: periods,
  tue: periods,
  wed: periods,
  thu: periods,
  fri: periods,
  sat: weekend,
  sun: weekend,
});

const office: CalendarSpec = {
  timeZone: 'Asia/Bangkok',
  workingHours: week([{ start: '08:30', end: '17:30' }]),
  holidays: new Set(),
};
const withHoliday: CalendarSpec = { ...office, holidays: new Set(['2027-03-02']) };
const lunch: CalendarSpec = {
  ...office,
  workingHours: week([
    { start: '08:30', end: '12:00' },
    { start: '13:00', end: '17:30' },
  ]),
};
const newYork: CalendarSpec = {
  timeZone: 'America/New_York',
  workingHours: week([{ start: '09:00', end: '17:00' }]),
  holidays: new Set(),
};
const allDay = [{ start: '00:00', end: '24:00' }];
const newYork24x7: CalendarSpec = { ...newYork, workingHours: week(allDay, allDay) };

/** Bangkok wall-clock time (UTC+7, no DST). 2027-03-01 is a Monday. */
const bkk = (local: string) => new Date(`${local}:00+07:00`);

describe('addBusinessMinutes', () => {
  it.each([
    ['inside one day', office, bkk('2027-03-01T09:00'), 30, bkk('2027-03-01T09:30')],
    ['overnight', office, bkk('2027-03-01T17:00'), 60, bkk('2027-03-02T09:00')],
    ['over the weekend', office, bkk('2027-03-05T17:00'), 60, bkk('2027-03-08T09:00')],
    ['started on a Saturday', office, bkk('2027-03-06T10:00'), 30, bkk('2027-03-08T09:00')],
    ['skips a holiday', withHoliday, bkk('2027-03-01T17:00'), 60, bkk('2027-03-03T09:00')],
    ['zero before opening', office, bkk('2027-03-01T06:00'), 0, bkk('2027-03-01T08:30')],
    ['three business days', office, bkk('2027-03-01T08:30'), 3 * 540, bkk('2027-03-03T17:30')],
    ['across a lunch break', lunch, bkk('2027-03-01T11:30'), 60, bkk('2027-03-01T13:30')],
    // DST starts Sunday 2027-03-14: Friday is UTC-5, Monday UTC-4.
    [
      'over a DST change (office hours)',
      newYork,
      new Date('2027-03-12T21:00:00Z'),
      120,
      new Date('2027-03-15T14:00:00Z'),
    ],
    [
      'over a DST change (24x7 counts real time)',
      newYork24x7,
      new Date('2027-03-13T17:00:00Z'),
      24 * 60,
      new Date('2027-03-14T17:00:00Z'),
    ],
  ])('%s', (_name, cal, start, minutes, due) => {
    expect(addBusinessMinutes(start, minutes, cal).toISOString()).toBe(due.toISOString());
  });

  it('fails on a calendar with no working time', () => {
    expect(() =>
      addBusinessMinutes(bkk('2027-03-01T09:00'), 1, { ...office, workingHours: week([]) }),
    ).toThrow('no working time');
  });
});

describe('businessMinutesBetween', () => {
  it.each([
    ['overnight', office, bkk('2027-03-01T17:00'), bkk('2027-03-02T09:00'), 60],
    ['over the weekend', office, bkk('2027-03-05T12:00'), bkk('2027-03-08T12:00'), 540],
    ['over a holiday', withHoliday, bkk('2027-03-01T09:00'), bkk('2027-03-03T09:00'), 540],
    ['lunch not counted', lunch, bkk('2027-03-01T11:00'), bkk('2027-03-01T14:00'), 120],
    ['all outside hours', office, bkk('2027-03-06T09:00'), bkk('2027-03-07T18:00'), 0],
    ['end before start', office, bkk('2027-03-02T09:00'), bkk('2027-03-01T09:00'), 0],
    [
      'short DST day',
      newYork24x7,
      new Date('2027-03-14T05:00:00Z'),
      new Date('2027-03-15T04:00:00Z'),
      23 * 60,
    ],
  ])('%s', (_name, cal, from, to, minutes) => {
    expect(businessMinutesBetween(from, to, cal)).toBe(minutes);
  });

  it('pause across days: due moves by the paused business time', () => {
    const start = bkk('2027-03-01T16:00');
    const due = addBusinessMinutes(start, 240, office); // Tue 11:00
    const paused = businessMinutesBetween(bkk('2027-03-01T17:00'), bkk('2027-03-02T10:00'), office);
    expect(paused).toBe(120);
    expect(addBusinessMinutes(start, 240 + paused, office)).toEqual(bkk('2027-03-02T13:00'));
    expect(due).toEqual(bkk('2027-03-02T11:00'));
  });
});
