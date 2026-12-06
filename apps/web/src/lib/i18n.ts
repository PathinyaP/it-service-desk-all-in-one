import common from '../../../../locales/en/common.json';
import errors from '../../../../locales/en/errors.json';

// Minimal key lookup until i18next is wired (next M3 task, docs/07-i18n.md).
// Keys are full literals 'ns:key' so `pnpm i18n:check` can find them.

type Messages = { readonly [key: string]: string | Messages };

const CATALOGUES: Readonly<Record<string, Messages>> = { common, errors };

function lookup(messages: Messages, key: string): string | undefined {
  let node: string | Messages | undefined = messages;
  for (const part of key.split('.')) {
    if (typeof node !== 'object') return undefined;
    node = node[part];
  }
  return typeof node === 'string' ? node : undefined;
}

/** Translate `ns:key`; `{{name}}` placeholders are replaced from `values`. Missing keys render as the key. */
export function t(key: string, values: Readonly<Record<string, string | number>> = {}): string {
  const colon = key.indexOf(':');
  const catalogue = colon > 0 ? CATALOGUES[key.slice(0, colon)] : undefined;
  const template = (catalogue && lookup(catalogue, key.slice(colon + 1))) ?? key;
  return template.replace(/\{\{(\w+)\}\}/g, (match, name: string) =>
    name in values ? String(values[name]) : match,
  );
}
