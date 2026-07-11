/**
 * Provider-adapter contract for calendar sync. Each adapter speaks raw REST
 * (fetch) to one provider — no googleapis / @azure SDKs, matching the rest of
 * this codebase. Adapters are stateless; the engine (syncEngine.ts) owns the
 * account row, token refresh, and persistence.
 */
import type { BusyBlock, CalendarProvider } from '@flowtick/shared';
import type { FetchLike, ProviderCreds } from './config';

/** OAuth token set returned by code-exchange / refresh. */
export interface TokenSet {
  accessToken: string;
  /** Providers may omit a fresh refresh token on refresh; keep the old one. */
  refreshToken: string | null;
  expiresAt: Date | null;
}

/** A FlowTick task rendered as a provider calendar event (push side). */
export interface FlowTickEvent {
  title: string;
  start: Date;
  end: Date;
  allDay: boolean;
}

/** Result of an incremental (or full) pull of the primary calendar. */
export interface PullResult {
  /** Busy blocks added or changed since the cursor (each carries its id). */
  upserts: BusyBlock[];
  /** Provider event ids cancelled/removed since the cursor. */
  removed: string[];
  /** Opaque provider cursor to persist (Google syncToken / MS deltaLink). */
  cursor: string | null;
  /** true = full snapshot (replace busy); false = incremental delta (merge). */
  replace: boolean;
}

/** Raised on 401 so the engine can refresh the token and retry once. */
export class ProviderAuthError extends Error {
  constructor(message = 'provider returned 401') {
    super(message);
    this.name = 'ProviderAuthError';
  }
}

/**
 * Raised when the stored incremental cursor is no longer valid
 * (Google HTTP 410 GONE / MS "resyncRequired"). The engine drops the cursor
 * and re-pulls the full window.
 */
export class CursorInvalidError extends Error {
  constructor(message = 'sync cursor invalidated') {
    super(message);
    this.name = 'CursorInvalidError';
  }
}

export interface AuthorizeUrlOpts {
  clientId: string;
  redirectUri: string;
  state: string;
  tenant?: string;
}

export interface PullOpts {
  accessToken: string;
  cursor: string | null;
  windowStart: Date;
  windowEnd: Date;
}

export interface UpsertEventOpts {
  accessToken: string;
  calendarId: string;
  /** When set, update the existing event; otherwise create a new one. */
  eventId?: string;
  event: FlowTickEvent;
}

export interface ProviderAdapter {
  provider: CalendarProvider;
  authorizeUrl(opts: AuthorizeUrlOpts): string;
  exchangeCode(
    opts: { code: string; redirectUri: string; creds: ProviderCreds; tenant?: string },
    fetchImpl: FetchLike,
  ): Promise<TokenSet>;
  refresh(
    opts: { refreshToken: string; creds: ProviderCreds; tenant?: string },
    fetchImpl: FetchLike,
  ): Promise<TokenSet>;
  /** Account identity (email) for display; uses only the granted calendar scope. */
  getAccountEmail(accessToken: string, fetchImpl: FetchLike): Promise<string>;
  /** Find-or-create the "FlowTick" calendar; returns its provider id. */
  ensureFlowTickCalendar(accessToken: string, fetchImpl: FetchLike): Promise<string>;
  /** Create or update one event; returns the provider event id (may change on recreate). */
  upsertEvent(opts: UpsertEventOpts, fetchImpl: FetchLike): Promise<string>;
  /** Delete one event; missing (404/410) is treated as already-gone. */
  deleteEvent(
    opts: { accessToken: string; calendarId: string; eventId: string },
    fetchImpl: FetchLike,
  ): Promise<void>;
  /** Incremental (or full, when cursor null) pull of the PRIMARY calendar. */
  pull(opts: PullOpts, fetchImpl: FetchLike): Promise<PullResult>;
  /** Best-effort token revoke on disconnect; never throws. */
  revoke(
    opts: { token: string; creds: ProviderCreds; tenant?: string },
    fetchImpl: FetchLike,
  ): Promise<void>;
}
