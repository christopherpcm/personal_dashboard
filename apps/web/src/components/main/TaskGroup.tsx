import {
  DndContext,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import { SortableContext, arrayMove, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { format } from 'date-fns';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { useState } from 'react';

import { usePostponeTasks, useReorderTask } from '../../data/hooks';
import type { List, Project, Task } from '../../data/types';
import { useUiStore } from '../../store/uiStore';
import { TaskRow } from './TaskRow';

export interface TaskGroupModel {
  id: string;
  label: string;
  tasks: Task[];
  /** Overdue group gets the blue Postpone action. */
  postponable?: boolean;
  /** Completed group renders dimmed. */
  dimmed?: boolean;
  /** Rows can be dragged to reorder (persists via sort_order midpoints). */
  sortable?: boolean;
  /** Trash view: restore affordance instead of checkboxes. */
  trashMode?: boolean;
}

export function TaskGroup({
  group,
  viewId,
  lists,
  projects = [],
}: {
  group: TaskGroupModel;
  viewId: string;
  lists: List[];
  /** Threaded to TaskRow for the project-origin chip. */
  projects?: Project[];
}) {
  const key = `${viewId}:${group.id}`;
  const collapsed = useUiStore((s) => !!s.collapsedGroups[key]);
  const toggleGroup = useUiStore((s) => s.toggleGroup);
  const postpone = usePostponeTasks();
  const reorder = useReorderTask();

  // Per-parent subtask reveal. Default expanded → we track the collapsed set.
  const [collapsedSubtasks, setCollapsedSubtasks] = useState<Set<string>>(() => new Set());
  const toggleSubtasks = (id: string) =>
    setCollapsedSubtasks((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  // Title lookup so a standalone child row (its own due date landed it here)
  // can show a "↳ parent" tag when the parent is loaded in this same group.
  const titleById = new Map(group.tasks.map((t) => [t.id, t.title]));

  // Require a small drag distance so plain clicks still select the task.
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));

  if (group.tasks.length === 0) return null;

  function onDragEnd(e: DragEndEvent) {
    const { active, over } = e;
    if (!over || active.id === over.id) return;
    const ids = group.tasks.map((t) => t.id);
    const from = ids.indexOf(String(active.id));
    const to = ids.indexOf(String(over.id));
    if (from < 0 || to < 0) return;
    const next = arrayMove(ids, from, to);
    const at = next.indexOf(String(active.id));
    reorder.mutate({
      id: String(active.id),
      afterId: at > 0 ? next[at - 1] : undefined,
      beforeId: at < next.length - 1 ? next[at + 1] : undefined,
    });
  }

  return (
    <section className="mb-1">
      <div className="flex h-8 items-center gap-1.5 px-1">
        <button
          onClick={() => toggleGroup(key)}
          className="flex items-center gap-1.5 text-[13px] font-semibold text-text"
          aria-expanded={!collapsed}
        >
          <span className="text-muted">
            {collapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
          </span>
          <span className={group.dimmed ? 'text-muted' : ''}>{group.label}</span>
          <span className="ml-0.5 text-xs font-normal text-faint">{group.tasks.length}</span>
        </button>
        {group.postponable && (
          <button
            onClick={() =>
              postpone.mutate({
                ids: group.tasks.map((t) => t.id),
                toDate: format(new Date(), 'yyyy-MM-dd'),
              })
            }
            className="ml-auto text-[13px] text-accent hover:text-accent-hover"
          >
            Postpone
          </button>
        )}
      </div>

      {!collapsed && (
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
          <SortableContext
            items={group.tasks.map((t) => t.id)}
            strategy={verticalListSortingStrategy}
          >
            <div>
              {group.tasks.map((t, i) => {
                const expanded = !collapsedSubtasks.has(t.id);
                const children = expanded ? (t.subtasks ?? []) : [];
                const parentTitle =
                  t.parentTaskId != null ? (titleById.get(t.parentTaskId) ?? null) : null;
                return (
                  <div key={t.occurrenceDate ? `${t.id}:${t.occurrenceDate}` : t.id}>
                    <TaskRow
                      task={t}
                      lists={lists}
                      projects={projects}
                      viewId={viewId}
                      sortable={!!group.sortable}
                      trashMode={!!group.trashMode}
                      expanded={expanded}
                      onToggleExpand={() => toggleSubtasks(t.id)}
                      parentTitle={parentTitle}
                    />
                    {children.map((child) => (
                      <TaskRow
                        key={child.id}
                        task={child}
                        lists={lists}
                        projects={projects}
                        viewId={viewId}
                        depth={1}
                        trashMode={!!group.trashMode}
                      />
                    ))}
                    {i < group.tasks.length - 1 && (
                      <div className="ml-10 border-t border-border/60" />
                    )}
                  </div>
                );
              })}
            </div>
          </SortableContext>
        </DndContext>
      )}
    </section>
  );
}
