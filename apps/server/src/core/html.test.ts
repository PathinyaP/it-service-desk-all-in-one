import { describe, expect, it } from 'vitest';
import { richTextToPlain, sanitizeRichText } from './html.ts';

describe('sanitizeRichText', () => {
  it('keeps editor formatting', () => {
    const html = '<p><strong>Printer</strong> on <em>floor 3</em></p><ul><li>jam</li></ul>';
    expect(sanitizeRichText(html)).toBe(html);
  });

  it('drops scripts, event handlers and javascript: links', () => {
    const out = sanitizeRichText(
      '<p onclick="x()">hi</p><script>alert(1)</script><a href="javascript:alert(1)">x</a>',
    );
    expect(out).not.toMatch(/script|onclick|javascript/i);
    expect(out).toContain('<p>hi</p>');
  });

  it('makes links safe and keeps mentions', () => {
    expect(sanitizeRichText('<a href="https://example.com">site</a>')).toBe(
      '<a href="https://example.com" rel="noopener noreferrer nofollow" target="_blank">site</a>',
    );
    const mention = '<span data-type="mention" data-id="u1">@Ann</span>';
    expect(sanitizeRichText(mention)).toBe(mention);
  });

  it('allows only relative image sources', () => {
    expect(sanitizeRichText('<img src="/api/v1/files/a1">')).toBe('<img src="/api/v1/files/a1" />');
    expect(sanitizeRichText('<img src="https://tracker.example/p.gif">')).toBe('<img />');
  });
});

describe('richTextToPlain', () => {
  it('drops tags, keeps text and shortens', () => {
    expect(richTextToPlain('<p>A &amp; B</p><p>x<script>y()</script></p>')).toBe('A & B x');
    expect(richTextToPlain('<p>abcdef</p>', 4)).toBe('abc…');
  });
});
