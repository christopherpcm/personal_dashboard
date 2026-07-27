/**
 * Cross-instance SSE fan-out over Postgres LISTEN/NOTIFY (plan.md §11.4).
 *
 * - `publishEvent` does `NOTIFY ws_events, '<small json>'` (ids only, < 8KB).
 * - `startWsEventListener` holds ONE dedicated LISTEN connection per server
 *   process (postgres.js dedicates a connection to listen internally) and
 *   forwards decoded events to the local subscriber callback.
 *
 * Works identically with 1 instance or N, locally and in prod.
 */
import { SSE_CHANNEL, wsEventSchema, type WsEvent } from '@flowtick/shared';
import type { Sql } from './client';

let lastEventId = 0;

/**
 * Time-based, monotonically increasing event id. Millisecond epoch * 1000
 * plus a rolling counter keeps ids unique within a process and roughly
 * ordered across processes (exact ordering is not load-bearing: replay works
 * by position of `last` in the ring buffer, and misses degrade to `reset`).
 */
export function nextEventId(now = Date.now()): number {
  const candidate = now * 1000;
  lastEventId = candidate > lastEventId ? candidate : lastEventId + 1;
  return lastEventId;
}

/** Publish a workspace event to every server instance via NOTIFY. */
export async function publishEvent(
  sql: Sql,
  workspaceId: string,
  evt: Omit<WsEvent, 'workspaceId' | 'eventId'> & { eventId?: number },
): Promise<WsEvent> {
  const full: WsEvent = {
    workspaceId,
    eventId: evt.eventId ?? nextEventId(),
    type: evt.type,
    entity: evt.entity,
    entityId: evt.entityId,
    // owner-scoped delivery when the caller supplied an audience (RT-4)
    ...(evt.audienceUserId ? { audienceUserId: evt.audienceUserId } : {}),
  };
  await sql.notify(SSE_CHANNEL, JSON.stringify(full));
  return full;
}

/**
 * Start the per-process LISTEN connection. Returns an unlisten function.
 * Malformed payloads are logged and dropped — never crash the stream path.
 */
export async function startWsEventListener(
  sql: Sql,
  onEvent: (evt: WsEvent) => void,
): Promise<() => Promise<void>> {
  const { unlisten } = await sql.listen(SSE_CHANNEL, (payload) => {
    try {
      const evt = wsEventSchema.parse(JSON.parse(payload));
      onEvent(evt);
    } catch (err) {
      console.error('[ws_events] dropping malformed NOTIFY payload:', err);
    }
  });
  return unlisten;
}
