/**
 * Read-only context builder for the chat assistant (design doc
 * 2026-08-12-chat-assistant-design.md, "Context scope options" — confirmed
 * Option B: current open project + the caller's own assigned work).
 *
 * This is a thin COMPOSITION of existing scoped-read repo functions — it does
 * not reimplement visibility.ts's SQL conditions, loadProject's membership
 * check, or can(). Every call here is safe under the same rules that already
 * gate the Board/Backlog/My Work views:
 *  - taskRepo.view()/sidebarCounts() self-enforce visibility from the
 *    caller's TaskScope.
 *  - projectsScope.tasks.forProject()/labels.forProject() do NOT check
 *    project membership themselves — this file replicates loadProject's gate
 *    (isMember + can(role, 'project.view', ...)) before calling them. Do not
 *    remove that check; skipping it is a cross-project data leak.
 */
import { can, parseTaskView, type Role } from '@flowtick/shared';
import { projectsScope, scopedDb, taskRepo, type Db, type TaskViewEntry } from '@flowtick/db';

export interface AssistantContextScope {
  workspaceId: string;
  userId: string;
  role: Role;
}

export interface AssistantContextOptions {
  /** The project the caller currently has open in the UI, if any (Option B). */
  projectId?: string | null;
  tz: string;
}

function fmtDate(d: Date | null): string {
  return d ? d.toISOString().slice(0, 10) : '—';
}

function summarizeTask(
  t: TaskViewEntry,
  names: Map<string, { displayName: string | null; email: string }>,
): string {
  const assignee = t.assigneeId ? (names.get(t.assigneeId)?.displayName ?? names.get(t.assigneeId)?.email ?? t.assigneeId) : 'unassigned';
  return `- [${t.status}] "${t.title}" (due ${fmtDate(t.dueAt)}, assignee: ${assignee})`;
}

/**
 * Build the text block injected into the assistant's system prompt. Never
 * throws for an inaccessible project — a project the caller cannot view is
 * silently omitted, exactly as it would be silently absent from their own
 * Board/Backlog/My Work views.
 */
export async function buildAssistantContext(
  db: Db,
  scope: AssistantContextScope,
  opts: AssistantContextOptions,
): Promise<string> {
  const { workspaceId, userId, role } = scope;
  const sections: string[] = [];

  // Resolve assignee ids -> display names once, reused across both sections.
  const members = await scopedDb(db, workspaceId).members.all();
  const names = new Map(members.map((m) => [m.userId, { displayName: m.displayName, email: m.email }]));

  // --- My work: the caller's own assigned/personal tasks -------------------
  const repo = taskRepo(db, { workspaceId, userId, role });
  const myWorkParsed = parseTaskView('mywork');
  if (!myWorkParsed) throw new Error('parseTaskView("mywork") unexpectedly returned null');
  const myWork = await repo.view(myWorkParsed, { tz: opts.tz });
  const counts = await repo.sidebarCounts({ tz: opts.tz });

  sections.push(
    [
      'MY WORK (the signed-in user\'s own assigned/personal tasks):',
      `Counts — today: ${counts.today}, next 7 days: ${counts.next7}, my work: ${counts.mywork}`,
      myWork.length ? myWork.map((t) => summarizeTask(t, names)).join('\n') : '(no open tasks)',
    ].join('\n'),
  );

  // --- Current open project: board + backlog + labels ----------------------
  if (opts.projectId) {
    const pscope = projectsScope(db, workspaceId);
    const project = await pscope.projects.byId(opts.projectId);
    const isMember = project ? await pscope.members.isMember(project.id, userId) : false;
    const isLead = project ? project.leadUserId === userId : false;
    const visible =
      project !== null &&
      can(role, 'project.view', { isProjectMember: isMember, isProjectLead: isLead });

    if (visible && project) {
      const [tasks, labels] = await Promise.all([
        pscope.tasks.forProject(project.id),
        pscope.labels.forProject(project.id),
      ]);
      const labelById = new Map(labels.map((l) => [l.id, l.name]));
      const withLabel = (t: TaskViewEntry): string => {
        const base = summarizeTask(t, names);
        const label = t.projectLabelId ? labelById.get(t.projectLabelId) : undefined;
        return label ? `${base} [${label}]` : base;
      };
      sections.push(
        [
          `CURRENT PROJECT — "${project.name}" (board + backlog):`,
          labels.length ? `Labels: ${labels.map((l) => l.name).join(', ')}` : 'Labels: (none)',
          tasks.length ? tasks.map(withLabel).join('\n') : '(no tasks)',
        ].join('\n'),
      );
    }
    // Not visible / not found: silently omitted — never leak its existence.
  }

  return sections.join('\n\n');
}
