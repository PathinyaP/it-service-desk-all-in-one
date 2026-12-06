/** One entry of the command palette (Ctrl+K). Modules add their own commands as they land. */
export interface Command {
  id: string;
  /** Translated label shown in the list. */
  label: string;
  /** Translated group heading, e.g. "Go to". */
  group: string;
  /** Extra search words (translated). */
  keywords?: readonly string[];
  run: () => void;
}

/**
 * Commands whose label or keywords contain every word of the query (case-insensitive, any
 * order). Substring matching also works for Thai and Japanese, which have no spaces.
 */
export function filterCommands(commands: readonly Command[], query: string): Command[] {
  const words = query.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...commands];
  return commands.filter((command) => {
    const text = [command.label, ...(command.keywords ?? [])].join(' ').toLocaleLowerCase();
    return words.every((word) => text.includes(word));
  });
}

/** Keyboard shortcut that opens the palette: Ctrl+K (Cmd+K on macOS). */
export function isPaletteShortcut(
  event: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>,
): boolean {
  return (
    event.key.toLowerCase() === 'k' &&
    (event.ctrlKey || event.metaKey) &&
    !event.altKey &&
    !event.shiftKey
  );
}
