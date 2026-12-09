import { describe, expect, it } from 'vitest';
import {
  budgetLineInputSchema,
  fiscalPeriodOf,
  fromCents,
  periodMonth,
  spreadEvenly,
  toCents,
} from './budget.ts';

describe('money', () => {
  it('converts between text and cents', () => {
    expect(toCents('1234.5')).toBe(123_450);
    expect(toCents('0.07')).toBe(7);
    expect(toCents('-5.50')).toBe(-550);
    expect(fromCents(123_450)).toBe('1234.50');
    expect(fromCents(-7)).toBe('-0.07');
    expect(toCents(fromCents(999_999_999_999_999))).toBe(999_999_999_999_999);
  });

  it('spreads evenly with the rest in period 12', () => {
    const parts = spreadEvenly(100_000);
    expect(parts).toHaveLength(12);
    expect(parts.slice(0, 11).every((p) => p === 8333)).toBe(true);
    expect(parts[11]).toBe(8337);
    expect(parts.reduce((a, b) => a + b, 0)).toBe(100_000);
  });

  it('line input needs periods that add up', () => {
    const base = { categoryId: 'c', departmentId: 'd', annualAmount: '120' };
    expect(budgetLineInputSchema.safeParse(base).success).toBe(true);
    const ok = { ...base, periods: Array.from({ length: 12 }, () => '10') };
    expect(budgetLineInputSchema.parse(ok).periods?.[0]).toBe('10.00');
    const bad = { ...base, periods: Array.from({ length: 12 }, () => '11') };
    expect(budgetLineInputSchema.safeParse(bad).success).toBe(false);
  });
});

describe('fiscal periods', () => {
  it('April start: FY named by its end year', () => {
    const at = (iso: string) => fiscalPeriodOf(new Date(iso), 4);
    expect(at('2026-04-01T00:00:00Z')).toEqual({ fiscalYear: 2027, period: 1 });
    expect(at('2026-12-31T23:59:59Z')).toEqual({ fiscalYear: 2027, period: 9 });
    expect(at('2027-03-31T00:00:00Z')).toEqual({ fiscalYear: 2027, period: 12 });
    expect(periodMonth(1, 4)).toBe(4);
    expect(periodMonth(12, 4)).toBe(3);
  });

  it('January start: FY is the calendar year', () => {
    expect(fiscalPeriodOf(new Date('2026-01-15T00:00:00Z'), 1)).toEqual({
      fiscalYear: 2026,
      period: 1,
    });
    expect(fiscalPeriodOf(new Date('2026-12-15T00:00:00Z'), 1)).toEqual({
      fiscalYear: 2026,
      period: 12,
    });
    expect(periodMonth(12, 1)).toBe(12);
  });
});
