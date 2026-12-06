import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Languages } from 'lucide-react';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { t } from '@/lib/i18n';
import { languagesQuery, showLanguageSwitcher } from '@/lib/languages';
import { changeLanguage } from '@/lib/profile';

/**
 * UI language picker. Hidden while only one language is available. The choice is saved on this
 * device (and on the profile when signed in) and the page reloads, so every text (and
 * `<html lang/dir>`) follows the new language.
 */
export function LanguageSwitcher() {
  const { data } = useQuery(languagesQuery);
  const { i18n } = useTranslation();
  const queryClient = useQueryClient();
  const id = useId();
  const languages = data?.languages ?? [];
  if (!showLanguageSwitcher(languages)) return null;
  return (
    <div className="flex items-center gap-1">
      <label htmlFor={id} className="sr-only">
        {t('common:language.label')}
      </label>
      <Languages className="size-4 text-muted-foreground" aria-hidden="true" />
      <select
        id={id}
        value={i18n.language}
        className="h-8 rounded-md border bg-background px-2 text-sm"
        onChange={(event) => {
          void changeLanguage(queryClient, event.target.value);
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
