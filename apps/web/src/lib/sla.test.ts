import { describe, expect, it } from 'vitest';
import { clockChip, formatDayHours, formatDuration, headlineClock, parseDayHours } from './sla.ts';

describe('day hours text', () => {
  it.each([
    ['', []],
    [
      '8:30-12:00, 13:00 - 17:30',
      [
        { start: '08:30', end: '12:00' },
        { start: '13:00', end: '17:30' },
      ],
    ],
    ['00:00-24:00', [{ start: '00:00', end: '24:00' }]],
    ['9-17', null],
    ['08:30', null],
  ])('parses %j', (text, periods) => {
    expect(parseDayHours(text)).toEqual(periods);
  });

  it('round-trips', () => {
    const text = '08:30-12:00, 13:00-17:30';
    expect(formatDayHours(parseDayHours(text) ?? [])).toBe(text);
  });
});

describe('SLA chips', () => {
  const now = new Date('2027-03-01T10:00:00Z');
  const base = {
    metric: 'RESOLUTION' as const,
    dueAt: '2027-03-01T12:15:00.000Z',
    stoppedAt: null,
    pausedAt: null,
    warned: false,
    breached: false,
  };

  it.each([
    [base, { tone: 'good', kind: 'left', minutes: 135 }],
    [
      { ...base, warned: true },
      { tone: 'warn', kind: 'left', minutes: 135 },
    ],
    [
      { ...base, dueAt: '2027-03-01T09:30:00.000Z' },
      { tone: 'bad', kind: 'overdue', minutes: 30 },
    ],
    [
      { ...base, pausedAt: '2027-03-01T09:00:00.000Z' },
      { tone: 'neutral', kind: 'paused', minutes: 0 },
    ],
    [
      { ...base, stoppedAt: '2027-03-01T09:00:00.000Z' },
      { tone: 'good', kind: 'met', minutes: 0 },
    ],
    [
      { ...base, stoppedAt: '2027-03-01T09:00:00.000Z', breached: true },
      { tone: 'bad', kind: 'missed', minutes: 0 },
    ],
  ])('%j', (clock, chip) => {
    expect(clockChip(clock, now)).toEqual(chip);
  });

  it('headline is the running clock due first', () => {
    const response = {
      ...base,
      metric: 'FIRST_RESPONSE' as const,
      dueAt: '2027-03-01T10:30:00.000Z',
    };
    expect(headlineClock([base, response])).toBe(response);
    const met = { ...response, stoppedAt: '2027-03-01T09:00:00.000Z' };
    expect(headlineClock([met, base])).toBe(base);
    expect(headlineClock([])).toBeNull();
  });

  it('formats durations', () => {
    expect([45, 135, 3 * 1440 + 120].map(formatDuration)).toEqual(['45m', '2h 15m', '3d 2h']);
  });
});
