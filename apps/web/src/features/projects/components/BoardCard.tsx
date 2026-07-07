/**
 * A single sprint-board card (plan.md §7.4): title, priority ring, assignee
 * avatar chip, estimate points. Draggable via @dnd-kit useSortable.
 */
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';

import type { ProjectMember, ProjectTask } from '../types';
import { Avatar, PointsBadge, PriorityRing } from './ui';

export function BoardCard({
  task,
  members,
  onOpen,
  draggable,
}: {
  task: ProjectTask;
  members: ProjectMember[];
  onOpen: (taskId: string) => void;
  draggable: boolean;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: task.id,
    data: { status: task.status },
    disabled: !draggable,
  });

  const assignee = members.find((m) => m.userId === task.assigneeId) ?? null;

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
      <div className="mt-2 flex items-center gap-2">
        <PointsBadge points={task.estimatePoints} />
        <div className="ml-auto">
          {task.assigneeId ? (
            <Avatar
              user={assignee ?? { userId: task.assigneeId, displayName: null, email: '?' }}
              size={20}
            />
          ) : (
            <Avatar user={null} size={20} />
          )}
        </div>
      </div>
    </div>
  );
}
