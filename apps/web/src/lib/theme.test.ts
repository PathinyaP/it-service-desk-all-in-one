import { describe, expect, it } from 'vitest';
import {
  brandCssVariables,
  contrastRatio,
  nextThemePreference,
  parseThemePreference,
  readableForeground,
  resolveTheme,
} from './theme.ts';

describe('theme preference', () => {
  it('parses stored values; anything else means system', () => {
    expect(parseThemePreference('dark')).toBe('dark');
    expect(parseThemePreference('light')).toBe('light');
    expect(parseThemePreference('system')).toBe('system');
    expect(parseThemePreference(null)).toBe('system');
    expect(parseThemePreference('purple')).toBe('system');
  });

  it.each([
    ['light', false, 'light'],
    ['light', true, 'light'],
    ['dark', false, 'dark'],
    ['system', true, 'dark'],
    ['system', false, 'light'],
  ] as const)('%s with system dark=%s → %s', (preference, systemDark, expected) => {
    expect(resolveTheme(preference, systemDark)).toBe(expected);
  });

  it('cycles light → dark → system → light', () => {
    expect(nextThemePreference('light')).toBe('dark');
    expect(nextThemePreference('dark')).toBe('system');
    expect(nextThemePreference('system')).toBe('light');
  });
});

describe('brand colours', () => {
  it('computes WCAG contrast ratios', () => {
    expect(contrastRatio('#ffffff', '#000000')).toBeCloseTo(21, 5);
    expect(contrastRatio('#777777', '#777777')).toBeCloseTo(1, 5);
  });

  it('picks the text colour with more contrast', () => {
    expect(readableForeground('#2563eb')).toBe('#ffffff'); // default primary (blue)
    expect(readableForeground('#f59e0b')).toBe('#000000'); // default accent (amber)
    expect(readableForeground('#ffff00')).toBe('#000000');
    expect(readableForeground('#1e1e1e')).toBe('#ffffff');
  });

  it('default brand primary text meets AA (4.5:1)', () => {
    const vars = brandCssVariables({ primaryColor: '#2563eb', accentColor: '#f59e0b' });
    expect(vars['--brand-primary-foreground']).toBe('#ffffff');
    expect(contrastRatio('#2563eb', '#ffffff')).toBeGreaterThanOrEqual(4.5);
    expect(vars).toEqual({
      '--brand-primary': '#2563eb',
      '--brand-primary-foreground': '#ffffff',
      '--brand-accent': '#f59e0b',
      '--brand-accent-foreground': '#000000',
    });
  });
});
