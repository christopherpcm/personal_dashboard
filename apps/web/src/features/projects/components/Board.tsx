/**
 * Sprint Board (Kanban) — plan.md §7.4. Fixed v1 status columns
 * (To Do / In Progress / Review / Done) with @dnd-kit drag between columns and
 * reorder within a column. Each drop calls POST /v1/projects/:id/board/move with
 * an optimistic column update + rollback on error (see useMoveBoardTask).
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
import { SortableContext, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { useMemo, useState } from 'react';

import { useMoveBoardTask } from '../hooks';
import type { BoardData, ProjectMember, ProjectTask } from '../types';
import { STATUS_LABELS } from '../types';
import { BoardCard } from './BoardCard';
import { Avatar, PointsBadge, PriorityRing } from './ui';

/** Columns shown on the board (plan.md §7.4 fixed set — wontdo lives elsewhere). */
const BOARD_COLUMNS: ProjectTask['status'][] = ['open', 'in_progress', 'review', 'done'];

const SORT_STEP = 1000;

/**
 * Compute a fractional sort_order that places the dragged task at `index`
 * inside `column` (midpoint insertion, plan.md §4 ordering convention).
 * `column` must already exclude the dragged task.
 */
function sortOrderAt(column: ProjectTask[], index: number): number {
  if (column.length === 0) return SORT_STEP;
  if (index <= 0) return (column[0] as ProjectTask).sortOrder - SORT_STEP;
  if (index >= column.length) return (column[column.length - 1] as ProjectTask).sortOrder + SORT_STEP;
  const before = (column[index - 1] as ProjectTask).sortOrder;
  const after = (column[index] as ProjectTask).sortOrder;
  return (before + after) / 2;
}

function Column({
  status,
  tasks,
  members,
  onOpen,
  canEdit,
}: {
  status: ProjectTask['status'];
  tasks: ProjectTask[];
  members: ProjectMember[];
  onOpen: (id: string) => void;
  canEdit: (t: ProjectTask) => boolean;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: `col:${status}`, data: { status } });
  return (
    <div className="flex min-w-[240px] flex-1 flex-col">
      <div className="mb-2 flex items-center gap-2 px-1 text-xs font-medium text-muted">
        <span>{STATUS_LABELS[status]}</span>
        <span className="text-faint">{tasks.length}</span>
      </div>
      <div
        ref={setNodeRef}
        className={`flex min-h-24 flex-1 flex-col gap-2 rounded-md p-1.5 transition-colors ${
          isOver ? 'bg-accent-soft/50' : 'bg-canvas'
        }`}
      >
        <SortableContext items={tasks.map((t) => t.id)} strategy={verticalListSortingStrategy}>
          {tasks.map((t) => (
            <BoardCard
              key={t.id}
              task={t}
              members={members}
              onOpen={onOpen}
              draggable={canEdit(t)}
            />
          ))}
        </SortableContext>
        {tasks.length === 0 && (
          <div className="flex flex-1 items-center justify-center py-6 text-xs text-faint">
            Drop tasks here
          </div>
        )}
      </div>
    </div>
  );
}

export function Board({
  projectId,
  sprintId,
  board,
  members,
  onOpenTask,
  canEditTask,
}: {
  projectId: string;
  sprintId: string | undefined;
  board: BoardData;
  members: ProjectMember[];
  onOpenTask: (id: string) => void;
  canEditTask: (t: ProjectTask) => boolean;
}) {
  const move = useMoveBoardTask(projectId, sprintId);
  const [activeId, setActiveId] = useState<string | null>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }));

  const columns = useMemo(() => {
    const cols: Record<string, ProjectTask[]> = {};
    for (const status of BOARD_COLUMNS) {
      cols[status] = [...(board.columns[status] ?? [])].sort((a, b) => a.sortOrder - b.sortOrder);
    }
    return cols;
  }, [board]);

  const allTasks = useMemo(() => Object.values(columns).flat(), [columns]);
  const activeTask = activeId ? allTasks.find((t) => t.id === activeId) : undefined;

  function handleDragStart(e: DragStartEvent) {
    setActiveId(String(e.active.id));
  }

  function handleDragEnd(e: DragEndEvent) {
    setActiveId(null);
    const { active, over } = e;
    if (!over) return;
    const taskId = String(active.id);
    const task = allTasks.find((t) => t.id === taskId);
    if (!task) return;

    // The drop target is either a column (empty area) or another card.
    const overId = String(over.id);
    let toStatus: ProjectTask['status'];
    let targetIndex: number;

    if (overId.startsWith('col:')) {
      toStatus = overId.slice(4) as ProjectTask['status'];
      targetIndex = columns[toStatus]?.length ?? 0;
    } else {
      const overTask = allTasks.find((t) => t.id === overId);
      if (!overTask) return;
      toStatus = overTask.status;
      const col = columns[toStatus] ?? [];
      targetIndex = col.findIndex((t) => t.id === overId);
      if (targetIndex < 0) targetIndex = col.length;
    }

    // Column excluding the dragged task (so index math is stable).
    const destColumn = (columns[toStatus] ?? []).filter((t) => t.id !== taskId);
    // When reordering inside the same column and dropping below its old slot,
    // the removed item shifts indices — clamp to the trimmed column length.
    const clampedIndex = Math.min(targetIndex, destColumn.length);
    const toSortOrder = sortOrderAt(destColumn, clampedIndex);

    const unchanged = toStatus === task.status && toSortOrder === task.sortOrder;
    if (unchanged) return;

    move.mutate({ taskId, toStatus, toSortOrder });
  }

  return (
    <DndContext sensors={sensors} onDragStart={handleDragStart} onDragEnd={handleDragEnd}>
      <div className="flex h-full min-h-0 gap-3 overflow-x-auto px-1 pb-2">
        {BOARD_COLUMNS.map((status) => (
          <Column
            key={status}
            status={status}
            tasks={columns[status] ?? []}
            members={members}
            onOpen={onOpenTask}
            canEdit={canEditTask}
          />
        ))}
      </div>
      <DragOverlay>
        {activeTask ? (
          <div className="w-[236px] rounded-md border border-accent bg-surface p-2.5 shadow-popover">
            <div className="flex items-start gap-2">
              <PriorityRing priority={activeTask.priority} />
              <span className="min-w-0 flex-1 text-[13px] leading-snug text-text">
                {activeTask.title}
              </span>
            </div>
            <div className="mt-2 flex items-center gap-2">
              <PointsBadge points={activeTask.estimatePoints} />
              <div className="ml-auto">
                <Avatar
                  user={
                    members.find((m) => m.userId === activeTask.assigneeId) ??
                    (activeTask.assigneeId
                      ? { userId: activeTask.assigneeId, displayName: null, email: '?' }
                      : null)
                  }
                  size={20}
                />
              </div>
            </div>
          </div>
        ) : null}
      </DragOverlay>
    </DndContext>
  );
}
