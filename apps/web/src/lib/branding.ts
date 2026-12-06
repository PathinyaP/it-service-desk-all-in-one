import { publicBrandingSchema, type PublicBranding } from '@itdesk/shared';
import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { apiGet } from './api.ts';
import { brandCssVariables } from './theme.ts';

export const brandingQuery = {
  queryKey: ['branding'],
  queryFn: ({ signal }: { signal: AbortSignal }) =>
    apiGet('/api/v1/branding', publicBrandingSchema, signal),
  staleTime: 5 * 60_000,
} as const;

/** Organisation name and brand colours from settings; undefined until loaded (or on error). */
export function useBranding(): PublicBranding | undefined {
  return useQuery(brandingQuery).data;
}

/** Writes the brand colours to CSS variables on <html>; the CSS defaults stay on error. */
export function useApplyBranding(branding: PublicBranding | undefined): void {
  useEffect(() => {
    if (!branding) return;
    const style = document.documentElement.style;
    for (const [name, value] of Object.entries(brandCssVariables(branding))) {
      style.setProperty(name, value);
    }
    document.title = branding.orgName;
  }, [branding]);
}
