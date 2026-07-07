/**
 * Owner-scoped habit + habit_log queries (plan.md §4/§5: habits are personal
 * entities — visible ONLY to their owner). Mirrors the scopedDb contract:
 * every query injects `workspace_id = $ws` AND `owner_user_id = $user`; the
 * scoping columns are forced here, never taken from the caller. Log queries
 * always join/verify through the owner-scoped habit.
 */
import { and, asc, desc, eq, gte, isNull, lte } from 'drizzle-orm';
import type { Db } from './client';
import { habitLogs, habits } from './schema';

export type HabitRow = typeof habits.$inferSelect;
export type HabitLogRow = typeof habitLogs.$inferSelect;

export type HabitsDb = ReturnType<typeof habitsDb>;

export function habitsDb(db: Db, workspaceId: string, ownerUserId: string) {
  /** The owner guard applied to EVERY habit query. */
  const own = () => and(eq(habits.workspaceId, workspaceId), eq(habits.ownerUserId, ownerUserId));

  return {
    async all(includeArchived = false): Promise<HabitRow[]> {
      return db
        .select()
        .from(habits)
        .where(includeArchived ? own() : and(own(), isNull(habits.archivedAt)))
        .orderBy(asc(habits.createdAt));
    },

    /** Someone else's habit is indistinguishable from absent (null). */
    async byId(id: string): Promise<HabitRow | null> {
      const rows = await db
        .select()
        .from(habits)
        .where(and(eq(habits.id, id), own()))
        .limit(1);
      return rows[0] ?? null;
    },

    async create(values: {
      name: string;
      frequency: unknown;
      quantityGoal?: number | null;
      icon?: string | null;
    }): Promise<HabitRow> {
      const rows = await db
        .insert(habits)
        .values({
          name: values.name,
          frequency: values.frequency,
          quantityGoal: values.quantityGoal ?? null,
          icon: values.icon ?? null,
          // scoping columns are forced here — never taken from the caller
          workspaceId,
          ownerUserId,
        })
        .returning();
      const row = rows[0];
      if (!row) throw new Error('habit insert returned no row');
      return row;
    },

    async update(
      id: string,
      patch: {
        name?: string;
        frequency?: unknown;
        quantityGoal?: number | null;
        icon?: string | null;
      },
    ): Promise<HabitRow | null> {
      const rows = await db
        .update(habits)
        .set({ ...patch, updatedAt: new Date() })
        .where(and(eq(habits.id, id), own()))
        .returning();
      return rows[0] ?? null;
    },

    async setArchived(id: string, archived: boolean): Promise<HabitRow | null> {
      const rows = await db
        .update(habits)
        .set({ archivedAt: archived ? new Date() : null, updatedAt: new Date() })
        .where(and(eq(habits.id, id), own()))
        .returning();
      return rows[0] ?? null;
    },

    /** Hard delete; habit_logs cascade via FK. */
    async remove(id: string): Promise<HabitRow | null> {
      const rows = await db
        .delete(habits)
        .where(and(eq(habits.id, id), own()))
        .returning();
      return rows[0] ?? null;
    },

    // ------------------------------------------------------------------
    // Logs. Callers resolve the habit through byId() first (404 contract);
    // these still re-verify workspace scope on every statement.
    // ------------------------------------------------------------------

    /** Upsert on (habit_id, log_date) — check-in idempotency. */
    async upsertLog(
      habitId: string,
      values: { date: string; value: number; note?: string | null },
    ): Promise<HabitLogRow> {
      const rows = await db
        .insert(habitLogs)
        .values({
          workspaceId,
          habitId,
          logDate: values.date,
          value: values.value,
          note: values.note ?? null,
        })
        .onConflictDoUpdate({
          target: [habitLogs.habitId, habitLogs.logDate],
          set: { value: values.value, note: values.note ?? null },
        })
        .returning();
      const row = rows[0];
      if (!row) throw new Error('habit_log upsert returned no row');
      return row;
    },

    /** Un-checkin: delete the (habit, date) row. Returns the removed row. */
    async removeLog(habitId: string, date: string): Promise<HabitLogRow | null> {
      const rows = await db
        .delete(habitLogs)
        .where(
          and(
            eq(habitLogs.habitId, habitId),
            eq(habitLogs.logDate, date),
            eq(habitLogs.workspaceId, workspaceId),
          ),
        )
        .returning();
      return rows[0] ?? null;
    },

    /** All logs for one (owner-verified) habit, optionally date-bounded. */
    async logsForHabit(habitId: string, from?: string, to?: string): Promise<HabitLogRow[]> {
      const conditions = [
        eq(habitLogs.habitId, habitId),
        eq(habitLogs.workspaceId, workspaceId),
      ];
      if (from) conditions.push(gte(habitLogs.logDate, from));
      if (to) conditions.push(lte(habitLogs.logDate, to));
      return db
        .select()
        .from(habitLogs)
        .where(and(...conditions))
        .orderBy(asc(habitLogs.logDate));
    },

    /** Logs across ALL of the owner's habits in [from, to] (today view). */
    async logsForOwner(from: string, to: string): Promise<HabitLogRow[]> {
      return db
        .select({
          id: habitLogs.id,
          workspaceId: habitLogs.workspaceId,
          habitId: habitLogs.habitId,
          logDate: habitLogs.logDate,
          value: habitLogs.value,
          note: habitLogs.note,
        })
        .from(habitLogs)
        .innerJoin(habits, eq(habitLogs.habitId, habits.id))
        .where(
          and(
            eq(habits.workspaceId, workspaceId),
            eq(habits.ownerUserId, ownerUserId),
            eq(habitLogs.workspaceId, workspaceId),
            gte(habitLogs.logDate, from),
            lte(habitLogs.logDate, to),
          ),
        )
        .orderBy(desc(habitLogs.logDate));
    },
  };
}
