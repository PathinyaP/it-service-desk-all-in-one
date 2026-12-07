import type { z } from 'zod';

/** A failed API call, from the server's RFC 9457 problem+json body when there is one. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string | undefined;
  /** Extra problem fields, e.g. `issues` of `weak_password`. */
  readonly extensions: Readonly<Record<string, unknown>>;

  constructor(
    status: number,
    code: string | undefined,
    message: string,
    extensions: Readonly<Record<string, unknown>> = {},
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.extensions = extensions;
  }
}

// Session CSRF token (signed double submit): sent on every unsafe request. Set from session info.
let csrfToken: string | null = null;

export function setCsrfToken(token: string | null): void {
  csrfToken = token;
}

async function toApiError(res: Response): Promise<ApiError> {
  let body: Record<string, unknown> = {};
  try {
    body = (await res.json()) as Record<string, unknown>;
  } catch {
    // Not JSON (proxy error page …): status text only.
  }
  const { code, title, ...rest } = body;
  return new ApiError(
    res.status,
    typeof code === 'string' ? code : undefined,
    typeof title === 'string' ? title : res.statusText,
    rest,
  );
}

async function request(
  method: string,
  path: string,
  body: unknown,
  signal: AbortSignal | undefined,
): Promise<Response> {
  const headers: Record<string, string> = { accept: 'application/json' };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (method !== 'GET' && csrfToken) headers['x-csrf-token'] = csrfToken;
  const res = await fetch(path, {
    method,
    credentials: 'same-origin',
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    ...(signal ? { signal } : {}),
  });
  if (!res.ok) throw await toApiError(res);
  return res;
}

/** GET a JSON resource and validate it with the shared Zod schema. */
export async function apiGet<S extends z.ZodType>(
  path: string,
  schema: S,
  signal?: AbortSignal,
): Promise<z.infer<S>> {
  const res = await request('GET', path, undefined, signal);
  return schema.parse(await res.json());
}

/** Upload one file (multipart field `file`); the server keeps it pending until a record takes it. */
export async function apiUpload<S extends z.ZodType>(
  path: string,
  file: File,
  schema: S,
): Promise<z.infer<S>> {
  const form = new FormData();
  form.append('file', file, file.name);
  const headers: Record<string, string> = { accept: 'application/json' };
  if (csrfToken) headers['x-csrf-token'] = csrfToken;
  const res = await fetch(path, {
    method: 'POST',
    credentials: 'same-origin',
    headers,
    body: form,
  });
  if (!res.ok) throw await toApiError(res);
  return schema.parse(await res.json());
}

/** POST/PUT/PATCH/DELETE with a JSON body; validates the response when a schema is given. */
export async function apiSend<S extends z.ZodType>(
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  body?: unknown,
  schema?: S,
): Promise<z.infer<S>> {
  const res = await request(method, path, body ?? {}, undefined);
  if (!schema) return undefined as z.infer<S>;
  return schema.parse(await res.json());
}
