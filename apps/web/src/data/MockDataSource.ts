import { addDays, endOfDay, isBefore, isSameDay, startOfDay, subDays } from 'date-fns';

import type {
  ChecklistPatch,
  CreateTaskInput,
  ListPatch,
  SubtaskPatch,
  TagPatch,
  TaskDataSource,
  UpdateTaskPatch,
} from './TaskDataSource';
import type {
  ChecklistItem,
  Filter,
  FilterRules,
  Folder,
  List,
  Project,
  SidebarCounts,
  Subtask,
  Tag,
  Task,
  TaskView,
} from './types';

/**
 * The ONLY module that knows about seed data. Everything is kept in memory and
 * mutated in place so the shell stays usable when the backend is unreachable.
 */

const now = new Date();
const iso = (d: Date) => d.toISOString();
const daysAgo = (n: number, h = 9) => iso(new Date(subDays(startOfDay(now), n).getTime() + h * 36e5));
const inDays = (n: number, h = 9) => iso(new Date(addDays(startOfDay(now), n).getTime() + h * 36e5));

const LISTS: List[] = [
  { id: 'inbox', name: 'Inbox', color: '#8A8A8A', isInbox: true, sortOrder: 0 },
  { id: 'l-test', name: 'test', color: '#D9534F', isInbox: false, sortOrder: 1 },
  { id: 'l-general', name: 'Genaral-Target', color: '#4CAF83', isInbox: false, sortOrder: 2 },
  { id: 'l-technical', name: 'Technical-Target', color: '#4772FA', isInbox: false, sortOrder: 3 },
];

const PROJECTS: Project[] = [
  { id: 'p-web', name: 'FlowTick Web', key: 'WEB', color: '#4772FA' },
  { id: 'p-infra', name: 'Infra & Deploy', key: 'INFRA', color: '#4CAF83' },
];

const FOLDERS: Folder[] = [];
const TAGS: Tag[] = [];
const FILTERS: Filter[] = [];

let seq = 0;
const nid = () => `t-${++seq}`;

function seedTask(partial: Partial<Task> & Pick<Task, 'title'>): Task {
  return {
    id: nid(),
    descriptionMd: '',
    status: 'open',
    priority: 'none',
    isAllDay: false,
    listId: partial.projectId ? undefined : 'inbox',
    tagIds: [],
    subtasks: [],
    checklist: [],
    sortOrder: seq,
    createdAt: daysAgo(30),
    ...partial,
  };
}

const TASKS: Task[] = [
  // ---- Overdue (open, due in the past) — mirrors the reference screenshot
  seedTask({ title: 'Study Okta compliance and control tower', dueAt: daysAgo(64), priority: 'high', createdAt: daysAgo(66) }),
  seedTask({ title: 'Alter geans', dueAt: daysAgo(64), createdAt: daysAgo(65) }),
  seedTask({ title: 'Iron', dueAt: daysAgo(64), createdAt: daysAgo(65) }),
  seedTask({ title: 'Security scan', dueAt: daysAgo(63), priority: 'med', createdAt: daysAgo(63) }),
  seedTask({ title: 'Need to finish SQM REPORT NO DELAYS', dueAt: daysAgo(60), priority: 'high', createdAt: daysAgo(61) }),
  seedTask({
    title: 'Understand Complete DB Schema',
    dueAt: daysAgo(49),
    priority: 'low',
    createdAt: daysAgo(50),
    descriptionMd: 'Walk the ERD, note FKs and indexes for the report tables.',
    subtasks: [
      { id: 's-1', title: 'Export current ERD', isDone: true, sortOrder: 1 },
      { id: 's-2', title: 'Annotate tenant-scoped tables', isDone: false, sortOrder: 2 },
    ],
  }),
  seedTask({ title: 'Modify Evapuration Model to handle to use WeatherAPI genrated Data', dueAt: daysAgo(49), createdAt: daysAgo(50) }),

  // ---- Today
  seedTask({ title: 'Review sprint board before standup', dueAt: inDays(0, 10), priority: 'med', listId: 'l-general', createdAt: daysAgo(2) }),
  seedTask({ title: 'smartpond update', listId: 'l-test', priority: 'high', dueAt: inDays(0, 15), createdAt: daysAgo(1) }),

  // ---- Next 7 days
  seedTask({ title: 'Prepare demo environment for client call', dueAt: inDays(2, 14), priority: 'high', listId: 'l-technical', createdAt: daysAgo(3) }),
  seedTask({ title: 'Draft Q3 infrastructure budget', dueAt: inDays(3), listId: 'l-general', createdAt: daysAgo(5) }),
  seedTask({ title: 'Rotate staging API keys', dueAt: inDays(5), priority: 'low', listId: 'l-technical', createdAt: daysAgo(4) }),
  seedTask({ title: 'Weekly report to leadership', dueAt: inDays(4, 17), createdAt: daysAgo(7) }),

  // ---- No date
  seedTask({ title: 'Collect testimonials for landing page', listId: 'l-general', createdAt: daysAgo(12) }),

  // ---- Project tasks (Projects section, our addition)
  seedTask({ title: 'Wire SSE reconnect with ticket refresh', projectId: 'p-web', priority: 'high', dueAt: inDays(1), createdAt: daysAgo(2) }),
  seedTask({ title: 'App Runner deploy script dry run', projectId: 'p-infra', dueAt: inDays(6), createdAt: daysAgo(2) }),

  // ---- Completed
  seedTask({ title: 'Modify WeatherAPI to not duplicate date', status: 'done', completedAt: daysAgo(49), dueAt: daysAgo(49), createdAt: daysAgo(52) }),
  seedTask({ title: 'Deploy new SamrtPond Dash On AWS', status: 'done', completedAt: daysAgo(49), dueAt: daysAgo(49), createdAt: daysAgo(53) }),
  seedTask({ title: 'Check all deployed AWS Models and services like they are working as expected', status: 'done', completedAt: daysAgo(49), dueAt: daysAgo(49), createdAt: daysAgo(54) }),
  seedTask({ title: 'Both timesheet submission carelon & infinite', status: 'done', completedAt: daysAgo(64), dueAt: daysAgo(64), createdAt: daysAgo(65) }),
  seedTask({ title: 'Need to schedule call for GoDaddy.', status: 'done', completedAt: daysAgo(60), dueAt: daysAgo(60), createdAt: daysAgo(62) }),
  seedTask({ title: 'Patch manager', status: 'done', completedAt: daysAgo(63), dueAt: daysAgo(63), createdAt: daysAgo(64) }),
  seedTask({ title: 'Email migration', status: 'done', completedAt: daysAgo(63), dueAt: daysAgo(63), createdAt: daysAgo(64) }),
  seedTask({ title: 'Profile creation for cab service', status: 'done', completedAt: daysAgo(64), dueAt: daysAgo(64), createdAt: daysAgo(66) }),
];

const delay = (ms = 60) => new Promise<void>((r) => setTimeout(r, ms));

function isDone(t: Task) {
  return t.status === 'done' || t.status === 'wontdo';
}

function matchesFilter(t: Task, rules: FilterRules): boolean {
  if (rules.conditions.length === 0) return true;
  const results = rules.conditions.map((c) => {
    switch (c.field) {
      case 'list':
        return !!t.listId && c.listIds.includes(t.listId);
      case 'tag':
        return t.tagIds.some((id) => c.tagIds.includes(id));
      case 'priority':
        return c.priorities.includes(t.priority);
      case 'keyword':
        return `${t.title}\n${t.descriptionMd}`.toLowerCase().includes(c.keyword.toLowerCase());
      case 'date': {
        if (!t.dueAt) return c.preset === 'nodate';
        const due = new Date(t.dueAt);
        switch (c.preset) {
          case 'today':
            return isSameDay(due, now);
          case 'tomorrow':
            return isSameDay(due, addDays(now, 1));
          case 'next7':
            return due >= startOfDay(now) && due <= endOfDay(addDays(now, 7));
          case 'overdue':
            return due < now;
          case 'nodate':
            return false;
        }
      }
    }
    return false;
  });
  return rules.combinator === 'or' ? results.some(Boolean) : results.every(Boolean);
}

function matchesView(t: Task, view: TaskView): boolean {
  if (t.deletedAt) return view.kind === 'trash';
  switch (view.kind) {
    case 'all':
      return true;
    case 'today':
      // TickTick's Today includes overdue open tasks
      return !isDone(t) && !!t.dueAt && isBefore(new Date(t.dueAt), endOfDay(now));
    case 'next7':
      return !isDone(t) && !!t.dueAt && isBefore(new Date(t.dueAt), endOfDay(addDays(now, 7)));
    case 'inbox':
      return t.listId === 'inbox';
    case 'list':
      return t.listId === view.listId;
    case 'project':
      return t.projectId === view.projectId;
    case 'tag':
      return t.tagIds.includes(view.tagId);
    case 'filter': {
      const filter = FILTERS.find((f) => f.id === view.filterId);
      return !isDone(t) && !!filter && matchesFilter(t, filter.rules);
    }
    case 'completed':
      return isDone(t);
    case 'trash':
      return false;
  }
}

function mustTask(id: string): Task {
  const t = TASKS.find((x) => x.id === id);
  if (!t) throw new Error(`Task not found: ${id}`);
  return t;
}

export class MockDataSource implements TaskDataSource {
  async getTasks(view: TaskView): Promise<Task[]> {
    await delay();
    return TASKS.filter((t) => matchesView(t, view)).map((t) => ({ ...t }));
  }

  async getMyWork(): Promise<Task[]> {
    await delay();
    // Mock has no assignee model; approximate "My Work" as open project tasks
    // (stand-in for assigned) + open dated personal tasks.
    return TASKS.filter(
      (t) =>
        !t.deletedAt &&
        !isDone(t) &&
        (!!t.projectId || (!!t.listId && !!t.dueAt)),
    ).map((t) => ({ ...t }));
  }

  async getTasksInRange(fromIso: string, toIso: string): Promise<Task[]> {
    await delay();
    const from = new Date(fromIso).getTime();
    const to = new Date(toIso).getTime();
    return TASKS.filter((t) => {
      if (t.deletedAt || !t.dueAt) return false;
      const due = new Date(t.dueAt).getTime();
      return due >= from && due <= to;
    }).map((t) => ({ ...t }));
  }

  async getTask(id: string): Promise<Task | undefined> {
    await delay(20);
    const t = TASKS.find((x) => x.id === id);
    return t ? { ...t } : undefined;
  }

  async createTask(input: CreateTaskInput): Promise<Task> {
    await delay(40);
    const task = seedTask({
      title: input.title,
      listId: input.listId ?? 'inbox',
      priority: input.priority ?? 'none',
      dueAt: input.dueAt,
      startAt: input.startAt,
      isAllDay: input.isAllDay ?? false,
      tagIds: input.tagIds ?? [],
      descriptionMd: input.descriptionMd ?? '',
      durationMinutes: input.durationMinutes,
      createdAt: iso(new Date()),
    });
    TASKS.unshift(task);
    return { ...task };
  }

  async updateTask(id: string, patch: UpdateTaskPatch): Promise<Task> {
    await delay(40);
    const t = mustTask(id);
    const { dueAt, startAt, descriptionMd, ...rest } = patch;
    Object.assign(t, rest);
    if (dueAt !== undefined) t.dueAt = dueAt ?? undefined;
    if (startAt !== undefined) t.startAt = startAt ?? undefined;
    if (descriptionMd !== undefined) t.descriptionMd = descriptionMd ?? '';
    if (patch.status) {
      if (patch.status === 'done' || patch.status === 'wontdo') t.completedAt = iso(new Date());
      else t.completedAt = undefined;
    }
    return { ...t };
  }

  async completeTask(id: string): Promise<Task> {
    const t = mustTask(id);
    t.status = 'done';
    t.completedAt = iso(new Date());
    await delay(30);
    return { ...t };
  }

  async reopenTask(id: string): Promise<Task> {
    const t = mustTask(id);
    t.status = 'open';
    t.completedAt = undefined;
    await delay(30);
    return { ...t };
  }

  async wontdoTask(id: string): Promise<Task> {
    const t = mustTask(id);
    t.status = 'wontdo';
    t.completedAt = iso(new Date());
    await delay(30);
    return { ...t };
  }

  async deleteTask(id: string): Promise<void> {
    const t = mustTask(id);
    t.deletedAt = iso(new Date());
    await delay(30);
  }

  async restoreTask(id: string): Promise<Task> {
    const t = mustTask(id);
    t.deletedAt = undefined;
    await delay(30);
    return { ...t };
  }

  async postponeTasks(ids: string[], toDate: string): Promise<void> {
    await delay(40);
    for (const id of ids) {
      const t = TASKS.find((x) => x.id === id);
      if (!t) continue;
      const time = t.dueAt ? new Date(t.dueAt).toISOString().slice(10) : 'T09:00:00.000Z';
      t.dueAt = `${toDate}${time}`;
    }
  }

  async reorderTask(id: string, ref: { afterId?: string; beforeId?: string }): Promise<Task> {
    await delay(30);
    const t = mustTask(id);
    const above = ref.afterId ? mustTask(ref.afterId).sortOrder : null;
    const below = ref.beforeId ? mustTask(ref.beforeId).sortOrder : null;
    if (above !== null && below !== null) t.sortOrder = (above + below) / 2;
    else if (above !== null) t.sortOrder = above + 1;
    else if (below !== null) t.sortOrder = below - 1;
    return { ...t };
  }

  // -- Subtasks ---------------------------------------------------------------

  async createSubtask(taskId: string, title: string, parentSubtaskId?: string): Promise<Subtask> {
    await delay(30);
    const t = mustTask(taskId);
    const sub: Subtask = {
      id: nid(),
      title,
      isDone: false,
      parentSubtaskId,
      sortOrder: t.subtasks.length + 1,
    };
    t.subtasks.push(sub);
    return { ...sub };
  }

  async updateSubtask(taskId: string, subtaskId: string, patch: SubtaskPatch): Promise<Subtask> {
    await delay(30);
    const t = mustTask(taskId);
    const sub = t.subtasks.find((s) => s.id === subtaskId);
    if (!sub) throw new Error(`Subtask not found: ${subtaskId}`);
    if (patch.title !== undefined) sub.title = patch.title;
    if (patch.isDone !== undefined) sub.isDone = patch.isDone;
    if (patch.parentSubtaskId !== undefined) sub.parentSubtaskId = patch.parentSubtaskId ?? undefined;
    return { ...sub };
  }

  async deleteSubtask(taskId: string, subtaskId: string): Promise<void> {
    await delay(30);
    const t = mustTask(taskId);
    const doomed = new Set([subtaskId]);
    // cascade to descendants like the server does
    for (let grew = true; grew; ) {
      grew = false;
      for (const s of t.subtasks) {
        if (s.parentSubtaskId && doomed.has(s.parentSubtaskId) && !doomed.has(s.id)) {
          doomed.add(s.id);
          grew = true;
        }
      }
    }
    t.subtasks = t.subtasks.filter((s) => !doomed.has(s.id));
  }

  // -- Checklist ---------------------------------------------------------------

  async createChecklistItem(taskId: string, text: string): Promise<ChecklistItem> {
    await delay(30);
    const t = mustTask(taskId);
    const item: ChecklistItem = { id: nid(), text, isDone: false, sortOrder: t.checklist.length + 1 };
    t.checklist.push(item);
    return { ...item };
  }

  async updateChecklistItem(
    taskId: string,
    itemId: string,
    patch: ChecklistPatch,
  ): Promise<ChecklistItem> {
    await delay(30);
    const t = mustTask(taskId);
    const item = t.checklist.find((c) => c.id === itemId);
    if (!item) throw new Error(`Checklist item not found: ${itemId}`);
    if (patch.text !== undefined) item.text = patch.text;
    if (patch.isDone !== undefined) item.isDone = patch.isDone;
    return { ...item };
  }

  async deleteChecklistItem(taskId: string, itemId: string): Promise<void> {
    await delay(30);
    const t = mustTask(taskId);
    t.checklist = t.checklist.filter((c) => c.id !== itemId);
  }

  // -- Lists -------------------------------------------------------------------

  async getLists(): Promise<List[]> {
    await delay(20);
    return LISTS.map((l) => ({ ...l }));
  }

  async createList(input: {
    name: string;
    color?: string;
    emoji?: string;
    folderId?: string;
  }): Promise<List> {
    await delay(30);
    const list: List = {
      id: nid(),
      name: input.name,
      color: input.color ?? '#8A8A8A',
      emoji: input.emoji,
      folderId: input.folderId,
      isInbox: false,
      sortOrder: LISTS.length,
    };
    LISTS.push(list);
    return { ...list };
  }

  async updateList(id: string, patch: ListPatch): Promise<List> {
    await delay(30);
    const list = LISTS.find((l) => l.id === id);
    if (!list) throw new Error(`List not found: ${id}`);
    if (patch.name !== undefined) list.name = patch.name;
    if (patch.color !== undefined) list.color = patch.color ?? '#8A8A8A';
    if (patch.emoji !== undefined) list.emoji = patch.emoji ?? undefined;
    if (patch.folderId !== undefined) list.folderId = patch.folderId ?? undefined;
    return { ...list };
  }

  async deleteList(id: string): Promise<void> {
    await delay(30);
    const idx = LISTS.findIndex((l) => l.id === id);
    if (idx >= 0) LISTS.splice(idx, 1);
    for (const t of TASKS) {
      if (t.listId === id) t.deletedAt = iso(new Date());
    }
  }

  // -- Folders -----------------------------------------------------------------

  async getFolders(): Promise<Folder[]> {
    await delay(10);
    return FOLDERS.map((f) => ({ ...f }));
  }

  async createFolder(name: string): Promise<Folder> {
    await delay(30);
    const folder: Folder = { id: nid(), name, sortOrder: FOLDERS.length };
    FOLDERS.push(folder);
    return { ...folder };
  }

  async updateFolder(id: string, patch: { name?: string }): Promise<Folder> {
    await delay(30);
    const folder = FOLDERS.find((f) => f.id === id);
    if (!folder) throw new Error(`Folder not found: ${id}`);
    if (patch.name !== undefined) folder.name = patch.name;
    return { ...folder };
  }

  async deleteFolder(id: string): Promise<void> {
    await delay(30);
    const idx = FOLDERS.findIndex((f) => f.id === id);
    if (idx >= 0) FOLDERS.splice(idx, 1);
    for (const l of LISTS) if (l.folderId === id) l.folderId = undefined;
  }

  // -- Tags --------------------------------------------------------------------

  async getTags(): Promise<Tag[]> {
    await delay(10);
    return TAGS.map((t) => ({ ...t }));
  }

  async createTag(input: { name: string; color?: string; parentTagId?: string }): Promise<Tag> {
    await delay(30);
    const existing = TAGS.find((t) => t.name.toLowerCase() === input.name.toLowerCase());
    if (existing) return { ...existing };
    const tag: Tag = {
      id: nid(),
      name: input.name,
      color: input.color ?? '#8A8A8A',
      parentTagId: input.parentTagId,
    };
    TAGS.push(tag);
    return { ...tag };
  }

  async updateTag(id: string, patch: TagPatch): Promise<Tag> {
    await delay(30);
    const tag = TAGS.find((t) => t.id === id);
    if (!tag) throw new Error(`Tag not found: ${id}`);
    if (patch.name !== undefined) tag.name = patch.name;
    if (patch.color !== undefined) tag.color = patch.color ?? '#8A8A8A';
    if (patch.parentTagId !== undefined) tag.parentTagId = patch.parentTagId ?? undefined;
    return { ...tag };
  }

  async deleteTag(id: string): Promise<void> {
    await delay(30);
    const idx = TAGS.findIndex((t) => t.id === id);
    if (idx >= 0) TAGS.splice(idx, 1);
    for (const t of TASKS) t.tagIds = t.tagIds.filter((tid) => tid !== id);
  }

  // -- Filters -----------------------------------------------------------------

  async getFilters(): Promise<Filter[]> {
    await delay(10);
    return FILTERS.map((f) => ({ ...f }));
  }

  async createFilter(input: { name: string; rules: FilterRules }): Promise<Filter> {
    await delay(30);
    const filter: Filter = { id: nid(), name: input.name, rules: input.rules };
    FILTERS.push(filter);
    return { ...filter };
  }

  async updateFilter(id: string, patch: { name?: string; rules?: FilterRules }): Promise<Filter> {
    await delay(30);
    const filter = FILTERS.find((f) => f.id === id);
    if (!filter) throw new Error(`Filter not found: ${id}`);
    if (patch.name !== undefined) filter.name = patch.name;
    if (patch.rules !== undefined) filter.rules = patch.rules;
    return { ...filter };
  }

  async deleteFilter(id: string): Promise<void> {
    await delay(30);
    const idx = FILTERS.findIndex((f) => f.id === id);
    if (idx >= 0) FILTERS.splice(idx, 1);
  }

  // -- Misc --------------------------------------------------------------------

  async getProjects(): Promise<Project[]> {
    await delay(20);
    return PROJECTS.map((p) => ({ ...p }));
  }

  async getSidebarCounts(): Promise<SidebarCounts> {
    await delay(20);
    const open = TASKS.filter((t) => !isDone(t) && !t.deletedAt);
    const perList: Record<string, number> = {};
    const perProject: Record<string, number> = {};
    const perTag: Record<string, number> = {};
    for (const t of open) {
      if (t.listId) perList[t.listId] = (perList[t.listId] ?? 0) + 1;
      if (t.projectId) perProject[t.projectId] = (perProject[t.projectId] ?? 0) + 1;
      for (const tagId of t.tagIds) perTag[tagId] = (perTag[tagId] ?? 0) + 1;
    }
    return {
      today: open.filter(
        (t) => t.dueAt && (isBefore(new Date(t.dueAt), now) || isSameDay(new Date(t.dueAt), now)),
      ).length,
      next7: open.filter((t) => t.dueAt && isBefore(new Date(t.dueAt), endOfDay(addDays(now, 7))))
        .length,
      mywork: open.filter((t) => !!t.projectId || (!!t.listId && !!t.dueAt)).length,
      inbox: perList['inbox'] ?? 0,
      perList,
      perProject,
      perTag,
    };
  }
}
