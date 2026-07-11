/**
 * Owner-scoped CRUD for task_templates (plan.md §4/§5: personal entities —
 * every query injects workspace_id AND owner_user_id, so another user's
 * template is indistinguishable from a nonexistent one). Wave 3.
 */
import { and, desc, eq } from 'drizzle-orm';
import type { TemplatePayload } from '@flowtick/shared';
import type { Db } from './client';
import { taskTemplates } from './schema';

export type TaskTemplateRow = typeof taskTemplates.$inferSelect;
export type TemplatesDb = ReturnType<typeof templatesDb>;

export function templatesDb(db: Db, workspaceId: string, userId: string) {
  const own = () =>
    and(eq(taskTemplates.workspaceId, workspaceId), eq(taskTemplates.ownerUserId, userId));

  return {
    async all(): Promise<TaskTemplateRow[]> {
      return db.select().from(taskTemplates).where(own()).orderBy(desc(taskTemplates.updatedAt));
    },

    async byId(id: string): Promise<TaskTemplateRow | null> {
      const rows = await db
        .select()
        .from(taskTemplates)
        .where(and(eq(taskTemplates.id, id), own()))
        .limit(1);
      return rows[0] ?? null;
    },

    async create(values: { name: string; payload: TemplatePayload }): Promise<TaskTemplateRow> {
      const rows = await db
        .insert(taskTemplates)
        .values({
          name: values.name,
          payload: values.payload,
          // scoping columns forced here — never taken from the caller
          workspaceId,
          ownerUserId: userId,
        })
        .returning();
      const row = rows[0];
      if (!row) throw new Error('task_template insert returned no row');
      return row;
    },

    /** Owner-scoped update; null when the template is absent/foreign (→ 404). */
    async update(
      id: string,
      patch: { name?: string; payload?: TemplatePayload },
    ): Promise<TaskTemplateRow | null> {
      const set: Partial<TaskTemplateRow> = { updatedAt: new Date() };
      if (patch.name !== undefined) set.name = patch.name;
      if (patch.payload !== undefined) set.payload = patch.payload;
      const rows = await db
        .update(taskTemplates)
        .set(set)
        .where(and(eq(taskTemplates.id, id), own()))
        .returning();
      return rows[0] ?? null;
    },

    /** Owner-scoped delete; null when the template is absent/foreign (→ 404). */
    async remove(id: string): Promise<TaskTemplateRow | null> {
      const rows = await db
        .delete(taskTemplates)
        .where(and(eq(taskTemplates.id, id), own()))
        .returning();
      return rows[0] ?? null;
    },
  };
}
