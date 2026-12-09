import type { NotifyChannel, NotifyEvent } from '@itdesk/shared';
import { SOURCE_LOCALE } from '@itdesk/shared';
import { sanitizeRichText } from '../../core/html.ts';
import type { EmailRenderer } from '../../core/i18n/email.ts';
import type { I18nService } from '../../core/i18n/service.ts';
import { fillPlaceholders } from '../tickets/canned.ts';
import type { NotifyRepository } from './repo.ts';

export interface Template {
  subject: string;
  body: string;
  /** Admin-saved row; `null` for the built-in text. */
  updatedAt: Date | null;
}

export type Vars = Readonly<Record<string, string>>;

/** `{{ name }}` → raw value (in-app text, email subject); unknown names stay visible. */
export function fillText(text: string, vars: Vars): string {
  return text.replace(/\{\{\s*([a-zA-Z.]+)\s*\}\}/g, (whole, name: string) => vars[name] ?? whole);
}

/** One line: a subject must not carry line breaks (header injection). */
export const oneLine = (text: string): string => text.replace(/[\r\n]+/g, ' ').trim();

/**
 * Template of event × channel × locale: the admin's saved text in that language, else the built-in
 * text of that language (`email:notify.<event>.<channel>` in `locales/<lang>/email.json`), else the
 * same two in English.
 */
export class Templates {
  private readonly repo: NotifyRepository;
  private readonly i18n: I18nService;
  private readonly email: EmailRenderer;

  constructor(options: { repo: NotifyRepository; i18n: I18nService; email: EmailRenderer }) {
    this.repo = options.repo;
    this.i18n = options.i18n;
    this.email = options.email;
  }

  async find(event: NotifyEvent, channel: NotifyChannel, locale: string): Promise<Template> {
    for (const lang of new Set([locale, SOURCE_LOCALE])) {
      const row = await this.repo.findTemplate(event, channel, lang);
      if (row) return { subject: row.subject ?? '', body: row.bodyHtml, updatedAt: row.updatedAt };
      const builtIn = this.builtIn(event, channel, lang);
      if (builtIn) return builtIn;
    }
    throw new Error(`Missing built-in notification template ${event} ${channel}`);
  }

  /** The text shipped in the locale file, or `null` when that language has none. */
  builtIn(event: NotifyEvent, channel: NotifyChannel, locale: string): Template | null {
    let node: unknown = this.i18n.bundle(locale, 'email');
    for (const part of ['notify', ...event.split('.'), channel]) {
      node =
        typeof node === 'object' && node !== null
          ? (node as Record<string, unknown>)[part]
          : undefined;
    }
    const { subject, body } = (node ?? {}) as { subject?: unknown; body?: unknown };
    return typeof subject === 'string' && typeof body === 'string'
      ? { subject, body, updatedAt: null }
      : null;
  }

  /** In-app: title and text. */
  renderInApp(template: Template, vars: Vars): { title: string; body: string } {
    return {
      title: oneLine(fillText(template.subject, vars)),
      body: fillText(template.body, vars),
    };
  }

  /** Email: subject, full HTML in the shared layout, plain text. Sanitised again after filling. */
  async renderEmail(
    template: Template,
    vars: Vars,
    locale: string,
  ): Promise<{ subject: string; html: string; text: string }> {
    const body = sanitizeRichText(fillPlaceholders(template.body, vars));
    return {
      subject: oneLine(fillText(template.subject, vars)),
      ...(await this.email.wrap(locale, body)),
    };
  }
}
