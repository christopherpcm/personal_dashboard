/**
 * Phase 7 scheduled jobs (plan.md §6.5 / §6.4), all advisory-locked:
 *
 *  - reminder dispatch  — every minute; claims due rows idempotently
 *    (UPDATE … WHERE dispatched_at IS NULL … RETURNING) so a deploy-overlap
 *    second instance can never double-send; writes a notification row,
 *    publishes SSE `notification.created`, sends Web Push.
 *  - daily digest       — every 15 minutes; sends each user's "Plan your day"
 *    once per day at/after their prefs.digestHour (default 8) IN THEIR OWN
 *    timezone (users.timezone), falling back to UTC when unset.
 *  - iCal fetch         — hourly; parses subscriptions with node-ical into
 *    cached_events; fetch errors are stored on the row, never thrown.
 *
 * The run* functions are exported for direct invocation in tests; cron wiring
 * lives only in startNotifyJobs (called once from apps/api/src/index.ts).
 */
import cron, { type ScheduledTask } from 'node-cron';
import ical from 'node-ical';
import {
  hourInZone,
  isValidTimeZone,
  startOfDayUtc,
  type CachedCalendarEvent,
} from '@flowtick/shared';
import {
  calendarSubsJobRepo,
  claimDueReminders,
  digestRepo,
  insertNotification,
  publishEvent,
  resolveReminderTargets,
  withAdvisoryLock,
  type CalendarSubscriptionRow,
  type Db,
  type Sql,
} from '@flowtick/db';
import { configurePushService, sendPushToUser } from '../notify/pushService';
import { configureEmailService, sendEmailToUser } from '../notify/emailService';
import { renderReminderEmail, renderDigestEmail } from '../notify/emailTemplates';
import { signUnsubscribeToken } from '../notify/unsubscribeToken';
import { safeFetch } from '../notify/safeFetch';

/** Resolve the SPA base URL the same way apps/api/src/env.ts does. */
function resolveAppUrl(): string {
  return process.env.APP_URL ?? 'http://localhost:5173';
}

export interface NotifyJobDeps {
  sql: Sql;
  db: Db;
}

// ---------------------------------------------------------------------------
// Reminder dispatch
// ---------------------------------------------------------------------------

export interface DispatchResult {
  claimed: number;
  notified: number;
}

/**
 * Claim + dispatch due reminders. Safe to call concurrently from multiple
 * schedulers: the claim UPDATE hands each row to exactly one caller.
 */
export async function runReminderDispatch(
  { sql, db }: NotifyJobDeps,
  now = new Date(),
): Promise<DispatchResult> {
  const claimed = await claimDueReminders(db, now);
  if (claimed.length === 0) return { claimed: 0, notified: 0 };

  const appUrl = resolveAppUrl();
  const targets = await resolveReminderTargets(db, claimed);
  let notified = 0;
  for (const t of targets) {
    const notification = await insertNotification(db, {
      workspaceId: t.workspaceId,
      userId: t.recipientId,
      type: 'reminder',
      payload: {
        taskId: t.taskId,
        title: t.taskTitle,
        listId: t.listId,
        projectId: t.projectId,
        reminderId: t.reminder.id,
        remindAt: t.reminder.remindAt.toISOString(),
        channel: t.reminder.channel,
      },
    });
    notified += 1;
    await publishEvent(sql, t.workspaceId, {
      type: 'notification.created',
      entity: 'notification',
      entityId: notification.id,
    });
    if (t.reminder.channel === 'push') {
      await sendPushToUser(db, t.recipientId, {
        title: 'FlowTick reminder',
        body: t.taskTitle,
        url: t.projectId ? `/project/${t.projectId}` : `/today?task=${t.taskId}`,
        tag: `reminder-${t.reminder.id}`,
      });
    }
    // Email delivery is governed by the user's email prefs (NOT the reminder
    // channel, which only governs push); the service no-ops when email is
    // disabled or the user's `reminders` toggle is off. Never throws.
    await sendEmailToUser(db, t.recipientId, {
      ...renderReminderEmail({
        taskTitle: t.taskTitle,
        appUrl,
        taskPath: t.projectId ? `/project/${t.projectId}` : `/today?task=${t.taskId}`,
        unsubscribeUrl: `${appUrl}/v1/notify/unsubscribe?token=${signUnsubscribeToken(t.recipientId, 'reminders')}`,
      }),
      category: 'reminders',
    });
  }
  return { claimed: claimed.length, notified };
}

// ---------------------------------------------------------------------------
// Daily "Plan your day" digest
// ---------------------------------------------------------------------------

export interface DigestResult {
  sent: number;
}

export async function runDailyDigest({ sql, db }: NotifyJobDeps, now = new Date()): Promise<DigestResult> {
  const repo = digestRepo(db);
  const appUrl = resolveAppUrl();

  let sent = 0;
  for (const cand of await repo.candidates()) {
    // PER-USER TIMEZONE. This used to use the SERVER's clock — now.getHours()
    // and setHours(0,0,0,0) — which meant digestHour:8 fired at 08:00 UTC:
    // 1:30pm in Kolkata, 3am in New York, and the "due today" window was a UTC
    // day rather than the recipient's. Both are now computed in the user's own
    // zone. Users who have never set one fall back to UTC (previous behaviour)
    // rather than being guessed at.
    const tz = cand.timezone && isValidTimeZone(cand.timezone) ? cand.timezone : 'UTC';
    const localHour = hourInZone(tz, now);
    if (localHour < cand.digestHour) continue; // not yet their hour, where they are

    // Their local day, expressed as UTC instants for the timestamptz comparison.
    const dayStart = startOfDayUtc(tz, now, 0);
    const dayEnd = startOfDayUtc(tz, now, 1);

    if (await repo.hasDigestSince(cand.workspaceId, cand.userId, dayStart)) continue;
    const counts = await repo.taskCounts(cand.workspaceId, cand.userId, dayStart, dayEnd);
    if (counts.dueToday === 0 && counts.overdue === 0) continue; // nothing to plan

    const notification = await insertNotification(db, {
      workspaceId: cand.workspaceId,
      userId: cand.userId,
      type: 'digest',
      payload: {
        dueToday: counts.dueToday,
        overdue: counts.overdue,
        date: dayStart.toISOString().slice(0, 10),
      },
    });
    sent += 1;
    await publishEvent(sql, cand.workspaceId, {
      type: 'notification.created',
      entity: 'notification',
      entityId: notification.id,
    });
    await sendPushToUser(db, cand.userId, {
      title: 'Plan your day',
      body: `${counts.dueToday} due today · ${counts.overdue} overdue`,
      url: '/today',
      tag: `digest-${notification.id}`,
    });
    // Email governed by the user's `digest` toggle (service no-ops otherwise).
    await sendEmailToUser(db, cand.userId, {
      ...renderDigestEmail({
        dueToday: counts.dueToday,
        overdue: counts.overdue,
        appUrl,
        unsubscribeUrl: `${appUrl}/v1/notify/unsubscribe?token=${signUnsubscribeToken(cand.userId, 'digest')}`,
      }),
      category: 'digest',
    });
  }
  return { sent };
}

// ---------------------------------------------------------------------------
// iCal subscription fetch
// ---------------------------------------------------------------------------

/** Bound the jsonb cache (and NOTIFY-adjacent memory) per subscription. */
const MAX_CACHED_EVENTS = 1000;
const FETCH_TIMEOUT_MS = 15_000;

export type FetchLike = (url: string, init?: { signal?: AbortSignal }) => Promise<{
  ok: boolean;
  status: number;
  text: () => Promise<string>;
}>;

/**
 * The DEFAULT fetcher for user-supplied iCal URLs — SSRF-guarded (audit H-3).
 * Never swap this for bare `fetch`: `icalUrl` is attacker-controlled, and
 * global fetch will happily dial 169.254.169.254 or any internal host. Tests
 * inject their own FetchLike, or relax the private-address rule via
 * configureOutboundFetch.
 */
const guardedIcalFetch: FetchLike = async (url, init) => {
  const res = await safeFetch(url, {
    ...(init?.signal ? { signal: init.signal } : {}),
    timeoutMs: FETCH_TIMEOUT_MS,
    accept: 'text/calendar, text/plain;q=0.9, */*;q=0.5',
  });
  return { ok: res.ok, status: res.status, text: async () => res.body };
};

/** Parse ICS text into the cached-event shape (sorted by start). */
export function parseIcsToEvents(icsText: string): CachedCalendarEvent[] {
  const parsed = ical.sync.parseICS(icsText);
  const events: CachedCalendarEvent[] = [];
  for (const value of Object.values(parsed)) {
    if (!value || typeof value !== 'object' || (value as { type?: string }).type !== 'VEVENT') {
      continue;
    }
    const ev = value as {
      uid?: string;
      summary?: unknown;
      start?: Date;
      end?: Date;
      datetype?: string;
    };
    if (!ev.start) continue;
    events.push({
      uid: String(ev.uid ?? `${ev.start.toISOString()}-${events.length}`),
      summary: typeof ev.summary === 'string' ? ev.summary : String(ev.summary ?? '(no title)'),
      start: ev.start.toISOString(),
      end: ev.end ? ev.end.toISOString() : null,
      allDay: ev.datetype === 'date',
    });
  }
  events.sort((a, b) => a.start.localeCompare(b.start));
  return events.slice(0, MAX_CACHED_EVENTS);
}

/**
 * Fetch + parse ONE subscription. Never throws: success replaces the cache,
 * failure records last_error on the row (plan.md §6.4).
 */
export async function fetchCalendarSubscription(
  db: Db,
  sub: Pick<CalendarSubscriptionRow, 'id' | 'icalUrl'>,
  fetchImpl: FetchLike = guardedIcalFetch,
): Promise<{ ok: boolean; error?: string }> {
  const jobs = calendarSubsJobRepo(db);
  try {
    const res = await fetchImpl(sub.icalUrl, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const events = parseIcsToEvents(await res.text());
    await jobs.saveFetchSuccess(sub.id, events);
    return { ok: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await jobs.saveFetchError(sub.id, message);
    return { ok: false, error: message };
  }
}

export async function runIcalFetch(
  { db }: Pick<NotifyJobDeps, 'db'>,
  fetchImpl: FetchLike = guardedIcalFetch,
): Promise<{ fetched: number; failed: number }> {
  const subs = await calendarSubsJobRepo(db).allSubscriptions();
  let fetched = 0;
  let failed = 0;
  for (const sub of subs) {
    const result = await fetchCalendarSubscription(db, sub, fetchImpl);
    if (result.ok) fetched += 1;
    else failed += 1;
  }
  return { fetched, failed };
}

// ---------------------------------------------------------------------------
// Cron wiring (production path; tests call the run* functions directly)
// ---------------------------------------------------------------------------

export function startNotifyJobs(deps: NotifyJobDeps): { stop: () => void } {
  // Push config from env: missing keys -> push silently disabled (plan.md §6.5).
  configurePushService({
    vapidPublicKey: process.env.VAPID_PUBLIC_KEY,
    vapidPrivateKey: process.env.VAPID_PRIVATE_KEY,
    vapidSubject: process.env.VAPID_SUBJECT,
  });

  // SES config from env: missing SES_REGION/EMAIL_FROM -> email silently
  // disabled (the service handles that), exactly like push without VAPID keys.
  configureEmailService({
    region: process.env.SES_REGION,
    fromAddress: process.env.EMAIL_FROM,
    replyTo: process.env.EMAIL_REPLY_TO,
    roleArn: process.env.SES_ROLE_ARN,
  });

  const guard =
    (name: string, fn: () => Promise<unknown>) =>
    async (): Promise<void> => {
      try {
        await withAdvisoryLock(deps.sql, name, fn);
      } catch (err) {
        console.error(`[jobs] ${name} failed:`, err);
      }
    };

  const tasks: ScheduledTask[] = [
    cron.schedule('* * * * *', guard('notify:reminder-dispatch', () => runReminderDispatch(deps))),
    cron.schedule('*/15 * * * *', guard('notify:daily-digest', () => runDailyDigest(deps))),
    cron.schedule('3 * * * *', guard('notify:ical-fetch', () => runIcalFetch(deps))),
  ];
  console.log('[jobs] notify jobs scheduled (reminders 1m, digest 15m, ical hourly)');
  return {
    stop: () => {
      for (const t of tasks) void t.stop();
    },
  };
}
