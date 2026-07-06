/** Pure unit tests for the SSE ticket store + ring buffer (no DB needed). */
import { describe, expect, it } from 'vitest';
import type { WsEvent } from '@flowtick/shared';
import { SseHub } from '../src/sse/hub';
import { TicketStore } from '../src/sse/tickets';

const WS = '11111111-1111-4111-8111-111111111111';

function evt(eventId: number, entityId = `e${eventId}`): WsEvent {
  return { workspaceId: WS, eventId, type: 'task.updated', entity: 'task', entityId };
}

describe('TicketStore', () => {
  it('issues tickets bound to user + workspace and consumes them once', () => {
    const store = new TicketStore();
    const { ticket, expiresInMs } = store.issue('user-1', WS);
    expect(expiresInMs).toBe(30_000);

    const data = store.consume(ticket);
    expect(data).toEqual({ userId: 'user-1', workspaceId: WS, expiresAt: expect.any(Number) });

    // single use
    expect(store.consume(ticket)).toBeNull();
  });

  it('expires tickets after the TTL', () => {
    let now = 1_000_000;
    const store = new TicketStore(30_000, () => now);
    const { ticket } = store.issue('user-1', WS);

    now += 30_001;
    expect(store.consume(ticket)).toBeNull();
  });

  it('an expired ticket cannot be resurrected even before sweep', () => {
    let now = 0;
    const store = new TicketStore(10, () => now);
    const { ticket } = store.issue('u', WS);
    now = 11;
    expect(store.consume(ticket)).toBeNull();
    expect(store.size).toBe(0);
  });

  it('sweeps expired tickets on issue', () => {
    let now = 0;
    const store = new TicketStore(10, () => now);
    store.issue('u1', WS);
    store.issue('u2', WS);
    expect(store.size).toBe(2);
    now = 100;
    store.issue('u3', WS);
    expect(store.size).toBe(1); // the two stale ones were swept
  });
});

describe('SseHub ring buffer', () => {
  it('replays only events after last, per workspace', () => {
    const hub = new SseHub();
    hub.dispatch(evt(1));
    hub.dispatch(evt(2));
    hub.dispatch(evt(3));

    expect(hub.replayAfter(WS, 1)?.map((e) => e.eventId)).toEqual([2, 3]);
    expect(hub.replayAfter(WS, 3)).toEqual([]); // caught up
    expect(hub.replayAfter(WS, 999)).toBeNull(); // unknown -> reset
    expect(hub.replayAfter('other-ws', 1)).toBeNull();
  });

  it('caps the buffer at the configured size (oldest evicted)', () => {
    const hub = new SseHub(5);
    for (let i = 1; i <= 12; i++) hub.dispatch(evt(i));
    // buffer now holds [8..12]
    expect(hub.replayAfter(WS, 8)?.map((e) => e.eventId)).toEqual([9, 10, 11, 12]);
    expect(hub.replayAfter(WS, 7)).toBeNull(); // evicted -> reset
  });

  it('notifies subscribers and supports unsubscribe', () => {
    const hub = new SseHub();
    const seen: number[] = [];
    const unsubscribe = hub.subscribe(WS, (e) => seen.push(e.eventId));
    hub.dispatch(evt(1));
    unsubscribe();
    hub.dispatch(evt(2));
    expect(seen).toEqual([1]);
    expect(hub.subscriberCount(WS)).toBe(0);
  });
});
