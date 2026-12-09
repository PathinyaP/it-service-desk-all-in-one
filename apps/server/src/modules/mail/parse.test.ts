import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { taggedSubject } from './outbox.ts';
import {
  parseEmail,
  stripQuoted,
  textToHtml,
  ticketIdsInThread,
  ticketNumberInSubject,
} from './parse.ts';

const fixture = (name: string) =>
  readFileSync(new URL(`../../../test/fixtures/mail/${name}`, import.meta.url));

describe('parseEmail (test corpus)', () => {
  it('decodes Thai TIS-620 subject, sender and body', async () => {
    const mail = await parseEmail(fixture('thai-tis620.eml'));
    expect(mail.subject).toBe('เครื่องพิมพ์เสีย');
    expect(mail.from).toEqual({ address: 'somchai@example.co.th', name: 'สมชาย ใจดี' });
    expect(mail.text).toContain('เครื่องพิมพ์ชั้น 3 พิมพ์ไม่ออกครับ');
    expect(mail.messageId).toBe('<th-001@mail.example.co.th>');
    expect(mail.automated).toBeNull();
  });

  it('decodes Japanese ISO-2022-JP', async () => {
    const mail = await parseEmail(fixture('japanese-iso2022jp.eml'));
    expect(mail.subject).toBe('パスワードをリセットしてください');
    expect(mail.text).toContain('パスワードを忘れました。');
  });

  it('reads thread headers of an Outlook reply and strips the quoted block', async () => {
    const mail = await parseEmail(fixture('outlook-reply.eml'));
    expect(ticketIdsInThread(mail.threadIds)).toEqual(['0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b']);
    expect(ticketNumberInSubject(mail.subject)).toBe('INC-2026-00042');
    expect(stripQuoted(mail.text)).toBe('Thanks, it works again now.\n\nRegards,\nAnna');
  });

  it('keeps attachments and strips "On … wrote:" quotes', async () => {
    const mail = await parseEmail(fixture('gmail-reply-attachment.eml'));
    expect(ticketNumberInSubject(mail.subject)).toBe('REQ-2026-00007');
    expect(stripQuoted(mail.text)).toBe('Here is the signed form.');
    expect(mail.attachments).toEqual([
      { fileName: 'form.txt', content: Buffer.from('Signed: Ben\n') },
    ]);
  });

  it('flags an out-of-office reply as automated', async () => {
    const mail = await parseEmail(fixture('auto-reply.eml'));
    expect(mail.automated).toBe('Auto-Submitted: auto-replied');
  });
});

describe('loop protection', () => {
  const raw = (headers: string, from = 'a@example.com') =>
    Buffer.from(`From: ${from}\r\nSubject: x\r\n${headers}\r\n\r\nbody\r\n`);

  it.each([
    ['Precedence: bulk', 'Precedence: bulk'],
    ['List-Id: <news.example.com>', 'Mailing list'],
    ['X-Autoreply: yes', 'Auto-reply'],
    ['Content-Type: multipart/report; report-type=delivery-status; boundary=x', 'Delivery report'],
  ])('%s', async (header, reason) => {
    expect((await parseEmail(raw(header))).automated).toBe(reason);
  });

  it('ignores bounce senders and lets Auto-Submitted: no through', async () => {
    expect((await parseEmail(raw('', 'MAILER-DAEMON@example.com'))).automated).toBe(
      'Sender mailer-daemon',
    );
    expect((await parseEmail(raw('Auto-Submitted: no'))).automated).toBeNull();
  });
});

describe('helpers', () => {
  it('stripQuoted drops a "-- " signature and trailing > quotes', () => {
    expect(stripQuoted('Hi\n> keep inline? no\nmore\n\n-- \nAnna\nIT')).toBe(
      'Hi\n> keep inline? no\nmore',
    );
    expect(stripQuoted('Done.\n\n> old\n> older\n')).toBe('Done.');
    expect(stripQuoted('ok\n-----Original Message-----\nFrom: x')).toBe('ok');
  });

  it('textToHtml escapes and keeps paragraphs', () => {
    expect(textToHtml('a <b>\nc\n\nd')).toBe('<p>a &lt;b&gt;<br>c</p><p>d</p>');
  });

  it('taggedSubject adds the number once and keeps one line', () => {
    expect(taggedSubject('Hello\r\nthere', 'INC-2026-00001')).toBe('[INC-2026-00001] Hello there');
    expect(taggedSubject('[INC-2026-00001] Hi', 'INC-2026-00001')).toBe('[INC-2026-00001] Hi');
    expect(taggedSubject('Hi', undefined)).toBe('Hi');
  });
});
