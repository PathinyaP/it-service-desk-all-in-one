import type { z } from 'zod';

/** A failed API call. `problem` is the RFC 9457 body when the server sent one. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string | undefined;

  constructor(status: number, code: string | undefined, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

async function problemOf(res: Response): Promise<{ code?: string; title?: string }> {
  try {
    const body = (await res.json()) as { code?: unknown; title?: unknown };
    return {
      ...(typeof body.code === 'string' ? { code: body.code } : {}),
      ...(typeof body.title === 'string' ? { title: body.title } : {}),
    };
  } catch {
    return {};
  }
}

/** GET a JSON resource and validate it with the shared Zod schema. */
export async function apiGet<S extends z.ZodType>(
  path: string,
  schema: S,
  signal?: AbortSignal,
): Promise<z.infer<S>> {
  const res = await fetch(path, {
    credentials: 'same-origin',
    headers: { accept: 'application/json' },
    ...(signal ? { signal } : {}),
  });
  if (!res.ok) {
    const problem = await problemOf(res);
    throw new ApiError(res.status, problem.code, problem.title ?? res.statusText);
  }
  return schema.parse(await res.json());
}
