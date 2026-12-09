import type { GraphMailConfig, ImapConfig, MailChannelKind, SmtpConfig } from '@itdesk/shared';
import { ImapFlow } from 'imapflow';
import { createTransport } from 'nodemailer';

/** A message ready to go: composed MIME and the SMTP envelope. */
export interface OutgoingRaw {
  from: string;
  to: string;
  raw: Buffer;
}

/** What one poll hands over per message; the transport archives it once `handle` resolves. */
export type MailHandler = (raw: Buffer) => Promise<void>;

export interface MailTransport {
  /** Log in (and for receivers open the folder); throws the server's answer. */
  verify(): Promise<void>;
  send?(mail: OutgoingRaw): Promise<void>;
  /** Up to `limit` waiting messages, oldest first; each is archived after `handle`. */
  receive?(handle: MailHandler, limit: number, maxBytes: number): Promise<void>;
}

/** Channel → transport. Tests inject a fake one. */
export type TransportFactory = (
  kind: MailChannelKind,
  config: Record<string, unknown>,
) => MailTransport;

const TIMEOUT_MS = 30_000;

export const realTransports: TransportFactory = (kind, config) => {
  switch (kind) {
    case 'SMTP':
      return smtpTransport(config as SmtpConfig);
    case 'IMAP':
      return imapTransport(config as ImapConfig);
    case 'GRAPH_MAIL':
      return graphTransport(config as GraphMailConfig);
  }
};

function smtpTransport(config: SmtpConfig): MailTransport {
  const transport = () =>
    createTransport({
      host: config.host,
      port: config.port,
      secure: config.security === 'TLS',
      requireTLS: config.security === 'STARTTLS',
      ignoreTLS: config.security === 'NONE',
      ...(config.username ? { auth: { user: config.username, pass: config.password ?? '' } } : {}),
      connectionTimeout: TIMEOUT_MS,
      socketTimeout: TIMEOUT_MS,
    });
  return {
    async verify() {
      await transport().verify();
    },
    async send(mail) {
      await transport().sendMail({ envelope: { from: mail.from, to: mail.to }, raw: mail.raw });
    },
  };
}

function imapTransport(config: ImapConfig): MailTransport {
  const client = () =>
    new ImapFlow({
      host: config.host,
      port: config.port,
      secure: config.tls,
      auth: { user: config.username, pass: config.password ?? '' },
      logger: false,
      connectionTimeout: TIMEOUT_MS,
    });
  return {
    async verify() {
      const imap = client();
      await imap.connect();
      try {
        const lock = await imap.getMailboxLock(config.folder);
        lock.release();
      } finally {
        await imap.logout();
      }
    },
    async receive(handle, limit, maxBytes) {
      const imap = client();
      await imap.connect();
      try {
        const lock = await imap.getMailboxLock(config.folder);
        try {
          // Processed mail leaves the folder, so everything still here is waiting.
          const waiting = (await imap.fetchAll('1:*', { uid: true, size: true }))
            .slice(0, limit)
            .map((m) => ({ uid: m.uid, size: m.size ?? 0 }));
          if (waiting.length === 0) return;
          await ensureFolder(imap, config.processedFolder);
          for (const message of waiting) {
            let source: Buffer | undefined = tooLarge(message.size);
            if (message.size <= maxBytes) {
              const fetched = await imap.fetchOne(
                String(message.uid),
                { source: true },
                { uid: true },
              );
              source = fetched ? fetched.source : undefined;
            }
            if (!source) continue;
            await handle(source);
            await imap.messageMove(String(message.uid), config.processedFolder, { uid: true });
          }
        } finally {
          lock.release();
        }
      } finally {
        await imap.logout();
      }
    },
  };
}

/** A stand-in for a message over the size limit: the handler records it and skips it. */
function tooLarge(size: number): Buffer {
  return Buffer.from(`X-ITDesk-Too-Large: ${size}\r\nSubject: (too large)\r\n\r\n`);
}

async function ensureFolder(imap: ImapFlow, path: string): Promise<void> {
  const list = await imap.list();
  if (!list.some((box) => box.path === path)) await imap.mailboxCreate(path);
}

// --- Microsoft Graph (client credentials, application permission Mail.Send / Mail.ReadWrite) ---

const GRAPH = 'https://graph.microsoft.com/v1.0';
const tokens = new Map<string, { value: string; expiresAt: number }>();

function graphTransport(config: GraphMailConfig): MailTransport {
  const mailbox = encodeURIComponent(config.mailbox);

  async function token(): Promise<string> {
    const key = `${config.tenantId}/${config.clientId}`;
    const cached = tokens.get(key);
    if (cached && cached.expiresAt > Date.now() + 60_000) return cached.value;
    const res = await fetch(
      `https://login.microsoftonline.com/${encodeURIComponent(config.tenantId)}/oauth2/v2.0/token`,
      {
        method: 'POST',
        body: new URLSearchParams({
          grant_type: 'client_credentials',
          client_id: config.clientId,
          client_secret: config.clientSecret ?? '',
          scope: 'https://graph.microsoft.com/.default',
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      },
    );
    const body = (await res.json().catch(() => ({}))) as {
      access_token?: string;
      expires_in?: number;
      error_description?: string;
    };
    if (!res.ok || !body.access_token) {
      throw new Error(`Microsoft sign-in failed: ${body.error_description ?? res.status}`);
    }
    tokens.set(key, {
      value: body.access_token,
      expiresAt: Date.now() + (body.expires_in ?? 3600) * 1000,
    });
    return body.access_token;
  }

  async function call(path: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${await token()}`);
    const res = await fetch(`${GRAPH}${path}`, {
      ...init,
      headers,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
      throw new Error(`Microsoft Graph ${res.status}: ${body.error?.message ?? res.statusText}`);
    }
    return res;
  }

  return {
    async verify() {
      await call(`/users/${mailbox}/mailFolders/inbox?$select=id`);
    },
    async send(mail) {
      // MIME as base64 keeps our Message-ID, In-Reply-To and Auto-Submitted headers.
      await call(`/users/${mailbox}/sendMail`, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: mail.raw.toString('base64'),
      });
    },
    async receive(handle, limit, maxBytes) {
      const list = (await (
        await call(
          `/users/${mailbox}/mailFolders/inbox/messages?$filter=isRead eq false` +
            `&$orderby=receivedDateTime&$select=id&$top=${limit}`,
        )
      ).json()) as { value: { id: string }[] };
      for (const { id } of list.value) {
        const path = `/users/${mailbox}/messages/${encodeURIComponent(id)}`;
        const raw = Buffer.from(await (await call(`${path}/$value`)).arrayBuffer());
        await handle(raw.length > maxBytes ? tooLarge(raw.length) : raw);
        await call(path, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ isRead: true }),
        });
      }
    },
  };
}
