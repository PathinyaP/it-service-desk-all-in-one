import { describe, expect, it } from 'vitest';
import { t } from './i18n.ts';

describe('t()', () => {
  it('returns the English text for a namespaced key', () => {
    expect(t('common:app.name')).toBe('IT Desk');
    expect(t('errors:invalid_credentials')).toBe('Email or password is incorrect.');
  });

  it('interpolates values', () => {
    expect(t('common:shell.welcome', { name: 'สมชาย' })).toBe('Welcome, สมชาย.');
  });

  it('falls back to the key when missing or without a namespace', () => {
    expect(t('common:app.missing.key')).toBe('common:app.missing.key');
    expect(t('app.name')).toBe('app.name');
  });
});
