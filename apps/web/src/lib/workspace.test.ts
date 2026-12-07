import { describe, expect, it } from 'vitest';
import { isTyping, neighbour, viewQuery } from './workspace.ts';

describe('viewQuery', () => {
  it('filters my and unassigned active tickets', () => {
    expect(viewQuery('mine', 'u1')).toEqual({
      assigneeId: 'u1',
      statusCategory: 'NEW,OPEN,PENDING',
    });
    expect(viewQuery('unassigned', 'u1')).toEqual({
      assigneeId: 'none',
      statusCategory: 'NEW,OPEN,PENDING',
    });
    expect(viewQuery('all', 'u1')).toEqual({});
  });
});

describe('neighbour', () => {
  const ids = ['a', 'b', 'c'];
  it('moves and stops at the ends', () => {
    expect(neighbour(ids, undefined, 1)).toBe('a');
    expect(neighbour(ids, 'a', 1)).toBe('b');
    expect(neighbour(ids, 'c', 1)).toBe('c');
    expect(neighbour(ids, 'a', -1)).toBe('a');
    expect(neighbour(ids, 'gone', -1)).toBe('a');
    expect(neighbour([], 'a', 1)).toBeUndefined();
  });
});

describe('isTyping', () => {
  it('ignores non-elements (tests run without a DOM)', () => {
    expect(isTyping(null)).toBe(false);
  });
});
