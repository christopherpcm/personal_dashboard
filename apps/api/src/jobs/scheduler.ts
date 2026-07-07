/**
 * In-process cron scheduler (plan.md §0/§9): the every-15-min stats rollup.
 * The job body runs under the shared Postgres advisory lock, so overlapping
 * instances (rolling deploys, future scale-out) never double-run — the loser
 * simply skips the tick.
 */
import cron from 'node-cron';
import { computeAllRollups, withAdvisoryLock, type Db, type Sql } from '@flowtick/db';

export const STATS_ROLLUP_JOB = 'stats-rollup';
export const STATS_ROLLUP_CRON = '*/15 * * * *';

export interface SchedulerDeps {
  sql: Sql;
  db: Db;
}

/** One advisory-locked rollup pass over every workspace. Exported for tests. */
export async function runStatsRollup(deps: SchedulerDeps): Promise<{ ran: boolean; written?: number }> {
  const result = await withAdvisoryLock(deps.sql, STATS_ROLLUP_JOB, () =>
    computeAllRollups(deps.db),
  );
  return { ran: result.ran, ...(result.result !== undefined ? { written: result.result } : {}) };
}

/**
 * Start the scheduler. Returns a stop function for graceful shutdown.
 * `noOverlap` guards this process; the advisory lock guards across processes.
 */
export function startStatsScheduler(deps: SchedulerDeps): () => void {
  const task = cron.schedule(
    STATS_ROLLUP_CRON,
    async () => {
      try {
        const { ran, written } = await runStatsRollup(deps);
        if (ran) console.log(`[jobs] stats rollup wrote ${written ?? 0} metric rows`);
      } catch (err) {
        console.error('[jobs] stats rollup failed:', err);
      }
    },
    { name: STATS_ROLLUP_JOB, noOverlap: true },
  );
  console.log(`[jobs] stats rollup scheduled (${STATS_ROLLUP_CRON}, advisory-locked)`);
  return () => {
    void task.destroy();
  };
}
