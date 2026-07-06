import { ChevronDown, ChevronRight } from 'lucide-react';

import { usePostponeTasks } from '../../data/hooks';
import type { List, Task } from '../../data/types';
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
}

export function TaskGroup({
  group,
  viewId,
  lists,
}: {
  group: TaskGroupModel;
  viewId: string;
  lists: List[];
}) {
  const key = `${viewId}:${group.id}`;
  const collapsed = useUiStore((s) => !!s.collapsedGroups[key]);
  const toggleGroup = useUiStore((s) => s.toggleGroup);
  const postpone = usePostponeTasks();

  if (group.tasks.length === 0) return null;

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
                toDateIso: new Date().toISOString(),
              })
            }
            className="ml-auto text-[13px] text-accent hover:text-accent-hover"
          >
            Postpone
          </button>
        )}
      </div>

      {!collapsed && (
        <div>
          {group.tasks.map((t, i) => (
            <div key={t.id}>
              <TaskRow task={t} lists={lists} />
              {i < group.tasks.length - 1 && <div className="ml-10 border-t border-border/60" />}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
