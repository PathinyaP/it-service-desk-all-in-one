import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  containsInsensitive,
  escapeLikeWildcards,
  parseJsonText,
  searchWhere,
  toJsonText,
} from './base.ts';

describe('search helpers', () => {
  it('adds mode: insensitive only on PostgreSQL', () => {
    expect(containsInsensitive('postgresql', 'vpn')).toEqual({
      contains: 'vpn',
      mode: 'insensitive',
    });
    expect(containsInsensitive('sqlite', 'vpn')).toEqual({ contains: 'vpn' });
    expect(containsInsensitive('sqlserver', 'vpn')).toEqual({ contains: 'vpn' });
  });

  it('escapes LIKE wildcards per provider', () => {
    expect(escapeLikeWildcards('postgresql', '100%_a\\b')).toBe('100\\%\\_a\\\\b');
    expect(escapeLikeWildcards('sqlserver', '100%_[x]')).toBe('100[%][_][[]x]');
    expect(escapeLikeWildcards('sqlite', '100%')).toBe('100%');
  });

  it('builds an OR over the fields with a trimmed term', () => {
    expect(searchWhere('sqlite', ['title', 'number'], '  printer ')).toEqual({
      OR: [{ title: { contains: 'printer' } }, { number: { contains: 'printer' } }],
    });
  });
});

describe('JSON text columns', () => {
  it('round-trips and validates', () => {
    const schema = z.object({ a: z.number() });
    expect(parseJsonText(toJsonText({ a: 1 }), schema)).toEqual({ a: 1 });
    expect(() => parseJsonText(toJsonText({ a: 'x' }), schema)).toThrow();
  });
});
