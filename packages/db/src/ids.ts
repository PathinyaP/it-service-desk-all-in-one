import { randomBytes } from 'node:crypto';

/**
 * UUIDv7 (RFC 9562): 48-bit Unix ms timestamp, then random bits. IDs sort by creation time, which
 * keeps B-tree inserts cheap on all three databases and needs no DB sequence.
 *
 * Within one process, IDs are strictly increasing: the 12-bit `rand_a` field is a counter for IDs
 * made in the same millisecond (RFC 9562 §6.2 method 1). If it overflows, the timestamp is moved
 * forward by 1 ms rather than breaking the order.
 */
let lastMs = -1;
let counter = 0;

const COUNTER_MAX = 0xfff;

export function newId(now: number = Date.now()): string {
  let ms = Math.max(now, lastMs);
  if (ms === lastMs) {
    counter += 1;
    if (counter > COUNTER_MAX) {
      ms += 1;
      counter = randomCounterSeed();
    }
  } else {
    counter = randomCounterSeed();
  }
  lastMs = ms;

  const bytes = randomBytes(16);
  // 48-bit big-endian timestamp. Split because bitwise ops in JS are 32-bit.
  const high = Math.floor(ms / 0x10000);
  bytes.writeUInt32BE(high >>> 0, 0);
  bytes.writeUInt16BE(ms % 0x10000, 4);
  bytes[6] = 0x70 | (counter >> 8); // version 7 + top 4 counter bits
  bytes[7] = counter & 0xff;
  bytes[8] = 0x80 | ((bytes[8] ?? 0) & 0x3f); // RFC 4122 variant

  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Start each millisecond at a random point in the lower half, leaving room to count up. */
function randomCounterSeed(): number {
  return (randomBytes(2).readUInt16BE(0) & 0x7ff) >>> 0;
}

const UUID_V7_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function isUuidV7(value: string): boolean {
  return UUID_V7_RE.test(value);
}

/** Creation time encoded in a UUIDv7. */
export function uuidV7Time(id: string): Date {
  const hex = id.replaceAll('-', '').slice(0, 12);
  return new Date(Number.parseInt(hex, 16));
}
