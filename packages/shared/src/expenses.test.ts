import { describe, expect, it } from 'vitest';
import { expenseCreateSchema, parseImportDate, toBaseCents } from './expenses.ts';

describe('expense helpers', () => {
  it('converts net to base currency, rounding half up', () => {
    expect(toBaseCents(10_000, '1')).toBe(10_000);
    expect(toBaseCents(10_000, '35.25')).toBe(352_500);
    expect(toBaseCents(1, '0.5')).toBe(1); // 0.5 cent rounds up
    expect(toBaseCents(333, '0.333333')).toBe(111);
  });

  it('reads ISO and day-first dates, rejects impossible ones', () => {
    expect(parseImportDate('2026-04-01')).toBe('2026-04-01');
    expect(parseImportDate('2026-04-01T00:00:00.000Z')).toBe('2026-04-01');
    expect(parseImportDate('5/4/2026')).toBe('2026-04-05');
    expect(parseImportDate('05.04.2026')).toBe('2026-04-05');
    expect(parseImportDate('31/02/2026')).toBeNull();
    expect(parseImportDate('April 5')).toBeNull();
  });

  it('needs both fiscal year and period, or neither', () => {
    const base = {
      expenseDate: '2026-04-05',
      description: 'Licence',
      categoryId: 'c',
      departmentId: 'd',
      amountNet: '100',
    };
    expect(expenseCreateSchema.safeParse(base).success).toBe(true);
    expect(expenseCreateSchema.safeParse({ ...base, fiscalYear: 2027 }).success).toBe(false);
    expect(expenseCreateSchema.parse({ ...base, currency: 'usd' }).currency).toBe('USD');
  });
});
