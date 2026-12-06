import { describe, expect, it } from 'vitest';
import { ERROR_CODES, isErrorCode } from './errors.ts';
import {
  compareCatalogues,
  flattenCatalogue,
  matchLocale,
  parseAcceptLanguage,
  placeholdersOf,
  pluralBase,
} from './i18n.ts';

describe('catalogues', () => {
  it('flattens nested messages and reports non-string leaves', () => {
    const { messages, errors } = flattenCatalogue({
      a: { b: 'x', c: { d: 'y' } },
      e: 'z',
      n: 1,
      l: [],
    });
    expect(messages).toEqual({ 'a.b': 'x', 'a.c.d': 'y', e: 'z' });
    expect(errors).toEqual([
      'n: expected a string or an object',
      'l: expected a string or an object',
    ]);
  });

  it('finds variables, ignoring formatting and unescape markers', () => {
    expect(
      placeholdersOf('Hi {{name}}, {{ count }} new, {{- url}} {{date, datetime}} $t(common:x)'),
    ).toEqual(['$t(common:x)', 'count', 'date', 'name', 'url']);
    expect(placeholdersOf('no variables')).toEqual([]);
  });

  it('strips plural suffixes', () => {
    expect(pluralBase('ticketCount_other')).toBe('ticketCount');
    expect(pluralBase('ticketCount_few')).toBe('ticketCount');
    expect(pluralBase('my_other_key.name')).toBe('my_other_key.name');
  });

  it('compares a translation with English by plural base and variables', () => {
    const en = {
      greeting: 'Hello {{name}}',
      tickets_one: '{{count}} ticket',
      tickets_other: '{{count}} tickets',
      bye: 'Bye',
    };
    const th = { greeting: 'สวัสดี {{user}}', tickets_other: '{{count}} รายการ', old: 'เก่า' };
    expect(compareCatalogues(en, th)).toEqual({
      missing: ['bye'],
      extra: ['old'],
      placeholderMismatch: ['greeting'],
    });
  });
});

describe('locale negotiation', () => {
  it('parses Accept-Language by quality and order', () => {
    expect(parseAcceptLanguage('th-TH,th;q=0.9,en;q=0.5,ja;q=0.9,*;q=0.1,fr;q=0')).toEqual([
      'th-TH',
      'th',
      'ja',
      'en',
    ]);
    expect(parseAcceptLanguage(undefined)).toEqual([]);
    expect(parseAcceptLanguage('')).toEqual([]);
  });

  it('matches exact codes first, then the base language', () => {
    expect(matchLocale(['th-TH', 'en'], ['en', 'th'])).toBe('th');
    expect(matchLocale(['pt-BR'], ['en', 'pt-BR', 'pt'])).toBe('pt-BR');
    expect(matchLocale([null, undefined, 'JA'], ['en', 'ja'])).toBe('ja');
    expect(matchLocale(['fr'], ['en'])).toBeUndefined();
  });
});

describe('error codes', () => {
  it('are unique snake_case strings', () => {
    expect(new Set(ERROR_CODES).size).toBe(ERROR_CODES.length);
    for (const code of ERROR_CODES) expect(code).toMatch(/^[a-z]+(_[a-z]+)*$/);
    expect(isErrorCode('not_found')).toBe(true);
    expect(isErrorCode('fst_err_ctp_invalid_media_type')).toBe(false);
  });
});
