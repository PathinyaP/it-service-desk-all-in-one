import { afterEach, describe, expect, it } from 'vitest';
import { i18n, loadUiText, t } from './i18n.ts';

afterEach(async () => {
  i18n.removeResourceBundle('th', 'common');
  await i18n.changeLanguage('en');
});

describe('t()', () => {
  it('returns the English text for a namespaced key', () => {
    expect(t('common:app.name')).toBe('IT Desk');
    expect(t('errors:invalid_credentials')).toBe('Email or password is incorrect.');
  });

  it('interpolates values without HTML-escaping them (React escapes)', () => {
    expect(t('common:shell.welcome', { name: 'สมชาย & <b>' })).toBe('Welcome, สมชาย & <b>.');
  });

  it('falls back to the key when it is missing', () => {
    expect(t('common:app.missing.key')).toBe('app.missing.key');
  });
});

describe('loadUiText()', () => {
  it('switches language; untranslated keys fall back to English', async () => {
    await loadUiText('th', (locale, namespace) =>
      Promise.resolve(
        locale === 'th' && namespace === 'common' ? { app: { name: 'ไอทีเดสก์' } } : {},
      ),
    );
    expect(i18n.language).toBe('th');
    expect(t('common:app.name')).toBe('ไอทีเดสก์');
    expect(t('errors:invalid_credentials')).toBe('Email or password is incorrect.');
  });

  it('admin overrides of English replace the bundled text', async () => {
    await loadUiText('en', (_locale, namespace) =>
      Promise.resolve(namespace === 'common' ? { app: { name: 'Help Desk' } } : {}),
    );
    expect(t('common:app.name')).toBe('Help Desk');
    i18n.addResourceBundle('en', 'common', { app: { name: 'IT Desk' } }, true, true);
  });

  it('keeps the bundled text when the API fails', async () => {
    await loadUiText('th', () => Promise.reject(new Error('offline')));
    expect(t('common:app.name')).toBe('IT Desk');
  });
});
