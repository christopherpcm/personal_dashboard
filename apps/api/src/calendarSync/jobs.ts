/**
 * Calendar-sync scheduled job (mirrors apps/api/src/jobs/notifyJobs.ts):
 * every 15 minutes, advisory-locked, sync every connected account. The run*
 * function is exported for direct invocation in tests; cron wiring lives only
 * in startCalendarSyncJobs (called once from apps/api/src/index.ts).
 *
 * Per-account errors are recorded on the row by syncAccount and never thrown,
 * so one bad account never blocks the rest.
 */
import cron, { type ScheduledTask } from 'node-cron';
import { calendarAccountsJobRepo, withAdvisoryLock, type Db, type Sql } from '@flowtick/db';
import { anyProviderConfigured, type FetchLike } from './config';
import { syncAccount } from './syncEngine';

export interface CalendarSyncJobDeps {
  sql: Sql;
  db: Db;
}

export interface CalendarSyncRunResult {
  synced: number;
  failed: number;
}

/** Sync all connected accounts once. Never throws. */
export async function runCalendarSync(
  { db }: Pick<CalendarSyncJobDeps, 'db'>,
  fetchImpl?: FetchLike,
): Promise<CalendarSyncRunResult> {
  const accounts = await calendarAccountsJobRepo(db).allAccounts();
  let synced = 0;
  let failed = 0;
  for (const account of accounts) {
    const outcome = await syncAccount(db, account, fetchImpl ? { fetchImpl } : {});
    if (outcome.ok) synced += 1;
    else failed += 1;
  }
  return { synced, failed };
}

export function startCalendarSyncJobs(deps: CalendarSyncJobDeps): { stop: () => void } {
  // Dormant until at least one provider is configured (parallels push being
  // disabled without VAPID keys) — no cron churn on an unconfigured install.
  if (!anyProviderConfigured()) {
    console.log('[jobs] calendar sync disabled (no provider credentials configured)');
    return { stop: () => undefined };
  }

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
    cron.schedule('*/15 * * * *', guard('calendar-sync:all', () => runCalendarSync(deps))),
  ];
  console.log('[jobs] calendar sync scheduled (every 15m)');
  return {
    stop: () => {
      for (const t of tasks) void t.stop();
    },
  };
}
