import { Monitor, Moon, Sun } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { t } from '@/lib/i18n';
import { nextThemePreference } from '@/lib/theme';
import { useTheme } from '@/lib/theme-provider';

const ICONS = { light: Sun, dark: Moon, system: Monitor } as const;

/** One button: light → dark → system. The label says the current choice (screen readers). */
export function ThemeToggle() {
  const { preference, setPreference } = useTheme();
  const Icon = ICONS[preference];
  const label = t('theme.toggle', { theme: t(`theme.${preference}`) });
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
