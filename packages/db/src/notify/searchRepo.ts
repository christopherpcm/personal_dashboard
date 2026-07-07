/**
 * Global search (plan.md §6.8): ILIKE v1 across task titles/descriptions and
 * comments, STRICTLY visibility-scoped via the same conditions the task views
 * use (activeTasksCond): personal-list tasks -> owner only; project tasks ->
 * project members (+ global_admin). No cross-user or cross-tenant leakage.
 */
import { and, desc, eq, ilike, or } from 'drizzle-orm';
import type { SearchCommentHit, SearchResults, SearchTaskHit } from '@flowtick/shared';
import type { Db } from '../client';
import { comments, tasks } from '../schema';
import { activeTasksCond, type TaskScope } from '../tasks/visibility';

/** Escape LIKE wildcards so user input matches literally. */
export function escapeLike(input: string): string {
  return input.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

/** Short context window around the first match (case-insensitive). */
export function makeSnippet(text: string | null, query: string, radius = 60): string | null {
  if (!text) return null;
  const idx = text.toLowerCase().indexOf(query.toLowerCase());
  if (idx === -1) return text.length > radius * 2 ? `${text.slice(0, radius * 2)}…` : text;
  const start = Math.max(0, idx - radius);
  const end = Math.min(text.length, idx + query.length + radius);
  return `${start > 0 ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`;
}

export async function searchVisible(
  db: Db,
  scope: TaskScope,
  query: string,
  limit: number,
): Promise<SearchResults> {
  const pattern = `%${escapeLike(query)}%`;

  const taskRows = await db
    .select({
      id: tasks.id,
      title: tasks.title,
      descriptionMd: tasks.descriptionMd,
      listId: tasks.listId,
      projectId: tasks.projectId,
      status: tasks.status,
    })
    .from(tasks)
    .where(
      and(
        activeTasksCond(db, scope),
        or(ilike(tasks.title, pattern), ilike(tasks.descriptionMd, pattern)),
      ),
    )
    .orderBy(desc(tasks.updatedAt))
    .limit(limit);

  const taskHits: SearchTaskHit[] = taskRows.map((t) => ({
    id: t.id,
    title: t.title,
    snippet: makeSnippet(t.descriptionMd, query),
    listId: t.listId,
    projectId: t.projectId,
    status: t.status,
  }));

  // Comments inherit the parent task's visibility (join re-applies the guard).
  const commentRows = await db
    .select({
      id: comments.id,
      taskId: comments.taskId,
      bodyMd: comments.bodyMd,
      taskTitle: tasks.title,
    })
    .from(comments)
    .innerJoin(tasks, eq(comments.taskId, tasks.id))
    .where(
      and(
        eq(comments.workspaceId, scope.workspaceId),
        activeTasksCond(db, scope),
        ilike(comments.bodyMd, pattern),
      ),
    )
    .orderBy(desc(comments.createdAt))
    .limit(limit);

  const commentHits: SearchCommentHit[] = commentRows.map((c) => ({
    id: c.id,
    taskId: c.taskId,
    taskTitle: c.taskTitle,
    snippet: makeSnippet(c.bodyMd, query) ?? c.bodyMd.slice(0, 120),
  }));

  return { tasks: taskHits, comments: commentHits };
}
