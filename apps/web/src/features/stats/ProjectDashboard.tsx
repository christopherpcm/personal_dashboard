/**
 * Project Dashboard tab (plan.md §9 Project/Team): burndown (ideal dashed vs
 * actual), velocity (last 5 completed sprints), CFD stacked areas, cycle/lead
 * time cards, weekly throughput, WIP per assignee, scope/spillover, and the
 * three matrices (assignee×status heatmap, effort×impact, RACI).
 * Rendered inside ProjectPage as a sibling of Board | Backlog.
 */
import { useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

import { useBacklog, useProjectLabels } from '../projects/hooks';
import { filterTasksByLabel, type LabelFilter } from '../projects/components/LabelSwitcher';
import { LabelDot, labelColorOf } from '../projects/components/ui';
import type { ApiSprint, ProjectLabel, ProjectMember, ProjectTask } from '../projects/types';
import { useProjectKpis, useRefreshStats, type KpiRange } from './api';
import type { ProjectKpis } from './types';
import { AssigneeStatusHeatmap, EffortImpactMatrix, RaciMatrix } from './matrices';
import {
  AXIS_TICK,
  CacheChip,
  CHART,
  ChartCard,
  ChartLegend,
  EmptyChart,
  fmtHours,
  PresetPills,
  shortDay,
  StatTile,
  TOOLTIP_STYLE,
} from './viz';

type RangeKey = 'sprint' | '4w' | 'quarter';

function rangeFor(key: RangeKey): KpiRange {
  const now = new Date();
  if (key === '4w') {
    return {
      label: '4w',
      from: new Date(now.getTime() - 27 * 24 * 60 * 60 * 1000).toISOString(),
      to: now.toISOString(),
    };
  }
  if (key === 'quarter') {
    const qStart = new Date(now.getFullYear(), Math.floor(now.getMonth() / 3) * 3, 1);
    return { label: 'quarter', from: qStart.toISOString(), to: now.toISOString() };
  }
  // 'sprint': omit from/to -> API defaults to the sprint window (or 28d)
  return { label: 'sprint' };
}

// ---------------------------------------------------------------------------
// Charts
// ---------------------------------------------------------------------------

function BurndownChart({ kpis }: { kpis: ProjectKpis }) {
  const data = useMemo(
    () => kpis.burndown.map((p) => ({ ...p, label: shortDay(p.date) })),
    [kpis.burndown],
  );
  if (data.length === 0) {
    return (
      <EmptyChart note="Burndown needs a selected sprint with start and end dates." />
    );
  }
  return (
    <>
      <ResponsiveContainer width="100%" height={230}>
        <LineChart data={data} margin={{ top: 4, right: 8, bottom: 0, left: -22 }}>
          <CartesianGrid stroke={CHART.grid} vertical={false} />
          <XAxis
            dataKey="label"
            tick={AXIS_TICK}
            tickLine={false}
            axisLine={{ stroke: CHART.grid }}
            interval="preserveStartEnd"
          />
          <YAxis tick={AXIS_TICK} tickLine={false} axisLine={false} allowDecimals={false} />
          <Tooltip {...TOOLTIP_STYLE} />
          <Line
            dataKey="idealPoints"
            name="Ideal"
            stroke="var(--text-faint)"
            strokeDasharray="5 4"
            strokeWidth={2}
            dot={false}
          />
          <Line
            dataKey="remainingPoints"
            name="Remaining points"
            stroke={CHART.accent}
            strokeWidth={2}
            dot={{ r: 2.5, fill: CHART.accent, strokeWidth: 0 }}
            connectNulls={false}
          />
        </LineChart>
      </ResponsiveContainer>
      <ChartLegend
        items={[
          { label: 'Ideal', color: 'var(--text-faint)', dashed: true },
          { label: 'Remaining points', color: CHART.accent },
        ]}
      />
    </>
  );
}

function VelocityChart({ kpis }: { kpis: ProjectKpis }) {
  if (kpis.velocity.length === 0) {
    return <EmptyChart note="Velocity appears after the first completed sprint." />;
  }
  return (
    <>
      <ResponsiveContainer width="100%" height={230}>
        <BarChart data={kpis.velocity} margin={{ top: 4, right: 8, bottom: 0, left: -22 }}>
          <CartesianGrid stroke={CHART.grid} vertical={false} />
          <XAxis
            dataKey="sprintName"
            tick={AXIS_TICK}
            tickLine={false}
            axisLine={{ stroke: CHART.grid }}
          />
          <YAxis tick={AXIS_TICK} tickLine={false} axisLine={false} allowDecimals={false} />
          <Tooltip {...TOOLTIP_STYLE} cursor={{ fill: 'rgba(255,255,255,0.04)' }} />
          <Bar dataKey="committedPoints" name="Committed" fill={CHART.committed} radius={[4, 4, 0, 0]} maxBarSize={28} />
          <Bar dataKey="completedPoints" name="Completed" fill={CHART.accent} radius={[4, 4, 0, 0]} maxBarSize={28} />
        </BarChart>
      </ResponsiveContainer>
      <ChartLegend
        items={[
          { label: 'Committed', color: CHART.committed },
          { label: 'Completed', color: CHART.accent },
        ]}
      />
    </>
  );
}

function CfdChart({ kpis }: { kpis: ProjectKpis }) {
  const data = useMemo(
    () => kpis.cfd.map((p) => ({ ...p, label: shortDay(p.date) })),
    [kpis.cfd],
  );
  if (data.length === 0) return <EmptyChart note="No days in range yet." />;
  const series = [
    // stacking order bottom -> top; colors validated as an adjacent set
    { key: 'done', name: 'Done', color: CHART.cfd.done },
    { key: 'review', name: 'Review', color: CHART.cfd.review },
    { key: 'in_progress', name: 'In Progress', color: CHART.cfd.in_progress },
    { key: 'open', name: 'To Do', color: CHART.cfd.open },
  ] as const;
  return (
    <>
      <ResponsiveContainer width="100%" height={230}>
        <AreaChart data={data} margin={{ top: 4, right: 8, bottom: 0, left: -22 }}>
          <CartesianGrid stroke={CHART.grid} vertical={false} />
          <XAxis
            dataKey="label"
            tick={AXIS_TICK}
            tickLine={false}
            axisLine={{ stroke: CHART.grid }}
            interval="preserveStartEnd"
          />
          <YAxis tick={AXIS_TICK} tickLine={false} axisLine={false} allowDecimals={false} />
          <Tooltip {...TOOLTIP_STYLE} />
          {series.map((s) => (
            <Area
              key={s.key}
              dataKey={s.key}
              name={s.name}
              stackId="cfd"
              stroke="var(--surface)"
              strokeWidth={1}
              fill={s.color}
              fillOpacity={0.85}
              type="monotone"
            />
          ))}
        </AreaChart>
      </ResponsiveContainer>
      <ChartLegend items={series.map((s) => ({ label: s.name, color: s.color }))} />
    </>
  );
}

function ThroughputChart({ kpis }: { kpis: ProjectKpis }) {
  const data = useMemo(
    () => kpis.throughput.map((p) => ({ ...p, label: shortDay(p.weekStart) })),
    [kpis.throughput],
  );
  if (data.length === 0 || data.every((d) => d.count === 0)) {
    return <EmptyChart note="No completions in range — throughput lands here." />;
  }
  return (
    <ResponsiveContainer width="100%" height={230}>
      <BarChart data={data} margin={{ top: 4, right: 8, bottom: 0, left: -22 }}>
        <CartesianGrid stroke={CHART.grid} vertical={false} />
        <XAxis dataKey="label" tick={AXIS_TICK} tickLine={false} axisLine={{ stroke: CHART.grid }} />
        <YAxis tick={AXIS_TICK} tickLine={false} axisLine={false} allowDecimals={false} />
        <Tooltip {...TOOLTIP_STYLE} cursor={{ fill: 'rgba(255,255,255,0.04)' }} />
        <Bar dataKey="count" name="Tasks completed" fill={CHART.accent} radius={[4, 4, 0, 0]} maxBarSize={30} />
      </BarChart>
    </ResponsiveContainer>
  );
}

function WipBars({ kpis, members }: { kpis: ProjectKpis; members: ProjectMember[] }) {
  if (kpis.wip.length === 0) {
    return <EmptyChart note="No work in progress right now." />;
  }
  const max = Math.max(1, ...kpis.wip.map((w) => w.count));
  const nameOf = (id: string | null) =>
    id
      ? (members.find((m) => m.userId === id)?.displayName ??
        members.find((m) => m.userId === id)?.email ??
        'Former member')
      : 'Unassigned';
  return (
    <div className="flex flex-col gap-1.5 py-1">
      {kpis.wip.map((w) => (
        <div key={w.assigneeId ?? 'unassigned'} className="flex items-center gap-2 text-xs">
          <span className="w-28 shrink-0 truncate text-right text-muted">{nameOf(w.assigneeId)}</span>
          <div className="h-4 flex-1 rounded-sm bg-canvas">
            <div
              className="h-full rounded-sm"
              style={{ width: `${(w.count / max) * 100}%`, background: CHART.accent }}
            />
          </div>
          <span className="w-5 shrink-0 tabular-nums text-muted">{w.count}</span>
        </div>
      ))}
      <p className="mt-1 text-[11px] text-faint">In Progress + Review, current</p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Per-label ("subproject") progress — client-side rollup, no sprint required.
// See docs/superpowers/specs/2026-08-04-label-progress-design.md.
// ---------------------------------------------------------------------------

interface LabelProgressRow {
  /** Label id, or the 'unlabeled' sentinel — both are valid LabelFilter values. */
  key: LabelFilter;
  name: string;
  color: string | null;
  total: number;
  done: number;
  inProgress: number;
  percent: number | null;
}

function labelProgressRow(
  key: LabelFilter,
  name: string,
  color: string | null,
  tasks: ProjectTask[],
): LabelProgressRow {
  const done = tasks.filter((t) => t.status === 'done').length;
  const inProgress = tasks.filter((t) => t.status === 'in_progress' || t.status === 'review').length;
  const total = tasks.length;
  return { key, name, color, total, done, inProgress, percent: total === 0 ? null : Math.round((done / total) * 100) };
}

function computeLabelProgress(backlog: ProjectTask[], labels: ProjectLabel[]): LabelProgressRow[] {
  // Subtasks excluded from counts (children never count toward top-level
  // totals — CLAUDE.md); wontdo excluded from both numerator and denominator
  // (treated as out-of-scope, not as done — see spec's flagged decision).
  const scoped = backlog.filter((t) => !t.parentTaskId && t.status !== 'wontdo');

  const rows = [...labels]
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((l) => labelProgressRow(l.id, l.name, l.color, filterTasksByLabel(scoped, l.id)));

  const unlabeled = filterTasksByLabel(scoped, 'unlabeled');
  if (unlabeled.length > 0) {
    rows.push(labelProgressRow('unlabeled', 'Unlabeled', null, unlabeled));
  }
  return rows;
}

function LabelProgressSection({
  backlog,
  labels,
  labelFilter,
  onSelectLabel,
}: {
  backlog: ProjectTask[];
  labels: ProjectLabel[];
  labelFilter: LabelFilter;
  onSelectLabel: (filter: LabelFilter) => void;
}) {
  const rows = useMemo(() => computeLabelProgress(backlog, labels), [backlog, labels]);
  if (labels.length === 0) return null;

  return (
    <ChartCard title="Progress per label" subtitle="done / total, excluding subtasks and won't-do — no sprint required">
      <div className="flex flex-col gap-1.5 py-1">
        {rows.map((row) => {
          const color = labelColorOf({ color: row.color });
          const active = labelFilter === row.key;
          return (
            <button
              key={row.key}
              onClick={() => onSelectLabel(row.key)}
              title={`Filter board/backlog to ${row.name}`}
              className={`flex items-center gap-2 rounded px-1.5 py-1 text-left text-xs transition-colors ${
                active ? 'bg-surface-hover' : 'hover:bg-surface-hover'
              }`}
            >
              <span className="flex w-28 shrink-0 items-center gap-1.5 truncate text-muted">
                <LabelDot color={color} />
                <span className="truncate">{row.name}</span>
              </span>
              <div className="h-4 flex-1 rounded-sm bg-canvas">
                <div
                  className="h-full rounded-sm"
                  style={{ width: `${row.percent ?? 0}%`, background: color }}
                />
              </div>
              <span className="w-14 shrink-0 tabular-nums text-right text-muted">
                {row.done}/{row.total}
              </span>
              <span className="w-9 shrink-0 tabular-nums text-right text-faint">
                {row.percent === null ? '—' : `${row.percent}%`}
              </span>
            </button>
          );
        })}
      </div>
    </ChartCard>
  );
}

// ---------------------------------------------------------------------------
// Dashboard
// ---------------------------------------------------------------------------

export function ProjectDashboard({
  projectId,
  members,
  leadUserId,
  selectedSprint,
  labelFilter,
  onSelectLabel,
}: {
  projectId: string;
  members: ProjectMember[];
  leadUserId: string | null;
  selectedSprint: ApiSprint | null;
  /** Shared with Board/Backlog/LabelSwitcher — one source of truth for the selected label. */
  labelFilter: LabelFilter;
  onSelectLabel: (filter: LabelFilter) => void;
}) {
  const [rangeKey, setRangeKey] = useState<RangeKey>('sprint');
  const range = useMemo(() => rangeFor(rangeKey), [rangeKey]);
  const { data: kpis, isLoading, error } = useProjectKpis(projectId, selectedSprint?.id, range);
  const { data: backlog } = useBacklog(projectId);
  const { data: labels } = useProjectLabels(projectId);
  const refresh = useRefreshStats();

  if (error) {
    return <p className="px-1 py-8 text-sm text-danger">Could not load project KPIs.</p>;
  }
  if (isLoading || !kpis) {
    return <p className="px-1 py-8 text-sm text-faint">Loading dashboard…</p>;
  }

  const sprintLabel = kpis.sprint ? kpis.sprint.name : 'No sprint';

  return (
    <div className="min-h-0 flex-1 overflow-y-auto pb-6">
      {/* filter row */}
      <div className="mb-2.5 flex flex-wrap items-center gap-2">
        <PresetPills
          options={[
            { key: 'sprint', label: 'This sprint' },
            { key: '4w', label: 'Last 4 weeks' },
            { key: 'quarter', label: 'This quarter' },
          ]}
          value={rangeKey}
          onChange={setRangeKey}
        />
        <span className="text-xs text-faint">
          {sprintLabel} · {shortDay(kpis.from.slice(0, 10))} – {shortDay(kpis.to.slice(0, 10))}
        </span>
        <div className="ml-auto">
          <CacheChip
            computedAt={kpis.cached.computedAt}
            onRefresh={() => refresh.mutate()}
            refreshing={refresh.isPending}
          />
        </div>
      </div>

      {/* per-label progress — no sprint required, so it's the first real content */}
      <div className="mb-2.5">
        <LabelProgressSection
          backlog={backlog ?? []}
          labels={labels ?? []}
          labelFilter={labelFilter}
          onSelectLabel={onSelectLabel}
        />
      </div>

      {/* headline tiles */}
      <div className="grid grid-cols-2 gap-2.5 md:grid-cols-3 xl:grid-cols-6">
        <StatTile
          label="Cycle time (avg)"
          value={kpis.cycleTime.count > 0 ? fmtHours(kpis.cycleTime.avgHours) : '—'}
          sub={
            kpis.cycleTime.count > 0
              ? `median ${fmtHours(kpis.cycleTime.medianHours)} · ${kpis.cycleTime.count} tasks`
              : 'in progress → done'
          }
        />
        <StatTile
          label="Lead time (avg)"
          value={kpis.leadTime.count > 0 ? fmtHours(kpis.leadTime.avgHours) : '—'}
          sub={
            kpis.leadTime.count > 0
              ? `median ${fmtHours(kpis.leadTime.medianHours)} · ${kpis.leadTime.count} tasks`
              : 'created → done'
          }
        />
        <StatTile
          label="Throughput"
          value={kpis.throughput.reduce((a, t) => a + t.count, 0)}
          sub="completed in range"
        />
        <StatTile
          label="Overdue"
          value={
            <span className={kpis.overdueCount > 0 ? 'text-overdue' : undefined}>
              {kpis.overdueCount}
            </span>
          }
          sub="open past due, project-wide"
        />
        <StatTile
          label="Scope added"
          value={kpis.scope.scopeAddedCount}
          sub={`${kpis.scope.scopeAddedPoints} pts after sprint start`}
        />
        <StatTile
          label="Carried over"
          value={kpis.scope.carriedInCount}
          sub="moved in from another sprint"
        />
      </div>

      {/* burndown + velocity */}
      <div className="mt-2.5 grid grid-cols-1 gap-2.5 xl:grid-cols-2">
        <ChartCard
          title="Sprint burndown"
          subtitle={`${sprintLabel} · remaining estimate points vs ideal`}
        >
          <BurndownChart kpis={kpis} />
        </ChartCard>
        <ChartCard title="Velocity" subtitle="points per completed sprint (last 5)">
          <VelocityChart kpis={kpis} />
        </ChartCard>
      </div>

      {/* CFD + throughput */}
      <div className="mt-2.5 grid grid-cols-1 gap-2.5 xl:grid-cols-2">
        <ChartCard title="Cumulative flow" subtitle="tasks per status per day — widening bands are bottlenecks">
          <CfdChart kpis={kpis} />
        </ChartCard>
        <ChartCard title="Throughput" subtitle="tasks completed per week">
          <ThroughputChart kpis={kpis} />
        </ChartCard>
      </div>

      {/* WIP + heatmap */}
      <div className="mt-2.5 grid grid-cols-1 gap-2.5 xl:grid-cols-2">
        <ChartCard title="WIP per assignee" subtitle="who is carrying how much right now">
          <WipBars kpis={kpis} members={members} />
        </ChartCard>
        <ChartCard title="Assignee × Status" subtitle="load heatmap for the selected scope">
          <AssigneeStatusHeatmap rows={kpis.assigneeStatus} members={members} />
        </ChartCard>
      </div>

      {/* matrices */}
      <div className="mt-2.5 grid grid-cols-1 gap-2.5 xl:grid-cols-2">
        <ChartCard title="Effort × Impact" subtitle="open backlog by estimate points and priority">
          <EffortImpactMatrix backlog={backlog ?? []} />
        </ChartCard>
        <ChartCard title="RACI" subtitle="who does what across the workflow">
          <RaciMatrix kpis={kpis} members={members} leadUserId={leadUserId} />
        </ChartCard>
      </div>
    </div>
  );
}
