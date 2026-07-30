/**
 * Personal Kanban view (plan.md §6.3): tasks grouped by status
 * (To Do / In Progress / Review / Done) — or, alternatively, by priority —
 * with @dnd-kit drag between columns. A cross-column drop PATCHes the task's
 * status (or priority); a same-column drop reorders via sort_order midpoints.
 */
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import { SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { Check } from 'lucide-react';
import { useMemo, useState } from 'react';

import { useReorderTask, useToggleComplete, useUpdateTask } from '../../data/hooks';
import type { List, Priority, Task, TaskStatus } from '../../data/types';
import { formatDue } from '../../lib/dates';
import { useBreakpoint } from '../../lib/useBreakpoint';
import { useUiStore } from '../../store/uiStore';
import {
  KANBAN_STATUSES,
  PRIORITY_COLOR,
  PRIORITY_COLUMNS,
  isDone,
} from './taskViewHelpers';

type GroupBy = 'status' | 'priority';

const RING: Record<Priority, string> = {
  high: 'border-p-high',
  med: 'border-p-med',
  low: 'border-p-low',
  none: 'border-[#4A4A4A]',
};

function KanbanCard({
  task,
  lists,
  onOpen,
}: {
  task: Task;
  lists: List[];
  onOpen: (id: string) => void;
}) {
  const toggle = useToggleComplete();
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: task.id,
  });
  const done = isDone(task);
  const listName = task.listId ? (lists.find((l) => l.id === task.listId)?.name ?? '') : '';

  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      {...attributes}
      {...listeners}
      onClick={() => onOpen(task.id)}
      className={`cursor-pointer rounded-md border border-border bg-surface p-2.5 hover:border-[#3d3d3d] ${
        isDragging ? 'opacity-50' : ''
      }`}
    >
      <div className="flex items-start gap-2">
        <button
          aria-label={done ? 'Reopen task' : 'Complete task'}
          onClick={(e) => {
            e.stopPropagation();
            toggle.mutate({ id: task.id, done: !done });
          }}
          className={`mt-0.5 flex h-[16px] w-[16px] shrink-0 items-center justify-center rounded-full border-[1.5px] ${
            done ? 'border-[#4A4A4A] bg-[#3A3A3A]' : RING[task.priority]
          }`}
        >
          {done && <Check size={10} strokeWidth={3} className="text-[#8A8A8A]" />}
        </button>
        <span
          className={`min-w-0 flex-1 text-[13px] leading-snug ${
            done ? 'text-faint line-through' : 'text-text'
          }`}
        >
          {task.title}
        </span>
      </div>
      {(listName || task.dueAt) && (
        <div className="mt-1.5 flex items-center gap-2 pl-6 text-[11px] text-muted">
          {listName && <span>{listName}</span>}
          {task.dueAt && <span className="text-faint">{formatDue(task.dueAt, undefined, task.isAllDay)}</span>}
        </div>
      )}
    </div>
  );
}

function Column({
  id,
  label,
  count,
  children,
}: {
  id: string;
  label: string;
  count: number;
  children: React.ReactNode;
}) {
  const { setNodeRef, isOver } = useDroppable({ id });
  return (
    <div className="flex min-w-[240px] flex-1 flex-col">
      <div className="mb-2 flex items-center gap-2 px-1 text-xs font-medium text-muted">
        <span>{label}</span>
        <span className="text-faint">{count}</span>
      </div>
      <div
        ref={setNodeRef}
        data-column-id={id}
        className={`flex min-h-24 flex-1 flex-col gap-2 rounded-md p-1.5 transition-colors ${
          isOver ? 'bg-accent-soft/50' : 'bg-canvas'
        }`}
      >
        {children}
        {count === 0 && (
          <div className="flex flex-1 items-center justify-center py-6 text-xs text-faint">
            Drop tasks here
          </div>
        )}
      </div>
    </div>
  );
}

export function KanbanView({
  tasks,
  lists,
  onOpenTask,
}: {
  tasks: Task[];
  lists: List[];
  onOpenTask: (id: string) => void;
}) {
  const update = useUpdateTask();
  const reorder = useReorderTask();
  const [groupBy, setGroupBy] = useState<GroupBy>('status');
  const [activeId, setActiveId] = useState<string | null>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));
  // Phone: one column at a time behind a segmented switcher (plan Task 4.1).
  const { isPhone } = useBreakpoint();
  const [phoneKey, setPhoneKey] = useState<string | null>(null);

  const columnDefs =
    groupBy === 'status'
      ? KANBAN_STATUSES.map((s) => ({ key: s.value as string, label: s.label }))
      : PRIORITY_COLUMNS.map((p) => ({ key: p.value as string, label: p.label }));

  const columns = useMemo(() => {
    const cols: Record<string, Task[]> = {};
    for (const def of columnDefs) cols[def.key] = [];
    for (const t of tasks) {
      const key =
        groupBy === 'status'
          ? t.status === 'wontdo'
            ? 'done'
            : t.status
          : t.priority;
      (cols[key] ??= []).push(t);
    }
    for (const key of Object.keys(cols)) {
      cols[key] = cols[key]!.sort((a, b) => a.sortOrder - b.sortOrder);
    }
    return cols;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tasks, groupBy]);

  const activeTask = activeId ? tasks.find((t) => t.id === activeId) : undefined;

  // Selected phone column, falling back to the first when `groupBy` changed the
  // available keys (or nothing has been picked yet).
  const activeKey =
    (phoneKey && columnDefs.some((d) => d.key === phoneKey) ? phoneKey : columnDefs[0]?.key) ?? '';
  const visibleDefs = isPhone ? columnDefs.filter((d) => d.key === activeKey) : columnDefs;

  function columnKeyOf(task: Task): string {
    return groupBy === 'status' ? (task.status === 'wontdo' ? 'done' : task.status) : task.priority;
  }

  function handleDragEnd(e: DragEndEvent) {
    setActiveId(null);
    const { active, over } = e;
    if (!over) return;
    const taskId = String(active.id);
    const task = tasks.find((t) => t.id === taskId);
    if (!task) return;

    const overId = String(over.id);
    let toKey: string;
    let overTaskId: string | null = null;
    if (columns[overId]) {
      toKey = overId;
    } else {
      const overTask = tasks.find((t) => t.id === overId);
      if (!overTask) return;
      toKey = columnKeyOf(overTask);
      overTaskId = overId;
    }

    const fromKey = columnKeyOf(task);

    if (toKey !== fromKey) {
      if (groupBy === 'status') {
        update.mutate({ id: taskId, patch: { status: toKey as TaskStatus } });
      } else {
        update.mutate({ id: taskId, patch: { priority: toKey as Priority } });
      }
      return;
    }

    // Same column → reorder via midpoint insertion.
    const dest = (columns[toKey] ?? []).filter((t) => t.id !== taskId);
    let index = overTaskId ? dest.findIndex((t) => t.id === overTaskId) : dest.length;
    if (index < 0) index = dest.length;
    const after = index > 0 ? dest[index - 1] : undefined;
    const before = index < dest.length ? dest[index] : undefined;
    if (!after && !before) return;
    reorder.mutate({ id: taskId, afterId: after?.id, beforeId: before?.id });
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="mb-2 flex items-center gap-2 text-xs text-muted">
        <span>Group by</span>
        {(['status', 'priority'] as const).map((g) => (
          <button
            key={g}
            onClick={() => setGroupBy(g)}
            className={`rounded px-2 py-0.5 capitalize ${
              groupBy === g ? 'bg-selected text-text' : 'hover:bg-surface-hover'
            }`}
          >
            {g}
          </button>
        ))}
      </div>
      {isPhone && (
        <div
          role="tablist"
          aria-label="Kanban column"
          className="mb-2 flex shrink-0 items-center gap-1 overflow-x-auto pb-1 text-xs"
        >
          {columnDefs.map((def) => (
            <button
              key={def.key}
              role="tab"
              aria-selected={def.key === activeKey}
              onClick={() => setPhoneKey(def.key)}
              className={`flex shrink-0 items-center gap-1.5 rounded px-2.5 py-1.5 ${
                def.key === activeKey ? 'bg-selected text-text' : 'text-muted hover:bg-surface-hover'
              }`}
            >
              <span>{def.label}</span>
              <span className="text-faint">{(columns[def.key] ?? []).length}</span>
            </button>
          ))}
        </div>
      )}
      <DndContext
        sensors={sensors}
        onDragStart={(e: DragStartEvent) => setActiveId(String(e.active.id))}
        onDragEnd={handleDragEnd}
      >
        <div
          className={`flex min-h-0 min-w-0 flex-1 gap-3 overflow-x-auto pb-2 ${
            isPhone ? 'flex-col' : ''
          }`}
        >
          {visibleDefs.map((def) => {
            const colTasks = columns[def.key] ?? [];
            return (
              <Column
                key={def.key}
                id={def.key}
                label={def.label}
                count={colTasks.length}
              >
                <SortableContext
                  items={colTasks.map((t) => t.id)}
                  strategy={verticalListSortingStrategy}
                >
                  {colTasks.map((t) => (
                    <KanbanCard key={t.id} task={t} lists={lists} onOpen={onOpenTask} />
                  ))}
                </SortableContext>
              </Column>
            );
          })}
        </div>
        <DragOverlay>
          {activeTask ? (
            <div className="w-[236px] rounded-md border border-accent bg-surface p-2.5 shadow-popover">
              <div className="flex items-start gap-2">
                <span
                  className="mt-1 h-2 w-2 shrink-0 rounded-full"
                  style={{ background: PRIORITY_COLOR[activeTask.priority] }}
                />
                <span className="min-w-0 flex-1 text-[13px] leading-snug text-text">
                  {activeTask.title}
                </span>
              </div>
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>
    </div>
  );
}
