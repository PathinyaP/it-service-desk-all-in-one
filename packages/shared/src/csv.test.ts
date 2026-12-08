import { describe, expect, it } from 'vitest';
import { CsvError, detectSeparator, parseCsv, parseCsvRecords, toCsv } from './csv.ts';
import { roleKeyFromName } from './roles.ts';
import { isValidTimeZone } from './org.ts';

describe('parseCsv', () => {
  it('reads plain rows with LF or CRLF and skips blank lines', () => {
    expect(parseCsv('a,b\r\n1,2\n\n3,4\n')).toEqual([
      { line: 1, cells: ['a', 'b'] },
      { line: 2, cells: ['1', '2'] },
      { line: 4, cells: ['3', '4'] },
    ]);
  });

  it('handles quotes, escaped quotes, separators and line breaks inside quotes', () => {
    const rows = parseCsv('name,note\n"Doe, Jane","say ""hi""\nthere"\nx,y');
    expect(rows).toEqual([
      { line: 1, cells: ['name', 'note'] },
      { line: 2, cells: ['Doe, Jane', 'say "hi"\nthere'] },
      { line: 4, cells: ['x', 'y'] },
    ]);
  });

  it('drops a BOM, keeps empty cells and Thai text', () => {
    expect(parseCsv('﻿a,b,c\nสมชาย,,x')).toEqual([
      { line: 1, cells: ['a', 'b', 'c'] },
      { line: 2, cells: ['สมชาย', '', 'x'] },
    ]);
  });

  it('detects ; as separator (Excel in many locales)', () => {
    expect(detectSeparator('email;displayName\na@b;"x,y"')).toBe(';');
    expect(parseCsv('email;name\na@b.c;"x;y"')[1]?.cells).toEqual(['a@b.c', 'x;y']);
    expect(detectSeparator('email,name')).toBe(',');
  });

  it('rejects broken quoting with the line number', () => {
    expect(() => parseCsv('a\n"open')).toThrow(CsvError);
    expect(() => parseCsv('a\nab"c"')).toThrow(/quote/);
    try {
      parseCsv('a\nb\n"x"y');
    } catch (error) {
      expect((error as CsvError).line).toBe(3);
    }
  });
});

describe('parseCsvRecords', () => {
  it('maps cells to trimmed header names; missing cells are empty', () => {
    expect(parseCsvRecords(' email , name \n a@b.c \n')).toEqual({
      header: ['email', 'name'],
      records: [{ line: 2, values: { email: 'a@b.c', name: '' } }],
    });
    expect(parseCsvRecords('')).toEqual({ header: [], records: [] });
  });
});

describe('helpers', () => {
  it('roleKeyFromName makes an ASCII key', () => {
    expect(roleKeyFromName('Service Desk – Level 2', 'ab12')).toBe(
      'custom_service_desk_level_2_ab12',
    );
    expect(roleKeyFromName('ผู้ดูแล', 'ab12')).toBe('custom_ab12');
  });

  it('isValidTimeZone knows IANA zones', () => {
    expect(isValidTimeZone('Asia/Bangkok')).toBe(true);
    expect(isValidTimeZone('UTC')).toBe(true);
    expect(isValidTimeZone('Mars/Olympus')).toBe(false);
  });
});

describe('toCsv', () => {
  it('quotes when needed, guards formulas, and reads back with parseCsv', () => {
    const text = toCsv([
      ['tag', 'note'],
      ['A-1', 'say "hi", ok'],
      ['=1+1', 'สมชาย\nline 2'],
    ]);
    expect(text.startsWith('﻿')).toBe(true);
    expect(parseCsv(text).map((row) => row.cells)).toEqual([
      ['tag', 'note'],
      ['A-1', 'say "hi", ok'],
      ["'=1+1", 'สมชาย\nline 2'],
    ]);
  });
});
