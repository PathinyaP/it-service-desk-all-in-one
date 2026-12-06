import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ERROR_CODES } from '@itdesk/shared';
import { describe, expect, it } from 'vitest';
import { checkLocales, type CodeKeyGroup } from './i18n-check-lib.ts';

const allErrors = Object.fromEntries(ERROR_CODES.map((code) => [code, code]));

function fixture(options: {
  meta?: string[];
  en?: Record<string, unknown>;
  th?: Record<string, unknown>;
  source?: string;
  raw?: Record<string, string>;
  groups?: CodeKeyGroup[];
}) {
  const root = mkdtempSync(join(tmpdir(), 'itdesk-i18n-'));
  const locales = join(root, 'locales');
  const src = join(root, 'src');
  mkdirSync(src, { recursive: true });
  const languages = (options.meta ?? ['en']).map((code) => ({
    code,
    nativeName: code,
    englishName: code,
    direction: 'ltr',
  }));
  mkdirSync(locales, { recursive: true });
  writeFileSync(join(locales, '_meta.json'), JSON.stringify({ languages }));
  for (const [locale, namespaces] of Object.entries({ en: options.en, th: options.th })) {
    if (!namespaces) continue;
    mkdirSync(join(locales, locale), { recursive: true });
    for (const [namespace, content] of Object.entries(namespaces)) {
      writeFileSync(join(locales, locale, `${namespace}.json`), JSON.stringify(content));
    }
  }
  for (const [path, content] of Object.entries(options.raw ?? {}))
    writeFileSync(join(locales, path), content);
  writeFileSync(join(src, 'code.ts'), options.source ?? '');
  return checkLocales(locales, [src], options.groups ?? []);
}

describe('i18n:check', () => {
  it('passes a complete catalogue, warning about unused and untranslated keys', () => {
    const result = fixture({
      meta: ['en', 'th'],
      en: { errors: allErrors, common: { used: 'Used {{n}}', spare: 'Spare' } },
      th: { common: { used: 'ใช้ {{n}}', stale: 'เก่า' } },
      source: "t('common:used', { n: 1 }); const dynamic = `errors:${code}`;",
    });
    expect(result.errors).toEqual([]);
    expect(result.warnings.join('\n')).toContain('unused key(s): common:spare');
    expect(result.warnings.join('\n')).toContain('th/common: 1 untranslated: spare');
    expect(result.warnings.join('\n')).toContain('th/common: 1 not in English: stale');
    expect(result.warnings.join('\n')).toContain('th/errors:');
  });

  it('fails on keys used in code but missing in English', () => {
    const result = fixture({
      en: { errors: allErrors, common: {} },
      source: `t("common:nope.key")`,
    });
    expect(result.errors).toEqual([expect.stringContaining('"common:nope.key" is used in')]);
  });

  it('fails when errors.json and ERROR_CODES differ', () => {
    const rest = Object.fromEntries(
      Object.entries(allErrors).filter(([code]) => code !== 'not_found'),
    );
    const result = fixture({ en: { errors: { ...rest, made_up: 'x' } } });
    expect(result.errors).toEqual([
      'en/errors.json: missing error code "not_found"',
      'en/errors.json: "made_up" is not an error code (ERROR_CODES)',
    ]);
  });

  it('fails on different variables, broken JSON and unlisted languages', () => {
    const mismatch = fixture({
      meta: ['en', 'th'],
      en: { errors: allErrors, common: { hi: 'Hi {{name}}' } },
      th: { common: { hi: 'สวัสดี {{nome}}' } },
      source: "t('common:hi')",
    });
    expect(mismatch.errors).toEqual(['th/common: "hi" uses different {{variables}} than English']);

    const broken = fixture({ en: { errors: allErrors }, raw: { 'en/common.json': '{ "a": ' } });
    expect(broken.errors[0]).toMatch(/common\.json/);

    const unlisted = fixture({ en: { errors: allErrors }, th: { common: {} } });
    expect(unlisted.errors).toEqual(['locales/th/ is not listed in _meta.json']);

    const badShape = fixture({ en: { errors: allErrors, common: { list: ['a'] }, extra: {} } });
    expect(badShape.errors).toEqual([
      'en/common.json: list: expected a string or an object',
      'en/extra.json: unknown namespace (use one of common, portal, agent, admin, email, errors, validation)',
    ]);
  });

  it('requires every key of a code-key group and never reports them unused', () => {
    const result = fixture({
      en: { errors: allErrors, admin: { permission: { 'ticket.read': 'Read tickets' } } },
      groups: [{ prefix: 'admin:permission.', keys: ['ticket.read', 'ticket.write'] }],
    });
    expect(result.errors).toEqual(['en/admin.json: missing "permission.ticket.write"']);
    expect(result.warnings).toEqual([]);
  });
});
