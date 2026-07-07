/**
 * Typed domain error thrown by the task-domain repos. The API layer maps it
 * onto the `{error:{code,message}}` envelope (codes come from ERROR_CODES in
 * @flowtick/shared so the wire contract stays closed).
 */
import type { ErrorCode } from '@flowtick/shared';

export class DomainError extends Error {
  constructor(
    public readonly status: 400 | 403 | 404 | 409,
    public readonly code: ErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'DomainError';
  }
}

export function notFound(what: string): DomainError {
  return new DomainError(404, 'not_found', `${what} not found`);
}
