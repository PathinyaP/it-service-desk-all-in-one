import { describe, expect, it } from 'vitest';
import { filterCommands, isPaletteShortcut, type Command } from './commands.ts';

const noop = () => undefined;
const commands: Command[] = [
  { id: 'portal', label: 'Portal', group: 'Go to', run: noop },
  { id: 'agent', label: 'Agent workspace', group: 'Go to', keywords: ['tickets'], run: noop },
  { id: 'theme', label: 'ธีมมืด', group: 'Preferences', run: noop },
];

describe('filterCommands', () => {
  it('returns everything for an empty query', () => {
    expect(filterCommands(commands, '  ')).toHaveLength(3);
  });

  it('matches every word in label or keywords, any order, any case', () => {
    expect(filterCommands(commands, 'WORK agent').map((c) => c.id)).toEqual(['agent']);
    expect(filterCommands(commands, 'tick').map((c) => c.id)).toEqual(['agent']);
    expect(filterCommands(commands, 'agent portal')).toEqual([]);
  });

  it('matches Thai substrings', () => {
    expect(filterCommands(commands, 'มืด').map((c) => c.id)).toEqual(['theme']);
  });
});

describe('isPaletteShortcut', () => {
  const key = (
    k: string,
    mods: Partial<Record<'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey', boolean>>,
  ) => ({
    key: k,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    ...mods,
  });

  it('accepts Ctrl+K and Cmd+K only', () => {
    expect(isPaletteShortcut(key('k', { ctrlKey: true }))).toBe(true);
    expect(isPaletteShortcut(key('K', { metaKey: true }))).toBe(true);
    expect(isPaletteShortcut(key('k', {}))).toBe(false);
    expect(isPaletteShortcut(key('k', { ctrlKey: true, shiftKey: true }))).toBe(false);
  });
});
