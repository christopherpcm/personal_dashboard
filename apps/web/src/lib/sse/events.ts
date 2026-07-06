import type { QueryClient } from '@tanstack/react-query';

import { apiFetch, ApiError, NetworkError } from '../api/client';

/**
 * SSE client per plan.md §11:
 *  - `POST /v1/events/ticket` (normal auth headers) → single-use ticket, 30s TTL
 *  - `new EventSource('/v1/events?ticket=…&last=<id>')`
 *  - App Runner caps responses at ~120s, so streams end constantly by design;
 *    every error/close fetches a FRESH ticket (they are single-use) and reopens
 *    with a small backoff.
 *  - Tracks the last seen event id and passes it as `last=` on reconnect.
 *  - `event: reset` → the server lost replay history → invalidate all queries.
 *  - Resilient to a missing backend: capped exponential backoff, never throws,
 *    logs once per state change (no console spam).
 */

export type EventHandler = (data: unknown, eventId: string | null) => void;

export interface EventsConnection {
  /** Register a handler for a named SSE event type. Returns an unsubscribe fn. */
  subscribe(eventType: string, handler: EventHandler): () => void;
  /** Close the stream and stop reconnecting. */
  close(): void;
}

interface ConnectOptions {
  queryClient: QueryClient;
  /** Test seam / future config. Defaults to the real endpoints. */
  ticketPath?: string;
  streamPath?: string;
}

const MIN_BACKOFF_MS = 1_000;
const MAX_BACKOFF_MS = 30_000;
/** After this many consecutive failures we keep retrying at MAX_BACKOFF, silently. */
const QUIET_AFTER_FAILURES = 3;

export function connectEvents(opts: ConnectOptions): EventsConnection {
  const ticketPath = opts.ticketPath ?? '/v1/events/ticket';
  const streamPath = opts.streamPath ?? '/v1/events';

  const handlers = new Map<string, Set<EventHandler>>();
  let es: EventSource | null = null;
  let lastEventId: string | null = null;
  let closed = false;
  let failures = 0;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let wasConnected = false;

  function dispatch(eventType: string, raw: MessageEvent) {
    if (raw.lastEventId) lastEventId = raw.lastEventId;
    let data: unknown = raw.data;
    try {
      data = JSON.parse(raw.data as string);
    } catch {
      /* keep raw string */
    }
    handlers.get(eventType)?.forEach((h) => h(data, lastEventId));
  }

  function scheduleReconnect() {
    if (closed) return;
    failures += 1;
    const backoff = Math.min(MAX_BACKOFF_MS, MIN_BACKOFF_MS * 2 ** (failures - 1));
    if (failures <= QUIET_AFTER_FAILURES) {
      console.info(`[sse] disconnected; retrying in ${Math.round(backoff / 1000)}s`);
    }
    reconnectTimer = setTimeout(() => void open(), backoff);
  }

  async function open(): Promise<void> {
    if (closed) return;
    let ticket: string;
    try {
      const res = await apiFetch<{ ticket: string }>(ticketPath, { method: 'POST' });
      ticket = res.ticket;
    } catch (err) {
      // Backend absent (NetworkError) or refused (ApiError) — back off and retry.
      if (!(err instanceof NetworkError) && !(err instanceof ApiError)) {
        console.warn('[sse] unexpected ticket error', err);
      }
      scheduleReconnect();
      return;
    }

    const params = new URLSearchParams({ ticket });
    if (lastEventId) params.set('last', lastEventId);
    const source = new EventSource(`${streamPath}?${params.toString()}`);
    es = source;

    source.onopen = () => {
      if (!wasConnected || failures > 0) console.info('[sse] connected');
      wasConnected = true;
      failures = 0;
    };

    // The server lost replay history — resync everything.
    source.addEventListener('reset', (e) => {
      if ((e as MessageEvent).lastEventId) lastEventId = (e as MessageEvent).lastEventId;
      void opts.queryClient.invalidateQueries();
    });

    source.onmessage = (e) => dispatch('message', e);

    // Re-attach listeners for every subscribed named event type.
    for (const type of handlers.keys()) {
      if (type === 'message' || type === 'reset') continue;
      source.addEventListener(type, (e) => dispatch(type, e as MessageEvent));
    }

    source.onerror = () => {
      // Tickets are single-use: never rely on EventSource auto-reconnect.
      source.close();
      if (es === source) es = null;
      scheduleReconnect();
    };
  }

  void open();

  return {
    subscribe(eventType, handler) {
      let set = handlers.get(eventType);
      if (!set) {
        set = new Set();
        handlers.set(eventType, set);
        // Attach to a live stream immediately for a brand-new event type.
        if (es && eventType !== 'message' && eventType !== 'reset') {
          es.addEventListener(eventType, (e) => dispatch(eventType, e as MessageEvent));
        }
      }
      set.add(handler);
      return () => {
        set.delete(handler);
      };
    },
    close() {
      closed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      es?.close();
      es = null;
    },
  };
}
