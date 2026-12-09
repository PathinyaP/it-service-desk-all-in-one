import { richTextToPlain } from '../html.ts';
import type { I18nService, MessageKey, MessageVars } from './service.ts';

/**
 * Built-in email layouts and texts (`locales/<lang>/email.json`). Per-event notification templates
 * (modules/notify) use the same layout through `wrap()`.
 */
const TEMPLATES = {
  passwordReset: {
    subject: 'email:passwordReset.subject',
    before: ['email:passwordReset.greeting', 'email:passwordReset.intro'],
    action: { label: 'email:passwordReset.action', urlVar: 'resetUrl' },
    after: ['email:passwordReset.expiry', 'email:passwordReset.ignore'],
  },
} as const satisfies Record<keyof EmailTemplateVars, EmailTemplateDefinition>;

interface EmailTemplateDefinition {
  subject: MessageKey;
  before: readonly MessageKey[];
  action?: { label: MessageKey; urlVar: string };
  after: readonly MessageKey[];
}

/** Variables each template needs (`orgName` is added by the renderer). */
export interface EmailTemplateVars {
  passwordReset: { name: string; resetUrl: string; minutes: number };
}

export type EmailTemplate = keyof EmailTemplateVars;

export interface RenderedEmail {
  locale: string;
  subject: string;
  text: string;
  html: string;
}

const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => HTML_ESCAPES[char] ?? char);
}

const paragraph = (text: string, style = 'margin:0 0 16px') =>
  `<p style="${style}">${escapeHtml(text).replace(/\r?\n/g, '<br>')}</p>`;

/** Renders subject, plain text and HTML in the recipient's language. */
export class EmailRenderer {
  private readonly i18n: I18nService;
  private readonly orgName: () => Promise<string>;
  private readonly orgDefaultLocale: () => Promise<string>;

  constructor(options: {
    i18n: I18nService;
    orgName: () => Promise<string>;
    orgDefaultLocale: () => Promise<string>;
  }) {
    this.i18n = options.i18n;
    this.orgName = options.orgName;
    this.orgDefaultLocale = options.orgDefaultLocale;
  }

  async render<T extends EmailTemplate>(
    template: T,
    recipientLocale: string | null,
    vars: EmailTemplateVars[T],
  ): Promise<RenderedEmail> {
    const definition: EmailTemplateDefinition = TEMPLATES[template];
    const locale = this.i18n.resolve([recipientLocale], await this.orgDefaultLocale());
    const all: MessageVars = { ...vars, orgName: await this.orgName() };
    const t = (key: MessageKey) => this.i18n.t(locale, key, all);

    const before = definition.before.map(t);
    const after = definition.after.map(t);
    let action: { label: string; url: string } | undefined;
    if (definition.action) {
      const url = String(all[definition.action.urlVar] ?? '');
      // Only web links: never `javascript:` or other schemes in a button.
      if (!/^https?:\/\//i.test(url))
        throw new Error(`Email ${template}: action URL must be http(s)`);
      action = { label: t(definition.action.label), url };
    }
    const footer = [t('email:layout.doNotReply'), t('email:layout.footer')];

    const text = [
      ...before,
      ...(action ? [`${action.label}: ${action.url}`] : []),
      ...after,
      '--',
      ...footer,
    ].join('\n\n');

    const button = action
      ? `<p style="margin:0 0 24px"><a href="${escapeHtml(action.url)}" style="display:inline-block;padding:10px 18px;background:#2563eb;color:#ffffff;text-decoration:none;border-radius:6px">${escapeHtml(action.label)}</a></p>` +
        paragraph(`${t('email:layout.linkFallback')}\n${action.url}`, SMALL)
      : '';
    const html = this.shell(
      locale,
      before.map((line) => paragraph(line)).join('') +
        button +
        after.map((line) => paragraph(line)).join('') +
        footerHtml(footer),
    );

    return { locale, subject: t(definition.subject), text, html };
  }

  /**
   * A notification body (sanitised HTML, placeholders filled) in the shared layout, plus a plain
   * text version (links as `text: url`). The caller resolved the recipient's `locale`.
   */
  async wrap(locale: string, bodyHtml: string): Promise<{ html: string; text: string }> {
    const orgName = await this.orgName();
    const footer = [
      this.i18n.t(locale, 'email:layout.doNotReply', { orgName }),
      this.i18n.t(locale, 'email:layout.footer', { orgName }),
    ];
    const body = bodyHtml
      .replace(/<a\b[^>]*\bhref="([^"]*)"[^>]*>(.*?)<\/a>/gis, '$2: $1')
      .replace(/<\/(p|li|h[1-4]|blockquote|pre)>|<br\s*\/?>/gi, '\n\n');
    const text = [richTextToPlainLines(body), '--', ...footer].join('\n\n');
    return { html: this.shell(locale, bodyHtml + footerHtml(footer)), text };
  }

  private shell(locale: string, inner: string): string {
    return (
      `<!doctype html><html lang="${escapeHtml(locale)}" dir="${this.i18n.direction(locale)}">` +
      '<head><meta charset="utf-8"><meta name="viewport" content="width=device-width"></head>' +
      "<body style=\"margin:0;padding:24px;background:#f3f4f6;font-family:system-ui,-apple-system,'Segoe UI',Tahoma,'Noto Sans Thai','Noto Sans JP',sans-serif;color:#111827\">" +
      '<div style="max-width:560px;margin:0 auto;padding:24px;background:#ffffff;border-radius:8px">' +
      inner +
      '</div></body></html>'
    );
  }
}

const SMALL = 'margin:0 0 8px;font-size:12px;color:#6b7280';

function footerHtml(footer: readonly string[]): string {
  return (
    '<hr style="border:none;border-top:1px solid #e5e7eb;margin:24px 0 16px">' +
    footer.map((line) => paragraph(line, SMALL)).join('')
  );
}

/** Text with tags removed and entities decoded, keeping the paragraph breaks already in it. */
function richTextToPlainLines(html: string): string {
  return html
    .split(/\n{2,}/)
    .map((part) => richTextToPlain(part, 100_000))
    .filter((part) => part !== '')
    .join('\n\n');
}
