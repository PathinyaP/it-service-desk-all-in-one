import { simpleParser, type ParsedMail } from 'mailparser';

/** A received email, reduced to what email-to-ticket needs (docs/04-workflows.md §5). */
export interface ParsedEmail {
  /** `<id@host>`; made up from the content when the sender gave none. */
  messageId: string;
  /** In-Reply-To and References, oldest first, angle brackets included. */
  threadIds: string[];
  from: { address: string; name: string } | null;
  subject: string;
  /** HTML body (sanitised later), or the text body turned into HTML. */
  html: string;
  /** Plain text body, for quote stripping. */
  text: string;
  attachments: { fileName: string; content: Buffer }[];
  /** Why the desk must not answer it (auto-reply, bulk, bounce), or `null`. */
  automated: string | null;
}

export async function parseEmail(raw: Buffer): Promise<ParsedEmail> {
  // Charsets (TIS-620, ISO-2022-JP, Shift_JIS …) are decoded by mailparser via iconv-lite.
  const mail = await simpleParser(raw, { keepCidLinks: true });
  const from = mail.from?.value.find((a) => a.address) ?? null;
  const threadIds = [
    ...toArray(mail.references),
    ...(mail.inReplyTo ? mail.inReplyTo.split(/\s+/) : []),
  ].filter((id) => id.length > 0);
  return {
    messageId: mail.messageId ?? `<no-id.${simpleHash(raw)}@itdesk.invalid>`,
    threadIds: [...new Set(threadIds)],
    from: from?.address ? { address: from.address.toLowerCase(), name: from.name } : null,
    subject: (mail.subject ?? '').trim(),
    html: typeof mail.html === 'string' ? mail.html : (mail.textAsHtml ?? ''),
    text: mail.text ?? '',
    attachments: mail.attachments
      // Inline images of the HTML body are kept as files too; signatures' logos are small noise.
      .filter((a) => a.content.length > 0)
      .map((a, index) => ({
        fileName: a.filename ?? `attachment-${index + 1}`,
        content: a.content,
      })),
    automated: automatedReason(mail, from?.address ?? ''),
  };
}

const toArray = (value: string | string[] | undefined): string[] =>
  value === undefined ? [] : Array.isArray(value) ? value : value.split(/\s+/);

function simpleHash(raw: Buffer): string {
  let hash = 0;
  for (const byte of raw.subarray(0, 65_536)) hash = (hash * 31 + byte) >>> 0;
  return `${hash.toString(16)}.${raw.length}`;
}

function header(mail: ParsedMail, name: string): string {
  const value = mail.headers.get(name);
  if (value === undefined) return '';
  if (typeof value === 'string') return value.toLowerCase();
  if (typeof value === 'object' && 'value' in value && typeof value.value === 'string') {
    return value.value.toLowerCase();
  }
  return '';
}

/**
 * Loop and bulk protection (RFC 3834 and common practice): auto-replies, out-of-office,
 * mailing lists and delivery reports never become tickets or get an answer.
 */
export function automatedReason(mail: ParsedMail, fromAddress: string): string | null {
  const autoSubmitted = header(mail, 'auto-submitted');
  if (autoSubmitted && autoSubmitted !== 'no') return `Auto-Submitted: ${autoSubmitted}`;
  const precedence = header(mail, 'precedence');
  if (['bulk', 'junk', 'list', 'auto_reply'].includes(precedence)) {
    return `Precedence: ${precedence}`;
  }
  if (mail.headers.has('x-autoreply') || mail.headers.has('x-autorespond')) return 'Auto-reply';
  const suppress = header(mail, 'x-auto-response-suppress');
  if (suppress.includes('all') || suppress.includes('oof')) return 'Auto-reply (Exchange)';
  // mailparser folds List-* headers into one `list` entry; the raw lines keep their names.
  if (mail.headerLines.some((h) => h.key === 'list-id' || h.key === 'list-unsubscribe')) {
    return 'Mailing list';
  }
  const local = fromAddress.toLowerCase().split('@')[0] ?? '';
  if (['mailer-daemon', 'postmaster', 'noreply', 'no-reply', 'donotreply'].includes(local)) {
    return `Sender ${local}`;
  }
  if (header(mail, 'content-type').includes('multipart/report')) return 'Delivery report';
  return null;
}

/** Ticket ids we wrote into our own Message-IDs (`<itdesk.<ticketId>.<random>@host>`). */
export function ticketIdsInThread(threadIds: readonly string[]): string[] {
  const ids: string[] = [];
  for (const id of threadIds) {
    const match = /^<?itdesk\.([0-9a-f-]{36})\.[0-9a-z]+@/i.exec(id);
    if (match?.[1]) ids.push(match[1].toLowerCase());
  }
  return ids;
}

/** `[INC-2026-00042]` or `[#INC-2026-00042]` in the subject. */
export function ticketNumberInSubject(subject: string): string | null {
  return /\[#?([A-Z][A-Z0-9]{0,9}-\d{4}-\d{5,})\]/.exec(subject)?.[1] ?? null;
}

/**
 * The new part of a reply: cuts at the first quote header ("On … wrote:", Outlook's
 * "From: … Sent:" block, "-----Original Message-----", Thai/Japanese equivalents) or a run of
 * `>` lines, and drops a `-- ` signature. Plain text in, plain text out.
 */
export function stripQuoted(text: string): string {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const kept: string[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    const trimmed = line.trim();
    if (trimmed === '--' && line.startsWith('--')) break; // RFC 3676 signature "-- "
    if (QUOTE_HEADERS.some((pattern) => pattern.test(trimmed))) break;
    if (/^(from|von|de|差出人|จาก)\s*:/i.test(trimmed) && looksLikeOutlookBlock(lines, i)) break;
    if (trimmed.startsWith('>')) {
      // A quoted block: stop if nothing but quotes and blanks follow.
      if (lines.slice(i).every((l) => l.trim() === '' || l.trim().startsWith('>'))) break;
    }
    kept.push(line);
  }
  return kept.join('\n').trim();
}

const QUOTE_HEADERS = [
  /^-{2,}\s*original message\s*-{2,}$/i,
  /^_{10,}$/, // Outlook's line above the header block
  /^on .{3,200} wrote:?$/i,
  /^.{3,200}\s(a écrit|schrieb|escribió)\s?:$/i,
  /^.{3,200}เขียนว่า:?$/,
  /^.{3,200}(のメッセージ|wrote|書きました)[:：]?$/,
];

/** "From:" followed within a few lines by "Sent:"/"Date:" and "To:"/"Subject:". */
function looksLikeOutlookBlock(lines: readonly string[], start: number): boolean {
  const next = lines
    .slice(start + 1, start + 6)
    .map((l) => l.trim().toLowerCase())
    .join('\n');
  return (
    /^(sent|date|gesendet|送信日時|วันที่ส่ง)\s*:/m.test(next) &&
    /^(to|subject|宛先|件名|ถึง|เรื่อง)\s*:/m.test(next)
  );
}

/** Plain text → minimal HTML paragraphs (escaped), for a comment body. */
export function textToHtml(text: string): string {
  const escape = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  return text
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter((p) => p !== '')
    .map((p) => `<p>${escape(p).replace(/\n/g, '<br>')}</p>`)
    .join('');
}
