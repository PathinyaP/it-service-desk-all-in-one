import { isErrorCode, type ErrorCode } from '@itdesk/shared';
import type { FastifyError, FastifyInstance, FastifyRequest } from 'fastify';

/** Base for all expected application errors. The HTTP layer maps it to RFC 9457 problem+json. */
export class AppError extends Error {
  override readonly name: string = 'AppError';
  readonly status: number;
  /** Stable machine-readable code (`ERROR_CODES`); `errors:<code>` in the locale files. */
  readonly code: ErrorCode;
  /** RFC 9457 extension members (e.g. which password rules failed). Never secrets. */
  readonly extensions: Readonly<Record<string, unknown>> | undefined;

  constructor(
    status: number,
    code: ErrorCode,
    message: string,
    extensions?: Readonly<Record<string, unknown>>,
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.extensions = extensions;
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
  [extension: string]: unknown;
}

const PROBLEM_CONTENT_TYPE = 'application/problem+json; charset=utf-8';

function problemFor(error: FastifyError | AppError, url: string): ProblemDetails {
  if (error instanceof AppError) {
    return {
      ...error.extensions,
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
      // Plugins do not always set a code.
      code: typeof error.code === 'string' ? error.code.toLowerCase() : 'client_error',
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

/** The `errors:<code>` text in the caller's language, or undefined to keep the English message. */
export type ErrorTitleTranslator = (
  request: FastifyRequest,
  code: ErrorCode,
) => Promise<string | undefined>;

/**
 * problem+json for every error. With a translator, `title` is in the caller's language
 * (`errors:<code>`; plugin errors without a known code use `client_error`) and, for 4xx, the
 * original English message moves to `detail`. 5xx never show details.
 */
export function registerErrorHandling(
  app: FastifyInstance,
  translate?: ErrorTitleTranslator,
): void {
  app.setErrorHandler<FastifyError | AppError>(async (error, request, reply) => {
    const problem = problemFor(error, request.url);
    if (problem.status >= 500) request.log.error({ err: error }, 'unhandled error');
    if (translate) {
      const code: ErrorCode = isErrorCode(problem.code)
        ? problem.code
        : problem.status >= 500
          ? 'internal_error'
          : 'client_error';
      try {
        const title = await translate(request, code);
        if (title) {
          if (problem.status < 500 && title !== problem.title) problem.detail = problem.title;
          problem.title = title;
        }
      } catch (translateError) {
        request.log.warn({ err: translateError }, 'could not translate an error title');
      }
    }
    return reply.status(problem.status).type(PROBLEM_CONTENT_TYPE).send(problem);
  });
}

export function sendNotFound(url: string): ProblemDetails {
  return { type: 'about:blank', title: 'Not Found', status: 404, code: 'not_found', instance: url };
}

export { PROBLEM_CONTENT_TYPE };

export class ValidationError extends AppError {
  override readonly name = 'ValidationError';
  constructor(issues: readonly { path: string; message: string }[]) {
    super(400, 'validation_error', 'Request validation failed', { issues });
  }
}

export class UnauthenticatedError extends AppError {
  override readonly name = 'UnauthenticatedError';
  constructor() {
    super(401, 'unauthenticated', 'Sign in required');
  }
}

export class ForbiddenError extends AppError {
  override readonly name = 'ForbiddenError';
  constructor(code: ErrorCode = 'forbidden', message = 'Not allowed') {
    super(403, code, message);
  }
}

/** 409: the request conflicts with stored data (`email_taken`, `in_use`, …). */
export class ConflictError extends AppError {
  override readonly name = 'ConflictError';
  constructor(code: ErrorCode, message: string) {
    super(409, code, message);
  }
}

/** 400 for a body that is well-formed but points at things that do not exist. */
export class UnknownReferenceError extends AppError {
  override readonly name = 'UnknownReferenceError';
  constructor(field: string) {
    super(400, 'unknown_reference', `Unknown ${field}`, { field });
  }
}
