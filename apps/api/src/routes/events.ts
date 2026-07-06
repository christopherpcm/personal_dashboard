/**
 * SSE mechanics per plan.md §11:
 * - POST /v1/events/ticket (normal auth + workspace gate) -> single-use ticket.
 * - GET  /v1/events?ticket=…&last=… -> short-lived text/event-stream:
 *   `retry: 2000`, heartbeat comment every 25s, monotonic event ids, replay
 *   from the ring buffer when `last` is known, `event: reset` when it is not,
 *   graceful end at ~110s (below App Runner's ~120s response cap).
 */
import { Hono } from 'hono';
import { streamSSE, type SSEStreamingApi } from 'hono/streaming';
import { SSE_RESET_EVENT, type SseTicketResponse, type WsEvent } from '@flowtick/shared';
import { ApiError } from '../errors';
import type { AppDeps, AppEnv } from '../types';

function writeEvent(stream: SSEStreamingApi, evt: WsEvent): Promise<void> {
  return stream.writeSSE({
    id: String(evt.eventId),
    event: evt.type,
    data: JSON.stringify(evt),
  });
}

/** Behind auth + workspace gate — the ticket inherits {userId, workspaceId}. */
export function eventTicketRoutes(deps: AppDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.post('/events/ticket', (c) => {
    const { ticket, expiresInMs } = deps.tickets.issue(c.get('user').id, c.get('workspaceId'));
    const body: SseTicketResponse = { ticket, expiresInMs };
    return c.json(body, 201);
  });

  return app;
}

/** Ticket-authenticated stream — NOT behind the normal auth middleware. */
export function eventStreamRoute(deps: AppDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.get('/events', (c) => {
    const ticketParam = c.req.query('ticket');
    if (!ticketParam) {
      throw new ApiError(401, 'invalid_ticket', 'Missing ticket query parameter');
    }
    const ticket = deps.tickets.consume(ticketParam);
    if (!ticket) {
      throw new ApiError(401, 'invalid_ticket', 'Ticket is invalid, expired, or already used');
    }
    // `last=` mirrors Last-Event-ID (EventSource sends the header on auto-
    // reconnect; the reconnect wrapper passes the query param).
    const lastRaw = c.req.query('last') ?? c.req.header('last-event-id');

    return streamSSE(c, async (stream) => {
      let finish: () => void = () => undefined;
      const done = new Promise<void>((resolve) => {
        finish = resolve;
      });

      // Serialize all writes through one chain so replay/live/heartbeat
      // frames never interleave.
      let chain: Promise<unknown> = Promise.resolve();
      const enqueue = (write: () => Promise<unknown>) => {
        chain = chain.then(write).catch(() => finish());
      };

      const unsubscribe = deps.hub.subscribe(ticket.workspaceId, (evt) => {
        enqueue(() => writeEvent(stream, evt));
      });
      const heartbeat = setInterval(() => {
        enqueue(() => stream.write(`: hb ${Date.now()}\n\n`));
      }, deps.sse.heartbeatMs);
      // Graceful end below the platform's ~120s response cap; the client
      // reconnect wrapper fetches a fresh ticket and resumes via `last`.
      const endTimer = setTimeout(() => finish(), deps.sse.maxStreamMs);
      stream.onAbort(() => finish());

      enqueue(() => stream.write(`retry: ${deps.sse.retryMs}\n\n`));

      if (lastRaw !== undefined && lastRaw !== '') {
        const last = Number(lastRaw);
        const missed = Number.isSafeInteger(last)
          ? deps.hub.replayAfter(ticket.workspaceId, last)
          : null;
        if (missed === null) {
          // resume window lost (restart/eviction) -> client refetches all
          enqueue(() =>
            stream.writeSSE({
              event: SSE_RESET_EVENT,
              data: JSON.stringify({ reason: 'resume_window_lost' }),
            }),
          );
        } else {
          for (const evt of missed) {
            enqueue(() => writeEvent(stream, evt));
          }
        }
      }

      await done;
      clearInterval(heartbeat);
      clearTimeout(endTimer);
      unsubscribe();
      await chain.catch(() => undefined);
    });
  });

  return app;
}
