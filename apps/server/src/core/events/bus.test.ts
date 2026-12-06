import { describe, expect, it, vi } from 'vitest';
import { EventBus } from './bus.ts';

declare module './bus.ts' {
  interface DomainEvents {
    'test.happened': { n: number };
  }
}

describe('EventBus', () => {
  it('runs handlers in order and waits for async ones', async () => {
    const bus = new EventBus({ error: vi.fn() });
    const seen: string[] = [];
    bus.on('test.happened', async ({ n }) => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      seen.push(`a${String(n)}`);
    });
    bus.on('test.happened', ({ n }) => {
      seen.push(`b${String(n)}`);
    });
    await bus.emit('test.happened', { n: 1 });
    expect(seen).toEqual(['a1', 'b1']);
  });

  it('a failing handler is logged and does not stop the others', async () => {
    const log = { error: vi.fn() };
    const bus = new EventBus(log);
    const after = vi.fn();
    bus.on('test.happened', () => {
      throw new Error('boom');
    });
    bus.on('test.happened', after);
    await expect(bus.emit('test.happened', { n: 2 })).resolves.toBeUndefined();
    expect(after).toHaveBeenCalledWith({ n: 2 });
    expect(log.error).toHaveBeenCalledOnce();
  });

  it('unsubscribe removes the handler', async () => {
    const bus = new EventBus({ error: vi.fn() });
    const handler = vi.fn();
    const off = bus.on('test.happened', handler);
    off();
    await bus.emit('test.happened', { n: 3 });
    expect(handler).not.toHaveBeenCalled();
  });
});
