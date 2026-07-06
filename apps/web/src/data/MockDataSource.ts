import { addDays, endOfDay, isBefore, isSameDay, startOfDay, subDays } from 'date-fns';

import type { CreateTaskInput, TaskDataSource, UpdateTaskPatch } from './TaskDataSource';
import type { Filter, List, Project, SidebarCounts, Tag, Task, TaskView } from './types';

/**
 * The ONLY module that knows about seed data. Everything is kept in memory and
 * mutated in place so quick-add / complete / postpone feel real during Wave 0.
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
      { id: 's-1', title: 'Export current ERD', isDone: true },
      { id: 's-2', title: 'Annotate tenant-scoped tables', isDone: false },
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

function matchesView(t: Task, view: TaskView): boolean {
  const done = t.status === 'done' || t.status === 'wontdo';
  switch (view.kind) {
    case 'today':
      // TickTick's Today includes overdue open tasks
      return !done && !!t.dueAt && isBefore(new Date(t.dueAt), endOfDay(now));
    case 'next7':
      return (
        !done &&
        !!t.dueAt &&
        isBefore(new Date(t.dueAt), endOfDay(addDays(now, 7)))
      );
    case 'inbox':
      return t.listId === 'inbox';
    case 'list':
      return t.listId === view.listId;
    case 'project':
      return t.projectId === view.projectId;
    case 'completed':
      return done;
    case 'trash':
      return false; // nothing deleted in the seed
  }
}

export class MockDataSource implements TaskDataSource {
  async getTasks(view: TaskView): Promise<Task[]> {
    await delay();
    return TASKS.filter((t) => matchesView(t, view)).map((t) => ({ ...t }));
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
      listId: input.listId,
      priority: input.priority ?? 'none',
      dueAt: input.dueAt,
      createdAt: iso(new Date()),
    });
    TASKS.unshift(task);
    return { ...task };
  }

  async updateTask(id: string, patch: UpdateTaskPatch): Promise<Task> {
    await delay(40);
    const t = TASKS.find((x) => x.id === id);
    if (!t) throw new Error(`Task not found: ${id}`);
    Object.assign(t, patch);
    return { ...t };
  }

  async completeTask(id: string): Promise<Task> {
    const t = TASKS.find((x) => x.id === id);
    if (!t) throw new Error(`Task not found: ${id}`);
    t.status = 'done';
    t.completedAt = iso(new Date());
    await delay(30);
    return { ...t };
  }

  async reopenTask(id: string): Promise<Task> {
    const t = TASKS.find((x) => x.id === id);
    if (!t) throw new Error(`Task not found: ${id}`);
    t.status = 'open';
    t.completedAt = undefined;
    await delay(30);
    return { ...t };
  }

  async postponeTasks(ids: string[], toDateIso: string): Promise<void> {
    await delay(40);
    for (const id of ids) {
      const t = TASKS.find((x) => x.id === id);
      if (t) t.dueAt = toDateIso;
    }
  }

  async getLists(): Promise<List[]> {
    await delay(20);
    return LISTS.map((l) => ({ ...l }));
  }

  async getProjects(): Promise<Project[]> {
    await delay(20);
    return PROJECTS.map((p) => ({ ...p }));
  }

  async getTags(): Promise<Tag[]> {
    await delay(10);
    return TAGS.map((t) => ({ ...t }));
  }

  async getFilters(): Promise<Filter[]> {
    await delay(10);
    return FILTERS.map((f) => ({ ...f }));
  }

  async getSidebarCounts(): Promise<SidebarCounts> {
    await delay(20);
    const open = TASKS.filter((t) => t.status !== 'done' && t.status !== 'wontdo');
    const perList: Record<string, number> = {};
    const perProject: Record<string, number> = {};
    for (const t of open) {
      if (t.listId) perList[t.listId] = (perList[t.listId] ?? 0) + 1;
      if (t.projectId) perProject[t.projectId] = (perProject[t.projectId] ?? 0) + 1;
    }
    return {
      today: open.filter(
        (t) => t.dueAt && (isBefore(new Date(t.dueAt), now) || isSameDay(new Date(t.dueAt), now)),
      ).length,
      next7: open.filter((t) => t.dueAt && isBefore(new Date(t.dueAt), endOfDay(addDays(now, 7))))
        .length,
      inbox: perList['inbox'] ?? 0,
      perList,
      perProject,
    };
  }
}
