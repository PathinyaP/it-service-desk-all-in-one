import { once } from 'node:events';
import { connect } from 'node:net';
import type { Readable } from 'node:stream';
import type { FileScanner } from './service.ts';

const TIMEOUT_MS = 60_000;

/**
 * Scan through a ClamAV daemon (clamd) with its INSTREAM command. Resolves false for an infected
 * file; throws when clamd cannot be reached or gives no verdict, so the caller can refuse the file.
 */
export function clamdScanner(address: string, timeoutMs = TIMEOUT_MS): FileScanner {
  const colon = address.lastIndexOf(':');
  const host = address.slice(0, colon).replace(/^\[|\]$/g, '');
  const port = Number(address.slice(colon + 1));
  return async (open) => {
    const socket = connect({ host, port });
    const answer = readAll(socket);
    answer.catch(() => undefined); // awaited below; a write may fail first
    socket.setTimeout(timeoutMs, () => socket.destroy(new Error('clamd timed out')));
    const source = open();
    try {
      await once(socket, 'connect');
      socket.write('zINSTREAM\0');
      for await (const chunk of source) {
        const bytes = chunk as Buffer;
        const size = Buffer.alloc(4);
        size.writeUInt32BE(bytes.length);
        socket.write(size);
        if (!socket.write(bytes)) await once(socket, 'drain');
      }
      socket.write(Buffer.alloc(4)); // zero length = end of stream
      const verdict = (await answer).replace(/\0/g, '').trim();
      if (verdict.endsWith(' OK')) return true;
      if (verdict.endsWith(' FOUND')) return false;
      throw new Error(`clamd gave no verdict: ${verdict.slice(0, 200)}`);
    } finally {
      source.destroy();
      socket.destroy();
    }
  };
}

async function readAll(stream: Readable): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}
