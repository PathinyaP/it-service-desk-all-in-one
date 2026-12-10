import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { toXlsx } from './table-export.ts';

describe('toXlsx', () => {
  it('writes numbers as numbers and keeps codes and formulas as text', async () => {
    const file = await toXlsx([
      ['tag', 'cost', 'note'],
      ['00123', '1500.50', '=SUM(A1)'],
    ]);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(file as unknown as ArrayBuffer);
    const row = workbook.worksheets[0]?.getRow(2);
    expect(row?.getCell(1).value).toBe('00123');
    expect(row?.getCell(2).value).toBe(1500.5);
    expect(row?.getCell(3).value).toBe('=SUM(A1)');
    expect(workbook.worksheets[0]?.getRow(1).font.bold).toBe(true);
  });
});
