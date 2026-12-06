import { Monitor, Moon, Sun } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { t } from '@/lib/i18n';
import { nextThemePreference, type ThemePreference } from '@/lib/theme';
import { useTheme } from '@/lib/theme-provider';

const ICONS = { light: Sun, dark: Moon, system: Monitor } as const;

function themeName(preference: ThemePreference): string {
  switch (preference) {
    case 'light':
      return t('common:theme.light');
    case 'dark':
      return t('common:theme.dark');
    case 'system':
      return t('common:theme.system');
  }
}

/** One button: light → dark → system. The label says the current choice (screen readers). */
export function ThemeToggle() {
  const { preference, setPreference } = useTheme();
  const Icon = ICONS[preference];
  const label = t('common:theme.toggle', { theme: themeName(preference) });
  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label={label}
      title={label}
      onClick={() => {
        setPreference(nextThemePreference(preference));
      }}
    >
      <Icon aria-hidden="true" />
    </Button>
  );
}
