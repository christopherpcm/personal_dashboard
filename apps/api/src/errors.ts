import type { Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { z, type ZodType } from 'zod';
import type { ErrorCode, ErrorEnvelope } from '@flowtick/shared';
import { DomainError } from '@flowtick/db';

/** Throwable API error rendered as the `{error:{code,message}}` envelope. */
export class ApiError extends Error {
  constructor(
    public readonly status: ContentfulStatusCode,
    public readonly code: ErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export function envelope(code: ErrorCode, message: string): ErrorEnvelope {
  return { error: { code, message } };
}

/** Global error handler: EVERY non-2xx response uses the envelope. */
export function onError(err: Error, c: Context): Response {
  if (err instanceof ApiError) {
    return c.json(envelope(err.code, err.message), err.status);
  }
  // Typed errors thrown by the packages/db repos (task domain).
  if (err instanceof DomainError) {
    return c.json(envelope(err.code, err.message), err.status);
  }
  if (err instanceof z.ZodError) {
    return c.json(envelope('invalid_request', formatZodError(err)), 400);
  }
  // Malformed uuid/enum text reaching Postgres (e.g. GET /v1/tasks/not-a-uuid)
  // is a caller mistake, not a server fault. 22P02 = invalid_text_representation.
  if (isPgInvalidTextError(err)) {
    return c.json(envelope('invalid_request', 'Malformed identifier in request'), 400);
  }
  console.error('[api] unhandled error:', err);
  return c.json(envelope('internal', 'Internal server error'), 500);
}

function isPgInvalidTextError(err: unknown): boolean {
  for (let cursor = err, depth = 0; cursor && depth < 5; depth += 1) {
    if (typeof cursor === 'object' && 'code' in cursor && cursor.code === '22P02') return true;
    cursor = (cursor as { cause?: unknown }).cause;
  }
  return false;
}

function formatZodError(err: z.ZodError): string {
  return err.issues
    .map((issue) => (issue.path.length ? `${issue.path.join('.')}: ${issue.message}` : issue.message))
    .join('; ');
}

/** Parse + validate a JSON body; 400 envelope on failure. */
export async function parseBody<T>(c: Context, schema: ZodType<T>): Promise<T> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    throw new ApiError(400, 'invalid_request', 'Request body must be valid JSON');
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    throw new ApiError(400, 'invalid_request', formatZodError(parsed.error));
  }
  return parsed.data;
}
