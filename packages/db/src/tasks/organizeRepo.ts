/**
 * Owner-scoped organization entities (plan.md §6.2): lists, folders, nested
 * tags, saved filters. Personal entities — every query injects BOTH
 * workspace_id and owner_user_id, so another user's rows are invisible (404).
 */
import { and, asc, eq, ilike, isNull, max, type SQL } from 'drizzle-orm';
import {
  midpointSort,
  needsRebalance,
  rebalancedSortOrders,
  type CreateFilterInput,
  type CreateListInput,
  type CreateTagInput,
  type ReorderInput,
  type UpdateFilterInput,
  type UpdateFolderInput,
  type UpdateListInput,
  type UpdateTagInput,
} from '@flowtick/shared';
import type { Db } from '../client';
import { filters, folders, lists, tags, tasks } from '../schema';
import { DomainError, notFound } from './errors';
import type { TaskScope } from './visibility';

export type ListRow = typeof lists.$inferSelect;
export type FolderRow = typeof folders.$inferSelect;
export type TagRow = typeof tags.$inferSelect;
export type FilterRow = typeof filters.$inferSelect;

export type OrganizeRepo = ReturnType<typeof organizeRepo>;

export function organizeRepo(db: Db, scope: TaskScope) {
  const ownList = (id: string): SQL =>
    and(
      eq(lists.id, id),
      eq(lists.workspaceId, scope.workspaceId),
      eq(lists.ownerUserId, scope.userId),
      isNull(lists.deletedAt),
    ) as SQL;

  // -------------------------------------------------------------------------
  // Lists
  // -------------------------------------------------------------------------

  async function allLists(): Promise<ListRow[]> {
    return db
      .select()
      .from(lists)
      .where(
        and(
          eq(lists.workspaceId, scope.workspaceId),
          eq(lists.ownerUserId, scope.userId),
          isNull(lists.deletedAt),
        ),
      )
      .orderBy(asc(lists.sortOrder), asc(lists.createdAt));
  }

  async function listById(id: string): Promise<ListRow | null> {
    const rows = await db.select().from(lists).where(ownList(id)).limit(1);
    return rows[0] ?? null;
  }

  async function mustGetList(id: string): Promise<ListRow> {
    const row = await listById(id);
    if (!row) throw notFound('List');
    return row;
  }

  async function mustGetFolder(id: string): Promise<FolderRow> {
    const rows = await db
      .select()
      .from(folders)
      .where(
        and(
          eq(folders.id, id),
          eq(folders.workspaceId, scope.workspaceId),
          eq(folders.ownerUserId, scope.userId),
          isNull(folders.deletedAt),
        ),
      )
      .limit(1);
    const row = rows[0];
    if (!row) throw notFound('Folder');
    return row;
  }

  async function createList(input: CreateListInput): Promise<ListRow> {
    if (input.folderId) await mustGetFolder(input.folderId);
    const maxRows = await db
      .select({ maxSort: max(lists.sortOrder) })
      .from(lists)
      .where(and(eq(lists.workspaceId, scope.workspaceId), eq(lists.ownerUserId, scope.userId)));
    const rows = await db
      .insert(lists)
      .values({
        workspaceId: scope.workspaceId,
        ownerUserId: scope.userId,
        name: input.name,
        color: input.color ?? null,
        emoji: input.emoji ?? null,
        folderId: input.folderId ?? null,
        sortOrder: (maxRows[0]?.maxSort ?? 0) + 1,
      })
      .returning();
    const row = rows[0];
    if (!row) throw new Error('list insert returned no row');
    return row;
  }

  async function updateList(id: string, patch: UpdateListInput): Promise<ListRow> {
    const row = await mustGetList(id);
    if (row.isInbox && (patch.name !== undefined || patch.folderId !== undefined)) {
      throw new DomainError(409, 'conflict', 'The Inbox cannot be renamed or moved');
    }
    if (patch.folderId) await mustGetFolder(patch.folderId);
    const set: Partial<ListRow> = { updatedAt: new Date() };
    if (patch.name !== undefined) set.name = patch.name;
    if (patch.color !== undefined) set.color = patch.color;
    if (patch.emoji !== undefined) set.emoji = patch.emoji;
    if (patch.folderId !== undefined) set.folderId = patch.folderId;
    if (patch.viewMode !== undefined) set.viewMode = patch.viewMode;
    if (patch.sortOrder !== undefined) set.sortOrder = patch.sortOrder;
    const rows = await db.update(lists).set(set).where(ownList(id)).returning();
    const updated = rows[0];
    if (!updated) throw notFound('List');
    return updated;
  }

  /** Soft-delete a list; its tasks go to the trash (restorable). */
  async function deleteList(id: string): Promise<ListRow> {
    const row = await mustGetList(id);
    if (row.isInbox) {
      throw new DomainError(409, 'conflict', 'The Inbox cannot be deleted');
    }
    const now = new Date();
    await db
      .update(tasks)
      .set({ deletedAt: now, updatedAt: now })
      .where(
        and(
          eq(tasks.listId, id),
          eq(tasks.workspaceId, scope.workspaceId),
          isNull(tasks.deletedAt),
        ),
      );
    const rows = await db
      .update(lists)
      .set({ deletedAt: now, updatedAt: now })
      .where(ownList(id))
      .returning();
    const deleted = rows[0];
    if (!deleted) throw notFound('List');
    return deleted;
  }

  async function reorderList(id: string, ref: ReorderInput): Promise<ListRow> {
    await mustGetList(id);
    const load = async (refId: string) => mustGetList(refId);
    let above = ref.afterId ? await load(ref.afterId) : null;
    let below = ref.beforeId ? await load(ref.beforeId) : null;
    if (needsRebalance(above?.sortOrder ?? null, below?.sortOrder ?? null)) {
      const siblings = await allLists();
      const orders = rebalancedSortOrders(siblings.length);
      for (let i = 0; i < siblings.length; i += 1) {
        const sibling = siblings[i];
        const order = orders[i];
        if (!sibling || order === undefined) continue;
        await db.update(lists).set({ sortOrder: order }).where(eq(lists.id, sibling.id));
      }
      above = ref.afterId ? await load(ref.afterId) : null;
      below = ref.beforeId ? await load(ref.beforeId) : null;
    }
    const sortOrder = midpointSort(above?.sortOrder ?? null, below?.sortOrder ?? null);
    const rows = await db.update(lists).set({ sortOrder }).where(ownList(id)).returning();
    const updated = rows[0];
    if (!updated) throw notFound('List');
    return updated;
  }

  // -------------------------------------------------------------------------
  // Folders
  // -------------------------------------------------------------------------

  async function allFolders(): Promise<FolderRow[]> {
    return db
      .select()
      .from(folders)
      .where(
        and(
          eq(folders.workspaceId, scope.workspaceId),
          eq(folders.ownerUserId, scope.userId),
          isNull(folders.deletedAt),
        ),
      )
      .orderBy(asc(folders.sortOrder), asc(folders.createdAt));
  }

  async function createFolder(name: string): Promise<FolderRow> {
    const maxRows = await db
      .select({ maxSort: max(folders.sortOrder) })
      .from(folders)
      .where(
        and(eq(folders.workspaceId, scope.workspaceId), eq(folders.ownerUserId, scope.userId)),
      );
    const rows = await db
      .insert(folders)
      .values({
        workspaceId: scope.workspaceId,
        ownerUserId: scope.userId,
        name,
        sortOrder: (maxRows[0]?.maxSort ?? 0) + 1,
      })
      .returning();
    const row = rows[0];
    if (!row) throw new Error('folder insert returned no row');
    return row;
  }

  async function updateFolder(id: string, patch: UpdateFolderInput): Promise<FolderRow> {
    await mustGetFolder(id);
    const set: Partial<FolderRow> = { updatedAt: new Date() };
    if (patch.name !== undefined) set.name = patch.name;
    if (patch.sortOrder !== undefined) set.sortOrder = patch.sortOrder;
    const rows = await db
      .update(folders)
      .set(set)
      .where(and(eq(folders.id, id), eq(folders.ownerUserId, scope.userId)))
      .returning();
    const row = rows[0];
    if (!row) throw notFound('Folder');
    return row;
  }

  /** Soft-delete a folder; contained lists float back to the top level. */
  async function deleteFolder(id: string): Promise<void> {
    await mustGetFolder(id);
    const now = new Date();
    await db
      .update(lists)
      .set({ folderId: null, updatedAt: now })
      .where(
        and(
          eq(lists.folderId, id),
          eq(lists.workspaceId, scope.workspaceId),
          eq(lists.ownerUserId, scope.userId),
        ),
      );
    await db
      .update(folders)
      .set({ deletedAt: now, updatedAt: now })
      .where(and(eq(folders.id, id), eq(folders.ownerUserId, scope.userId)));
  }

  // -------------------------------------------------------------------------
  // Tags (nested)
  // -------------------------------------------------------------------------

  async function allTags(): Promise<TagRow[]> {
    return db
      .select()
      .from(tags)
      .where(and(eq(tags.workspaceId, scope.workspaceId), eq(tags.ownerUserId, scope.userId)))
      .orderBy(asc(tags.name));
  }

  async function mustGetTag(id: string): Promise<TagRow> {
    const rows = await db
      .select()
      .from(tags)
      .where(
        and(
          eq(tags.id, id),
          eq(tags.workspaceId, scope.workspaceId),
          eq(tags.ownerUserId, scope.userId),
        ),
      )
      .limit(1);
    const row = rows[0];
    if (!row) throw notFound('Tag');
    return row;
  }

  /** Create a tag; an existing same-name tag (case-insensitive) is returned instead. */
  async function createTag(input: CreateTagInput): Promise<{ tag: TagRow; existed: boolean }> {
    const existing = await db
      .select()
      .from(tags)
      .where(
        and(
          eq(tags.workspaceId, scope.workspaceId),
          eq(tags.ownerUserId, scope.userId),
          ilike(tags.name, input.name.replace(/[\\%_]/g, (ch) => `\\${ch}`)),
        ),
      )
      .limit(1);
    if (existing[0]) return { tag: existing[0], existed: true };
    if (input.parentTagId) await mustGetTag(input.parentTagId);
    const rows = await db
      .insert(tags)
      .values({
        workspaceId: scope.workspaceId,
        ownerUserId: scope.userId,
        name: input.name,
        color: input.color ?? null,
        parentTagId: input.parentTagId ?? null,
      })
      .returning();
    const row = rows[0];
    if (!row) throw new Error('tag insert returned no row');
    return { tag: row, existed: false };
  }

  async function updateTag(id: string, patch: UpdateTagInput): Promise<TagRow> {
    await mustGetTag(id);
    if (patch.parentTagId !== undefined && patch.parentTagId !== null) {
      if (patch.parentTagId === id) {
        throw new DomainError(409, 'conflict', 'A tag cannot be its own parent');
      }
      let cursor: string | null = (await mustGetTag(patch.parentTagId)).parentTagId;
      while (cursor) {
        if (cursor === id) throw new DomainError(409, 'conflict', 'Tag nesting cycle');
        const rows: { parent: string | null }[] = await db
          .select({ parent: tags.parentTagId })
          .from(tags)
          .where(eq(tags.id, cursor))
          .limit(1);
        cursor = rows[0]?.parent ?? null;
      }
    }
    const set: Partial<TagRow> = {};
    if (patch.name !== undefined) set.name = patch.name;
    if (patch.color !== undefined) set.color = patch.color;
    if (patch.parentTagId !== undefined) set.parentTagId = patch.parentTagId;
    const rows = await db
      .update(tags)
      .set(set)
      .where(and(eq(tags.id, id), eq(tags.ownerUserId, scope.userId)))
      .returning();
    const row = rows[0];
    if (!row) throw notFound('Tag');
    return row;
  }

  /** Hard delete; task_tags rows cascade, child tags float up a level. */
  async function deleteTag(id: string): Promise<void> {
    await mustGetTag(id);
    await db.delete(tags).where(and(eq(tags.id, id), eq(tags.ownerUserId, scope.userId)));
  }

  // -------------------------------------------------------------------------
  // Filters (custom smart lists)
  // -------------------------------------------------------------------------

  async function allFilters(): Promise<FilterRow[]> {
    return db
      .select()
      .from(filters)
      .where(and(eq(filters.workspaceId, scope.workspaceId), eq(filters.userId, scope.userId)))
      .orderBy(asc(filters.createdAt));
  }

  async function mustGetFilter(id: string): Promise<FilterRow> {
    const rows = await db
      .select()
      .from(filters)
      .where(
        and(
          eq(filters.id, id),
          eq(filters.workspaceId, scope.workspaceId),
          eq(filters.userId, scope.userId),
        ),
      )
      .limit(1);
    const row = rows[0];
    if (!row) throw notFound('Filter');
    return row;
  }

  async function createFilter(input: CreateFilterInput): Promise<FilterRow> {
    const rows = await db
      .insert(filters)
      .values({
        workspaceId: scope.workspaceId,
        userId: scope.userId,
        name: input.name,
        rules: input.rules,
      })
      .returning();
    const row = rows[0];
    if (!row) throw new Error('filter insert returned no row');
    return row;
  }

  async function updateFilter(id: string, patch: UpdateFilterInput): Promise<FilterRow> {
    await mustGetFilter(id);
    const set: Partial<FilterRow> = { updatedAt: new Date() };
    if (patch.name !== undefined) set.name = patch.name;
    if (patch.rules !== undefined) set.rules = patch.rules;
    const rows = await db
      .update(filters)
      .set(set)
      .where(and(eq(filters.id, id), eq(filters.userId, scope.userId)))
      .returning();
    const row = rows[0];
    if (!row) throw notFound('Filter');
    return row;
  }

  async function deleteFilter(id: string): Promise<void> {
    await mustGetFilter(id);
    await db.delete(filters).where(and(eq(filters.id, id), eq(filters.userId, scope.userId)));
  }

  return {
    lists: {
      all: allLists,
      byId: listById,
      create: createList,
      update: updateList,
      remove: deleteList,
      reorder: reorderList,
    },
    folders: {
      all: allFolders,
      create: createFolder,
      update: updateFolder,
      remove: deleteFolder,
    },
    tags: {
      all: allTags,
      byId: mustGetTag,
      create: createTag,
      update: updateTag,
      remove: deleteTag,
    },
    filters: {
      all: allFilters,
      byId: mustGetFilter,
      create: createFilter,
      update: updateFilter,
      remove: deleteFilter,
    },
  };
}
