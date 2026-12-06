import { describe, expect, it } from 'vitest';
import { isUuidV7, newId, uuidV7Time } from './ids.ts';

describe('newId (UUIDv7)', () => {
  it('has the UUIDv7 layout (version 7, RFC variant)', () => {
    for (let i = 0; i < 100; i += 1) expect(isUuidV7(newId())).toBe(true);
  });

  it('encodes the creation time', () => {
    // Ids never go back in time (monotonic), so the time must be after every id made so far.
    const at = Date.UTC(2099, 11, 6, 9, 30, 0, 123);
    expect(uuidV7Time(newId(at)).getTime()).toBe(at);
  });

  it('is strictly increasing, also many times in the same millisecond', () => {
    const at = Date.UTC(2030, 0, 1);
    const ids = Array.from({ length: 10_000 }, () => newId(at));
    for (let i = 1; i < ids.length; i += 1) expect((ids[i] ?? '') > (ids[i - 1] ?? '')).toBe(true);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('keeps order when the clock goes backwards', () => {
    const first = newId(Date.UTC(2031, 0, 1));
    const second = newId(Date.UTC(2020, 0, 1));
    expect(second > first).toBe(true);
  });
});
