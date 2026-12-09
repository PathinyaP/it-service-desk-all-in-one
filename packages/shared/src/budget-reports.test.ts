import { describe, expect, it } from 'vitest';
import { fiscalPeriodOf } from './budget.ts';
import { chargesBetween, elapsedPeriods, fiscalYearRange, usedPercent } from './budget-reports.ts';

describe('fiscal year maths', () => {
  it('names the year by its end and numbers periods from the start month', () => {
    expect(fiscalPeriodOf(new Date('2026-04-01T00:00:00Z'), 4)).toEqual({
      fiscalYear: 2027,
      period: 1,
    });
    expect(fiscalPeriodOf(new Date('2027-03-31T00:00:00Z'), 4)).toEqual({
      fiscalYear: 2027,
      period: 12,
    });
    expect(fiscalPeriodOf(new Date('2026-12-09T00:00:00Z'), 1)).toEqual({
      fiscalYear: 2026,
      period: 12,
    });
    expect(fiscalPeriodOf(new Date('2026-10-01T00:00:00Z'), 10)).toEqual({
      fiscalYear: 2027,
      period: 1,
    });
  });

  it('gives the first and last day of a fiscal year', () => {
    expect(fiscalYearRange(2027, 4)).toEqual(['2026-04-01', '2027-03-31']);
    expect(fiscalYearRange(2026, 1)).toEqual(['2026-01-01', '2026-12-31']);
    expect(fiscalYearRange(2028, 3)).toEqual(['2027-03-01', '2028-02-29']);
  });

  it('counts the periods that have started', () => {
    expect(elapsedPeriods(2027, 4, '2026-12-09')).toBe(9);
    expect(elapsedPeriods(2026, 4, '2026-12-09')).toBe(12);
    expect(elapsedPeriods(2028, 4, '2026-12-09')).toBe(0);
    expect(elapsedPeriods(2026, 1, '2026-01-31')).toBe(1);
  });
});

describe('report helpers', () => {
  it('rounds the used share to one decimal, null without budget', () => {
    expect(usedPercent(3333, 10_000)).toBe(33.3);
    expect(usedPercent(12_000, 10_000)).toBe(120);
    expect(usedPercent(100, 0)).toBeNull();
  });

  it('lists charges in a window, stopping at the end date', () => {
    expect(chargesBetween('2026-01-31', 'MONTHLY', '2026-03-01', '2026-05-31', null)).toEqual([
      '2026-03-31',
      '2026-04-30',
      '2026-05-31',
    ]);
    expect(
      chargesBetween('2026-01-15', 'QUARTERLY', '2026-01-16', '2027-01-15', '2026-10-15'),
    ).toEqual(['2026-04-15', '2026-07-15', '2026-10-15']);
    expect(chargesBetween('2027-01-01', 'YEARLY', '2026-01-01', '2026-12-31', null)).toEqual([]);
  });
});
