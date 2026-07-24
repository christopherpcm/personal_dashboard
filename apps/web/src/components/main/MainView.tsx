import { Lightbulb, PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { isSameDay, isTomorrow, startOfDay } from 'date-fns';
import { useMemo } from 'react';

import { useFilters, useLists, useProjects, useTags, useTasks } from '../../data/hooks';
import type { Filter, List, Tag, Task, TaskView } from '../../data/types';
import { CalendarView } from '../../features/views/CalendarView';
import { KanbanView } from '../../features/views/KanbanView';
import { MatrixView } from '../../features/views/MatrixView';
import { TimelineView } from '../../features/views/TimelineView';
import { SortControl, ViewMenu } from '../../features/views/ViewControls';
import {
  sortTasks,
  supportsViewModes,
  viewIdOf,
} from '../../features/views/taskViewHelpers';
import { BatchBar } from '../../features/listux/BatchBar';
import { KeyboardTriage } from '../../features/listux/KeyboardTriage';
import { ListUxProvider } from '../../features/listux/ListUxContext';
import { useUiStore } from '../../store/uiStore';
import { QuickAdd } from './QuickAdd';
import { TaskGroup } from './TaskGroup';
import type { TaskGroupModel } from './TaskGroup';
import { Watermark } from './Watermark';

function isDone(t: Task) {
  return t.status === 'done' || t.status === 'wontdo';
}

/** Views where the backend expands recurring occurrences (duplicate task ids). */
function hasOccurrenceExpansion(view: TaskView): boolean {
  return view.kind === 'today' || view.kind === 'next7';
}

function groupTasks(tasks: Task[], view: TaskView): TaskGroupModel[] {
  if (view.kind === 'trash') {
    return [
      {
        id: 'trash',
        label: 'Trash',
        dimmed: true,
        trashMode: true,
        tasks: [...tasks].sort((a, b) => (b.deletedAt ?? '').localeCompare(a.deletedAt ?? '')),
      },
    ];
  }
  if (view.kind === 'completed') {
    return [
      {
        id: 'completed',
        label: 'Completed',
        dimmed: true,
        tasks: tasks
          .filter(isDone)
          .sort((a, b) => (b.completedAt ?? '').localeCompare(a.completedAt ?? '')),
      },
    ];
  }

  const now = new Date();
  // Keep the server's sort_order within buckets so drag-to-reorder sticks.
  const open = tasks.filter((t) => !isDone(t));
  const done = tasks
    .filter(isDone)
    .sort((a, b) => (b.completedAt ?? '').localeCompare(a.completedAt ?? ''));

  const overdue = open.filter((t) => t.dueAt && new Date(t.dueAt) < startOfDay(now));
  const today = open.filter((t) => t.dueAt && isSameDay(new Date(t.dueAt), now));
  const tomorrow = open.filter((t) => t.dueAt && isTomorrow(new Date(t.dueAt)));
  const later = open.filter(
    (t) =>
      t.dueAt &&
      new Date(t.dueAt) > startOfDay(now) &&
      !isSameDay(new Date(t.dueAt), now) &&
      !isTomorrow(new Date(t.dueAt)),
  );
  const noDate = open.filter((t) => !t.dueAt);

  // Reorder is meaningful where entries are unique tasks in manual order.
  const sortable = !hasOccurrenceExpansion(view);

  const groups: TaskGroupModel[] = [
    { id: 'overdue', label: 'Overdue', tasks: overdue, postponable: true },
    { id: 'today', label: 'Today', tasks: today, sortable },
  ];
  if (view.kind !== 'today') {
    groups.push(
      { id: 'tomorrow', label: 'Tomorrow', tasks: tomorrow, sortable },
      {
        id: 'later',
        label: view.kind === 'next7' ? 'Next 7 Days' : 'Upcoming',
        tasks: later,
        sortable,
      },
    );
  }
  if (
    view.kind === 'inbox' ||
    view.kind === 'list' ||
    view.kind === 'project' ||
    view.kind === 'tag' ||
    view.kind === 'filter'
  ) {
    groups.push(
      { id: 'nodate', label: 'No Date', tasks: noDate, sortable },
      { id: 'completed', label: 'Completed', tasks: done, dimmed: true },
    );
  }
  return groups;
}

function viewTitle(
  view: TaskView,
  lists: List[],
  tags: Tag[],
  filters: Filter[],
  projectName?: string,
): string {
  switch (view.kind) {
    case 'today':
      return 'Today';
    case 'next7':
      return 'Next 7 Days';
    case 'inbox':
      return 'Inbox';
    case 'all':
      return 'All Tasks';
    case 'list':
      return lists.find((l) => l.id === view.listId)?.name ?? 'List';
    case 'project':
      return projectName ?? 'Project';
    case 'tag':
      return `#${tags.find((t) => t.id === view.tagId)?.name ?? 'Tag'}`;
    case 'filter':
      return filters.find((f) => f.id === view.filterId)?.name ?? 'Filter';
    case 'completed':
      return 'Completed';
    case 'trash':
      return 'Trash';
  }
}

/** One entry per task id (recurring views duplicate ids per occurrence). */
function uniqueTasks(tasks: Task[]): Task[] {
  const seen = new Set<string>();
  return tasks.filter((t) => {
    if (seen.has(t.id)) return false;
    seen.add(t.id);
    return true;
  });
}

/** Zone 3 — main content: header, quick-add, and the active view mode. */
export function MainView({ view }: { view: TaskView }) {
  const { data: tasks, isLoading } = useTasks(view);
  const { data: lists } = useLists();
  const { data: tags } = useTags();
  const { data: filters } = useFilters();
  const { data: projects } = useProjects();
  const selectTask = useUiStore((s) => s.selectTask);
  const sidebarCollapsed = useUiStore((s) => s.sidebarCollapsed);
  const toggleSidebar = useUiStore((s) => s.toggleSidebar);
  const collapsedGroups = useUiStore((s) => s.collapsedGroups);

  const viewId = viewIdOf(view);
  const switchable = supportsViewModes(view);
  const mode = useUiStore((s) => (switchable ? (s.viewModes[viewId] ?? 'list') : 'list'));
  const sortMode = useUiStore((s) => s.sortModes[viewId] ?? 'default');
  const hideCompleted = useUiStore((s) => !!s.hideCompleted[viewId]);

  const allLists = lists ?? [];
  const projectName =
    view.kind === 'project' ? projects?.find((p) => p.id === view.projectId)?.name : undefined;
  const title = viewTitle(view, allLists, tags ?? [], filters ?? [], projectName);

  const visibleTasks = useMemo(() => {
    let list = tasks ?? [];
    if (hideCompleted && view.kind !== 'completed' && view.kind !== 'trash') {
      list = list.filter((t) => !isDone(t));
    }
    return list;
  }, [tasks, hideCompleted, view.kind]);

  const groups = useMemo(() => {
    const raw = groupTasks(visibleTasks, view);
    if (sortMode === 'default') return raw;
    // Explicit sort replaces manual order → drag-to-reorder is off.
    return raw.map((g) => ({ ...g, sortable: false, tasks: sortTasks(g.tasks, sortMode) }));
  }, [visibleTasks, view, sortMode]);

  const isEmpty = !isLoading && groups.every((g) => g.tasks.length === 0);

  // Keyboard triage + multi-select run on standard task lists, not trash/completed.
  const listuxActive = view.kind !== 'trash' && view.kind !== 'completed';
  // Flat visible order across groups (collapsed groups excluded, ids deduped) —
  // drives j/k navigation and shift-click range selection.
  const orderedTasks = useMemo(() => {
    const seen = new Set<string>();
    const out: Task[] = [];
    for (const g of groups) {
      if (collapsedGroups[`${viewId}:${g.id}`]) continue;
      for (const t of g.tasks) {
        if (seen.has(t.id)) continue;
        seen.add(t.id);
        out.push(t);
      }
    }
    return out;
  }, [groups, collapsedGroups, viewId]);

  // Quick-add targets the current list, otherwise Inbox (matches TickTick).
  const targetList =
    view.kind === 'list'
      ? (allLists.find((l) => l.id === view.listId) ?? null)
      : (allLists.find((l) => l.isInbox) ?? null);
  const showQuickAdd = view.kind !== 'completed' && view.kind !== 'trash' && mode === 'list';
  // Adding from a tag view pre-applies that tag (TickTick behavior).
  const defaultTagIds = view.kind === 'tag' ? [view.tagId] : [];

  const boardTasks = useMemo(() => uniqueTasks(visibleTasks), [visibleTasks]);

  return (
    <main className="relative flex h-full min-w-0 flex-1 flex-col bg-canvas">
      {/* header row */}
      <header className="flex h-14 shrink-0 items-center gap-3 px-5">
        <button
          onClick={toggleSidebar}
          // Sidebar collapse only exists on the desktop tier; phone/tablet use the
          // NavDrawer, where this toggle would be a no-op that still mutates the
          // persisted desktop preference.
          className="hidden text-muted hover:text-text lg:block"
          aria-label={sidebarCollapsed ? 'Show sidebar' : 'Collapse sidebar'}
          title={sidebarCollapsed ? 'Show sidebar' : 'Collapse sidebar'}
        >
          {sidebarCollapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}
        </button>
        <h1 className="text-lg font-semibold text-text">{title}</h1>
        <div className="ml-auto flex items-center gap-4 text-muted">
          <button className="hover:text-text" aria-label="Suggested tasks">
            <Lightbulb size={17} />
          </button>
          {switchable && <SortControl viewId={viewId} />}
          {switchable && <ViewMenu viewId={viewId} />}
        </div>
      </header>

      {mode === 'list' ? (
        <ListUxProvider viewId={viewId} active={listuxActive} tasks={orderedTasks}>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-6">
            {showQuickAdd && targetList && (
              <QuickAdd
                targetListId={targetList.id}
                targetListName={targetList.name}
                defaultTagIds={defaultTagIds}
                defaultDueToday={view.kind === 'today' || view.kind === 'next7'}
              />
            )}

            {groups.map((g) => (
              <TaskGroup
                key={g.id}
                group={g}
                viewId={viewId}
                lists={allLists}
                projects={projects ?? []}
              />
            ))}

            {isEmpty && (
              <div className="flex h-64 flex-col items-center justify-center gap-3">
                <Watermark />
                <p className="text-sm text-faint">
                  {view.kind === 'trash' ? 'Trash is empty' : 'No tasks here yet'}
                </p>
              </div>
            )}
          </div>
          <KeyboardTriage />
          <BatchBar />
        </ListUxProvider>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col px-5 pb-4">
          {mode === 'kanban' && (
            <KanbanView tasks={boardTasks} lists={allLists} onOpenTask={selectTask} />
          )}
          {mode === 'calendar' && <CalendarView lists={allLists} onOpenTask={selectTask} />}
          {mode === 'timeline' && <TimelineView lists={allLists} onOpenTask={selectTask} />}
          {mode === 'matrix' && <MatrixView tasks={boardTasks} onOpenTask={selectTask} />}
        </div>
      )}
    </main>
  );
}
