import { Search } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { filterCommands, isPaletteShortcut, type Command } from '@/lib/commands';
import { t } from '@/lib/i18n';
import { cn } from '@/lib/utils';

/** Opens with Ctrl+K / Cmd+K anywhere in the layout; `open` is also controlled by a header button. */
export function useCommandPaletteShortcut(setOpen: (update: (open: boolean) => boolean) => void) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isPaletteShortcut(event)) return;
      event.preventDefault();
      setOpen((open) => !open);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [setOpen]);
}

/**
 * Command palette shell: search box + keyboard-driven list (combobox / listbox pattern).
 * Today it holds navigation and preferences; ticket search and actions join in later milestones.
 */
export function CommandPalette({
  open,
  onOpenChange,
  commands,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  commands: readonly Command[];
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-0 overflow-hidden p-0">
        <DialogTitle className="sr-only">{t('common:palette.title')}</DialogTitle>
        <DialogDescription className="sr-only">{t('common:palette.description')}</DialogDescription>
        {/* Remounted on each open, so the query and selection start fresh. */}
        {open ? (
          <PaletteBody
            commands={commands}
            onRun={(command) => {
              onOpenChange(false);
              command.run();
            }}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function PaletteBody({
  commands,
  onRun,
}: {
  commands: readonly Command[];
  onRun: (command: Command) => void;
}) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const listId = useId();
  const matches = filterCommands(commands, query);
  const activeIndex = Math.min(active, Math.max(matches.length - 1, 0));
  const optionId = (index: number) => `${listId}-${String(index)}`;

  return (
    <div>
      <div className="flex items-center gap-2 border-b px-3">
        <Search className="size-4 text-muted-foreground" aria-hidden="true" />
        <input
          autoFocus
          role="combobox"
          aria-expanded="true"
          aria-controls={listId}
          aria-autocomplete="list"
          aria-label={t('common:palette.placeholder')}
          aria-activedescendant={matches.length > 0 ? optionId(activeIndex) : undefined}
          placeholder={t('common:palette.placeholder')}
          className="h-12 w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(0);
          }}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault();
              const step = event.key === 'ArrowDown' ? 1 : -1;
              setActive((activeIndex + step + matches.length) % Math.max(matches.length, 1));
            } else if (event.key === 'Enter') {
              const command = matches[activeIndex];
              if (command) {
                event.preventDefault();
                onRun(command);
              }
            }
          }}
        />
      </div>
      <ul
        id={listId}
        role="listbox"
        aria-label={t('common:palette.title')}
        className="max-h-80 overflow-y-auto p-2"
      >
        {matches.length === 0 ? (
          <li role="presentation" className="px-3 py-6 text-center text-sm text-muted-foreground">
            {t('common:palette.empty')}
          </li>
        ) : (
          matches.map((command, index) => (
            <li
              key={command.id}
              id={optionId(index)}
              role="option"
              aria-selected={index === activeIndex}
              className={cn(
                'flex cursor-pointer items-center justify-between rounded-md px-3 py-2 text-sm',
                index === activeIndex && 'bg-accent text-accent-foreground',
              )}
              onMouseMove={() => {
                setActive(index);
              }}
              onClick={() => {
                onRun(command);
              }}
            >
              <span>{command.label}</span>
              <span className="text-xs text-muted-foreground">{command.group}</span>
            </li>
          ))
        )}
      </ul>
    </div>
  );
}
