import { describe, expect, it } from 'vitest';
import { formatBytes, isEmptyHtml } from './tickets.ts';

describe('isEmptyHtml', () => {
  it('treats empty editor output as empty', () => {
    expect(isEmptyHtml('')).toBe(true);
    expect(isEmptyHtml('<p></p>')).toBe(true);
    expect(isEmptyHtml('<p>&nbsp; </p>')).toBe(true);
  });

  it('keeps text and images', () => {
    expect(isEmptyHtml('<p>ok</p>')).toBe(false);
    expect(isEmptyHtml('<p><img src="/api/v1/files/1"></p>')).toBe(false);
  });
});

describe('formatBytes', () => {
  it('picks a unit', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(3 * 1024 * 1024)).toBe('3.0 MB');
  });
});
