import type { FastifyError, FastifyInstance } from 'fastify';

/** Base for all expected application errors. The HTTP layer maps it to RFC 9457 problem+json. */
export class AppError extends Error {
  override readonly name: string = 'AppError';
  readonly status: number;
  /** Stable machine-readable code, also used as the i18n key suffix on the client. */
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export class NotFoundError extends AppError {
  override readonly name = 'NotFoundError';
  constructor(message = 'Resource not found') {
    super(404, 'not_found', message);
  }
}

export interface ProblemDetails {
  type: string;
  title: string;
  status: number;
  code: string;
  detail?: string;
  instance?: string;
}

const PROBLEM_CONTENT_TYPE = 'application/problem+json; charset=utf-8';

function problemFor(error: FastifyError | AppError, url: string): ProblemDetails {
  if (error instanceof AppError) {
    return {
      type: 'about:blank',
      title: error.message,
      status: error.status,
      code: error.code,
      instance: url,
    };
  }
  const status = error.statusCode ?? 500;
  // Client errors from Fastify (validation, bad JSON) are safe to describe; 5xx are not.
  if (status < 500) {
    return {
      type: 'about:blank',
      title: error.message,
      status,
      code: error.code.toLowerCase(),
      instance: url,
    };
  }
  return {
    type: 'about:blank',
    title: 'Internal Server Error',
    status: 500,
    code: 'internal_error',
    instance: url,
  };
}

export function registerErrorHandling(app: FastifyInstance): void {
  app.setErrorHandler<FastifyError | AppError>((error, request, reply) => {
    const problem = problemFor(error, request.url);
    if (problem.status >= 500) request.log.error({ err: error }, 'unhandled error');
    return reply.status(problem.status).type(PROBLEM_CONTENT_TYPE).send(problem);
  });
}

export function sendNotFound(url: string): ProblemDetails {
  return { type: 'about:blank', title: 'Not Found', status: 404, code: 'not_found', instance: url };
}

export { PROBLEM_CONTENT_TYPE };
