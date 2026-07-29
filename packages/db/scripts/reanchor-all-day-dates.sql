-- ============================================================================
-- MANUAL, OPTIONAL backfill. NOT a migration — deliberately NOT in drizzle/ and
-- NOT in meta/_journal.json, so a deploy will never run it.
--
-- The code fix (allDayInstant, noon-UTC anchoring) applies to NEWLY created
-- all-day tasks only and touches no stored rows. This script retro-fits tasks
-- that were saved under the old author-local-midnight rule, whose calendar date
-- can still read a day early for viewers west of the author.
--
-- IT REWRITES due_at / start_at ON EXISTING ROWS. Take a snapshot first.
--
-- Check the blast radius before running anything:
--
--   SELECT count(*) AS would_change
--   FROM tasks
--   WHERE is_all_day AND due_at IS NOT NULL
--     AND (due_at AT TIME ZONE 'UTC')::time <> '12:00:00';
--
-- Then, inside a transaction so you can inspect and abort:
--
--   BEGIN;
--   \i reanchor-all-day-dates.sql
--   SELECT id, title, due_at FROM tasks WHERE is_all_day ORDER BY due_at LIMIT 20;
--   -- happy? COMMIT;  unhappy? ROLLBACK;
--
-- Verified against real Postgres: idempotent (re-running is a no-op), and timed
-- tasks are never touched.
-- ============================================================================

-- Re-anchor existing ALL-DAY due/start dates to 12:00 UTC.
--
-- All-day tasks were stored at the AUTHOR's local midnight, so the calendar date
-- drifted for viewers west of the author: an Asia/Kolkata "Fri 16 Jan" was
-- 2026-01-15T18:30:00Z, which reads as Thursday in America/New_York. Noon UTC
-- sits 12h from either boundary, so UTC-12..UTC+11:59 all agree on the date.
--
-- The author's timezone is unknown (users.timezone was never populated), so the
-- intended date is recovered by nudging +12h and truncating: that lands on the
-- correct day for a local-midnight value from any zone in UTC-12..UTC+12.
--
-- IDEMPOTENCE: the +12h/truncate trick would push an ALREADY-anchored 12:00 row
-- forward one day, so the guard tests the UTC TIME COMPONENT rather than
-- comparing against the formula's own output. Rows already at 12:00:00Z are
-- skipped, making re-runs a no-op.
UPDATE tasks
SET due_at = (
      date_trunc('day', (due_at AT TIME ZONE 'UTC') + interval '12 hours')
      + interval '12 hours'
    ) AT TIME ZONE 'UTC'
WHERE is_all_day
  AND due_at IS NOT NULL
  AND (due_at AT TIME ZONE 'UTC')::time <> '12:00:00';
--> statement-breakpoint
UPDATE tasks
SET start_at = (
      date_trunc('day', (start_at AT TIME ZONE 'UTC') + interval '12 hours')
      + interval '12 hours'
    ) AT TIME ZONE 'UTC'
WHERE is_all_day
  AND start_at IS NOT NULL
  AND (start_at AT TIME ZONE 'UTC')::time <> '12:00:00';
