import type { Category } from '@itdesk/shared';
import { describe, expect, it } from 'vitest';
import { categoryOptions, categoryPath, parseCodes } from './servicedesk.ts';

const cat = (id: string, parentId: string | null, name: string, isActive = true): Category => ({
  id,
  parentId,
  name,
  description: null,
  icon: null,
  defaultTeamId: null,
  sortOrder: 0,
  isActive,
  identityCheckRequired: false,
  depth: 1,
});

describe('categories', () => {
  const list = [
    cat('a', null, 'Hardware'),
    cat('b', 'a', 'Laptop'),
    cat('c', 'b', 'Battery', false),
  ];
  it('builds the path', () => {
    expect(categoryPath(list, 'c')).toBe('Hardware › Laptop › Battery');
    expect(categoryPath(list, null)).toBe('');
  });
  it('offers active ones, keeping the current inactive one', () => {
    expect(categoryOptions(list).map(([id]) => id)).toEqual(['a', 'b']);
    expect(categoryOptions(list, 'c').map(([id]) => id)).toEqual(['a', 'b', 'c']);
  });
});

describe('parseCodes', () => {
  it('normalises the list', () => {
    expect(parseCodes('fixed, no fault found\nFIXED,,other')).toEqual([
      'FIXED',
      'NO_FAULT_FOUND',
      'OTHER',
    ]);
  });
});
