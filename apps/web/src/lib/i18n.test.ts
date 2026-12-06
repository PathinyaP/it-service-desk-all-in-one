import { describe, expect, it } from 'vitest';
import { t } from './i18n.ts';

describe('t()', () => {
  it('returns the English text for a key', () => {
    expect(t('app.name')).toBe('IT Desk');
  });

  it('interpolates values', () => {
    expect(t('app.status.ok', { version: '1.2.3' })).toBe('Server is running (version 1.2.3)');
  });

  it('falls back to the key when missing', () => {
    expect(t('app.missing.key')).toBe('app.missing.key');
  });
});
