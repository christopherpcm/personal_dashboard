/** Header carrying the active workspace id on every workspace-scoped request. */
export const WORKSPACE_HEADER = 'X-Workspace-Id';

/** Default HS256 secret for the dev token verifier (NEVER used in production). */
export const DEFAULT_DEV_JWT_SECRET = 'flowtick-dev-secret';

/** Name of the auto-created default personal list per user per workspace. */
export const INBOX_LIST_NAME = 'Inbox';

/** Attachment size cap (plan.md §0): 20 MB per file, stored in Postgres bytea. */
export const ATTACHMENT_MAX_BYTES = 20 * 1024 * 1024;

/** Max subtask nesting depth (plan.md §6.1). */
export const MAX_SUBTASK_DEPTH = 5;

/** Stable machine-readable error codes used in the `{error:{code,message}}` envelope. */
export const ERROR_CODES = [
  'unauthorized',
  'invalid_token',
  'invalid_ticket',
  'workspace_header_missing',
  'forbidden',
  'not_found',
  'invalid_request',
  'conflict',
  'internal',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

/** Consistent error envelope shape for every non-2xx API response (plan.md §11). */
export interface ErrorEnvelope {
  error: {
    code: ErrorCode;
    message: string;
  };
}
