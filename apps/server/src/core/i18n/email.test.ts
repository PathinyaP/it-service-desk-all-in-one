import { describe, expect, it } from 'vitest';
import { EmailRenderer, escapeHtml } from './email.ts';
import { DEFAULT_LOCALES_PATH, loadLocaleFiles } from './files.ts';
import { I18nService } from './service.ts';

async function renderer(orgName = 'ฝ่ายไอที & Co') {
  const files = loadLocaleFiles(DEFAULT_LOCALES_PATH);
  files.languages.push({ code: 'th', nativeName: 'ไทย', englishName: 'Thai', direction: 'ltr' });
  files.resources.th = { email: { passwordReset: { subject: 'ตั้งรหัสผ่านใหม่ของ {{orgName}}' } } };
  const i18n = await I18nService.create(files);
  return new EmailRenderer({
    i18n,
    orgName: () => Promise.resolve(orgName),
    orgDefaultLocale: () => Promise.resolve('en'),
  });
}

const vars = {
  name: 'สมชาย <script>',
  resetUrl: 'https://desk.example.test/reset#token=a&b',
  minutes: 30,
};

describe('email rendering', () => {
  it('renders subject, text and escaped HTML for the password reset', async () => {
    const mail = await (await renderer()).render('passwordReset', 'en', vars);
    expect(mail.locale).toBe('en');
    expect(mail.subject).toBe('Reset your ฝ่ายไอที & Co password');
    expect(mail.text).toContain('Hello สมชาย <script>,');
    expect(mail.text).toContain('Reset password: https://desk.example.test/reset#token=a&b');
    expect(mail.text).toContain('30 minutes');
    expect(mail.html).toContain('<html lang="en" dir="ltr">');
    expect(mail.html).toContain('Hello สมชาย &lt;script&gt;,');
    expect(mail.html).not.toContain('<script>');
    expect(mail.html).toContain('href="https://desk.example.test/reset#token=a&amp;b"');
    expect(mail.html).toContain('ฝ่ายไอที &amp; Co');
  });

  it('uses the recipient language and falls back per key to English', async () => {
    const mail = await (await renderer()).render('passwordReset', 'th-TH', vars);
    expect(mail.locale).toBe('th');
    expect(mail.subject).toBe('ตั้งรหัสผ่านใหม่ของ ฝ่ายไอที & Co');
    expect(mail.text).toContain('Reset password:');
    expect(mail.html).toContain('<html lang="th" dir="ltr">');
  });

  it('an unknown language uses the organisation default', async () => {
    expect((await (await renderer()).render('passwordReset', 'xx', vars)).locale).toBe('en');
    expect((await (await renderer()).render('passwordReset', null, vars)).locale).toBe('en');
  });

  it('refuses a non-web action link', async () => {
    await expect(
      (await renderer()).render('passwordReset', 'en', {
        ...vars,
        resetUrl: 'javascript:alert(1)',
      }),
    ).rejects.toThrow(/http/);
  });

  it('escapes HTML special characters', () => {
    expect(escapeHtml(`<a href="x">'&'</a>`)).toBe(
      '&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;',
    );
  });
});
