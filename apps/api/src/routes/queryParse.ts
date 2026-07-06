import type { Context } from 'hono';
import type { ZodType } from 'zod';
import { ApiError } from '../errors';

/** Validate query params against a Zod schema; 400 envelope on failure. */
export function parseQuery<T>(c: Context, schema: ZodType<T>): T {
  const parsed = schema.safeParse(c.req.query());
  if (!parsed.success) {
    const message = parsed.error.issues
      .map((i) => (i.path.length ? `${i.path.join('.')}: ${i.message}` : i.message))
      .join('; ');
    throw new ApiError(400, 'invalid_request', message);
  }
  return parsed.data;
}
