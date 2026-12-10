import type { PublicBranding } from '@itdesk/shared';

/** What the user picked; "system" follows the OS setting. */
export type ThemePreference = 'light' | 'dark' | 'system';
export type ResolvedTheme = 'light' | 'dark';

/** localStorage key; public/theme-init.js reads the same key before the app loads. */
export const THEME_STORAGE_KEY = 'itdesk.theme';
export const THEME_PREFERENCES: readonly ThemePreference[] = ['light', 'dark', 'system'];

export function parseThemePreference(value: string | null): ThemePreference {
  return value === 'light' || value === 'dark' ? value : 'system';
}

export function resolveTheme(
  preference: ThemePreference,
  systemPrefersDark: boolean,
): ResolvedTheme {
  if (preference === 'system') return systemPrefersDark ? 'dark' : 'light';
  return preference;
}

/** Next choice for the one-button toggle: light → dark → system → light. */
export function nextThemePreference(current: ThemePreference): ThemePreference {
  const index = THEME_PREFERENCES.indexOf(current);
  return THEME_PREFERENCES[(index + 1) % THEME_PREFERENCES.length] ?? 'system';
}

/** WCAG 2.x relative luminance of a `#RRGGBB` colour. */
export function relativeLuminance(hex: string): number {
  const channels = [1, 3, 5].map((start) => {
    const value = Number.parseInt(hex.slice(start, start + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  const [r = 0, g = 0, b = 0] = channels;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(a: string, b: string): number {
  const [light, dark] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x);
  return ((light ?? 0) + 0.05) / ((dark ?? 0) + 0.05);
}

/**
 * Text colour for content on a brand colour: white or black, whichever has more contrast.
 * An admin can pick any brand colour, so the text colour is computed, not configured (WCAG AA).
 */
export function readableForeground(background: string): '#ffffff' | '#000000' {
  return contrastRatio(background, '#ffffff') >= contrastRatio(background, '#000000')
    ? '#ffffff'
    : '#000000';
}

/** Surface with the least contrast that links sit on: `--muted` of each theme (styles.css). */
const LINK_SURFACE = { light: '#f5f5f5', dark: '#262626' } as const;

/** The colour as text: shifted to black (light theme) or white (dark) until it has 4.5:1. */
export function readableText(color: string, theme: ResolvedTheme): string {
  const target = theme === 'dark' ? 255 : 0;
  let result = color;
  for (let step = 1; step <= 20 && contrastRatio(result, LINK_SURFACE[theme]) < 4.5; step += 1) {
    const channels = [1, 3, 5].map((start) => {
      const value = Number.parseInt(color.slice(start, start + 2), 16);
      return Math.round(value + ((target - value) * step) / 20);
    });
    result = `#${channels.map((c) => c.toString(16).padStart(2, '0')).join('')}`;
  }
  return result;
}

/** CSS custom properties for the brand colours (see src/styles.css). */
export function brandCssVariables(
  branding: Pick<PublicBranding, 'primaryColor' | 'accentColor'>,
): Record<string, string> {
  return {
    '--brand-primary': branding.primaryColor,
    '--brand-primary-foreground': readableForeground(branding.primaryColor),
    '--brand-link': readableText(branding.primaryColor, 'light'),
    '--brand-link-dark': readableText(branding.primaryColor, 'dark'),
    '--brand-accent': branding.accentColor,
    '--brand-accent-foreground': readableForeground(branding.accentColor),
  };
}
