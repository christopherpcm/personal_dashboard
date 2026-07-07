/**
 * Per-task status timelines reconstructed from activity_log (plan.md §9:
 * burndown, CFD, and cycle time all read status transitions from activity).
 *
 * Wave 1 writes these transition-bearing rows for PROJECT tasks:
 *   - action 'task.moved'  with meta { from: {status,...}, to: {status,...} }
 *     (the board drag path — the main way project task status changes)
 * Personal tasks write 'completed' | 'wontdo' | 'restarted' | 'status_changed'
 * with meta {from, to}, but those never carry a projectId, so project KPIs
 * only consume 'task.moved'.
 *
 * Known approximation (documented): a status change made via the PATCH route
 * writes 'task.updated' WITHOUT from/to statuses. The builder reconciles by
 * appending a synthetic transition to the task's CURRENT status at
 * `completed_at` (terminal statuses — accurate, because the same write sets
 * completed_at) or at the last observed activity time otherwise.
 */
import type { TaskStatus } from '@flowtick/shared';

export interface StatusTransition {
  at: Date;
  from: TaskStatus;
  to: TaskStatus;
}

export interface TimelineTask {
  id: string;
  createdAt: Date;
  completedAt: Date | null;
  /** current status from the tasks table (the reconciliation anchor). */
  status: TaskStatus;
}

export interface TaskTimeline {
  taskId: string;
  createdAt: Date;
  /** status at creation (earliest known `from`, else current status). */
  initialStatus: TaskStatus;
  /** ordered transitions, reconciled so the last `to` == current status. */
  transitions: StatusTransition[];
}

const TERMINAL: ReadonlySet<TaskStatus> = new Set(['done', 'wontdo']);

export function buildTimelines(
  tasks: TimelineTask[],
  transitionsByTask: Map<string, StatusTransition[]>,
): Map<string, TaskTimeline> {
  const out = new Map<string, TaskTimeline>();
  for (const task of tasks) {
    const raw = (transitionsByTask.get(task.id) ?? [])
      .slice()
      .sort((a, b) => a.at.getTime() - b.at.getTime());

    const initialStatus: TaskStatus = raw.length > 0 ? raw[0]!.from : task.status;
    const transitions = [...raw];
    const last = transitions.length > 0 ? transitions[transitions.length - 1]!.to : initialStatus;

    if (last !== task.status) {
      // Unrecorded change (PATCH path). Anchor terminal statuses to
      // completed_at — exact — and anything else to the last known instant.
      const lastSeen =
        transitions.length > 0 ? transitions[transitions.length - 1]!.at : task.createdAt;
      const at =
        TERMINAL.has(task.status) && task.completedAt !== null ? task.completedAt : lastSeen;
      transitions.push({ at, from: last, to: task.status });
    }
    out.set(task.id, { taskId: task.id, createdAt: task.createdAt, initialStatus, transitions });
  }
  return out;
}

/**
 * Status of the task as of `instant` (exclusive of later transitions).
 * Returns null when the task did not exist yet.
 */
export function statusAt(timeline: TaskTimeline, instant: Date): TaskStatus | null {
  if (timeline.createdAt > instant) return null;
  let status = timeline.initialStatus;
  for (const t of timeline.transitions) {
    if (t.at > instant) break;
    status = t.to;
  }
  return status;
}

/** First instant the task entered `target` status, or null if it never did. */
export function firstEntered(timeline: TaskTimeline, target: TaskStatus): Date | null {
  if (timeline.initialStatus === target) return timeline.createdAt;
  for (const t of timeline.transitions) {
    if (t.to === target) return t.at;
  }
  return null;
}
