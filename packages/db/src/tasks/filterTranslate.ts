/**
 * Translate custom smart-list rules (plan.md §6.2) into a Drizzle SQL
 * condition over `tasks`. AND/OR over list / tag / date / priority / keyword.
 */
import { and, eq, exists, gte, ilike, inArray, isNull, isNotNull, lt, lte, or, sql, type SQL } from 'drizzle-orm';
import type { FilterCondition, FilterRules } from '@flowtick/shared';
import type { Db } from '../client';
import { taskTags, tasks } from '../schema';

export interface FilterWindows {
  now: Date;
  startToday: Date;
  endToday: Date;
  startTomorrow: Date;
  endTomorrow: Date;
  endNext7: Date;
}

function escapeLike(raw: string): string {
  return raw.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

function conditionToSql(db: Db, cond: FilterCondition, win: FilterWindows): SQL {
  switch (cond.field) {
    case 'list':
      return inArray(tasks.listId, cond.listIds) as SQL;
    case 'tag': {
      const sub = db
        .select({ one: sql`1` })
        .from(taskTags)
        .where(and(eq(taskTags.taskId, tasks.id), inArray(taskTags.tagId, cond.tagIds)));
      return exists(sub) as SQL;
    }
    case 'priority':
      return inArray(tasks.priority, cond.priorities) as SQL;
    case 'date':
      switch (cond.preset) {
        case 'today':
          return and(gte(tasks.dueAt, win.startToday), lte(tasks.dueAt, win.endToday)) as SQL;
        case 'tomorrow':
          return and(gte(tasks.dueAt, win.startTomorrow), lte(tasks.dueAt, win.endTomorrow)) as SQL;
        case 'next7':
          return and(gte(tasks.dueAt, win.startToday), lte(tasks.dueAt, win.endNext7)) as SQL;
        case 'overdue':
          return and(isNotNull(tasks.dueAt), lt(tasks.dueAt, win.now)) as SQL;
        case 'nodate':
          return isNull(tasks.dueAt) as SQL;
      }
      break;
    case 'keyword': {
      const pattern = `%${escapeLike(cond.keyword)}%`;
      return or(ilike(tasks.title, pattern), ilike(tasks.descriptionMd, pattern)) as SQL;
    }
  }
  // Exhaustive above; satisfy the type checker.
  throw new Error('Unhandled filter condition');
}

/**
 * SQL condition for a rule set, or undefined when there are no conditions
 * (an empty filter matches every visible task).
 */
export function filterRulesCondition(
  db: Db,
  rules: FilterRules,
  windows: FilterWindows,
): SQL | undefined {
  if (rules.conditions.length === 0) return undefined;
  const parts = rules.conditions.map((c) => conditionToSql(db, c, windows));
  return (rules.combinator === 'or' ? or(...parts) : and(...parts)) as SQL;
}
