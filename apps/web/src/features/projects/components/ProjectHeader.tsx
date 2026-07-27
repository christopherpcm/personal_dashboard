/**
 * Project page header (plan.md §7 / §10.1 zone 3): project name + key badge,
 * a sprint selector, Board|Backlog tabs, and Start / Complete-sprint actions
 * gated by `sprint.manage` (lead | global admin). One-active-per-project and
 * completion rules are enforced by the backend; its 409s surface inline.
 */
import { Check, ChevronDown, Play, Plus, SquareCheckBig, Trash2, Users } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { ApiError } from '../../../lib/api/client';
import { useDeleteProject, useDeleteSprint, useStartSprint } from '../hooks';
import type { ProjectPermCtx } from '../permissions';
import { canManageLabels, canManageProject, canManageSprint } from '../permissions';
import type { ApiProject, ApiSprint, ProjectLabel } from '../types';
import { LabelSwitcher, type LabelFilter } from './LabelSwitcher';
import { ProjectMembersDialog } from './ProjectMembersDialog';
import { CompleteSprintDialog, CreateSprintDialog } from './SprintDialogs';
import { GhostButton } from './ui';

export type ProjectTab = 'board' | 'backlog' | 'calendar' | 'timeline' | 'dashboard';

const SPRINT_STATUS_LABEL: Record<ApiSprint['status'], string> = {
  planned: 'Planned',
  active: 'Active',
  completed: 'Completed',
};

function SprintSelector({
  sprints,
  selected,
  onSelect,
}: {
  sprints: ApiSprint[];
  selected: ApiSprint | null;
  onSelect: (id: string | undefined) => void;
}) {
  const [open, setOpen] = useState(false);
  const active = sprints.find((s) => s.status === 'active') ?? null;

  return (
    <div className="relative">
      <button
        onClick={() => setOpen((o) => !o)}
        className="flex items-center gap-1.5 rounded border border-border px-2.5 py-1 text-sm text-text hover:bg-surface-hover"
      >
        <span className="max-w-40 truncate">
          {selected ? selected.name : active ? active.name : 'No sprint'}
        </span>
        {selected && (
          <span className="text-xs text-faint">{SPRINT_STATUS_LABEL[selected.status]}</span>
        )}
        <ChevronDown size={14} className="text-muted" />
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setOpen(false)} />
          <div className="absolute left-0 z-20 mt-1 max-h-72 w-56 overflow-y-auto rounded-md border border-border bg-surface py-1 shadow-popover">
            <button
              onClick={() => {
                onSelect(undefined);
                setOpen(false);
              }}
              className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm text-text hover:bg-surface-hover"
            >
              <span className="w-4">{!selected && <Check size={13} className="text-accent" />}</span>
              Active sprint
            </button>
            {sprints.length === 0 && (
              <div className="px-3 py-2 text-xs text-faint">No sprints yet</div>
            )}
            {sprints.map((s) => (
              <button
                key={s.id}
                onClick={() => {
                  onSelect(s.id);
                  setOpen(false);
                }}
                className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm text-text hover:bg-surface-hover"
              >
                <span className="w-4">
                  {selected?.id === s.id && <Check size={13} className="text-accent" />}
                </span>
                <span className="min-w-0 flex-1 truncate">{s.name}</span>
                <span className="text-xs text-faint">{SPRINT_STATUS_LABEL[s.status]}</span>
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

export function ProjectHeader({
  project,
  perm,
  sprints,
  selectedSprint,
  onSelectSprint,
  labels,
  labelFilter,
  onSelectLabel,
  tab,
  onTab,
}: {
  project: ApiProject;
  perm: ProjectPermCtx;
  sprints: ApiSprint[];
  selectedSprint: ApiSprint | null;
  onSelectSprint: (id: string | undefined) => void;
  labels: ProjectLabel[];
  /** Board/backlog label filter (state lives in ProjectPage). */
  labelFilter: LabelFilter;
  onSelectLabel: (filter: LabelFilter) => void;
  tab: ProjectTab;
  onTab: (t: ProjectTab) => void;
}) {
  const navigate = useNavigate();
  const startSprint = useStartSprint(project.id);
  const deleteProject = useDeleteProject();
  const deleteSprint = useDeleteSprint(project.id);
  const [createOpen, setCreateOpen] = useState(false);
  const [completeOpen, setCompleteOpen] = useState(false);
  const [membersOpen, setMembersOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mayManage = canManageSprint(perm);
  const mayManageMembers = canManageProject(perm);

  // The sprint the actions operate on: the explicitly selected one, else active.
  const active = sprints.find((s) => s.status === 'active') ?? null;
  const target = selectedSprint ?? active;

  const doStart = () => {
    if (!target) return;
    setError(null);
    startSprint.mutate(target.id, {
      onError: (err) => setError(err instanceof ApiError ? err.message : 'Could not start sprint'),
    });
  };

  const doDeleteProject = () => {
    if (!window.confirm(`Delete "${project.name}"? This cannot be undone.`)) return;
    setError(null);
    deleteProject.mutate(project.id, {
      onSuccess: () => navigate('/projects'),
      onError: (err) => setError(err instanceof ApiError ? err.message : 'Could not delete project'),
    });
  };

  const doDeleteSprint = () => {
    if (!target) return;
    if (!window.confirm(`Delete sprint "${target.name}"? This cannot be undone.`)) return;
    setError(null);
    deleteSprint.mutate(target.id, {
      onSuccess: () => onSelectSprint(undefined),
      onError: (err) => setError(err instanceof ApiError ? err.message : 'Could not delete sprint'),
    });
  };

  return (
    <header className="shrink-0 border-b border-border px-5 pt-3">
      {/* Phone: the action group is allowed to wrap to a second line instead of
          overflowing the 375px viewport. Desktop (lg) keeps the single nowrap row. */}
      <div className="flex flex-wrap items-center gap-3 lg:flex-nowrap">
        <span
          className="inline-flex h-6 items-center rounded px-1.5 text-xs font-semibold text-white"
          style={{ background: project.color ?? 'var(--accent)' }}
        >
          {project.key}
        </span>
        <h1 className="min-w-0 truncate text-lg font-semibold text-text">{project.name}</h1>

        <div className="ml-auto flex flex-wrap items-center gap-2 lg:flex-nowrap">
          <button
            title="Project members"
            aria-label="Project members"
            onClick={() => setMembersOpen(true)}
            className="rounded border border-border p-1.5 text-muted hover:bg-surface-hover hover:text-text"
          >
            <Users size={15} />
          </button>
          <SprintSelector sprints={sprints} selected={selectedSprint} onSelect={onSelectSprint} />
          {/* The filter only applies to board + backlog, so it only shows there. */}
          {(tab === 'board' || tab === 'backlog') && (
            <LabelSwitcher
              projectId={project.id}
              labels={labels}
              selected={labelFilter}
              onSelect={onSelectLabel}
              canManage={canManageLabels(perm)}
            />
          )}
          {mayManage && (
            <>
              <button
                title="New sprint"
                aria-label="New sprint"
                onClick={() => setCreateOpen(true)}
                className="rounded border border-border p-1.5 text-muted hover:bg-surface-hover hover:text-text"
              >
                <Plus size={15} />
              </button>
              {target?.status === 'planned' && (
                <GhostButton onClick={doStart} disabled={startSprint.isPending}>
                  <span className="flex items-center gap-1.5 text-accent">
                    <Play size={13} /> Start sprint
                  </span>
                </GhostButton>
              )}
              {target?.status === 'active' && (
                <GhostButton onClick={() => setCompleteOpen(true)}>
                  <span className="flex items-center gap-1.5">
                    <SquareCheckBig size={13} /> Complete sprint
                  </span>
                </GhostButton>
              )}
              {target && target.status !== 'active' && (
                <button
                  title="Delete sprint"
                  aria-label="Delete sprint"
                  onClick={doDeleteSprint}
                  disabled={deleteSprint.isPending}
                  className="rounded border border-border p-1.5 text-muted hover:bg-danger/10 hover:text-danger disabled:opacity-50"
                >
                  <Trash2 size={15} />
                </button>
              )}
            </>
          )}
          {mayManageMembers && (
            <button
              title="Delete project"
              aria-label="Delete project"
              onClick={doDeleteProject}
              disabled={deleteProject.isPending}
              className="rounded border border-border p-1.5 text-muted hover:bg-danger/10 hover:text-danger disabled:opacity-50"
            >
              <Trash2 size={15} />
            </button>
          )}
        </div>
      </div>

      {error && <p className="mt-1 text-xs text-danger">{error}</p>}

      {/* Board | Backlog | Calendar | Timeline | Dashboard tabs. The five tabs
          need ~406px of min-content, so below lg the strip scrolls inside itself
          rather than pushing the page into horizontal scroll. */}
      <div className="mt-2 flex gap-1 overflow-x-auto whitespace-nowrap lg:overflow-x-visible">
        {(['board', 'backlog', 'calendar', 'timeline', 'dashboard'] as const).map((t) => (
          <button
            key={t}
            onClick={() => onTab(t)}
            className={`-mb-px border-b-2 px-3 py-2 text-sm capitalize ${
              tab === t
                ? 'border-accent font-medium text-text'
                : 'border-transparent text-muted hover:text-text'
            }`}
          >
            {t}
          </button>
        ))}
      </div>

      {createOpen && (
        <CreateSprintDialog projectId={project.id} onClose={() => setCreateOpen(false)} />
      )}
      {completeOpen && target && (
        <CompleteSprintDialog
          projectId={project.id}
          sprint={target}
          sprints={sprints}
          onClose={() => setCompleteOpen(false)}
        />
      )}
      {membersOpen && (
        <ProjectMembersDialog
          projectId={project.id}
          canManage={mayManageMembers}
          isGlobalAdmin={perm.role === 'global_admin'}
          onClose={() => setMembersOpen(false)}
        />
      )}
    </header>
  );
}
