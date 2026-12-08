import { describe, expect, it } from 'vitest';
import { parseTags, queryString } from './kb.ts';

describe('queryString', () => {
  it('drops empty values', () => {
    expect(queryString({ search: 'vpn wifi', status: '', limit: 3, tag: undefined })).toBe(
      'search=vpn+wifi&limit=3',
    );
  });
});

describe('parseTags', () => {
  it('splits on commas and trims', () => {
    expect(parseTags(' vpn, ,Wi-Fi ,')).toEqual(['vpn', 'Wi-Fi']);
  });
});
