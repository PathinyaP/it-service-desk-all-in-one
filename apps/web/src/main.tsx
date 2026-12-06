import { QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';
import { ApiError } from './lib/api.ts';
import { i18n, loadUiText } from './lib/i18n.ts';
import { chooseLocale, directionOf, languagesQuery, storedLocale } from './lib/languages.ts';
import { SESSION_KEY, sessionQuery } from './lib/session.ts';
import { ThemeProvider } from './lib/theme-provider.tsx';
import { createAppRouter } from './router.tsx';
import './styles.css';

const root = document.getElementById('root');
if (!root) throw new Error('#root element missing');

const queryClient: QueryClient = new QueryClient({
  defaultOptions: { queries: { refetchOnWindowFocus: false, retry: 1 } },
  queryCache: new QueryCache({
    // Session expired or ended elsewhere: forget it and re-run the guards (→ sign-in page).
    onError: (error) => {
      if (error instanceof ApiError && error.status === 401) {
        queryClient.setQueryData(SESSION_KEY, null);
        void router.invalidate();
      }
    },
  }),
});
const router = createAppRouter(queryClient);

/** Pick the UI language and load its text before the first render (no English flash). */
async function prepareLanguage(): Promise<void> {
  const [languages, session] = await Promise.all([
    queryClient.query(languagesQuery),
    queryClient.query(sessionQuery).catch(() => null),
  ]);
  const locale = chooseLocale(
    { stored: storedLocale(), userLocale: session?.user.locale, browser: navigator.languages },
    languages,
  );
  await loadUiText(locale);
  document.documentElement.lang = locale;
  document.documentElement.dir = directionOf(locale, languages);
}

void prepareLanguage().finally(() => {
  createRoot(root).render(
    <StrictMode>
      <I18nextProvider i18n={i18n}>
        <ThemeProvider>
          <QueryClientProvider client={queryClient}>
            <RouterProvider router={router} />
          </QueryClientProvider>
        </ThemeProvider>
      </I18nextProvider>
    </StrictMode>,
  );
});
