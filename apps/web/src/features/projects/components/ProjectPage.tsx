/**
 * Project page (route /project/:projectId) — plan.md §7. Renders the four-zone
 * app shell (rail | sidebar | project content | task panel) itself, since
 * the shared AppShell/MainView run on the personal-task data source owned by a
 * sibling wave. Tabs: Board | Backlog. Subscribes to project/board/comment SSE
 * events for targeted invalidation (useProjectEvents).
 */
import { useMemo, useState } from 'react';
import { useParams, useSearchParams } from 'react-router';

import { FullScreenDetail } from '../../../components/layout/FullScreenDetail';
import { ResponsiveShell } from '../../../components/layout/ResponsiveShell';
import { useBreakpoint } from '../../../lib/useBreakpoint';
import { useUiStore } from '../../../store/uiStore';
import { useWorkspaceStore } from '../../../store/workspaceStore';
import { ProjectsSidebar } from './ProjectsSidebar';
import {
  useBacklog,
  useBoard,
  useMe,
  useProject,
  useProjectEvents,
  useProjectLabels,
  useSprints,
  useWorkload,
  useWorkspaceRole,
} from '../hooks';
import type { Role, TaskPermCtx } from '../permissions';
import { canCreateTask, canEditTask } from '../permissions';
import type { ProjectMember, ProjectTask, WorkloadRow } from '../types';
import { ProjectDashboard } from '../../stats/ProjectDashboard';
import { Avatar } from './ui';
import { ProjectTimelineTab } from '../../views/project/ProjectTimelineTab';
import { SprintCalendarTab } from '../../views/project/SprintCalendarTab';
import { Backlog } from './Backlog';
import { Board } from './Board';
import type { LabelFilter } from './LabelSwitcher';
import { BoardTaskPanel } from './BoardTaskPanel';
import { ProjectHeader, type ProjectTab } from './ProjectHeader';

function WorkloadStrip({
  workload,
  members,
}: {
  workload: WorkloadRow[];
  members: ProjectMember[];
}) {
  const withCounts = workload.filter((w) => w.total > 0);
  if (withCounts.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-3 px-1 pb-2 pt-1">
      {withCounts.map((w) => {
        const m = members.find((mm) => mm.userId === w.assigneeId) ?? null;
        return (
          <div
            key={w.assigneeId ?? 'unassigned'}
            className="flex items-center gap-1.5 text-xs text-muted"
            title={`${w.total} tasks, ${w.points} points`}
          >
            <Avatar user={m ?? (w.assigneeId ? { userId: w.assigneeId, displayName: null, email: '?' } : null)} size={18} />
            <span>{w.total}</span>
            {w.points > 0 && <span className="text-faint">· {w.points}pt</span>}
          </div>
        );
      })}
    </div>
  );
}

function ProjectContent({ projectId }: { projectId: string }) {
  useProjectEvents(projectId);
  const { isDesktop } = useBreakpoint();
  const { data: me } = useMe();
  const role = useWorkspaceRole() as Role | undefined;

  const { data: projectData, isLoading: projectLoading, error: projectError } = useProject(projectId);
  const { data: sprints } = useSprints(projectId);

  const [tab, setTab] = useState<ProjectTab>('board');
  const [selectedSprintId, setSelectedSprintId] = useState<string | undefined>(undefined);
  // "Board per label" = a filter over the one board, shared by board + backlog.
  const [labelFilter, setLabelFilter] = useState<LabelFilter>('all');
  // Deep link (/task/:id → /project/:id?task=…) opens the board panel on load.
  const [searchParams] = useSearchParams();
  const [openTaskId, setOpenTaskId] = useState<string | null>(searchParams.get('task'));

  const sprintList = useMemo(() => sprints ?? [], [sprints]);
  const selectedSprint = selectedSprintId
    ? (sprintList.find((s) => s.id === selectedSprintId) ?? null)
    : null;

  const { data: board } = useBoard(projectId, selectedSprintId);
  const { data: backlog } = useBacklog(projectId);
  const { data: workloadData } = useWorkload(projectId, selectedSprintId);

  const { data: labelData } = useProjectLabels(projectId);
  const labels = labelData ?? projectData?.labels ?? [];

  const members: ProjectMember[] = projectData?.members ?? [];
  const project = projectData?.project;
  const isLead = !!project && !!me && project.leadUserId === me.id;
  const isMember = !!me && members.some((m) => m.userId === me.id);

  const perm = { role, isLead, isMember, userId: me?.id };

  const canEditTaskFn = (t: ProjectTask): boolean => {
    const ctx: TaskPermCtx = {
      role,
      isLead,
      isMember,
      isAssignee: me != null && t.assigneeId === me.id,
      isCreator: me != null && t.createdBy === me.id,
    };
    return canEditTask(ctx);
  };

  if (projectError) {
    return (
      <main className="flex h-full flex-1 items-center justify-center bg-canvas text-sm text-faint">
        This project is not available.
      </main>
    );
  }
  if (projectLoading || !project) {
    return (
      <main className="flex h-full flex-1 items-center justify-center bg-canvas text-sm text-faint">
        Loading project…
      </main>
    );
  }

  return (
    <>
      <main className="flex h-full min-w-0 flex-1 flex-col bg-canvas">
        <ProjectHeader
          project={project}
          perm={perm}
          sprints={sprintList}
          selectedSprint={selectedSprint}
          onSelectSprint={setSelectedSprintId}
          labels={labels}
          labelFilter={labelFilter}
          onSelectLabel={setLabelFilter}
          tab={tab}
          onTab={setTab}
        />
        <div className="flex min-h-0 flex-1 flex-col px-4 pt-3">
          {tab === 'board' ? (
            board && board.sprint ? (
              <>
                <WorkloadStrip workload={workloadData?.workload ?? []} members={members} />
                <div className="min-h-0 flex-1">
                  <Board
                    projectId={projectId}
                    sprintId={selectedSprintId}
                    board={board}
                    members={members}
                    labelFilter={labelFilter}
                    onOpenTask={setOpenTaskId}
                    canEditTask={canEditTaskFn}
                    canCreate={canCreateTask(perm)}
                  />
                </div>
              </>
            ) : (
              <div className="flex h-full items-center justify-center text-center text-sm text-faint">
                <div>
                  <p>No active sprint.</p>
                  <p className="mt-1 text-xs">
                    Create a sprint and start it, then move backlog tasks into it.
                  </p>
                </div>
              </div>
            )
          ) : tab === 'backlog' ? (
            <Backlog
              projectId={projectId}
              tasks={backlog ?? []}
              members={members}
              labels={labels}
              labelFilter={labelFilter}
              sprints={sprintList}
              perm={perm}
              onOpenTask={setOpenTaskId}
            />
          ) : tab === 'dashboard' ? (
            <ProjectDashboard
              projectId={projectId}
              members={members}
              leadUserId={project.leadUserId}
              selectedSprint={
                selectedSprint ?? sprintList.find((s) => s.status === 'active') ?? null
              }
              labelFilter={labelFilter}
              onSelectLabel={setLabelFilter}
            />
          ) : tab === 'calendar' ? (
            <SprintCalendarTab
              projectId={projectId}
              sprint={selectedSprint ?? sprintList.find((s) => s.status === 'active') ?? null}
              onOpenTask={setOpenTaskId}
            />
          ) : (
            <ProjectTimelineTab
              projectId={projectId}
              sprint={selectedSprint ?? sprintList.find((s) => s.status === 'active') ?? null}
              canManageDependencies={role === 'global_admin' || isMember}
              onOpenTask={setOpenTaskId}
            />
          )}
        </div>
      </main>

      {openTaskId &&
        (isDesktop ? (
          <BoardTaskPanel
            projectId={projectId}
            taskId={openTaskId}
            members={members}
            perm={perm}
            currentUserId={me?.id}
            onClose={() => setOpenTaskId(null)}
            onOpenTask={setOpenTaskId}
          />
        ) : (
          // Phone/tablet (plan Task 3.1): same panel, full-screen with a back
          // control instead of the 380px side column.
          <FullScreenDetail onBack={() => setOpenTaskId(null)}>
            <BoardTaskPanel
              projectId={projectId}
              taskId={openTaskId}
              members={members}
              perm={perm}
              currentUserId={me?.id}
              onClose={() => setOpenTaskId(null)}
              onOpenTask={setOpenTaskId}
              fullScreen
            />
          </FullScreenDetail>
        ))}
    </>
  );
}

export function ProjectPage() {
  const params = useParams();
  const projectId = params.projectId ?? '';
  const sidebarCollapsed = useUiStore((s) => s.sidebarCollapsed);
  // The workspace-scoped queries below need X-Workspace-Id; wait until the
  // workspace store is hydrated so we never fire a header-less request that
  // 400s and sticks (the store rehydrates synchronously from localStorage on
  // reload, and is set during login before we reach here in the normal flow).
  const workspaceReady = useWorkspaceStore((s) => s.activeWorkspaceId !== null);

  return (
    <ResponsiveShell sidebar={!sidebarCollapsed && <ProjectsSidebar />} detail={null}>
      {!projectId ? (
        <main className="flex h-full flex-1 items-center justify-center bg-canvas text-sm text-faint">
          No project selected.
        </main>
      ) : !workspaceReady ? (
        <main className="flex h-full flex-1 items-center justify-center bg-canvas text-sm text-faint">
          Loading workspace…
        </main>
      ) : (
        <ProjectContent projectId={projectId} />
      )}
    </ResponsiveShell>
  );
}
