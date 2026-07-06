/**
 * /v1/habits — owner-private habit CRUD, archive/restore, check-ins, stats
 * (plan.md §6.6). All data access goes through the owner-scoped habitsDb
 * (workspace_id + owner_user_id injected on every query), so another user's
 * habit is indistinguishable from a nonexistent one (404).
 *
 * SSE: habit mutations publish ids-only events (habit.created / habit.updated
 * / habit.deleted); check-ins publish habit.updated with the habit id.
 */
import { Hono, type Context } from 'hono';
import {
  computeStreaks,
  createHabitInput,
  dayCounts,
  habitCheckinInput,
  habitLogsQuery,
  habitStatsQuery,
  heatmapWindow,
  monthlyCompletionRate,
  todayUtc,
  updateHabitInput,
  habitFrequencySchema,
  type HabitStats,
} from '@flowtick/shared';
import { habitsDb, publishEvent, type HabitRow, type HabitsDb } from '@flowtick/db';
import { ApiError, parseBody } from '../errors';
import { parseQuery } from './queryParse';
import type { AppDeps, AppEnv } from '../types';

export function habitRoutes(deps: AppDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  /** Owner-scoped query surface for the caller (workspace + owner injected). */
  const scoped = (c: Context<AppEnv>): HabitsDb =>
    habitsDb(deps.db, c.get('workspaceId'), c.get('user').id);

  async function requireHabit(hdb: HabitsDb, id: string): Promise<HabitRow> {
    const habit = await hdb.byId(id);
    if (!habit) throw new ApiError(404, 'not_found', 'Habit not found');
    return habit;
  }

  // GET /v1/habits?includeArchived=1 — only the caller's own habits
  app.get('/habits', async (c) => {
    const includeArchived = ['1', 'true'].includes(c.req.query('includeArchived') ?? '');
    const habits = await scoped(c).all(includeArchived);
    return c.json({ habits });
  });

  // POST /v1/habits
  app.post('/habits', async (c) => {
    const input = await parseBody(c, createHabitInput);
    const habit = await scoped(c).create(input);
    await publishEvent(deps.sql, c.get('workspaceId'), {
      type: 'habit.created',
      entity: 'habit',
      entityId: habit.id,
    });
    return c.json({ habit }, 201);
  });

  // GET /v1/habits/logs?from&to — check-in state across ALL owner habits.
  // (Registered before /habits/:id so `logs` never matches as an id.)
  app.get('/habits/logs', async (c) => {
    const q = parseQuery(c, habitLogsQuery);
    if (q.from > q.to) throw new ApiError(400, 'invalid_request', 'from must be <= to');
    const logs = await scoped(c).logsForOwner(q.from, q.to);
    return c.json({ logs });
  });

  // GET /v1/habits/:id
  app.get('/habits/:id', async (c) => {
    const habit = await requireHabit(scoped(c), c.req.param('id'));
    return c.json({ habit });
  });

  // PATCH /v1/habits/:id
  app.patch('/habits/:id', async (c) => {
    const input = await parseBody(c, updateHabitInput);
    const habit = await scoped(c).update(c.req.param('id'), input);
    if (!habit) throw new ApiError(404, 'not_found', 'Habit not found');
    await publishEvent(deps.sql, c.get('workspaceId'), {
      type: 'habit.updated',
      entity: 'habit',
      entityId: habit.id,
    });
    return c.json({ habit });
  });

  // DELETE /v1/habits/:id — hard delete; logs cascade
  app.delete('/habits/:id', async (c) => {
    const habit = await scoped(c).remove(c.req.param('id'));
    if (!habit) throw new ApiError(404, 'not_found', 'Habit not found');
    await publishEvent(deps.sql, c.get('workspaceId'), {
      type: 'habit.deleted',
      entity: 'habit',
      entityId: habit.id,
    });
    return c.body(null, 204);
  });

  // POST /v1/habits/:id/archive | /restore
  for (const [path, archived] of [
    ['/habits/:id/archive', true],
    ['/habits/:id/restore', false],
  ] as const) {
    app.post(path, async (c) => {
      const habit = await scoped(c).setArchived(c.req.param('id'), archived);
      if (!habit) throw new ApiError(404, 'not_found', 'Habit not found');
      await publishEvent(deps.sql, c.get('workspaceId'), {
        type: 'habit.updated',
        entity: 'habit',
        entityId: habit.id,
      });
      return c.json({ habit });
    });
  }

  // POST /v1/habits/:id/checkin {date, value?, note?}
  // Upsert on (habit_id, log_date); value 0 = un-checkin (row deleted).
  app.post('/habits/:id/checkin', async (c) => {
    const hdb = scoped(c);
    const habit = await requireHabit(hdb, c.req.param('id'));
    if (habit.archivedAt) {
      throw new ApiError(409, 'conflict', 'Cannot check in an archived habit');
    }
    const input = await parseBody(c, habitCheckinInput);

    let log = null;
    let removed = false;
    if (input.value <= 0) {
      removed = (await hdb.removeLog(habit.id, input.date)) !== null;
    } else {
      log = await hdb.upsertLog(habit.id, {
        date: input.date,
        value: input.value,
        note: input.note ?? null,
      });
    }
    // ids only — clients refetch details (plan.md §11.4)
    await publishEvent(deps.sql, c.get('workspaceId'), {
      type: 'habit.updated',
      entity: 'habit',
      entityId: habit.id,
    });
    return c.json({ log, removed });
  });

  // GET /v1/habits/:id/stats?today=YYYY-MM-DD
  // Streaks (frequency-aware), monthly rate, totals, yearly heatmap.
  app.get('/habits/:id/stats', async (c) => {
    const hdb = scoped(c);
    const habit = await requireHabit(hdb, c.req.param('id'));
    const q = parseQuery(c, habitStatsQuery);
    const today = q.today ?? todayUtc();

    const frequency = habitFrequencySchema.safeParse(habit.frequency);
    const freq = frequency.success ? frequency.data : { type: 'daily' as const };

    const logs = await hdb.logsForHabit(habit.id);
    const completedDates = logs
      .filter((l) => dayCounts(l.value, habit.quantityGoal))
      .map((l) => l.logDate);

    const streaks = computeStreaks(completedDates, freq, today);
    const window = heatmapWindow(today);
    const heatmap: Record<string, number> = {};
    for (const l of logs) {
      if (l.logDate >= window.from && l.logDate <= window.to) {
        heatmap[l.logDate] = l.value ?? 0;
      }
    }

    const stats: HabitStats = {
      habitId: habit.id,
      today,
      currentStreak: streaks.current,
      bestStreak: streaks.best,
      streakUnit: streaks.unit,
      monthlyRate: monthlyCompletionRate(completedDates, freq, today),
      totalCheckins: completedDates.length,
      heatmap,
    };
    return c.json({ stats });
  });

  return app;
}
