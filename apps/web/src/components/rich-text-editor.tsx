import Mention from '@tiptap/extension-mention';
import { Placeholder } from '@tiptap/extensions';
import { EditorContent, useEditor, type Editor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import type { SuggestionOptions } from '@tiptap/suggestion';
import { Bold, Code, Italic, List, ListOrdered, Quote } from 'lucide-react';
import { useEffect, type ReactNode } from 'react';
import { t } from '@/lib/i18n';
import { cn } from '@/lib/utils';

export interface MentionItem {
  id: string;
  label: string;
}

interface Props {
  /** HTML; the server sanitises it again. */
  value: string;
  onChange: (html: string) => void;
  placeholder?: string;
  /** People for @mentions; leave out to turn mentions off (portal). */
  searchPeople?: (query: string) => Promise<MentionItem[]>;
  /** Ctrl/Cmd+Enter. */
  onSubmit?: () => void;
  disabled?: boolean;
  className?: string;
  ariaLabel: string;
}

/**
 * Rich text box (Tiptap): bold, italic, lists, quote, code, links, @mentions. Mentions render as
 * `<span data-type="mention" data-id data-label>`, which the server keeps and reads.
 */
export function RichTextEditor(props: Props) {
  const { value, onChange, placeholder, searchPeople, onSubmit, disabled = false } = props;
  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: { levels: [2, 3] },
        link: { openOnClick: false, autolink: true, protocols: ['http', 'https', 'mailto'] },
      }),
      Placeholder.configure({ placeholder: placeholder ?? '' }),
      ...(searchPeople
        ? [
            Mention.configure({
              HTMLAttributes: { class: 'mention' },
              suggestion: mentionSuggestion(searchPeople),
            }),
          ]
        : []),
    ],
    content: value,
    editable: !disabled,
    editorProps: {
      attributes: {
        class: 'prose-sm min-h-24 px-3 py-2 outline-none',
        'aria-label': props.ariaLabel,
        role: 'textbox',
        'aria-multiline': 'true',
      },
      handleKeyDown: (_view, event) => {
        if (onSubmit && event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
          onSubmit();
          return true;
        }
        return false;
      },
    },
    onUpdate: ({ editor: current }) => {
      onChange(current.isEmpty ? '' : current.getHTML());
    },
  });

  // Clear / replace from outside (after sending, inserting a canned response).
  useEffect(() => {
    const current = editor.isEmpty ? '' : editor.getHTML();
    if (value !== current) editor.commands.setContent(value, { emitUpdate: false });
  }, [editor, value]);

  useEffect(() => {
    editor.setEditable(!disabled);
  }, [editor, disabled]);

  return (
    <div
      className={cn(
        'rounded-md border bg-background focus-within:ring-[3px] focus-within:ring-ring',
        disabled && 'opacity-60',
        props.className,
      )}
    >
      <Toolbar editor={editor} />
      <EditorContent editor={editor} className="rich-text" />
    </div>
  );
}

function Toolbar({ editor }: { editor: Editor }) {
  const button = (label: string, active: boolean, run: () => void, icon: ReactNode) => (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      onMouseDown={(event) => {
        event.preventDefault(); // keep the selection in the editor
      }}
      onClick={run}
      className={cn(
        'inline-flex size-7 items-center justify-center rounded hover:bg-accent',
        active && 'bg-accent text-accent-foreground',
      )}
    >
      {icon}
    </button>
  );
  const chain = () => editor.chain().focus();
  return (
    <div
      className="flex gap-0.5 border-b px-1 py-1"
      role="toolbar"
      aria-label={t('common:editor.toolbar')}
    >
      {button(
        t('common:editor.bold'),
        editor.isActive('bold'),
        () => chain().toggleBold().run(),
        <Bold />,
      )}
      {button(
        t('common:editor.italic'),
        editor.isActive('italic'),
        () => chain().toggleItalic().run(),
        <Italic />,
      )}
      {button(
        t('common:editor.bulletList'),
        editor.isActive('bulletList'),
        () => chain().toggleBulletList().run(),
        <List />,
      )}
      {button(
        t('common:editor.orderedList'),
        editor.isActive('orderedList'),
        () => chain().toggleOrderedList().run(),
        <ListOrdered />,
      )}
      {button(
        t('common:editor.quote'),
        editor.isActive('blockquote'),
        () => chain().toggleBlockquote().run(),
        <Quote />,
      )}
      {button(
        t('common:editor.code'),
        editor.isActive('codeBlock'),
        () => chain().toggleCodeBlock().run(),
        <Code />,
      )}
    </div>
  );
}

/** @mention list: a small DOM popup under the caret; ↑/↓/Enter pick, Esc closes. */
function mentionSuggestion(
  search: (query: string) => Promise<MentionItem[]>,
): Omit<SuggestionOptions<MentionItem>, 'editor'> {
  return {
    items: async ({ query }) => (query.length < 1 ? [] : search(query).catch(() => [])),
    render: () => {
      let popup: HTMLDivElement | null = null;
      let items: MentionItem[] = [];
      let selected = 0;
      let pick: (item: MentionItem) => void = () => undefined;

      const draw = () => {
        if (!popup) return;
        popup.replaceChildren(
          ...items.map((item, index) => {
            const option = document.createElement('button');
            option.type = 'button';
            option.textContent = item.label;
            option.setAttribute('role', 'option');
            option.setAttribute('aria-selected', String(index === selected));
            option.className =
              'block w-full rounded px-2 py-1 text-left text-sm ' +
              (index === selected ? 'bg-accent text-accent-foreground' : 'hover:bg-accent');
            option.addEventListener('mousedown', (event) => {
              event.preventDefault();
              pick(item);
            });
            return option;
          }),
        );
        popup.hidden = items.length === 0;
      };
      const place = (rect: DOMRect | null | undefined) => {
        if (!popup || !rect) return;
        popup.style.left = `${String(rect.left + window.scrollX)}px`;
        popup.style.top = `${String(rect.bottom + window.scrollY + 4)}px`;
      };

      return {
        onStart: (props) => {
          popup = document.createElement('div');
          popup.setAttribute('role', 'listbox');
          popup.className = 'absolute z-50 min-w-48 rounded-md border bg-popover p-1 shadow-md';
          document.body.append(popup);
          items = props.items;
          selected = 0;
          pick = (item) => {
            props.command(item);
          };
          place(props.clientRect?.());
          draw();
        },
        onUpdate: (props) => {
          items = props.items;
          selected = 0;
          pick = (item) => {
            props.command(item);
          };
          place(props.clientRect?.());
          draw();
        },
        onKeyDown: ({ event }) => {
          if (items.length === 0) return false;
          if (event.key === 'ArrowDown') selected = (selected + 1) % items.length;
          else if (event.key === 'ArrowUp') selected = (selected + items.length - 1) % items.length;
          else if (event.key === 'Enter') {
            const item = items[selected];
            if (item) pick(item);
            return true;
          } else if (event.key === 'Escape') {
            items = [];
            draw();
            return true;
          } else return false;
          draw();
          return true;
        },
        onExit: () => {
          popup?.remove();
          popup = null;
        },
      };
    },
  };
}
