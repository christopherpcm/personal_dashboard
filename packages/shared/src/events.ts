import { z } from 'zod';

/** Postgres NOTIFY channel used for cross-instance SSE fan-out (plan.md §11.4). */
export const SSE_CHANNEL = 'ws_events';

/** One-time SSE ticket TTL (plan.md §11.1). */
export const SSE_TICKET_TTL_MS = 30_000;
/** Heartbeat comment interval (plan.md §11.2). */
export const SSE_HEARTBEAT_MS = 25_000;
/** Streams are gracefully ended before App Runner's ~120s response cap. */
export const SSE_STREAM_MAX_MS = 110_000;
/** `retry:` value sent to EventSource clients. */
export const SSE_RETRY_MS = 2_000;
/** Per-workspace in-memory ring buffer size (~last 5 minutes of events). */
export const SSE_RING_BUFFER_SIZE = 500;
/** Event name telling clients to invalidate all caches (resume impossible). */
export const SSE_RESET_EVENT = 'reset';

export const SSE_ENTITIES = [
  'workspace',
  'membership',
  'invite',
  'list',
  'folder',
  'tag',
  'filter',
  'task',
  'project',
  'sprint',
  'comment',
  'notification',
  'habit',
] as const;
export type SseEntity = (typeof SSE_ENTITIES)[number];

export type SseAction = 'created' | 'updated' | 'deleted';

/** SSE event name, e.g. `task.updated`. Also used as the `event:` field. */
export type SseEventType = `${SseEntity}.${SseAction}`;

/**
 * The small payload carried through NOTIFY and down the SSE stream
 * (< 8KB — ids only, never documents; clients refetch details).
 */
export interface WsEvent {
  workspaceId: string;
  /** Monotonically increasing (time-based) — used as the SSE `id:` field. */
  eventId: number;
  type: SseEventType;
  entity: SseEntity;
  entityId: string;
  /**
   * Deliver ONLY to this user (red-team RT-4). Events fan out per workspace, so
   * without this every member learned the id and timing of another member's
   * PRIVATE personal task, list, tag or notification — unreadable, but a
   * metadata leak. Set it for owner-scoped entities; leave it undefined for
   * genuinely shared ones (projects, sprints, board tasks) so they still
   * broadcast. The SSE writer drops non-matching events for both live frames
   * and ring-buffer replay.
   */
  audienceUserId?: string;
}

export const wsEventSchema: z.ZodType<WsEvent> = z.object({
  workspaceId: z.uuid(),
  eventId: z.number().int().positive(),
  type: z.custom<SseEventType>(
    (v) => typeof v === 'string' && /^[a-z_]+\.(created|updated|deleted)$/.test(v),
    'invalid SSE event type',
  ),
  entity: z.enum(SSE_ENTITIES),
  entityId: z.string().min(1),
  audienceUserId: z.string().min(1).optional(),
});

/** Response of POST /v1/events/ticket. */
export interface SseTicketResponse {
  ticket: string;
  /** Milliseconds until the ticket expires (single use either way). */
  expiresInMs: number;
}
