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
import { Plus } from 'lucide-react';
import { useMemo, useState } from 'react';

import { parseProjectTaskInput } from '../../../lib/quickadd/parse';
import { useBreakpoint } from '../../../lib/useBreakpoint';
import {
  useCreateProjectTask,
  useMoveBoardTask,
  useProjectLabels,
  useUpdateProjectTask,
} from '../hooks';
import type { BoardData, ProjectLabel, ProjectMember, ProjectTask } from '../types';
import { STATUS_LABELS } from '../types';
import { BoardCard } from './BoardCard';
import { filterTasksByLabel, type LabelFilter } from './LabelSwitcher';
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

/** Inline "+ Add task" at the bottom of a column (creates in the board's sprint). */
function AddCard({
  status,
  onCreate,
  pending,
}: {
  status: ProjectTask['status'];
  onCreate: (title: string, status: ProjectTask['status']) => void;
  pending: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState('');

  const submit = () => {
    const t = title.trim();
    if (!t) {
      setEditing(false);
      return;
    }
    onCreate(t, status);
    setTitle('');
    // stay in editing mode so several tasks can be added in a row
  };

  if (!editing) {
    return (
      <button
        onClick={() => setEditing(true)}
        className="flex items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-xs text-muted transition-colors hover:bg-surface-hover hover:text-text"
      >
        <Plus size={14} /> Add task
      </button>
    );
  }
  return (
    <div className="flex flex-col gap-1">
      <input
        autoFocus
        value={title}
        disabled={pending}
        placeholder={`New task in ${STATUS_LABELS[status]}…`}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') submit();
          if (e.key === 'Escape') {
            setTitle('');
            setEditing(false);
          }
        }}
        onBlur={() => {
          if (!title.trim()) setEditing(false);
          else submit();
        }}
        className="rounded-md border border-accent bg-surface px-2 py-1.5 text-[13px] text-text outline-none placeholder:text-faint"
      />
      <span className="px-1 text-[11px] text-faint">Try “tomorrow 9am !high” — dates &amp; priority are parsed</span>
    </div>
  );
}

function Column({
  status,
  tasks,
  members,
  labels,
  onOpen,
  canEdit,
  onCreate,
  createPending,
}: {
  status: ProjectTask['status'];
  tasks: ProjectTask[];
  members: ProjectMember[];
  labels: ProjectLabel[];
  onOpen: (id: string) => void;
  canEdit: (t: ProjectTask) => boolean;
  onCreate: ((title: string, status: ProjectTask['status']) => void) | null;
  createPending: boolean;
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
              labels={labels}
              onOpen={onOpen}
              draggable={canEdit(t)}
            />
          ))}
        </SortableContext>
        {tasks.length === 0 && !onCreate && (
          <div className="flex flex-1 items-center justify-center py-6 text-xs text-faint">
            Drop tasks here
          </div>
        )}
        {onCreate && <AddCard status={status} onCreate={onCreate} pending={createPending} />}
      </div>
    </div>
  );
}

/**
 * Phone-only segmented status switcher (plan Phase 4, Task 4.1). Replaces
 * horizontal column scanning: pick a status, see that one column full-width.
 */
function StatusSwitcher({
  selected,
  counts,
  onSelect,
}: {
  selected: ProjectTask['status'];
  counts: Record<string, number>;
  onSelect: (status: ProjectTask['status']) => void;
}) {
  return (
    <div
      role="tablist"
      aria-label="Board column"
      className="mb-2 flex shrink-0 items-center gap-1 overflow-x-auto pb-1 text-xs"
    >
      {BOARD_COLUMNS.map((status) => (
        <button
          key={status}
          role="tab"
          aria-selected={selected === status}
          onClick={() => onSelect(status)}
          className={`flex shrink-0 items-center gap-1.5 rounded px-2.5 py-1.5 ${
            selected === status ? 'bg-selected text-text' : 'text-muted hover:bg-surface-hover'
          }`}
        >
          <span>{STATUS_LABELS[status]}</span>
          <span className="text-faint">{counts[status] ?? 0}</span>
        </button>
      ))}
    </div>
  );
}

export function Board({
  projectId,
  sprintId,
  board,
  members,
  labelFilter = 'all',
  onOpenTask,
  canEditTask,
  canCreate = false,
}: {
  projectId: string;
  sprintId: string | undefined;
  board: BoardData;
  members: ProjectMember[];
  /** Label switcher selection; applied BEFORE column grouping so counts match. */
  labelFilter?: LabelFilter;
  onOpenTask: (id: string) => void;
  canEditTask: (t: ProjectTask) => boolean;
  /** Member/admin may add tasks straight into a column (created in the board's sprint). */
  canCreate?: boolean;
}) {
  const move = useMoveBoardTask(projectId, sprintId);
  const create = useCreateProjectTask(projectId);
  const update = useUpdateProjectTask(projectId);
  const { data: labelData } = useProjectLabels(projectId);
  const labels = labelData ?? [];
  const [activeId, setActiveId] = useState<string | null>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }));
  // Phone shows one column at a time via the segmented switcher (Task 4.1);
  // tablet/desktop keep the side-by-side, horizontally scrolling columns.
  const { isPhone } = useBreakpoint();
  const [phoneStatus, setPhoneStatus] = useState<ProjectTask['status']>('open');

  // Create in the RESOLVED sprint (board.sprint covers the "active sprint" default),
  // then move non-"open" columns via a status PATCH (create has no status input).
  const createInColumn = (rawTitle: string, status: ProjectTask['status']) => {
    // Reuse the quick-add parser for dates (chrono) + !priority only. #tag and
    // ~list stay literal in project context (tags/lists are personal-scoped).
    const { title, dueAt, priority } = parseProjectTaskInput(rawTitle);
    create.mutate(
      {
        title: title || rawTitle,
        dueAt: dueAt ?? undefined,
        priority,
        sprintId: board.sprint?.id ?? sprintId ?? null,
        // Filtered to one label? Create into it, so the new card doesn't
        // vanish from the view it was added in.
        ...(labelFilter !== 'all' && labelFilter !== 'unlabeled'
          ? { projectLabelId: labelFilter }
          : {}),
      },
      {
        onSuccess: (task) => {
          if (status !== 'open') update.mutate({ taskId: task.id, patch: { status } });
        },
      },
    );
  };

  // Label filter is applied BEFORE the status grouping, so the per-column
  // counts always describe what the column actually shows.
  const columns = useMemo(() => {
    const cols: Record<string, ProjectTask[]> = {};
    for (const status of BOARD_COLUMNS) {
      cols[status] = [...filterTasksByLabel(board.columns[status] ?? [], labelFilter)].sort(
        (a, b) => a.sortOrder - b.sortOrder,
      );
    }
    return cols;
  }, [board, labelFilter]);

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
      {isPhone ? (
        <div className="flex h-full min-h-0 w-full min-w-0 flex-col px-1 pb-2">
          <StatusSwitcher
            selected={phoneStatus}
            counts={Object.fromEntries(
              BOARD_COLUMNS.map((s) => [s, (columns[s] ?? []).length] as const),
            )}
            onSelect={setPhoneStatus}
          />
          <div className="flex min-h-0 flex-1 flex-col">
            <Column
              key={phoneStatus}
              status={phoneStatus}
              tasks={columns[phoneStatus] ?? []}
              members={members}
              labels={labels}
              onOpen={onOpenTask}
              canEdit={canEditTask}
              onCreate={canCreate ? createInColumn : null}
              createPending={create.isPending}
            />
          </div>
        </div>
      ) : (
        <div className="flex h-full min-h-0 gap-3 overflow-x-auto px-1 pb-2">
          {BOARD_COLUMNS.map((status) => (
            <Column
              key={status}
              status={status}
              tasks={columns[status] ?? []}
              members={members}
              labels={labels}
              onOpen={onOpenTask}
              canEdit={canEditTask}
              onCreate={canCreate ? createInColumn : null}
              createPending={create.isPending}
            />
          ))}
        </div>
      )}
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
              <div className="ml-auto flex items-center">
                <Avatar
                  user={
                    members.find((m) => m.userId === activeTask.assigneeId) ??
                    (activeTask.assigneeId
                      ? { userId: activeTask.assigneeId, displayName: null, email: '?' }
                      : null)
                  }
                  size={20}
                />
                {activeTask.assigneeIds.length > (activeTask.assigneeId ? 1 : 0) && (
                  <span className="-ml-1.5 flex h-3.5 w-3.5 items-center justify-center rounded-full border border-border bg-surface text-[9px] font-medium text-muted">
                    +{activeTask.assigneeIds.length - (activeTask.assigneeId ? 1 : 0)}
                  </span>
                )}
              </div>
            </div>
          </div>
        ) : null}
      </DragOverlay>
    </DndContext>
  );
}
