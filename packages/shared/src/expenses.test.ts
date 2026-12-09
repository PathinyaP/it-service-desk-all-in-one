import { describe, expect, it } from 'vitest';
import {
  addMonths,
  chargeInMonth,
  expenseCreateSchema,
  parseImportDate,
  recurringCostInputSchema,
  renewalAfter,
  toBaseCents,
} from './expenses.ts';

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

describe('recurring cost dates', () => {
  it('adds months, keeping the day or using the month end', () => {
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2028-01-31', 1)).toBe('2028-02-29');
    expect(addMonths('2026-11-15', 3)).toBe('2027-02-15');
    expect(addMonths('2026-03-31', -1)).toBe('2026-02-28');
  });

  it('moves a renewal date by whole terms past today, without drifting', () => {
    expect(renewalAfter('2026-01-31', 'MONTHLY', '2026-03-31')).toBe('2026-04-30');
    expect(renewalAfter('2026-01-31', 'MONTHLY', '2026-04-30')).toBe('2026-05-31');
    expect(renewalAfter('2026-06-01', 'YEARLY', '2026-06-01')).toBe('2027-06-01');
    expect(renewalAfter('2027-06-01', 'YEARLY', '2026-06-01')).toBe('2027-06-01');
  });

  it('finds the charge of this month', () => {
    expect(chargeInMonth('2026-01-10', 'MONTHLY', '2026-03-12', null)).toBe('2026-03-10');
    expect(chargeInMonth('2026-01-10', 'MONTHLY', '2026-03-09', null)).toBeNull(); // not yet
    expect(chargeInMonth('2026-01-10', 'QUARTERLY', '2026-04-30', null)).toBe('2026-04-10');
    expect(chargeInMonth('2026-01-10', 'QUARTERLY', '2026-05-30', null)).toBeNull();
    expect(chargeInMonth('2026-01-31', 'MONTHLY', '2026-02-28', null)).toBe('2026-02-28');
    expect(chargeInMonth('2026-05-01', 'MONTHLY', '2026-04-20', null)).toBeNull(); // not started
    expect(chargeInMonth('2026-01-10', 'MONTHLY', '2026-03-12', '2026-02-28')).toBeNull(); // ended
  });

  it('refuses an end before the start', () => {
    const base = {
      name: 'M365',
      categoryId: 'c',
      departmentId: 'd',
      amount: '100',
      frequency: 'MONTHLY',
      startDate: '2026-04-01',
      nextRenewalDate: '2027-04-01',
    };
    expect(recurringCostInputSchema.parse({ ...base, endDate: '' }).endDate).toBeNull();
    expect(recurringCostInputSchema.safeParse({ ...base, endDate: '2026-03-31' }).success).toBe(
      false,
    );
  });
});
