import { parseCsvRecords, USER_IMPORT_COLUMNS } from '@itdesk/shared';
import { describe, expect, it } from 'vitest';
import { groupByModule, importTemplate, pageCount, toSearchParams } from './admin.ts';

describe('admin helpers', () => {
  it('builds a query string from set values only', () => {
    expect(toSearchParams({ search: 'som chai', page: 2, active: undefined, roleId: '' })).toBe(
      '?search=som+chai&page=2',
    );
    expect(toSearchParams({})).toBe('');
  });

  it('counts pages', () => {
    expect(pageCount(0, 50)).toBe(1);
    expect(pageCount(51, 50)).toBe(2);
  });

  it('the import template has every column and parses', () => {
    const { header, records } = parseCsvRecords(importTemplate());
    expect(header).toEqual([...USER_IMPORT_COLUMNS]);
    expect(records[0]?.values.email).toBe('somchai@example.com');
  });

  it('groups by module in first-seen order', () => {
    expect(
      groupByModule([
        { key: 'a', module: 'x' },
        { key: 'b', module: 'y' },
        { key: 'c', module: 'x' },
      ]).map(([module, items]) => [module, items.map((i) => i.key)]),
    ).toEqual([
      ['x', ['a', 'c']],
      ['y', ['b']],
    ]);
  });
});
