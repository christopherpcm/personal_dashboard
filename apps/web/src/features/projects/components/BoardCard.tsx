/**
 * A single sprint-board card (plan.md §7.4): title, priority ring, assignee
 * avatar chip, estimate points. Draggable via @dnd-kit useSortable.
 */
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { ListChecks } from 'lucide-react';

import type { ProjectLabel, ProjectMember, ProjectTask } from '../types';
import { Avatar, LabelChip, PointsBadge, PriorityRing } from './ui';

export function BoardCard({
  task,
  members,
  labels = [],
  onOpen,
  draggable,
}: {
  task: ProjectTask;
  members: ProjectMember[];
  /** Project labels, used to resolve the task's label chip. */
  labels?: ProjectLabel[];
  onOpen: (taskId: string) => void;
  draggable: boolean;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: task.id,
    data: { status: task.status },
    disabled: !draggable,
  });

  const assignee = members.find((m) => m.userId === task.assigneeId) ?? null;
  const label = task.projectLabelId
    ? (labels.find((l) => l.id === task.projectLabelId) ?? null)
    : null;

  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      {...attributes}
      {...(draggable ? listeners : {})}
      onClick={() => onOpen(task.id)}
      className={`group cursor-pointer rounded-md border border-border bg-surface p-2.5 text-sm hover:border-[#3d3d3d] ${
        isDragging ? 'opacity-40' : ''
      } ${draggable ? '' : 'cursor-default'}`}
    >
      <div className="flex items-start gap-2">
        <PriorityRing priority={task.priority} />
        <span className="min-w-0 flex-1 text-[13px] leading-snug text-text">{task.title}</span>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {label && <LabelChip label={label} />}
        <PointsBadge points={task.estimatePoints} />
        {task.subtaskCount != null && task.subtaskCount > 0 && (
          <span
            title={`${task.subtaskDoneCount ?? 0}/${task.subtaskCount} subtasks done`}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-muted"
          >
            <ListChecks size={12} className="shrink-0" />
            {task.subtaskDoneCount ?? 0}/{task.subtaskCount}
          </span>
        )}
        <div className="ml-auto flex items-center">
          {task.assigneeId ? (
            <Avatar
              user={assignee ?? { userId: task.assigneeId, displayName: null, email: '?' }}
              size={20}
            />
          ) : (
            <Avatar user={null} size={20} />
          )}
          {task.assigneeIds.length > (task.assigneeId ? 1 : 0) && (
            <span
              title={`${task.assigneeIds.length} assignees`}
              className="-ml-1.5 flex h-3.5 w-3.5 items-center justify-center rounded-full border border-border bg-surface text-[9px] font-medium text-muted"
            >
              +{task.assigneeIds.length - (task.assigneeId ? 1 : 0)}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
