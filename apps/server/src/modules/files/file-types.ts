/**
 * Content types by extension, and a check that the file's first bytes fit the extension
 * (docs/06-security.md "content-type sniffing"). The stored/served content type always comes from
 * this table, never from the browser's upload header.
 */
interface FileKind {
  contentType: string;
  /** Shown in the browser (images); everything else downloads as an attachment. */
  inline?: boolean;
  matches: (head: Buffer) => boolean;
}

const startsWith =
  (...bytes: number[]) =>
  (head: Buffer) =>
    head.length >= bytes.length && bytes.every((byte, i) => head[i] === byte);

const PNG = startsWith(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
const JPEG = startsWith(0xff, 0xd8, 0xff);
const GIF = (head: Buffer) => ['GIF87a', 'GIF89a'].includes(head.subarray(0, 6).toString('latin1'));
const WEBP = (head: Buffer) =>
  head.subarray(0, 4).toString('latin1') === 'RIFF' &&
  head.subarray(8, 12).toString('latin1') === 'WEBP';
const PDF = startsWith(0x25, 0x50, 0x44, 0x46, 0x2d); // %PDF-
const ZIP = startsWith(0x50, 0x4b, 0x03, 0x04); // also docx/xlsx/pptx
const OLE = startsWith(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1); // Outlook .msg
/** Text: no NUL bytes at the start (UTF-8/Thai/Japanese text is fine; binaries usually fail). */
const TEXT = (head: Buffer) => !head.includes(0);

const KINDS: Readonly<Record<string, FileKind>> = {
  png: { contentType: 'image/png', inline: true, matches: PNG },
  jpg: { contentType: 'image/jpeg', inline: true, matches: JPEG },
  jpeg: { contentType: 'image/jpeg', inline: true, matches: JPEG },
  gif: { contentType: 'image/gif', inline: true, matches: GIF },
  webp: { contentType: 'image/webp', inline: true, matches: WEBP },
  pdf: { contentType: 'application/pdf', matches: PDF },
  zip: { contentType: 'application/zip', matches: ZIP },
  docx: {
    contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    matches: ZIP,
  },
  xlsx: {
    contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    matches: ZIP,
  },
  pptx: {
    contentType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    matches: ZIP,
  },
  msg: { contentType: 'application/vnd.ms-outlook', matches: OLE },
  eml: { contentType: 'message/rfc822', matches: TEXT },
  txt: { contentType: 'text/plain; charset=utf-8', matches: TEXT },
  log: { contentType: 'text/plain; charset=utf-8', matches: TEXT },
  csv: { contentType: 'text/csv; charset=utf-8', matches: TEXT },
};

/** Lower-case extension of a file name, or '' when it has none. */
export function extensionOf(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  return dot > 0 ? fileName.slice(dot + 1).toLowerCase() : '';
}

export function fileKindOf(extension: string): FileKind | undefined {
  return Object.hasOwn(KINDS, extension) ? KINDS[extension] : undefined;
}

export const KNOWN_EXTENSIONS = Object.keys(KINDS);

/**
 * Keep a safe display name: no path parts, no control or bidi-override characters, NFC, max 200.
 * Thai/Japanese names stay as they are.
 */
export function cleanFileName(raw: string): string {
  const base = raw.split(/[\\/]/).at(-1) ?? '';
  const cleaned = base
    .normalize('NFC')
    // eslint-disable-next-line no-control-regex -- removing control characters is the point
    .replace(/[\u0000-\u001f\u007f‪-‮⁦-⁩]/g, '')
    .trim();
  if (cleaned.length <= 200) return cleaned || 'file';
  const extension = extensionOf(cleaned);
  return extension
    ? `${cleaned.slice(0, 199 - extension.length)}.${extension}`
    : cleaned.slice(0, 200);
}
