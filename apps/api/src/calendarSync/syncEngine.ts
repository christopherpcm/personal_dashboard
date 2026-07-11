/**
 * Calendar-sync engine (plan.md §6.4 mirror): per-account push + pull with
 * transparent token refresh. Like the iCal fetch job, sync NEVER throws —
 * success advances the cache/cursor and clears `last_error`; failure records
 * the message on the row and keeps the previous cache.
 *
 * PUSH: the user's timed, live tasks in a ±60-day window are upserted as
 *       events on the provider's FlowTick calendar. The task->event mapping
 *       lives in cached_busy.pushed; completing/deleting/rescheduling a task
 *       updates or removes its event on the next sync.
 * PULL: busy blocks from the user's PRIMARY calendar via incremental sync
 *       (Google syncToken / MS delta) merged into cached_busy.busy; a full
 *       resync runs on cursor invalidation (Google 410 / MS resync).
 */
import {
  normalizeCachedBusy,
  type BusyBlock,
  type CachedBusy,
  type CalendarProvider,
} from '@flowtick/shared';
import {
  calendarAccountsJobRepo,
  type CalendarAccountRow,
  type Db,
  type PushableTask,
} from '@flowtick/db';
import {
  getCalendarSyncFetch,
  getMsTenant,
  getProviderCreds,
  type FetchLike,
} from './config';
import { getAdapter } from './providers';
import { CursorInvalidError, ProviderAuthError, type FlowTickEvent } from './types';

/** Push/pull horizon around now. */
export const WINDOW_DAYS = 60;
/** Timed task with no explicit duration -> this many minutes on the calendar. */
export const DEFAULT_EVENT_MINUTES = 30;
/** Cap the jsonb busy cache. */
const MAX_BUSY = 1000;
/** Refresh the access token this many ms before it actually expires. */
const REFRESH_SKEW_MS = 60_000;

export interface SyncOutcome {
  ok: boolean;
  pushed: number;
  busy: number;
  error?: string;
}

export interface SyncOpts {
  fetchImpl?: FetchLike;
  now?: () => number;
}

/** Establish a new connection during the OAuth callback (no row yet). */
export async function establishConnection(
  provider: CalendarProvider,
  code: string,
  redirectUri: string,
  opts: SyncOpts = {},
): Promise<{
  accountEmail: string;
  accessToken: string;
  refreshToken: string | null;
  tokenExpiresAt: Date | null;
  targetCalendarId: string;
}> {
  const creds = getProviderCreds(provider);
  if (!creds) throw new Error(`${provider} is not configured`);
  const fetchImpl = opts.fetchImpl ?? getCalendarSyncFetch();
  const adapter = getAdapter(provider);
  const tenant = provider === 'microsoft' ? getMsTenant() : undefined;

  const tokens = await adapter.exchangeCode({ code, redirectUri, creds, tenant }, fetchImpl);
  const accountEmail = await adapter.getAccountEmail(tokens.accessToken, fetchImpl);
  const targetCalendarId = await adapter.ensureFlowTickCalendar(tokens.accessToken, fetchImpl);
  return {
    accountEmail,
    accessToken: tokens.accessToken,
    refreshToken: tokens.refreshToken,
    tokenExpiresAt: tokens.expiresAt,
    targetCalendarId,
  };
}

/** Convert a task to a provider event body. */
function taskToEvent(task: PushableTask): FlowTickEvent {
  const start = task.dueAt;
  const minutes = task.durationMinutes ?? DEFAULT_EVENT_MINUTES;
  const end = task.isAllDay ? start : new Date(start.getTime() + minutes * 60_000);
  return { title: task.title, start, end, allDay: task.isAllDay };
}

/** Merge a pull result into the previous busy list (keyed by provider id). */
function mergeBusy(prev: BusyBlock[], result: {
  upserts: BusyBlock[];
  removed: string[];
  replace: boolean;
}): BusyBlock[] {
  const map = new Map<string, BusyBlock>();
  if (!result.replace) {
    for (const b of prev) if (b.id) map.set(b.id, b);
  }
  for (const id of result.removed) map.delete(id);
  for (const b of result.upserts) if (b.id) map.set(b.id, b);
  return [...map.values()]
    .sort((a, b) => a.start.localeCompare(b.start))
    .slice(0, MAX_BUSY);
}

/**
 * Sync ONE account. Never throws. Returns a summary; on failure the row's
 * `last_error` is set and the previous cache/cursor is preserved.
 */
export async function syncAccount(
  db: Db,
  account: CalendarAccountRow,
  opts: SyncOpts = {},
): Promise<SyncOutcome> {
  const jobs = calendarAccountsJobRepo(db);
  const prev = normalizeCachedBusy(account.cachedBusy);
  const pushed: Record<string, string> = { ...prev.pushed };

  try {
    const creds = getProviderCreds(account.provider);
    if (!creds) throw new Error(`${account.provider} is not configured`);
    if (!account.targetCalendarId) throw new Error('account has no FlowTick calendar');

    const fetchImpl = opts.fetchImpl ?? getCalendarSyncFetch();
    const now = opts.now ?? Date.now;
    const adapter = getAdapter(account.provider);
    const tenant = account.provider === 'microsoft' ? getMsTenant() : undefined;

    // --- mutable auth context: proactive refresh + one 401 retry ---------
    let accessToken = account.accessToken;
    let refreshToken = account.refreshToken;
    let expiresAt = account.tokenExpiresAt;

    async function doRefresh(): Promise<void> {
      if (!refreshToken) throw new ProviderAuthError('no refresh token available');
      const t = await adapter.refresh({ refreshToken, creds: creds!, tenant }, fetchImpl);
      accessToken = t.accessToken;
      if (t.refreshToken) refreshToken = t.refreshToken;
      expiresAt = t.expiresAt;
      await jobs.saveTokens(account.id, {
        accessToken,
        ...(t.refreshToken ? { refreshToken: t.refreshToken } : {}),
        tokenExpiresAt: expiresAt,
      });
    }

    async function run<T>(fn: (token: string) => Promise<T>): Promise<T> {
      if (expiresAt && refreshToken && expiresAt.getTime() <= now() + REFRESH_SKEW_MS) {
        await doRefresh();
      }
      try {
        return await fn(accessToken);
      } catch (err) {
        if (err instanceof ProviderAuthError && refreshToken) {
          await doRefresh();
          return await fn(accessToken);
        }
        throw err;
      }
    }

    const windowStart = new Date(now() - WINDOW_DAYS * 86_400_000);
    const windowEnd = new Date(now() + WINDOW_DAYS * 86_400_000);
    const calendarId = account.targetCalendarId;

    // --- PUSH ------------------------------------------------------------
    const tasks = await jobs.timedTasksForUser(
      account.workspaceId,
      account.userId,
      windowStart,
      windowEnd,
    );
    const liveIds = new Set(tasks.map((t) => t.id));

    // Remove events for tasks that left the window (done/deleted/rescheduled out).
    for (const [taskId, eventId] of Object.entries(pushed)) {
      if (!liveIds.has(taskId)) {
        await run((token) => adapter.deleteEvent({ accessToken: token, calendarId, eventId }, fetchImpl));
        delete pushed[taskId];
      }
    }
    // Create or update events for the current tasks.
    for (const task of tasks) {
      const event = taskToEvent(task);
      const existing = pushed[task.id];
      const eventId = await run((token) =>
        adapter.upsertEvent(
          { accessToken: token, calendarId, eventId: existing, event },
          fetchImpl,
        ),
      );
      pushed[task.id] = eventId;
    }

    // --- PULL ------------------------------------------------------------
    let result;
    try {
      result = await run((token) =>
        adapter.pull({ accessToken: token, cursor: account.syncCursor, windowStart, windowEnd }, fetchImpl),
      );
    } catch (err) {
      if (err instanceof CursorInvalidError) {
        // Drop the cursor and re-pull the full window.
        result = await run((token) =>
          adapter.pull({ accessToken: token, cursor: null, windowStart, windowEnd }, fetchImpl),
        );
      } else {
        throw err;
      }
    }

    const busy = mergeBusy(prev.busy, result);
    const cachedBusy: CachedBusy = { busy, pushed };
    await jobs.saveSyncSuccess(account.id, { cachedBusy, syncCursor: result.cursor });
    return { ok: true, pushed: Object.keys(pushed).length, busy: busy.length };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    // Persist whatever push progress we made so the next run won't duplicate
    // events, while keeping the previous busy list + cursor.
    try {
      await jobs.saveCachedBusy(account.id, { busy: prev.busy, pushed });
    } catch {
      /* ignore secondary failure */
    }
    await jobs.saveSyncError(account.id, message);
    return { ok: false, pushed: Object.keys(pushed).length, busy: prev.busy.length, error: message };
  }
}
