import { createServer, type AddressInfo, type Server } from 'node:net';
import { Readable } from 'node:stream';
import { afterEach, describe, expect, it } from 'vitest';
import { clamdScanner } from './clamav.ts';

let server: Server | undefined;
afterEach(() => {
  server?.close();
  server = undefined;
});

/** A clamd stand-in: reads one INSTREAM command, then answers. */
async function fakeClamd(answer: (content: string) => string): Promise<string> {
  server = createServer((socket) => {
    let data = Buffer.alloc(0);
    socket.on('error', () => undefined);
    socket.on('data', (chunk) => {
      data = Buffer.concat([data, chunk]);
      let offset = 'zINSTREAM\0'.length;
      const parts: Buffer[] = [];
      while (data.length >= offset + 4) {
        const size = data.readUInt32BE(offset);
        if (size === 0) {
          socket.end(`${answer(Buffer.concat(parts).toString())}\0`);
          return;
        }
        if (data.length < offset + 4 + size) return;
        parts.push(data.subarray(offset + 4, offset + 4 + size));
        offset += 4 + size;
      }
    });
  });
  await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve));
  return `127.0.0.1:${String((server.address() as AddressInfo).port)}`;
}

const file =
  (...chunks: string[]) =>
  () =>
    Readable.from(chunks.map((c) => Buffer.from(c)));

describe('clamdScanner', () => {
  it('passes a clean file and refuses an infected one', async () => {
    const address = await fakeClamd((content) =>
      content === 'bad virus' ? 'stream: Test-Signature FOUND' : 'stream: OK',
    );
    expect(await clamdScanner(address)(file('fi', 'ne'))).toBe(true);
    expect(await clamdScanner(address)(file('bad ', 'virus'))).toBe(false);
  });

  it('throws without a verdict: error answer, or nothing listening', async () => {
    const address = await fakeClamd(() => 'INSTREAM size limit exceeded. ERROR');
    await expect(clamdScanner(address)(file('x'))).rejects.toThrow('no verdict');
    await new Promise((resolve) => server?.close(resolve));
    await expect(clamdScanner(address)(file('x'))).rejects.toThrow();
  });
});
