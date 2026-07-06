/**
 * Advisory-locked job execution + idempotent reminder claiming (plan.md §6.5).
 * Every scheduled job runs under `pg_try_advisory_lock`, so overlapping
 * instances (rolling deploys, future scale-out) never double-run.
 */
import { and, isNull, lte, sql as dsql } from 'drizzle-orm';
import type { Db, Sql } from './client';
import { reminders } from './schema';

export interface JobResult<T> {
  /** false = another instance holds the lock; the job was skipped. */
  ran: boolean;
  result?: T;
}

/** Stable 32-bit hash of a job name -> advisory lock key (classid fixed). */
export function jobLockKey(name: string): number {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = (Math.imul(hash, 31) + name.charCodeAt(i)) | 0;
  }
  return hash;
}

/** Fixed classid so FlowTick job locks never collide with other lock users. */
const JOB_LOCK_CLASS = 0x466c6f77; // "Flow"

/**
 * Run `fn` only if this process wins the advisory lock for `jobName`.
 * Uses a reserved (pinned) connection because advisory locks are
 * session-scoped: try-lock, work, and unlock must share one session.
 */
export async function withAdvisoryLock<T>(
  sql: Sql,
  jobName: string,
  fn: () => Promise<T>,
): Promise<JobResult<T>> {
  const key = jobLockKey(jobName);
  const conn = await sql.reserve();
  try {
    const [row] = await conn`
      select pg_try_advisory_lock(${JOB_LOCK_CLASS}::int, ${key}::int) as locked
    `;
    if (!row || row.locked !== true) {
      return { ran: false };
    }
    try {
      const result = await fn();
      return { ran: true, result };
    } finally {
      await conn`select pg_advisory_unlock(${JOB_LOCK_CLASS}::int, ${key}::int)`;
    }
  } finally {
    conn.release();
  }
}

/**
 * Claim due reminders idempotently (plan.md §6.5):
 *   UPDATE reminders SET dispatched_at = now()
 *   WHERE remind_at <= now() AND dispatched_at IS NULL RETURNING *
 * Under concurrency each row is returned to exactly ONE caller — a
 * deploy-overlap second instance can never double-send.
 */
export async function claimDueReminders(db: Db, now = new Date()) {
  return db
    .update(reminders)
    .set({ dispatchedAt: dsql`now()` })
    .where(and(lte(reminders.remindAt, now), isNull(reminders.dispatchedAt)))
    .returning();
}
