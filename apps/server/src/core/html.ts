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
