import { SSE_RING_BUFFER_SIZE, type WsEvent } from '@flowtick/shared';

type Subscriber = (evt: WsEvent) => void;

/**
 * Per-process SSE fan-out state (plan.md §11.3):
 * - a per-workspace ring buffer (~500 events) for `last=` resume replay,
 * - local subscriber sets fed by the single LISTEN connection.
 * Correctness never depends on the buffer — a miss degrades to `reset`.
 */
export class SseHub {
  private readonly buffers = new Map<string, WsEvent[]>();
  private readonly subscribers = new Map<string, Set<Subscriber>>();

  constructor(private readonly bufferSize: number = SSE_RING_BUFFER_SIZE) {}

  /** Called for every event delivered by the LISTEN connection. */
  dispatch(evt: WsEvent): void {
    let buffer = this.buffers.get(evt.workspaceId);
    if (!buffer) {
      buffer = [];
      this.buffers.set(evt.workspaceId, buffer);
    }
    buffer.push(evt);
    if (buffer.length > this.bufferSize) {
      buffer.splice(0, buffer.length - this.bufferSize);
    }
    const subs = this.subscribers.get(evt.workspaceId);
    if (subs) {
      for (const sub of subs) {
        try {
          sub(evt);
        } catch (err) {
          console.error('[sse] subscriber threw:', err);
        }
      }
    }
  }

  subscribe(workspaceId: string, fn: Subscriber): () => void {
    let subs = this.subscribers.get(workspaceId);
    if (!subs) {
      subs = new Set();
      this.subscribers.set(workspaceId, subs);
    }
    subs.add(fn);
    return () => {
      subs.delete(fn);
      if (subs.size === 0) this.subscribers.delete(workspaceId);
    };
  }

  /**
   * Events after `lastEventId` for a workspace, or null when the id is not in
   * the buffer (restart/eviction) — the caller must send `event: reset`.
   */
  replayAfter(workspaceId: string, lastEventId: number): WsEvent[] | null {
    const buffer = this.buffers.get(workspaceId) ?? [];
    const idx = buffer.findIndex((evt) => evt.eventId === lastEventId);
    if (idx === -1) return null;
    return buffer.slice(idx + 1);
  }

  subscriberCount(workspaceId: string): number {
    return this.subscribers.get(workspaceId)?.size ?? 0;
  }
}
