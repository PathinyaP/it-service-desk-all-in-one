import { sessionInfoSchema, type SessionInfo } from '@itdesk/shared';
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { ApiError, apiGet, apiSend, setCsrfToken } from './api.ts';

export const SESSION_KEY = ['session'] as const;

/** Current session, or null when not signed in (401). */
export async function fetchSession(signal?: AbortSignal): Promise<SessionInfo | null> {
  try {
    const info = await apiGet('/api/v1/auth/session', sessionInfoSchema, signal);
    setCsrfToken(info.csrfToken);
    return info;
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      setCsrfToken(null);
      return null;
    }
    throw error;
  }
}

export const sessionQuery = {
  queryKey: SESSION_KEY,
  queryFn: ({ signal }: { signal: AbortSignal }) => fetchSession(signal),
  staleTime: 60_000,
  retry: false,
} as const;

/** Store session info returned by login / MFA calls (it carries a fresh CSRF token). */
export function storeSession(queryClient: QueryClient, info: SessionInfo): void {
  setCsrfToken(info.csrfToken);
  queryClient.setQueryData(SESSION_KEY, info);
}

/** The signed-in session inside the app layouts (they only render once it is loaded). */
export function useSession(): SessionInfo {
  const { data } = useQuery(sessionQuery);
  if (!data) throw new Error('useSession() used outside a signed-in layout');
  return data;
}

export function useLogout() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => apiSend('POST', '/api/v1/auth/logout'),
    onSettled: () => {
      setCsrfToken(null);
      // Drop every cached answer: the next user must not see this user's data.
      queryClient.clear();
    },
  });
}
