/**
 * Export / import of the caller's visible PERSONAL data (plan.md §6.9):
 * lists, tasks (incl. tags), tags, habits. Subtasks are ordinary tasks now —
 * they round-trip as tasks carrying `parentTaskId`, re-linked via an id map.
 *
 * Export is owner-scoped by construction; import writes only into the
 * caller's own workspace/lists (scoping columns forced, never from payload).
 * The JSON export round-trips losslessly on the essentials.
 */
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import {
  EXPORT_VERSION,
  type ExportData,
  type ImportData,
  type ImportTask,
} from '@flowtick/shared';
import type { Db } from '../client';
import { habits, lists, tags, taskTags, tasks } from '../schema';

export interface ImportSummary {
  lists: number;
  tags: number;
  tasks: number;
  habits: number;
}

const iso = (d: Date | null): string | null => (d ? d.toISOString() : null);

export function exportImportRepo(db: Db, workspaceId: string, userId: string) {
  const ownLists = () =>
    and(
      eq(lists.workspaceId, workspaceId),
      eq(lists.ownerUserId, userId),
      isNull(lists.deletedAt),
    );

  return {
    async exportData(): Promise<ExportData> {
      const myLists = await db.select().from(lists).where(ownLists()).orderBy(asc(lists.sortOrder));
      const myTags = await db
        .select()
        .from(tags)
        .where(and(eq(tags.workspaceId, workspaceId), eq(tags.ownerUserId, userId)))
        .orderBy(asc(tags.name));
      const myHabits = await db
        .select()
        .from(habits)
        .where(
          and(
            eq(habits.workspaceId, workspaceId),
            eq(habits.ownerUserId, userId),
            isNull(habits.archivedAt),
          ),
        )
        .orderBy(asc(habits.createdAt));

      const listIds = myLists.map((l) => l.id);
      const listNameById = new Map(myLists.map((l) => [l.id, l.name]));
      const myTasks =
        listIds.length === 0
          ? []
          : await db
              .select()
              .from(tasks)
              .where(
                and(
                  eq(tasks.workspaceId, workspaceId),
                  inArray(tasks.listId, listIds),
                  isNull(tasks.deletedAt),
                ),
              )
              .orderBy(asc(tasks.sortOrder), asc(tasks.createdAt));

      const taskIds = myTasks.map((t) => t.id);
      const allTaskTags =
        taskIds.length === 0
          ? []
          : await db.select().from(taskTags).where(inArray(taskTags.taskId, taskIds));

      const tagNameById = new Map(myTags.map((t) => [t.id, t.name]));

      return {
        version: EXPORT_VERSION,
        exportedAt: new Date().toISOString(),
        lists: myLists.map((l) => ({
          name: l.name,
          color: l.color,
          emoji: l.emoji,
          isInbox: l.isInbox,
        })),
        tags: myTags.map((t) => ({ name: t.name, color: t.color })),
        habits: myHabits.map((h) => ({
          name: h.name,
          frequency: h.frequency,
          quantityGoal: h.quantityGoal,
          icon: h.icon,
        })),
        tasks: myTasks.map((t) => ({
          id: t.id,
          title: t.title,
          descriptionMd: t.descriptionMd,
          status: t.status,
          priority: t.priority,
          dueAt: iso(t.dueAt),
          startAt: iso(t.startAt),
          isAllDay: t.isAllDay,
          isFloating: t.isFloating,
          listName: listNameById.get(t.listId ?? '') ?? 'Inbox',
          // Subtasks are ordinary tasks — carry the parent link so import can re-wire it.
          parentTaskId: t.parentTaskId,
          sortOrder: t.sortOrder,
          tags: allTaskTags
            .filter((tt) => tt.taskId === t.id)
            .map((tt) => tagNameById.get(tt.tagId))
            .filter((name): name is string => !!name)
            .sort(),
        })),
      };
    },

    /**
     * Import into the caller's own space. Lists/tags/habits are matched by
     * name (created when missing); the Inbox maps onto the caller's existing
     * Inbox. Tasks are always appended (imports never overwrite tasks).
     */
    async importData(data: ImportData): Promise<ImportSummary> {
      return db.transaction(async (tx) => {
        const summary: ImportSummary = { lists: 0, tags: 0, tasks: 0, habits: 0 };

        // --- lists ---------------------------------------------------------
        const existingLists = await tx.select().from(lists).where(ownLists());
        const listIdByName = new Map(existingLists.map((l) => [l.name, l.id]));
        const inbox = existingLists.find((l) => l.isInbox) ?? null;

        for (const l of data.lists ?? []) {
          if (l.isInbox && inbox) {
            listIdByName.set(l.name, inbox.id);
            continue;
          }
          if (listIdByName.has(l.name)) continue;
          const rows = await tx
            .insert(lists)
            .values({
              name: l.name,
              color: l.color ?? null,
              emoji: l.emoji ?? null,
              workspaceId,
              ownerUserId: userId,
            })
            .returning();
          const row = rows[0];
          if (!row) throw new Error('list insert returned no row');
          listIdByName.set(row.name, row.id);
          summary.lists += 1;
        }

        // --- tags ----------------------------------------------------------
        const existingTags = await tx
          .select()
          .from(tags)
          .where(and(eq(tags.workspaceId, workspaceId), eq(tags.ownerUserId, userId)));
        const tagIdByName = new Map(existingTags.map((t) => [t.name, t.id]));
        const wantedTags = new Set<string>((data.tags ?? []).map((t) => t.name));
        for (const t of data.tasks ?? []) for (const name of t.tags ?? []) wantedTags.add(name);
        const tagColorByName = new Map((data.tags ?? []).map((t) => [t.name, t.color ?? null]));

        for (const name of wantedTags) {
          if (tagIdByName.has(name)) continue;
          const rows = await tx
            .insert(tags)
            .values({
              name,
              color: tagColorByName.get(name) ?? null,
              workspaceId,
              ownerUserId: userId,
            })
            .returning();
          const row = rows[0];
          if (!row) throw new Error('tag insert returned no row');
          tagIdByName.set(row.name, row.id);
          summary.tags += 1;
        }

        // --- habits --------------------------------------------------------
        const existingHabits = await tx
          .select({ name: habits.name })
          .from(habits)
          .where(and(eq(habits.workspaceId, workspaceId), eq(habits.ownerUserId, userId)));
        const habitNames = new Set(existingHabits.map((h) => h.name));
        for (const h of data.habits ?? []) {
          if (habitNames.has(h.name)) continue;
          await tx.insert(habits).values({
            name: h.name,
            frequency: h.frequency ?? {},
            quantityGoal: h.quantityGoal ?? null,
            icon: h.icon ?? null,
            workspaceId,
            ownerUserId: userId,
          });
          habitNames.add(h.name);
          summary.habits += 1;
        }

        // --- tasks (+ tags) -------------------------------------------------
        // Tasks get fresh ids, so parent links can't be set inline. Pass 1:
        // insert every task with parentTaskId left null, recording an
        // exported-id -> new-id map. Pass 2: re-wire each child's parentTaskId
        // from the map (children are ordinary tasks now).
        const fallbackListId = inbox?.id ?? listIdByName.values().next().value;
        if ((data.tasks ?? []).length > 0 && !fallbackListId) {
          throw new Error('import: no target list available (missing Inbox)');
        }
        let sortCursor = 0;
        const idMap = new Map<string, string>(); // exported id -> new id
        const childLinks: Array<{ newId: string; oldParentId: string }> = [];
        for (const t of data.tasks ?? []) {
          const target = (t.listName && listIdByName.get(t.listName)) || fallbackListId;
          const task = await insertImportedTask(tx, workspaceId, userId, target as string, t, {
            fallbackSort: (sortCursor += 1),
          });
          if (t.id) idMap.set(t.id, task.id);
          if (t.parentTaskId) childLinks.push({ newId: task.id, oldParentId: t.parentTaskId });
          const tagIds = (t.tags ?? [])
            .map((name) => tagIdByName.get(name))
            .filter((id): id is string => !!id);
          if (tagIds.length > 0) {
            await tx
              .insert(taskTags)
              .values(tagIds.map((tagId) => ({ taskId: task.id, tagId, workspaceId })))
              .onConflictDoNothing();
          }
          summary.tasks += 1;
        }

        // Pass 2: re-link children to their (freshly inserted) parents.
        for (const { newId, oldParentId } of childLinks) {
          const mappedParent = idMap.get(oldParentId);
          if (!mappedParent) continue; // parent wasn't part of this import set
          await tx
            .update(tasks)
            .set({ parentTaskId: mappedParent, updatedAt: new Date() })
            .where(and(eq(tasks.id, newId), eq(tasks.workspaceId, workspaceId)));
        }

        return summary;
      });
    },
  };
}

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

async function insertImportedTask(
  tx: Tx,
  workspaceId: string,
  userId: string,
  listId: string,
  t: ImportTask,
  opts: { fallbackSort: number },
) {
  const done = t.status === 'done' || t.status === 'wontdo';
  const rows = await tx
    .insert(tasks)
    .values({
      title: t.title,
      descriptionMd: t.descriptionMd ?? null,
      status: t.status ?? 'open',
      priority: t.priority ?? 'none',
      dueAt: t.dueAt ? new Date(t.dueAt) : null,
      startAt: t.startAt ? new Date(t.startAt) : null,
      isAllDay: t.isAllDay ?? false,
      isFloating: t.isFloating ?? false,
      sortOrder: t.sortOrder ?? opts.fallbackSort,
      completedAt: done ? new Date() : null,
      // scoping + XOR home forced here — never taken from the payload
      workspaceId,
      listId,
      projectId: null,
      createdBy: userId,
    })
    .returning();
  const task = rows[0];
  if (!task) throw new Error('task insert returned no row');
  // parentTaskId is intentionally left null here; re-linked in importData pass 2.
  return task;
}
