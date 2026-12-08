import { describe, expect, it } from 'vitest';
import { historySubject } from './access.ts';

describe('historySubject', () => {
  it('joins account and role names, else the name', () => {
    expect(historySubject({ accountName: 'jdoe', roleName: 'Admin' })).toBe('jdoe · Admin');
    expect(historySubject({ name: 'SAP' })).toBe('SAP');
    expect(historySubject({ changes: {} })).toBe('');
    expect(historySubject(null)).toBe('');
  });
});
