/**
 * Eisenhower Matrix view (plan.md §6.3): 2×2 urgent×important quadrants.
 * Rules: urgent = overdue or due within 24h; important = priority high|med.
 * Dragging a task between quadrants updates priority and/or due date so the
 * task actually lands in the target quadrant:
 *  - to important     → priority 'high' (already med/high stays as-is)
 *  - to not-important → priority 'low'
 *  - to urgent        → due = now + 4h (only when not already urgent)
 *  - to not-urgent    → due shifted +2 days past the 24h horizon (keeps time),
 *                       or cleared when the task never had a due date
 */
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import { Check } from 'lucide-react';
import { useMemo, useState } from 'react';

import { useToggleComplete, useUpdateTask } from '../../data/hooks';
import type { Priority, Task } from '../../data/types';
import type { UpdateTaskPatch } from '../../data/TaskDataSource';
import { formatDue } from '../../lib/dates';
import { isDone, shiftIsoByDays } from './taskViewHelpers';

type QuadrantId = 'q1' | 'q2' | 'q3' | 'q4';

interface Quadrant {
  id: QuadrantId;
  title: string;
  hint: string;
  urgent: boolean;
  important: boolean;
  accent: string;
}

const QUADRANTS: Quadrant[] = [
  {
    id: 'q1',
    title: 'Urgent & Important',
    hint: 'Do first',
    urgent: true,
    important: true,
    accent: 'var(--p-high)',
  },
  {
    id: 'q2',
    title: 'Not Urgent & Important',
    hint: 'Schedule',
    urgent: false,
    important: true,
    accent: 'var(--p-med)',
  },
  {
    id: 'q3',
    title: 'Urgent & Not Important',
    hint: 'Delegate',
    urgent: true,
    important: false,
    accent: 'var(--p-low)',
  },
  {
    id: 'q4',
    title: 'Not Urgent & Not Important',
    hint: 'Eliminate',
    urgent: false,
    important: false,
    accent: 'var(--text-muted)',
  },
];

const URGENT_HORIZON_MS = 24 * 3600 * 1000;

function isUrgent(t: Task, now: Date): boolean {
  if (!t.dueAt) return false;
  return new Date(t.dueAt).getTime() <= now.getTime() + URGENT_HORIZON_MS;
}

function isImportant(t: Task): boolean {
  return t.priority === 'high' || t.priority === 'med';
}

function quadrantOf(t: Task, now: Date): QuadrantId {
  const u = isUrgent(t, now);
  const i = isImportant(t);
  if (u && i) return 'q1';
  if (!u && i) return 'q2';
  if (u && !i) return 'q3';
  return 'q4';
}

/** Patch that moves `task` into quadrant `q` (only fields that must change). */
export function patchForQuadrant(task: Task, q: Quadrant, now: Date): UpdateTaskPatch {
  const patch: UpdateTaskPatch = {};
  // Importance axis → priority.
  if (q.important && !isImportant(task)) patch.priority = 'high' as Priority;
  if (!q.important && isImportant(task)) patch.priority = 'low' as Priority;
  // Urgency axis → due date.
  const urgentNow = isUrgent(task, now);
  if (q.urgent && !urgentNow) {
    // Land inside the 24h horizon: +4 hours from now.
    patch.dueAt = new Date(now.getTime() + 4 * 3600 * 1000).toISOString();
  }
  if (!q.urgent && urgentNow) {
    // Push past the horizon: +2 days keeps the time-of-day when it had one.
    patch.dueAt = task.dueAt
      ? shiftIsoByDays(task.dueAt, 2)
      : null;
  }
  return patch;
}

function MatrixCard({ task, onOpen }: { task: Task; onOpen: (id: string) => void }) {
  const toggle = useToggleComplete();
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: task.id,
  });
  return (
    <div
      ref={setNodeRef}
      style={{
        transform: transform ? `translate3d(${transform.x}px, ${transform.y}px, 0)` : undefined,
      }}
      {...attributes}
      {...listeners}
      onClick={() => onOpen(task.id)}
      className={`flex cursor-pointer items-center gap-2 rounded border border-transparent px-2 py-1.5 hover:bg-surface-hover ${
        isDragging ? 'z-10 border-accent bg-surface opacity-80' : ''
      }`}
    >
      <button
        aria-label="Complete task"
        onClick={(e) => {
          e.stopPropagation();
          toggle.mutate({ id: task.id, done: true });
        }}
        className="flex h-[15px] w-[15px] shrink-0 items-center justify-center rounded-full border-[1.5px] border-[#4A4A4A] hover:border-accent"
      >
        <Check size={9} strokeWidth={3} className="text-transparent" />
      </button>
      <span className="min-w-0 flex-1 truncate text-[13px] text-text">{task.title}</span>
      {task.dueAt && <span className="shrink-0 text-[11px] text-muted">{formatDue(task.dueAt, undefined, task.isAllDay)}</span>}
    </div>
  );
}

function QuadrantCell({
  quadrant,
  tasks,
  onOpen,
}: {
  quadrant: Quadrant;
  tasks: Task[];
  onOpen: (id: string) => void;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: quadrant.id });
  return (
    <div
      ref={setNodeRef}
      className={`flex min-h-0 flex-col overflow-hidden rounded-md border bg-surface/40 transition-colors ${
        isOver ? 'border-accent bg-accent-soft/40' : 'border-border'
      }`}
    >
      <div className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-2">
        <span className="h-2 w-2 rounded-full" style={{ background: quadrant.accent }} />
        <span className="text-xs font-semibold text-text">{quadrant.title}</span>
        <span className="text-[11px] text-faint">{quadrant.hint}</span>
        <span className="ml-auto text-[11px] text-faint">{tasks.length}</span>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
        {tasks.map((t) => (
          <MatrixCard key={t.id} task={t} onOpen={onOpen} />
        ))}
        {tasks.length === 0 && (
          <div className="flex h-16 items-center justify-center text-xs text-faint">
            Drop tasks here
          </div>
        )}
      </div>
    </div>
  );
}

export function MatrixView({
  tasks,
  onOpenTask,
}: {
  tasks: Task[];
  onOpenTask: (id: string) => void;
}) {
  const update = useUpdateTask();
  const [activeId, setActiveId] = useState<string | null>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));
  const now = useMemo(() => new Date(), []);

  const open = useMemo(() => tasks.filter((t) => !isDone(t)), [tasks]);
  const byQuadrant = useMemo(() => {
    const map: Record<QuadrantId, Task[]> = { q1: [], q2: [], q3: [], q4: [] };
    for (const t of open) map[quadrantOf(t, now)].push(t);
    for (const key of Object.keys(map) as QuadrantId[]) {
      map[key].sort((a, b) => (a.dueAt ?? '9999').localeCompare(b.dueAt ?? '9999'));
    }
    return map;
  }, [open, now]);

  const activeTask = activeId ? open.find((t) => t.id === activeId) : undefined;

  function handleDragEnd(e: DragEndEvent) {
    setActiveId(null);
    const { active, over } = e;
    if (!over) return;
    const task = open.find((t) => t.id === String(active.id));
    const quadrant = QUADRANTS.find((q) => q.id === String(over.id));
    if (!task || !quadrant) return;
    if (quadrantOf(task, now) === quadrant.id) return;
    const patch = patchForQuadrant(task, quadrant, new Date());
    if (Object.keys(patch).length > 0) update.mutate({ id: task.id, patch });
  }

  return (
    <DndContext
      sensors={sensors}
      onDragStart={(e: DragStartEvent) => setActiveId(String(e.active.id))}
      onDragEnd={handleDragEnd}
    >
      <div className="grid min-h-0 flex-1 grid-cols-2 grid-rows-2 gap-3 pb-2">
        {QUADRANTS.map((q) => (
          <QuadrantCell key={q.id} quadrant={q} tasks={byQuadrant[q.id]} onOpen={onOpenTask} />
        ))}
      </div>
      <DragOverlay>
        {activeTask ? (
          <div className="w-56 rounded border border-accent bg-surface px-2 py-1.5 text-[13px] text-text shadow-popover">
            {activeTask.title}
          </div>
        ) : null}
      </DragOverlay>
    </DndContext>
  );
}
