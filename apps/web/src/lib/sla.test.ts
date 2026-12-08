import { describe, expect, it } from 'vitest';
import { formatDayHours, parseDayHours } from './sla.ts';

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
