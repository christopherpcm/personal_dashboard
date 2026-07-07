/**
 * Task Timeline tab (plan.md §7.4): Gantt-lite bars across the sprint range
 * consuming GET /v1/projects/:id/timeline?sprint=, with `task_dependencies`
 * connectors rendered as informational lines. Drag a bar to move dates, drag
 * an edge to resize, today-line included. Members can add/remove dependencies
 * via the picker row (existing dependency endpoints).
 */
import { Link2, Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { addDays, startOfDay } from 'date-fns';

import { ApiError } from '../../../lib/api/client';
import type { ApiSprint, ProjectTask } from '../../projects/types';
import { GanttChart, type GanttCommit, type GanttItem } from '../gantt/GanttChart';
import { outsideSprintWindow } from './SprintCalendarTab';
import {
  useAddDependency,
  useProjectTimeline,
  useRemoveDependency,
  useUpdateProjectTaskDates,
} from './useProjectTimeline';

/** ISO on `day` keeping the local time-of-day of `sourceIso` (else `fallbackHour`). */
function isoOnDay(day: Date, sourceIso: string | null, fallbackHour: number): string {
  const src = sourceIso ? new Date(sourceIso) : null;
  const d = new Date(day);
  d.setHours(src ? src.getHours() : fallbackHour, src ? src.getMinutes() : 0, 0, 0);
  return d.toISOString();
}

const selectClass =
  'h-7 max-w-44 rounded border border-border bg-canvas px-1.5 text-xs text-text focus:border-accent focus:outline-none';

function DependencyEditor({
  projectId,
  tasks,
}: {
  projectId: string;
  tasks: ProjectTask[];
}) {
  const addDep = useAddDependency(projectId);
  const [predecessor, setPredecessor] = useState('');
  const [successor, setSuccessor] = useState('');
  const [error, setError] = useState<string | null>(null);

  const submit = () => {
    if (!predecessor || !successor || predecessor === successor) return;
    setError(null);
    addDep.mutate(
      { predecessorTaskId: predecessor, successorTaskId: successor },
      {
        onSuccess: () => {
          setPredecessor('');
          setSuccessor('');
        },
        onError: (err) =>
          setError(err instanceof ApiError ? err.message : 'Could not add dependency'),
      },
    );
  };

  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
      <Link2 size={13} />
      <select
        value={predecessor}
        onChange={(e) => setPredecessor(e.target.value)}
        aria-label="Predecessor task"
        className={selectClass}
      >
        <option value="">Predecessor…</option>
        {tasks.map((t) => (
          <option key={t.id} value={t.id} disabled={t.id === successor}>
            {t.title}
          </option>
        ))}
      </select>
      <span className="text-faint">blocks</span>
      <select
        value={successor}
        onChange={(e) => setSuccessor(e.target.value)}
        aria-label="Successor task"
        className={selectClass}
      >
        <option value="">Successor…</option>
        {tasks.map((t) => (
          <option key={t.id} value={t.id} disabled={t.id === predecessor}>
            {t.title}
          </option>
        ))}
      </select>
      <button
        onClick={submit}
        disabled={!predecessor || !successor || predecessor === successor || addDep.isPending}
        className="flex items-center gap-1 rounded border border-border px-2 py-1 text-xs text-text hover:bg-surface-hover disabled:opacity-50"
      >
        <Plus size={12} /> Link
      </button>
      {error && <span className="text-danger">{error}</span>}
    </div>
  );
}

export function ProjectTimelineTab({
  projectId,
  sprint,
  canManageDependencies,
  onOpenTask,
}: {
  projectId: string;
  sprint: ApiSprint | null;
  canManageDependencies: boolean;
  onOpenTask: (id: string) => void;
}) {
  const { data } = useProjectTimeline(projectId, sprint?.id);
  const updateDates = useUpdateProjectTaskDates(projectId);
  const removeDep = useRemoveDependency(projectId);

  const tasks = useMemo(() => data?.tasks ?? [], [data]);
  const dependencies = useMemo(() => data?.dependencies ?? [], [data]);

  // Grid range: the sprint window when set, else the tasks' extent — padded.
  const { from, to } = useMemo(() => {
    if (sprint?.startDate && sprint.endDate) {
      return {
        from: addDays(startOfDay(new Date(sprint.startDate)), -2),
        to: addDays(startOfDay(new Date(sprint.endDate)), 4),
      };
    }
    const dates = tasks
      .flatMap((t) => [t.startAt, t.dueAt])
      .filter((d): d is string => d !== null)
      .map((d) => startOfDay(new Date(d)).getTime());
    if (dates.length === 0) {
      const today = startOfDay(new Date());
      return { from: addDays(today, -7), to: addDays(today, 14) };
    }
    return {
      from: addDays(new Date(Math.min(...dates)), -2),
      to: addDays(new Date(Math.max(...dates)), 4),
    };
  }, [sprint, tasks]);

  const items: GanttItem[] = useMemo(
    () =>
      tasks
        .filter((t) => t.dueAt || t.startAt)
        .map((t) => {
          const flagged = sprint ? outsideSprintWindow(t, sprint) : false;
          return {
            id: t.id,
            title: t.title,
            start: t.startAt ? new Date(t.startAt) : null,
            end: new Date((t.dueAt ?? t.startAt) as string),
            color: flagged ? 'var(--warning)' : 'var(--accent)',
            done: t.status === 'done' || t.status === 'wontdo',
            flagged,
            flagTitle: 'Outside the sprint window',
          };
        }),
    [tasks, sprint],
  );

  function commit(id: string, c: GanttCommit) {
    const task = tasks.find((t) => t.id === id);
    if (!task) return;
    if (c.kind === 'move') {
      updateDates.mutate({
        taskId: id,
        patch: {
          dueAt: isoOnDay(c.endDay, task.dueAt, 17),
          ...(c.startDay ? { startAt: isoOnDay(c.startDay, task.startAt, 9) } : {}),
        },
      });
    } else if (c.kind === 'resize-start') {
      updateDates.mutate({
        taskId: id,
        patch: { startAt: isoOnDay(c.startDay, task.startAt, 9) },
      });
    } else {
      updateDates.mutate({ taskId: id, patch: { dueAt: isoOnDay(c.endDay, task.dueAt, 17) } });
    }
  }

  const unscheduled = tasks.filter((t) => !t.dueAt && !t.startAt).length;

  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      {canManageDependencies && <DependencyEditor projectId={projectId} tasks={tasks} />}
      <GanttChart
        items={items}
        from={from}
        to={to}
        dependencies={dependencies.map((d) => ({
          fromId: d.predecessorTaskId,
          toId: d.successorTaskId,
        }))}
        onCommit={commit}
        onOpen={onOpenTask}
        onRemoveDependency={
          canManageDependencies
            ? (dep) =>
                removeDep.mutate({ predecessorTaskId: dep.fromId, successorTaskId: dep.toId })
            : undefined
        }
      />
      <p className="shrink-0 text-[11px] text-faint">
        Drag bars to move dates, edges to resize. Dashed lines are informational dependency
        connectors{canManageDependencies ? ' — click the × on a line to remove it' : ''}.
        {unscheduled > 0 && ` ${unscheduled} task(s) have no dates and are hidden here.`}
      </p>
    </div>
  );
}
