import { describe, expect, it } from 'vitest';
import { filterCanned, placeholderList } from './canned.ts';

describe('filterCanned', () => {
  const items = [{ title: 'Password reset' }, { title: 'Printer jam' }];
  it('matches titles case-insensitively', () => {
    expect(filterCanned(items, 'PRINT')).toEqual([{ title: 'Printer jam' }]);
    expect(filterCanned(items, '  ')).toHaveLength(2);
  });
});

describe('placeholderList', () => {
  it('lists the placeholders in braces', () => {
    expect(placeholderList()).toContain('{{ticket.number}}');
  });
});
