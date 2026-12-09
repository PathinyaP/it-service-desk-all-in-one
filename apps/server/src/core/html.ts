import sanitizeHtml from 'sanitize-html';

/**
 * Allow-list for rich text from the editor (Tiptap): ticket descriptions now, comments and KB
 * later (docs/06-security.md: sanitise on input and again on email output). Anything else —
 * scripts, styles, event handlers, `javascript:` links — is dropped.
 */
const OPTIONS: sanitizeHtml.IOptions = {
  allowedTags: [
    'p',
    'br',
    'hr',
    'strong',
    'b',
    'em',
    'i',
    'u',
    's',
    'code',
    'pre',
    'blockquote',
    'ul',
    'ol',
    'li',
    'h1',
    'h2',
    'h3',
    'h4',
    'a',
    'img',
    'span',
  ],
  allowedAttributes: {
    // `rel` and `target` are forced by the transform below.
    a: ['href', 'title', 'rel', 'target'],
    img: ['src', 'alt', 'title', 'width', 'height'],
    // Tiptap mentions: <span data-type="mention" data-id="…">@Name</span>
    span: ['data-type', 'data-id', 'data-label'],
    ol: ['start'],
  },
  allowedSchemes: ['http', 'https', 'mailto'],
  // Inline images only from this server (relative attachment URLs), never remote trackers.
  allowedSchemesByTag: { img: [] },
  allowProtocolRelative: false,
  transformTags: {
    a: sanitizeHtml.simpleTransform('a', { rel: 'noopener noreferrer nofollow', target: '_blank' }),
  },
};

export function sanitizeRichText(html: string): string {
  return sanitizeHtml(html, OPTIONS).trim();
}

const ENTITIES: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&nbsp;': ' ',
};

/** Plain text of rich text (notification excerpts): tags dropped, blocks as spaces, shortened. */
export function richTextToPlain(html: string, maxChars = 500): string {
  const text = sanitizeHtml(html.replace(/<\/(p|li|h[1-4]|blockquote|pre)>|<br\s*\/?>/gi, ' '), {
    allowedTags: [],
    allowedAttributes: {},
  })
    .replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (entity) => ENTITIES[entity] ?? entity)
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > maxChars ? `${text.slice(0, maxChars - 1)}…` : text;
}
