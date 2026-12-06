import { healthResponseSchema, type HealthResponse } from '@itdesk/shared';
import { useEffect, useState } from 'react';
import { t } from './lib/i18n.ts';

type ServerState = { kind: 'checking' } | { kind: 'ok'; health: HealthResponse } | { kind: 'fail' };

/** M0 placeholder shell. Real layouts (portal / agent / admin) arrive in M3. */
export function App() {
  const [server, setServer] = useState<ServerState>({ kind: 'checking' });

  useEffect(() => {
    const controller = new AbortController();
    fetch('/health', { signal: controller.signal })
      .then((res) => res.json())
      .then((body: unknown) => {
        setServer({ kind: 'ok', health: healthResponseSchema.parse(body) });
      })
      .catch(() => {
        if (!controller.signal.aborted) setServer({ kind: 'fail' });
      });
    return () => {
      controller.abort();
    };
  }, []);

  return (
    <main>
      <h1>{t('app.name')}</h1>
      <p>{t('app.tagline')}</p>
      <p role="status">
        {server.kind === 'ok'
          ? t('app.status.ok', { version: server.health.version })
          : t(`app.status.${server.kind}`)}
      </p>
    </main>
  );
}
