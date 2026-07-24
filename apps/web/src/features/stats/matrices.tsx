/**
 * Function matrices (plan.md §9): CSS grid + color-scale cells, no chart lib.
 * - Assignee × Status heatmap — sequential single-hue scale (accent at stepped
 *   opacity) with direct value labels in text tokens (color never carries the
 *   number alone).
 * - Effort × Impact — backlog tasks bucketed by estimate points (effort) ×
 *   priority (impact).
 * - RACI-style — members × status groups; the letter carries identity, the
 *   chip color is reinforcement only.
 */
import type { ProjectMember, ProjectTask, ProjectTaskStatus } from '../projects/types';
import { STATUS_LABELS } from '../projects/types';
import { Avatar } from '../projects/components/ui';
import type { ProjectKpis } from './types';
import { CHART, EmptyChart } from './viz';

const MATRIX_STATUSES: ProjectTaskStatus[] = ['open', 'in_progress', 'review', 'done', 'wontdo'];

function memberOf(members: ProjectMember[], userId: string | null): ProjectMember | null {
  return userId ? (members.find((m) => m.userId === userId) ?? null) : null;
}

function nameOf(members: ProjectMember[], userId: string | null): string {
  if (!userId) return 'Unassigned';
  const m = memberOf(members, userId);
  return m?.displayName ?? m?.email ?? 'Former member';
}

// ---------------------------------------------------------------------------
// Assignee × Status heatmap
// ---------------------------------------------------------------------------

export function AssigneeStatusHeatmap({
  rows,
  members,
}: {
  rows: ProjectKpis['assigneeStatus'];
  members: ProjectMember[];
}) {
  if (rows.length === 0) return <EmptyChart note="No tasks in this scope yet." />;
  const max = Math.max(1, ...rows.flatMap((r) => MATRIX_STATUSES.map((s) => r.byStatus[s])));
  return (
    <div className="-mx-4 min-w-0 overflow-x-auto px-4">
      <div
        className="grid min-w-[420px] gap-1 text-xs"
        style={{ gridTemplateColumns: `minmax(120px, 1.4fr) repeat(${MATRIX_STATUSES.length}, 1fr)` }}
      >
        <span />
        {MATRIX_STATUSES.map((s) => (
          <span key={s} className="truncate px-1 pb-1 text-center text-faint">
            {STATUS_LABELS[s]}
          </span>
        ))}
        {rows.map((row) => (
          <MatrixRow key={row.assigneeId ?? 'unassigned'}>
            <span className="flex min-w-0 items-center gap-1.5 pr-2 text-muted">
              <Avatar user={memberOf(members, row.assigneeId)} size={18} />
              <span className="truncate">{nameOf(members, row.assigneeId)}</span>
            </span>
            {MATRIX_STATUSES.map((s) => {
              const v = row.byStatus[s];
              return (
                <span
                  key={s}
                  title={`${nameOf(members, row.assigneeId)} · ${STATUS_LABELS[s]}: ${v}`}
                  className="flex h-8 items-center justify-center rounded-sm tabular-nums"
                  style={{
                    background:
                      v > 0 ? `rgba(71, 114, 250, ${0.15 + 0.6 * (v / max)})` : 'var(--bg)',
                    color: v > 0 ? 'var(--text)' : 'var(--text-faint)',
                  }}
                >
                  {v > 0 ? v : '·'}
                </span>
              );
            })}
          </MatrixRow>
        ))}
      </div>
    </div>
  );
}

function MatrixRow({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}

// ---------------------------------------------------------------------------
// Effort × Impact (backlog: estimate points × priority)
// ---------------------------------------------------------------------------

const IMPACT_COLS = [
  { key: 'none', label: 'No priority' },
  { key: 'low', label: 'Low' },
  { key: 'med', label: 'Medium' },
  { key: 'high', label: 'High' },
] as const;

const EFFORT_ROWS = [
  { key: 'high', label: 'High effort', min: 6 },
  { key: 'mid', label: 'Mid effort', min: 3 },
  { key: 'low', label: 'Low effort', min: 0 },
] as const;

function effortRowOf(points: number | null): (typeof EFFORT_ROWS)[number]['key'] {
  const p = points ?? 0;
  if (p >= 6) return 'high';
  if (p >= 3) return 'mid';
  return 'low';
}

export function EffortImpactMatrix({ backlog }: { backlog: ProjectTask[] }) {
  const open = backlog.filter((t) => t.status !== 'done' && t.status !== 'wontdo');
  if (open.length === 0) {
    return <EmptyChart note="Backlog is empty — nothing to prioritize." />;
  }
  const cell = new Map<string, ProjectTask[]>();
  for (const t of open) {
    const key = `${effortRowOf(t.estimatePoints)}:${t.priority}`;
    cell.set(key, [...(cell.get(key) ?? []), t]);
  }
  return (
    <div className="-mx-4 min-w-0 overflow-x-auto px-4">
      <div
        className="grid min-w-[420px] gap-1 text-xs"
        style={{ gridTemplateColumns: `90px repeat(${IMPACT_COLS.length}, 1fr)` }}
      >
        <span />
        {IMPACT_COLS.map((c) => (
          <span key={c.key} className="px-1 pb-1 text-center text-faint">
            {c.label} →
          </span>
        ))}
        {EFFORT_ROWS.map((row) => (
          <MatrixRow key={row.key}>
            <span className="flex items-center pr-2 text-right text-faint">{row.label}</span>
            {IMPACT_COLS.map((col) => {
              const tasksHere = cell.get(`${row.key}:${col.key}`) ?? [];
              // quick wins (low effort × high impact) get the accent wash
              const quickWin = row.key === 'low' && col.key === 'high';
              return (
                <div
                  key={col.key}
                  className="min-h-14 rounded-sm border border-border p-1.5"
                  style={{ background: quickWin ? 'var(--accent-soft)' : 'var(--bg)' }}
                  title={tasksHere.map((t) => t.title).join('\n') || 'Empty'}
                >
                  <div className="mb-0.5 font-semibold tabular-nums text-text">
                    {tasksHere.length || ''}
                  </div>
                  {tasksHere.slice(0, 2).map((t) => (
                    <div key={t.id} className="truncate text-[11px] text-muted">
                      {t.title}
                    </div>
                  ))}
                  {tasksHere.length > 2 && (
                    <div className="text-[11px] text-faint">+{tasksHere.length - 2} more</div>
                  )}
                </div>
              );
            })}
          </MatrixRow>
        ))}
      </div>
      <p className="mt-1.5 text-[11px] text-faint">
        Effort = estimate points (≤2 / 3–5 / 6+) · Impact = priority · tinted cell = quick wins
      </p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// RACI-style matrix (members × status groups)
// ---------------------------------------------------------------------------

type RaciRole = 'R' | 'A' | 'C' | 'I';

const RACI_STYLE: Record<RaciRole, { bg: string; label: string }> = {
  R: { bg: CHART.accent, label: 'Responsible — assigned tasks in this group' },
  A: { bg: CHART.amber, label: 'Accountable — project lead' },
  C: { bg: CHART.cfd.done, label: 'Consulted — created tasks in this group' },
  I: { bg: 'var(--surface-hover)', label: 'Informed — project member' },
};

const RACI_GROUPS: ProjectTaskStatus[] = ['open', 'in_progress', 'review', 'done'];

export function RaciMatrix({
  kpis,
  members,
  leadUserId,
}: {
  kpis: ProjectKpis;
  members: ProjectMember[];
  leadUserId: string | null;
}) {
  if (members.length === 0) return <EmptyChart note="No project members." />;
  const assigned = new Map(kpis.assigneeStatus.map((r) => [r.assigneeId, r.byStatus]));
  const created = new Map(kpis.creatorStatus.map((r) => [r.userId, r.byStatus]));

  const roleOf = (userId: string, group: ProjectTaskStatus): RaciRole => {
    if ((assigned.get(userId)?.[group] ?? 0) > 0) return 'R';
    if (userId === leadUserId) return 'A';
    if ((created.get(userId)?.[group] ?? 0) > 0) return 'C';
    return 'I';
  };

  return (
    <div className="-mx-4 min-w-0 overflow-x-auto px-4">
      <div
        className="grid min-w-[380px] gap-1 text-xs"
        style={{ gridTemplateColumns: `minmax(120px, 1.4fr) repeat(${RACI_GROUPS.length}, 1fr)` }}
      >
        <span />
        {RACI_GROUPS.map((g) => (
          <span key={g} className="truncate px-1 pb-1 text-center text-faint">
            {STATUS_LABELS[g]}
          </span>
        ))}
        {members.map((m) => (
          <MatrixRow key={m.userId}>
            <span className="flex min-w-0 items-center gap-1.5 pr-2 text-muted">
              <Avatar user={m} size={18} />
              <span className="truncate">{m.displayName ?? m.email}</span>
            </span>
            {RACI_GROUPS.map((g) => {
              const role = roleOf(m.userId, g);
              const style = RACI_STYLE[role];
              return (
                <span key={g} className="flex h-8 items-center justify-center" title={style.label}>
                  <span
                    className="flex h-5 w-5 items-center justify-center rounded-sm text-[11px] font-semibold"
                    style={{
                      background: style.bg,
                      color: role === 'I' ? 'var(--text-muted)' : '#fff',
                    }}
                  >
                    {role}
                  </span>
                </span>
              );
            })}
          </MatrixRow>
        ))}
      </div>
      <p className="mt-1.5 text-[11px] text-faint">
        R assigned here · A project lead · C created tasks here · I member
      </p>
    </div>
  );
}
