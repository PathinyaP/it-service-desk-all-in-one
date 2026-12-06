import { describe, expect, it } from 'vitest';
import { cleanFileName, extensionOf, fileKindOf } from './file-types.ts';
import { contentDisposition } from './routes.ts';

const PNG_HEAD = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);

describe('file types', () => {
  it('detects extensions case-insensitively', () => {
    expect(extensionOf('Report.PDF')).toBe('pdf');
    expect(extensionOf('.bashrc')).toBe('');
    expect(extensionOf('noext')).toBe('');
  });

  it('checks the first bytes against the extension', () => {
    expect(fileKindOf('png')?.matches(PNG_HEAD)).toBe(true);
    expect(fileKindOf('pdf')?.matches(PNG_HEAD)).toBe(false);
    expect(fileKindOf('pdf')?.matches(Buffer.from('%PDF-1.7'))).toBe(true);
    expect(fileKindOf('txt')?.matches(Buffer.from('สวัสดี こんにちは'))).toBe(true);
    expect(fileKindOf('txt')?.matches(Buffer.from([0x4d, 0x5a, 0x00, 0x00]))).toBe(false);
    expect(fileKindOf('exe')).toBeUndefined();
    expect(fileKindOf('constructor')).toBeUndefined();
  });

  it('cleans file names but keeps Thai and Japanese', () => {
    expect(cleanFileName('C:\\Users\\me\\ใบเสนอราคา.pdf')).toBe('ใบเสนอราคา.pdf');
    expect(cleanFileName('../../etc/passwd')).toBe('passwd');
    expect(cleanFileName('evil\u202Egnp.exe')).toBe('evilgnp.exe');
    expect(cleanFileName('a\u0000b.txt')).toBe('ab.txt');
    expect(cleanFileName('   ')).toBe('file');
    const long = cleanFileName(`${'x'.repeat(300)}.docx`);
    expect(long).toHaveLength(200);
    expect(long.endsWith('.docx')).toBe(true);
  });

  it('builds a Content-Disposition with an ASCII fallback and the UTF-8 name', () => {
    expect(contentDisposition('attachment', 'รายงาน "Q1".xlsx')).toBe(
      `attachment; filename="______ _Q1_.xlsx"; filename*=UTF-8''${encodeURIComponent('รายงาน "Q1".xlsx')}`,
    );
  });
});
