import { describe, expect, it } from 'vitest';
import { DEFAULT_LOCALES_PATH, loadLocaleFiles, type LocaleFiles } from './files.ts';
import type { I18nRepository } from './repo.ts';
import { I18nService } from './service.ts';

const files: LocaleFiles = {
  languages: [
    { code: 'en', nativeName: 'English', englishName: 'English', direction: 'ltr' },
    { code: 'ar', nativeName: 'العربية', englishName: 'Arabic', direction: 'rtl' },
  ],
  resources: {
    en: {
      common: {
        hello: 'Hello {{name}}',
        only: 'English only',
        tickets_one: '{{count}} ticket',
        tickets_other: '{{count}} tickets',
      },
      errors: { not_found: 'Not found' },
    },
    ar: { common: { hello: 'مرحبا {{name}}' } },
  },
};

function fakeRepo(): I18nRepository {
  return {
    enabledLanguages: () => Promise.resolve([{ code: 'th', isDefault: false }]),
    uiMessages: () =>
      Promise.resolve([
        { locale: 'th', namespace: 'common', key: 'hello', value: 'สวัสดี {{name}}' },
        { locale: 'en', namespace: 'common', key: 'only', value: 'Changed by admin' },
      ]),
  } as unknown as I18nRepository;
}

describe('I18nService', () => {
  it('translates with variables and plurals, falling back to English', async () => {
    const i18n = await I18nService.create(files);
    expect(i18n.t('en', 'common:hello', { name: 'Ann' })).toBe('Hello Ann');
    expect(i18n.t('ar', 'common:hello', { name: 'Ann' })).toBe('مرحبا Ann');
    expect(i18n.t('ar', 'common:only')).toBe('English only');
    expect(i18n.t('en', 'common:tickets', { count: 1 })).toBe('1 ticket');
    expect(i18n.t('en', 'common:tickets', { count: 3 })).toBe('3 tickets');
    expect(i18n.t('en', 'common:missing.key')).toBe('missing.key');
    expect(i18n.t('en', 'common:hello', { name: '<b>' })).toBe('Hello <b>'); // not escaped here
    expect(i18n.direction('ar')).toBe('rtl');
    expect(i18n.direction('th')).toBe('ltr');
  });

  it('resolves user preference → candidates → org default → English', async () => {
    const i18n = await I18nService.create(files);
    expect(i18n.resolve(['ar-EG', 'en'])).toBe('ar');
    expect(i18n.resolve(['fr'], 'ar')).toBe('ar');
    expect(i18n.resolve(['fr'], 'de')).toBe('en');
    expect(i18n.resolve([null])).toBe('en');
  });

  it('adds admin languages and UI text from the database', async () => {
    const i18n = await I18nService.create(files);
    expect(i18n.resolve(['th'])).toBe('en');
    await i18n.loadFromDatabase(fakeRepo());
    expect(i18n.available()).toEqual(['en', 'ar', 'th']);
    expect(i18n.resolve(['th-TH'])).toBe('th');
    expect(i18n.t('th', 'common:hello', { name: 'สมชาย' })).toBe('สวัสดี สมชาย');
    expect(i18n.t('th', 'errors:not_found')).toBe('Not found');
    expect(i18n.t('en', 'common:only')).toBe('Changed by admin');
  });

  it('refuses to start without English', async () => {
    await expect(I18nService.create({ languages: [], resources: { th: {} } })).rejects.toThrow(
      /locales\/en/,
    );
  });

  it('loads the real locale files', async () => {
    const i18n = await I18nService.create(loadLocaleFiles(DEFAULT_LOCALES_PATH));
    expect(i18n.t('en', 'errors:not_found')).toMatch(/could not find/);
    expect(i18n.exists('en', 'email:passwordReset.subject')).toBe(true);
  });
});
