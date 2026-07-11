/**
 * Google Calendar + Microsoft Graph adapters — raw fetch, no vendor SDKs.
 *
 * Scopes:
 *   Google  : https://www.googleapis.com/auth/calendar
 *   Microsoft: Calendars.ReadWrite offline_access
 *
 * The account email is derived from the calendar scope alone (Google: the
 * primary calendar id IS the account email; MS: the default calendar owner),
 * so no extra userinfo/User.Read scope is requested.
 */
import type { BusyBlock, CalendarProvider } from '@flowtick/shared';
import {
  CursorInvalidError,
  ProviderAuthError,
  type AuthorizeUrlOpts,
  type FlowTickEvent,
  type ProviderAdapter,
  type PullOpts,
  type PullResult,
  type TokenSet,
  type UpsertEventOpts,
} from './types';

const HTTP_TIMEOUT_MS = 15_000;
/** Follow at most this many delta/page links per pull (safety cap). */
const MAX_PAGES = 25;

function timeoutSignal(): AbortSignal {
  return AbortSignal.timeout(HTTP_TIMEOUT_MS);
}

function form(params: Record<string, string>): string {
  return new URLSearchParams(params).toString();
}

function expiresAtFrom(expiresIn: unknown): Date | null {
  const secs = typeof expiresIn === 'number' ? expiresIn : Number(expiresIn);
  if (!Number.isFinite(secs)) return null;
  return new Date(Date.now() + secs * 1000);
}

async function bodyText(res: Response): Promise<string> {
  try {
    return (await res.text()).slice(0, 500);
  } catch {
    return '';
  }
}

/** Throw a typed error for non-2xx; 401 -> ProviderAuthError. */
async function ensureOk(res: Response, what: string): Promise<void> {
  if (res.ok) return;
  if (res.status === 401) throw new ProviderAuthError(`${what}: 401`);
  throw new Error(`${what}: HTTP ${res.status} ${await bodyText(res)}`);
}

function ymd(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * 86_400_000);
}

// ===========================================================================
// Google
// ===========================================================================

const GOOGLE_AUTH = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN = 'https://oauth2.googleapis.com/token';
const GOOGLE_REVOKE = 'https://oauth2.googleapis.com/revoke';
const GCAL = 'https://www.googleapis.com/calendar/v3';
const GOOGLE_SCOPE = 'https://www.googleapis.com/auth/calendar';

interface GoogleEventDate {
  date?: string;
  dateTime?: string;
}
interface GoogleEvent {
  id?: string;
  status?: string;
  summary?: string;
  start?: GoogleEventDate;
  end?: GoogleEventDate;
}
interface GoogleEventsList {
  items?: GoogleEvent[];
  nextPageToken?: string;
  nextSyncToken?: string;
}

function googleEventBody(event: FlowTickEvent): Record<string, unknown> {
  if (event.allDay) {
    return {
      summary: event.title,
      start: { date: ymd(event.start) },
      // Google all-day end date is exclusive.
      end: { date: ymd(addDays(event.start, 1)) },
    };
  }
  return {
    summary: event.title,
    start: { dateTime: event.start.toISOString() },
    end: { dateTime: event.end.toISOString() },
  };
}

function googleBusyBlock(ev: GoogleEvent): BusyBlock | null {
  const start = ev.start?.dateTime ?? ev.start?.date;
  const end = ev.end?.dateTime ?? ev.end?.date;
  if (!start || !ev.id) return null;
  return { id: ev.id, start, end: end ?? start, subject: ev.summary ?? null };
}

const googleAdapter: ProviderAdapter = {
  provider: 'google',

  authorizeUrl(opts: AuthorizeUrlOpts): string {
    const params = form({
      client_id: opts.clientId,
      redirect_uri: opts.redirectUri,
      response_type: 'code',
      scope: GOOGLE_SCOPE,
      access_type: 'offline',
      prompt: 'consent',
      include_granted_scopes: 'true',
      state: opts.state,
    });
    return `${GOOGLE_AUTH}?${params}`;
  },

  async exchangeCode({ code, redirectUri, creds }, fetchImpl): Promise<TokenSet> {
    const res = await fetchImpl(GOOGLE_TOKEN, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: form({
        code,
        client_id: creds.clientId,
        client_secret: creds.clientSecret,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
      }),
      signal: timeoutSignal(),
    });
    await ensureOk(res, 'google token exchange');
    const json = (await res.json()) as {
      access_token: string;
      refresh_token?: string;
      expires_in?: number;
    };
    return {
      accessToken: json.access_token,
      refreshToken: json.refresh_token ?? null,
      expiresAt: expiresAtFrom(json.expires_in),
    };
  },

  async refresh({ refreshToken, creds }, fetchImpl): Promise<TokenSet> {
    const res = await fetchImpl(GOOGLE_TOKEN, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: form({
        refresh_token: refreshToken,
        client_id: creds.clientId,
        client_secret: creds.clientSecret,
        grant_type: 'refresh_token',
      }),
      signal: timeoutSignal(),
    });
    await ensureOk(res, 'google token refresh');
    const json = (await res.json()) as {
      access_token: string;
      refresh_token?: string;
      expires_in?: number;
    };
    return {
      accessToken: json.access_token,
      // Google usually omits refresh_token on refresh — keep the old one.
      refreshToken: json.refresh_token ?? null,
      expiresAt: expiresAtFrom(json.expires_in),
    };
  },

  async getAccountEmail(accessToken, fetchImpl): Promise<string> {
    const res = await fetchImpl(`${GCAL}/users/me/calendarList/primary`, {
      headers: { authorization: `Bearer ${accessToken}` },
      signal: timeoutSignal(),
    });
    await ensureOk(res, 'google primary calendar');
    const json = (await res.json()) as { id?: string };
    return json.id ?? 'google-account';
  },

  async ensureFlowTickCalendar(accessToken, fetchImpl): Promise<string> {
    const listRes = await fetchImpl(`${GCAL}/users/me/calendarList`, {
      headers: { authorization: `Bearer ${accessToken}` },
      signal: timeoutSignal(),
    });
    await ensureOk(listRes, 'google calendar list');
    const list = (await listRes.json()) as { items?: Array<{ id?: string; summary?: string }> };
    const existing = (list.items ?? []).find((c) => c.summary === 'FlowTick' && c.id);
    if (existing?.id) return existing.id;

    const createRes = await fetchImpl(`${GCAL}/calendars`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${accessToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ summary: 'FlowTick' }),
      signal: timeoutSignal(),
    });
    await ensureOk(createRes, 'google calendar create');
    const created = (await createRes.json()) as { id?: string };
    if (!created.id) throw new Error('google calendar create returned no id');
    return created.id;
  },

  async upsertEvent({ accessToken, calendarId, eventId, event }: UpsertEventOpts, fetchImpl) {
    const base = `${GCAL}/calendars/${encodeURIComponent(calendarId)}/events`;
    const body = JSON.stringify(googleEventBody(event));
    const headers = {
      authorization: `Bearer ${accessToken}`,
      'content-type': 'application/json',
    };
    if (eventId) {
      const res = await fetchImpl(`${base}/${encodeURIComponent(eventId)}`, {
        method: 'PUT',
        headers,
        body,
        signal: timeoutSignal(),
      });
      // Event vanished on the provider — fall through to a create.
      if (res.status !== 404 && res.status !== 410) {
        await ensureOk(res, 'google event update');
        const json = (await res.json()) as { id?: string };
        return json.id ?? eventId;
      }
    }
    const res = await fetchImpl(base, { method: 'POST', headers, body, signal: timeoutSignal() });
    await ensureOk(res, 'google event create');
    const json = (await res.json()) as { id?: string };
    if (!json.id) throw new Error('google event create returned no id');
    return json.id;
  },

  async deleteEvent({ accessToken, calendarId, eventId }, fetchImpl): Promise<void> {
    const res = await fetchImpl(
      `${GCAL}/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`,
      {
        method: 'DELETE',
        headers: { authorization: `Bearer ${accessToken}` },
        signal: timeoutSignal(),
      },
    );
    if (res.status === 404 || res.status === 410 || res.ok) return;
    if (res.status === 401) throw new ProviderAuthError('google event delete: 401');
    throw new Error(`google event delete: HTTP ${res.status}`);
  },

  async pull({ accessToken, cursor, windowStart, windowEnd }: PullOpts, fetchImpl): Promise<PullResult> {
    const upserts: BusyBlock[] = [];
    const removed: string[] = [];
    let pageToken: string | undefined;
    let syncToken: string | null = null;

    for (let page = 0; page < MAX_PAGES; page += 1) {
      const params: Record<string, string> = { singleEvents: 'true', maxResults: '2500' };
      if (cursor) {
        params.syncToken = cursor;
        params.showDeleted = 'true';
      } else {
        params.timeMin = windowStart.toISOString();
        params.timeMax = windowEnd.toISOString();
        params.showDeleted = 'false';
      }
      if (pageToken) params.pageToken = pageToken;

      const res = await fetchImpl(`${GCAL}/calendars/primary/events?${form(params)}`, {
        headers: { authorization: `Bearer ${accessToken}` },
        signal: timeoutSignal(),
      });
      // Expired/invalid syncToken -> caller re-pulls with cursor=null.
      if (cursor && res.status === 410) throw new CursorInvalidError('google syncToken gone');
      await ensureOk(res, 'google events list');
      const json = (await res.json()) as GoogleEventsList;

      for (const ev of json.items ?? []) {
        if (ev.status === 'cancelled') {
          if (ev.id) removed.push(ev.id);
          continue;
        }
        const block = googleBusyBlock(ev);
        if (block) upserts.push(block);
      }

      if (json.nextPageToken) {
        pageToken = json.nextPageToken;
        continue;
      }
      syncToken = json.nextSyncToken ?? null;
      break;
    }

    return { upserts, removed, cursor: syncToken, replace: !cursor };
  },

  async revoke({ token }, fetchImpl): Promise<void> {
    try {
      await fetchImpl(`${GOOGLE_REVOKE}?${form({ token })}`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        signal: timeoutSignal(),
      });
    } catch {
      // best-effort
    }
  },
};

// ===========================================================================
// Microsoft (Graph)
// ===========================================================================

const MS_SCOPE = 'Calendars.ReadWrite offline_access';
const GRAPH = 'https://graph.microsoft.com/v1.0';

function msAuthBase(tenant: string): string {
  return `https://login.microsoftonline.com/${tenant}/oauth2/v2.0`;
}

interface MsDateTime {
  dateTime?: string;
  timeZone?: string;
}
interface MsEvent {
  id?: string;
  subject?: string;
  start?: MsDateTime;
  end?: MsDateTime;
  ['@removed']?: { reason?: string };
}
interface MsDeltaPage {
  value?: MsEvent[];
  ['@odata.nextLink']?: string;
  ['@odata.deltaLink']?: string;
}

/** MS wants a local-ish dateTime string plus a separate timeZone. */
function msDateTime(date: Date): MsDateTime {
  return { dateTime: date.toISOString().replace('Z', ''), timeZone: 'UTC' };
}

function msEventBody(event: FlowTickEvent): Record<string, unknown> {
  if (event.allDay) {
    return {
      subject: event.title,
      isAllDay: true,
      start: msDateTime(new Date(`${ymd(event.start)}T00:00:00.000Z`)),
      end: msDateTime(new Date(`${ymd(addDays(event.start, 1))}T00:00:00.000Z`)),
    };
  }
  return {
    subject: event.title,
    start: msDateTime(event.start),
    end: msDateTime(event.end),
  };
}

function msBusyBlock(ev: MsEvent): BusyBlock | null {
  const start = ev.start?.dateTime;
  const end = ev.end?.dateTime;
  if (!start || !ev.id) return null;
  // Graph delta dateTimes are UTC but carry no offset — normalize to ISO Z.
  const iso = (s: string) => (s.endsWith('Z') || /[+-]\d\d:\d\d$/.test(s) ? s : `${s}Z`);
  return { id: ev.id, start: iso(start), end: end ? iso(end) : iso(start), subject: ev.subject ?? null };
}

const microsoftAdapter: ProviderAdapter = {
  provider: 'microsoft',

  authorizeUrl(opts: AuthorizeUrlOpts): string {
    const tenant = opts.tenant ?? 'common';
    const params = form({
      client_id: opts.clientId,
      response_type: 'code',
      redirect_uri: opts.redirectUri,
      response_mode: 'query',
      scope: MS_SCOPE,
      state: opts.state,
    });
    return `${msAuthBase(tenant)}/authorize?${params}`;
  },

  async exchangeCode({ code, redirectUri, creds, tenant }, fetchImpl): Promise<TokenSet> {
    const res = await fetchImpl(`${msAuthBase(tenant ?? 'common')}/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: form({
        client_id: creds.clientId,
        client_secret: creds.clientSecret,
        code,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
        scope: MS_SCOPE,
      }),
      signal: timeoutSignal(),
    });
    await ensureOk(res, 'microsoft token exchange');
    const json = (await res.json()) as {
      access_token: string;
      refresh_token?: string;
      expires_in?: number;
    };
    return {
      accessToken: json.access_token,
      refreshToken: json.refresh_token ?? null,
      expiresAt: expiresAtFrom(json.expires_in),
    };
  },

  async refresh({ refreshToken, creds, tenant }, fetchImpl): Promise<TokenSet> {
    const res = await fetchImpl(`${msAuthBase(tenant ?? 'common')}/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: form({
        client_id: creds.clientId,
        client_secret: creds.clientSecret,
        refresh_token: refreshToken,
        grant_type: 'refresh_token',
        scope: MS_SCOPE,
      }),
      signal: timeoutSignal(),
    });
    await ensureOk(res, 'microsoft token refresh');
    const json = (await res.json()) as {
      access_token: string;
      refresh_token?: string;
      expires_in?: number;
    };
    return {
      accessToken: json.access_token,
      refreshToken: json.refresh_token ?? null,
      expiresAt: expiresAtFrom(json.expires_in),
    };
  },

  async getAccountEmail(accessToken, fetchImpl): Promise<string> {
    const res = await fetchImpl(`${GRAPH}/me/calendar?$select=owner`, {
      headers: { authorization: `Bearer ${accessToken}` },
      signal: timeoutSignal(),
    });
    await ensureOk(res, 'microsoft default calendar');
    const json = (await res.json()) as { owner?: { address?: string; name?: string } };
    return json.owner?.address ?? json.owner?.name ?? 'microsoft-account';
  },

  async ensureFlowTickCalendar(accessToken, fetchImpl): Promise<string> {
    const listRes = await fetchImpl(`${GRAPH}/me/calendars?$select=id,name&$top=100`, {
      headers: { authorization: `Bearer ${accessToken}` },
      signal: timeoutSignal(),
    });
    await ensureOk(listRes, 'microsoft calendar list');
    const list = (await listRes.json()) as { value?: Array<{ id?: string; name?: string }> };
    const existing = (list.value ?? []).find((c) => c.name === 'FlowTick' && c.id);
    if (existing?.id) return existing.id;

    const createRes = await fetchImpl(`${GRAPH}/me/calendars`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${accessToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ name: 'FlowTick' }),
      signal: timeoutSignal(),
    });
    await ensureOk(createRes, 'microsoft calendar create');
    const created = (await createRes.json()) as { id?: string };
    if (!created.id) throw new Error('microsoft calendar create returned no id');
    return created.id;
  },

  async upsertEvent({ accessToken, calendarId, eventId, event }: UpsertEventOpts, fetchImpl) {
    const headers = {
      authorization: `Bearer ${accessToken}`,
      'content-type': 'application/json',
    };
    const body = JSON.stringify(msEventBody(event));
    if (eventId) {
      const res = await fetchImpl(`${GRAPH}/me/events/${encodeURIComponent(eventId)}`, {
        method: 'PATCH',
        headers,
        body,
        signal: timeoutSignal(),
      });
      if (res.status !== 404 && res.status !== 410) {
        await ensureOk(res, 'microsoft event update');
        const json = (await res.json()) as { id?: string };
        return json.id ?? eventId;
      }
    }
    const res = await fetchImpl(
      `${GRAPH}/me/calendars/${encodeURIComponent(calendarId)}/events`,
      { method: 'POST', headers, body, signal: timeoutSignal() },
    );
    await ensureOk(res, 'microsoft event create');
    const json = (await res.json()) as { id?: string };
    if (!json.id) throw new Error('microsoft event create returned no id');
    return json.id;
  },

  async deleteEvent({ accessToken, eventId }, fetchImpl): Promise<void> {
    const res = await fetchImpl(`${GRAPH}/me/events/${encodeURIComponent(eventId)}`, {
      method: 'DELETE',
      headers: { authorization: `Bearer ${accessToken}` },
      signal: timeoutSignal(),
    });
    if (res.status === 404 || res.status === 410 || res.ok) return;
    if (res.status === 401) throw new ProviderAuthError('microsoft event delete: 401');
    throw new Error(`microsoft event delete: HTTP ${res.status}`);
  },

  async pull({ accessToken, cursor, windowStart, windowEnd }: PullOpts, fetchImpl): Promise<PullResult> {
    const upserts: BusyBlock[] = [];
    const removed: string[] = [];
    let url =
      cursor ??
      `${GRAPH}/me/calendarView/delta?${form({
        startDateTime: windowStart.toISOString(),
        endDateTime: windowEnd.toISOString(),
      })}`;
    let deltaLink: string | null = null;

    for (let page = 0; page < MAX_PAGES; page += 1) {
      const res = await fetchImpl(url, {
        headers: { authorization: `Bearer ${accessToken}` },
        signal: timeoutSignal(),
      });
      if (cursor && (res.status === 410 || res.status === 400)) {
        // Graph signals an expired delta token with 410, or 400 + a resync code.
        if (res.status === 410) throw new CursorInvalidError('microsoft delta gone');
        const text = await bodyText(res);
        if (/resync|syncstate/i.test(text)) throw new CursorInvalidError('microsoft resync required');
        throw new Error(`microsoft delta: HTTP 400 ${text}`);
      }
      await ensureOk(res, 'microsoft delta');
      const json = (await res.json()) as MsDeltaPage;

      for (const ev of json.value ?? []) {
        if (ev['@removed']) {
          if (ev.id) removed.push(ev.id);
          continue;
        }
        const block = msBusyBlock(ev);
        if (block) upserts.push(block);
      }

      const next = json['@odata.nextLink'];
      if (next) {
        url = next;
        continue;
      }
      deltaLink = json['@odata.deltaLink'] ?? null;
      break;
    }

    return { upserts, removed, cursor: deltaLink, replace: !cursor };
  },

  async revoke(): Promise<void> {
    // Microsoft has no simple programmatic revoke; disconnect just drops the
    // row (tokens expire on their own). Best-effort no-op.
  },
};

const ADAPTERS: Record<CalendarProvider, ProviderAdapter> = {
  google: googleAdapter,
  microsoft: microsoftAdapter,
};

export function getAdapter(provider: CalendarProvider): ProviderAdapter {
  return ADAPTERS[provider];
}
