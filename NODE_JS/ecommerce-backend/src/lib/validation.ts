import { z } from 'zod';
import { Errors } from './errors.js';

/**
 * Parses unknown input with a zod schema. On failure it throws a 422 with per-field details,
 * which the error handler turns into a clean JSON response.
 */
export function parseOrThrow<T extends z.ZodType>(schema: T, data: unknown): z.output<T> {
  const result = schema.safeParse(data);
  if (!result.success) {
    throw Errors.validation(
      'Request validation failed',
      result.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
    );
  }
  return result.data;
}

/** Common pagination query: ?page=1&limit=20 (limit is capped at 100 to protect the database). */
export const paginationQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export function pageMeta(page: number, limit: number, total: number) {
  return { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) };
}

/** Strict UUID check for path parameters, so bad ids return 404 instead of a database error. */
export const uuidParam = z.uuid({ message: 'must be a valid id' });
