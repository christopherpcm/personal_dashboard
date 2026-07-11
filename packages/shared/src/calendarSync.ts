/**
 * Wave 3 shared contracts for two-way external calendar sync (Google / Microsoft).
 *
 * Kept in its own file (like notify.ts) so the calendar-sync wave never
 * conflicts with sibling waves editing packages/shared/src/index.ts.
 *
 * Feature is credential-gated: the API only advertises a provider as
 * connectable when its OAuth client id/secret pair is configured server-side
 * (mirrors the Cognito / VAPID "dormant until configured" pattern).
 */

/** Providers we can two-way sync with. Matches calendar_provider pg enum. */
export const CALENDAR_PROVIDERS = ['google', 'microsoft'] as const;
export type CalendarProvider = (typeof CALENDAR_PROVIDERS)[number];

export function isCalendarProvider(value: string): value is CalendarProvider {
  return (CALENDAR_PROVIDERS as readonly string[]).includes(value);
}

/**
 * One busy block pulled from the user's PRIMARY external calendar. Rendered as
 * a muted, non-interactive background block on the FlowTick calendar and read
 * by the auto-scheduler. Times are ISO-8601 strings.
 */
export interface BusyBlock {
  /**
   * Provider event id — the merge key for incremental sync (Google/MS delta
   * add/update/remove). Opaque; only meaningful with a valid provider token.
   */
  id?: string;
  start: string;
  end: string;
  /** Optional event subject; may be omitted for privacy-limited providers. */
  subject?: string | null;
}

/**
 * Shape of calendar_accounts.cached_busy (jsonb). The migration defaults the
 * column to `[]`; freshly-created rows are normalized to this object on first
 * write. Documented here as the single source of truth:
 *
 *   {
 *     "busy":   [ { start, end, subject? }, ... ],   // pulled from PRIMARY cal
 *     "pushed": { "<taskId>": "<providerEventId>", ... } // task -> pushed event
 *   }
 *
 * `busy` powers the calendar overlay / auto-scheduler without hitting provider
 * APIs. `pushed` is the task<->event mapping the push side uses to update or
 * delete the provider event when a task is rescheduled / completed / deleted.
 */
export interface CachedBusy {
  busy: BusyBlock[];
  pushed: Record<string, string>;
}

/** Empty, valid cached_busy value. */
export function emptyCachedBusy(): CachedBusy {
  return { busy: [], pushed: {} };
}

/**
 * Coerce whatever is stored in cached_busy (array default, object, null) into
 * the canonical {busy, pushed} shape. Never throws.
 */
export function normalizeCachedBusy(raw: unknown): CachedBusy {
  if (Array.isArray(raw)) {
    // Legacy / column-default value: treat the array as the busy list.
    return { busy: raw as BusyBlock[], pushed: {} };
  }
  if (raw && typeof raw === 'object') {
    const obj = raw as { busy?: unknown; pushed?: unknown };
    const busy = Array.isArray(obj.busy) ? (obj.busy as BusyBlock[]) : [];
    const pushed =
      obj.pushed && typeof obj.pushed === 'object'
        ? (obj.pushed as Record<string, string>)
        : {};
    return { busy, pushed };
  }
  return emptyCachedBusy();
}

// ---------------------------------------------------------------------------
// Wire DTOs (never expose tokens / cursors)
// ---------------------------------------------------------------------------

export interface CalendarAccountDto {
  id: string;
  provider: CalendarProvider;
  accountEmail: string;
  lastSyncedAt: string | null;
  lastError: string | null;
  /** Number of cached busy blocks (overlay hint; not the events themselves). */
  busyCount: number;
}

export interface CalendarSyncStatusDto {
  /** Which providers the operator has configured OAuth credentials for. */
  providers: { google: boolean; microsoft: boolean };
  /** The caller's connected accounts (this workspace). */
  accounts: CalendarAccountDto[];
}

/** POST /v1/calendar-sync/:provider/connect */
export interface CalendarConnectDto {
  authorizeUrl: string;
}

/** POST /v1/calendar-sync/accounts/:id/sync */
export interface CalendarSyncResultDto {
  account: CalendarAccountDto;
  pushed: number;
  busy: number;
}

/** GET /v1/calendar-sync/busy?from=&to= */
export interface CalendarBusyDto {
  busy: BusyBlock[];
}

/**
 * Human-readable env-var names surfaced in the Settings "not configured" hint
 * (mirrors PushToggle listing the missing VAPID keys).
 */
export const CALENDAR_PROVIDER_ENV: Record<CalendarProvider, string[]> = {
  google: ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'],
  microsoft: ['MS_CLIENT_ID', 'MS_CLIENT_SECRET'],
};

export const CALENDAR_PROVIDER_LABEL: Record<CalendarProvider, string> = {
  google: 'Google Calendar',
  microsoft: 'Outlook / Microsoft 365',
};
