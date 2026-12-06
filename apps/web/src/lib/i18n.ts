import en from '../../../../locales/en/common.json';

// Minimal key lookup until i18next is wired in M3 (docs/07-i18n.md).
// Keeps the rule from day one: no hard-coded UI text, only keys in locales/en.

type Messages = { readonly [key: string]: string | Messages };

function lookup(messages: Messages, key: string): string | undefined {
  let node: string | Messages | undefined = messages;
  for (const part of key.split('.')) {
    if (typeof node !== 'object') return undefined;
    node = node[part];
  }
  return typeof node === 'string' ? node : undefined;
}

/** Translate `key`; `{{name}}` placeholders are replaced from `values`. Missing keys render as the key. */
export function t(key: string, values: Readonly<Record<string, string | number>> = {}): string {
  const template = lookup(en, key) ?? key;
  return template.replace(/\{\{(\w+)\}\}/g, (match, name: string) =>
    name in values ? String(values[name]) : match,
  );
}
