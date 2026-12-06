import { Languages } from 'lucide-react';
import { useId, useState } from 'react';
import { t } from '@/lib/i18n';
import {
  bundledLanguages,
  LOCALE_STORAGE_KEY,
  showLanguageSwitcher,
  storedLocale,
} from '@/lib/languages';

/**
 * UI language picker. Hidden while only one language is enabled. Saving reloads the page so
 * every text is rendered in the new language (i18next switches in place from the next task).
 */
export function LanguageSwitcher() {
  const languages = bundledLanguages();
  const [locale, setLocale] = useState(() => storedLocale(languages));
  const id = useId();
  if (!showLanguageSwitcher(languages)) return null;
  return (
    <div className="flex items-center gap-1">
      <label htmlFor={id} className="sr-only">
        {t('common:language.label')}
      </label>
      <Languages className="size-4 text-muted-foreground" aria-hidden="true" />
      <select
        id={id}
        value={locale}
        className="h-8 rounded-md border bg-background px-2 text-sm"
        onChange={(event) => {
          setLocale(event.target.value);
          try {
            localStorage.setItem(LOCALE_STORAGE_KEY, event.target.value);
          } catch {
            // not saved; applies until reload
          }
          window.location.reload();
        }}
      >
        {languages.map((language) => (
          <option key={language.code} value={language.code} lang={language.code}>
            {language.nativeName}
          </option>
        ))}
      </select>
    </div>
  );
}
