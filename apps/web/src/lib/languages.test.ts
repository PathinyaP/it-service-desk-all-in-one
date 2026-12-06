import { describe, expect, it } from 'vitest';
import { bundledLanguages, chooseLocale, directionOf, showLanguageSwitcher } from './languages.ts';

const list = {
  languages: [
    { code: 'en', nativeName: 'English', englishName: 'English', direction: 'ltr' as const },
    { code: 'th', nativeName: 'ไทย', englishName: 'Thai', direction: 'ltr' as const },
    { code: 'ar', nativeName: 'العربية', englishName: 'Arabic', direction: 'rtl' as const },
  ],
  defaultLocale: 'th',
};

describe('chooseLocale()', () => {
  it('device choice → user preference → browser → organisation default', () => {
    expect(chooseLocale({ stored: 'ar', userLocale: 'th', browser: ['en'] }, list)).toBe('ar');
    expect(chooseLocale({ stored: null, userLocale: 'th', browser: ['en'] }, list)).toBe('th');
    expect(chooseLocale({ stored: null, browser: ['fr-FR', 'en-GB'] }, list)).toBe('en');
    expect(chooseLocale({ stored: null, browser: ['fr-FR'] }, list)).toBe('th');
  });

  it('ignores languages that are not available (e.g. disabled since chosen)', () => {
    expect(chooseLocale({ stored: 'ja', userLocale: 'th-TH', browser: [] }, list)).toBe('th');
    expect(chooseLocale({ stored: 'ja', browser: [] }, { ...list, defaultLocale: 'ja' })).toBe(
      'en',
    );
  });
});

describe('languages', () => {
  it('the switcher needs two or more languages; V1 ships English only', () => {
    expect(showLanguageSwitcher(bundledLanguages().languages)).toBe(false);
    expect(showLanguageSwitcher(list.languages)).toBe(true);
  });

  it('direction comes from the language', () => {
    expect(directionOf('ar', list)).toBe('rtl');
    expect(directionOf('th', list)).toBe('ltr');
    expect(directionOf('xx', list)).toBe('ltr');
  });
});
