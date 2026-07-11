/**
 * Mock provider HTTP for calendar-sync tests. Each factory returns a
 * `FetchLike` (injected via configureCalendarSync({ fetchImpl })) plus a
 * mutable `state` the test asserts against — the same seam pushService uses
 * for web-push. No real network is ever touched.
 */
import type { FetchLike } from '../src/calendarSync/config';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

function jsonResponse(body: Json, status = 200): Response {
  if (status === 204) return new Response(null, { status: 204 });
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

// ---------------------------------------------------------------------------
// Google
// ---------------------------------------------------------------------------

export interface PullPage {
  items?: Json[];
  value?: Json[];
  nextPageToken?: string;
  nextSyncToken?: string;
  nextLink?: string;
  deltaLink?: string;
  status?: number;
}

export interface GoogleMockState {
  tokenExchanges: number;
  refreshes: number;
  hasFlowTickCalendar: boolean;
  createdEvents: Map<string, Json>;
  updatedEvents: string[];
  deletedEvents: string[];
  pullPages: PullPage[];
  pullIndex: number;
  /** When true, the next calendar API call 401s once (cleared on refresh). */
  failNextWith401: boolean;
  accountEmail: string;
  accessToken: string;
}

export function googleMock(init?: Partial<GoogleMockState>): {
  fetchImpl: FetchLike;
  state: GoogleMockState;
} {
  const state: GoogleMockState = {
    tokenExchanges: 0,
    refreshes: 0,
    hasFlowTickCalendar: false,
    createdEvents: new Map(),
    updatedEvents: [],
    deletedEvents: [],
    pullPages: [],
    pullIndex: 0,
    failNextWith401: false,
    accountEmail: 'user@gmail.com',
    accessToken: 'g-access-1',
    ...init,
  };
  let eventSeq = 0;

  const fetchImpl: FetchLike = async (rawUrl, reqInit) => {
    const method = (reqInit?.method ?? 'GET').toUpperCase();
    const u = new URL(rawUrl);
    const { host, pathname: path } = u;

    if (host === 'oauth2.googleapis.com' && path === '/token') {
      const body = String(reqInit?.body ?? '');
      if (body.includes('grant_type=refresh_token')) {
        state.refreshes += 1;
        state.accessToken = `g-access-refreshed-${state.refreshes}`;
        state.failNextWith401 = false;
        return jsonResponse({ access_token: state.accessToken, expires_in: 3600 });
      }
      state.tokenExchanges += 1;
      return jsonResponse({
        access_token: state.accessToken,
        refresh_token: 'g-refresh-1',
        expires_in: 3600,
      });
    }
    if (host === 'oauth2.googleapis.com' && path === '/revoke') return jsonResponse({});

    if (host === 'www.googleapis.com' && state.failNextWith401) {
      return jsonResponse({ error: { message: 'invalid credentials' } }, 401);
    }

    if (path.endsWith('/users/me/calendarList/primary')) {
      return jsonResponse({ id: state.accountEmail });
    }
    if (path.endsWith('/users/me/calendarList')) {
      return jsonResponse({
        items: state.hasFlowTickCalendar ? [{ id: 'flowtick-cal', summary: 'FlowTick' }] : [],
      });
    }
    if (path.endsWith('/calendars') && method === 'POST') {
      state.hasFlowTickCalendar = true;
      return jsonResponse({ id: 'flowtick-cal' });
    }

    const isPrimaryEvents = path.includes('/calendars/primary/events');
    if (isPrimaryEvents && method === 'GET') {
      const page = state.pullPages[state.pullIndex];
      state.pullIndex += 1;
      if (page?.status && page.status >= 400) return jsonResponse({ error: {} }, page.status);
      return jsonResponse({
        items: page?.items ?? [],
        ...(page?.nextPageToken ? { nextPageToken: page.nextPageToken } : {}),
        nextSyncToken: page?.nextSyncToken ?? 'g-sync-final',
      });
    }

    const evMatch = path.match(/\/calendars\/[^/]+\/events(?:\/([^/]+))?$/);
    if (evMatch && !isPrimaryEvents) {
      const eventId = evMatch[1];
      if (method === 'POST') {
        const id = `g-evt-${++eventSeq}`;
        state.createdEvents.set(id, JSON.parse(String(reqInit?.body ?? '{}')));
        return jsonResponse({ id });
      }
      if (method === 'PUT' && eventId) {
        if (!state.createdEvents.has(eventId)) return jsonResponse({}, 404);
        state.updatedEvents.push(eventId);
        state.createdEvents.set(eventId, JSON.parse(String(reqInit?.body ?? '{}')));
        return jsonResponse({ id: eventId });
      }
      if (method === 'DELETE' && eventId) {
        state.deletedEvents.push(eventId);
        state.createdEvents.delete(eventId);
        return jsonResponse(null, 204);
      }
    }

    return jsonResponse({ error: `google mock: unhandled ${method} ${rawUrl}` }, 500);
  };

  return { fetchImpl, state };
}

// ---------------------------------------------------------------------------
// Microsoft (Graph)
// ---------------------------------------------------------------------------

const GRAPH = 'https://graph.microsoft.com/v1.0';

export interface MicrosoftMockState {
  tokenExchanges: number;
  refreshes: number;
  hasFlowTickCalendar: boolean;
  createdEvents: Map<string, Json>;
  updatedEvents: string[];
  deletedEvents: string[];
  pullPages: PullPage[];
  pullIndex: number;
  /** When true, the next incremental delta (a stored deltaLink) returns 410 once. */
  invalidateNextDelta: boolean;
  accountEmail: string;
  accessToken: string;
}

export function microsoftMock(init?: Partial<MicrosoftMockState>): {
  fetchImpl: FetchLike;
  state: MicrosoftMockState;
} {
  const state: MicrosoftMockState = {
    tokenExchanges: 0,
    refreshes: 0,
    hasFlowTickCalendar: false,
    createdEvents: new Map(),
    updatedEvents: [],
    deletedEvents: [],
    pullPages: [],
    pullIndex: 0,
    invalidateNextDelta: false,
    accountEmail: 'user@outlook.com',
    accessToken: 'm-access-1',
    ...init,
  };
  let eventSeq = 0;

  const fetchImpl: FetchLike = async (rawUrl, reqInit) => {
    const method = (reqInit?.method ?? 'GET').toUpperCase();
    const u = new URL(rawUrl);
    const { host, pathname: path } = u;

    if (host === 'login.microsoftonline.com' && path.endsWith('/oauth2/v2.0/token')) {
      const body = String(reqInit?.body ?? '');
      if (body.includes('grant_type=refresh_token')) {
        state.refreshes += 1;
        state.accessToken = `m-access-refreshed-${state.refreshes}`;
        return jsonResponse({
          access_token: state.accessToken,
          refresh_token: 'm-refresh-2',
          expires_in: 3600,
        });
      }
      state.tokenExchanges += 1;
      return jsonResponse({
        access_token: state.accessToken,
        refresh_token: 'm-refresh-1',
        expires_in: 3600,
      });
    }

    if (path.endsWith('/me/calendar')) {
      return jsonResponse({ owner: { address: state.accountEmail } });
    }
    if (path.endsWith('/me/calendars') && method === 'GET') {
      return jsonResponse({
        value: state.hasFlowTickCalendar ? [{ id: 'm-flowtick-cal', name: 'FlowTick' }] : [],
      });
    }
    if (path.endsWith('/me/calendars') && method === 'POST') {
      state.hasFlowTickCalendar = true;
      return jsonResponse({ id: 'm-flowtick-cal' });
    }

    if (path.includes('/me/calendarView/delta') && method === 'GET') {
      const incremental = rawUrl.includes('deltatoken');
      if (incremental && state.invalidateNextDelta) {
        state.invalidateNextDelta = false;
        return jsonResponse({ error: { code: 'resyncRequired' } }, 410);
      }
      const page = state.pullPages[state.pullIndex];
      state.pullIndex += 1;
      const out: Json = { value: page?.value ?? [] };
      if (page?.nextLink) out['@odata.nextLink'] = page.nextLink;
      else {
        out['@odata.deltaLink'] =
          page?.deltaLink ?? `${GRAPH}/me/calendarView/delta?$deltatoken=tok-${state.pullIndex}`;
      }
      return jsonResponse(out);
    }

    // events: POST /me/calendars/{id}/events, PATCH/DELETE /me/events/{id}
    if (path.endsWith('/events') && method === 'POST') {
      const id = `m-evt-${++eventSeq}`;
      state.createdEvents.set(id, JSON.parse(String(reqInit?.body ?? '{}')));
      return jsonResponse({ id });
    }
    const evMatch = path.match(/\/me\/events\/([^/]+)$/);
    const eventId = evMatch?.[1];
    if (eventId) {
      if (method === 'PATCH') {
        if (!state.createdEvents.has(eventId)) return jsonResponse({}, 404);
        state.updatedEvents.push(eventId);
        state.createdEvents.set(eventId, JSON.parse(String(reqInit?.body ?? '{}')));
        return jsonResponse({ id: eventId });
      }
      if (method === 'DELETE') {
        state.deletedEvents.push(eventId);
        state.createdEvents.delete(eventId);
        return jsonResponse(null, 204);
      }
    }

    return jsonResponse({ error: `microsoft mock: unhandled ${method} ${rawUrl}` }, 500);
  };

  return { fetchImpl, state };
}
