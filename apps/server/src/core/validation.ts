import type { z } from 'zod';
import { ValidationError } from './errors.ts';

/** Validate request input with a shared Zod schema; failures become a 400 problem+json. */
export function parseInput<S extends z.ZodType>(schema: S, input: unknown): z.infer<S> {
  const result = schema.safeParse(input ?? {});
  if (!result.success) {
    throw new ValidationError(
      result.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
    );
  }
  return result.data;
}
