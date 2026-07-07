/**
 * /stats — personal productivity dashboard (plan.md §9 Personal, §10 tokens).
 * Stat tiles (completed today/week/period with trend), completion + on-time
 * rates, overdue aging, completed-per-day bars with a 7-day trend line
 * (Recharts), focus + habit summary cards, and the composite achievement
 * score. Data: GET /v1/stats/personal; cached rollups via the refresh chip.
 */
import { useMemo, useState } from 'react';
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

import { useAuth } from '../../auth/AuthContext';
import { OfflineBanner } from '../../components/OfflineBanner';
import { IconRail } from '../../components/rail/IconRail';
import { Sidebar } from '../../components/sidebar/Sidebar';
import { useWorkspaceStore } from '../../store/workspaceStore';
import { usePersonalStats, useRefreshStats } from './api';
import type { PersonalStats } from './types';
import {
  AXIS_TICK,
  CacheChip,
  CHART,
  ChartCard,
  EmptyChart,
  fmtDurationSec,
  fmtPct,
  PresetPills,
  shortDay,
  StatTile,
  TOOLTIP_STYLE,
  TrendArrow,
} from './viz';

type RangeKey = '7d' | '30d' | '90d';
const RANGE_DAYS: Record<RangeKey, number> = { '7d': 7, '30d': 30, '90d': 90 };

/** 7-day trailing moving average for the trend line. */
function withMovingAvg(perDay: PersonalStats['tasks']['perDay']) {
  return perDay.map((p, i) => {
    const window = perDay.slice(Math.max(0, i - 6), i + 1);
    const avg = window.reduce((a, w) => a + w.completed, 0) / window.length;
    return { ...p, label: shortDay(p.date), avg: Math.round(avg * 100) / 100 };
  });
}

function CompletedPerDayChart({ stats }: { stats: PersonalStats }) {
  const data = useMemo(() => withMovingAvg(stats.tasks.perDay), [stats]);
  if (data.every((d) => d.completed === 0)) {
    return <EmptyChart note="No completions in this range yet — finished tasks land here." />;
  }
  const tickEvery = Math.max(1, Math.floor(data.length / 10));
  return (
    <ResponsiveContainer width="100%" height={220}>
      <ComposedChart data={data} margin={{ top: 4, right: 8, bottom: 0, left: -22 }}>
        <CartesianGrid stroke={CHART.grid} strokeDasharray="0" vertical={false} />
        <XAxis
          dataKey="label"
          tick={AXIS_TICK}
          tickLine={false}
          axisLine={{ stroke: CHART.grid }}
          interval={tickEvery - 1}
        />
        <YAxis tick={AXIS_TICK} tickLine={false} axisLine={false} allowDecimals={false} />
        <Tooltip {...TOOLTIP_STYLE} cursor={{ fill: 'rgba(255,255,255,0.04)' }} />
        <Bar
          dataKey="completed"
          name="Completed"
          fill={CHART.accent}
          radius={[4, 4, 0, 0]}
          maxBarSize={26}
        />
        <Line
          dataKey="avg"
          name="7-day average"
          stroke={CHART.amber}
          strokeWidth={2}
          dot={false}
          type="monotone"
        />
      </ComposedChart>
    </ResponsiveContainer>
  );
}

function AgingBars({ aging }: { aging: PersonalStats['tasks']['aging'] }) {
  const max = Math.max(1, ...aging.map((a) => a.count));
  return (
    <div className="flex flex-col gap-1.5">
      {aging.map((a) => (
        <div key={a.bucket} className="flex items-center gap-2 text-xs">
          <span className="w-10 shrink-0 text-right text-faint">{a.bucket}</span>
          <div className="h-3.5 flex-1 rounded-sm bg-canvas">
            <div
              className="h-full rounded-sm"
              style={{
                width: `${(a.count / max) * 100}%`,
                background: a.count > 0 ? 'var(--overdue)' : 'transparent',
                opacity: 0.85,
              }}
            />
          </div>
          <span className="w-5 shrink-0 tabular-nums text-muted">{a.count}</span>
        </div>
      ))}
    </div>
  );
}

function ScoreRing({ score }: { score: number }) {
  const R = 44;
  const stroke = 7;
  const r = R - stroke;
  const c = 2 * Math.PI * r;
  const clamped = Math.min(100, Math.max(0, score));
  return (
    <div className="relative" style={{ width: R * 2, height: R * 2 }}>
      <svg width={R * 2} height={R * 2} className="-rotate-90">
        <circle cx={R} cy={R} r={r} fill="none" stroke="var(--bg)" strokeWidth={stroke} />
        <circle
          cx={R}
          cy={R}
          r={r}
          fill="none"
          stroke={CHART.accent}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - clamped / 100)}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-2xl font-semibold text-text">{score}</span>
        <span className="text-[10px] uppercase tracking-wide text-faint">score</span>
      </div>
    </div>
  );
}

function DashboardBody({ days }: { days: number }) {
  const { data: stats, isLoading, error } = usePersonalStats(days);
  const refresh = useRefreshStats();

  if (error) {
    return <p className="px-1 py-8 text-sm text-danger">Could not load statistics.</p>;
  }
  if (isLoading || !stats) {
    return <p className="px-1 py-8 text-sm text-faint">Loading statistics…</p>;
  }

  const perDay = stats.tasks.perDay;
  const today = perDay[perDay.length - 1];
  const week = perDay.slice(-7).reduce((a, p) => a + p.completed, 0);

  return (
    <>
      <div className="mb-3 flex items-center justify-end">
        <CacheChip
          computedAt={stats.cached.computedAt}
          onRefresh={() => refresh.mutate()}
          refreshing={refresh.isPending}
        />
      </div>

      {/* tiles */}
      <div className="grid grid-cols-2 gap-2.5 md:grid-cols-3 xl:grid-cols-6">
        <StatTile label="Completed today" value={today?.completed ?? 0} />
        <StatTile label="Completed · 7 days" value={week} />
        <StatTile
          label={`Completed · ${days} days`}
          value={stats.tasks.completed}
          trend={{ now: stats.tasks.completed, prev: stats.tasks.completedPrev }}
        />
        <StatTile
          label="Completion rate"
          value={fmtPct(stats.tasks.completionRate)}
          sub="completed ÷ (completed + overdue)"
        />
        <StatTile
          label="On-time rate"
          value={fmtPct(stats.tasks.onTimeRate)}
          sub="of completions with a due date"
        />
        <StatTile
          label="Overdue now"
          value={
            <span className={stats.tasks.overdueOpen > 0 ? 'text-overdue' : undefined}>
              {stats.tasks.overdueOpen}
            </span>
          }
        />
      </div>

      {/* completed per day + achievement */}
      <div className="mt-2.5 grid grid-cols-1 gap-2.5 xl:grid-cols-3">
        <ChartCard
          title="Completed per day"
          subtitle="bars: daily completions · line: 7-day average"
          className="xl:col-span-2"
        >
          <CompletedPerDayChart stats={stats} />
        </ChartCard>
        <ChartCard title="Achievement" subtitle="composite of completion, punctuality, habits, focus">
          <div className="flex h-full items-center gap-5 px-1">
            <ScoreRing score={stats.achievementScore} />
            <div className="flex flex-col gap-1 text-xs text-muted">
              <span>Completion {fmtPct(stats.tasks.completionRate)}</span>
              <span>On-time {fmtPct(stats.tasks.onTimeRate)}</span>
              <span>Habits {fmtPct(stats.habits.adherence)}</span>
              <span>Focus {fmtDurationSec(stats.focus.totalSec)}</span>
            </div>
          </div>
        </ChartCard>
      </div>

      {/* focus / habits / overdue aging */}
      <div className="mt-2.5 grid grid-cols-1 gap-2.5 md:grid-cols-3">
        <ChartCard title="Focus" subtitle={`last ${days} days`}>
          <div className="flex flex-col gap-2 text-sm text-text">
            <div className="flex items-baseline gap-2">
              <span className="text-xl font-semibold">{fmtDurationSec(stats.focus.totalSec)}</span>
              <TrendArrow now={stats.focus.totalSec} prev={stats.focus.prevTotalSec} />
            </div>
            <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs text-muted">
              <span>{stats.focus.sessions} sessions</span>
              <span>avg {fmtDurationSec(stats.focus.avgSessionSec)}</span>
              <span>{stats.focus.pomoCount} pomos</span>
              <span>
                {stats.focus.pomoCount > 0 ? fmtPct(stats.focus.pomoCompletionRate) : '—'} pomo
                completion
              </span>
            </div>
          </div>
        </ChartCard>
        <ChartCard title="Habits" subtitle={`adherence over ${days} days`}>
          <div className="flex flex-col gap-2 text-sm text-text">
            <div className="text-xl font-semibold">
              {stats.habits.activeHabits > 0 ? fmtPct(stats.habits.adherence) : '—'}
            </div>
            <div className="flex flex-col gap-1 text-xs text-muted">
              <span>{stats.habits.activeHabits} active habits</span>
              <span>
                Longest streak: {stats.habits.longestStreak} {stats.habits.streakUnit}
              </span>
            </div>
          </div>
        </ChartCard>
        <ChartCard title="Overdue aging" subtitle="open tasks past due, by age">
          {stats.tasks.overdueOpen === 0 ? (
            <EmptyChart note="Nothing overdue. Keep it that way." />
          ) : (
            <AgingBars aging={stats.tasks.aging} />
          )}
        </ChartCard>
      </div>
    </>
  );
}

export function StatsPage() {
  const { offline } = useAuth();
  const workspaceReady = useWorkspaceStore((s) => s.activeWorkspaceId !== null);
  const [range, setRange] = useState<RangeKey>('30d');

  return (
    <div className="flex h-full flex-col">
      {offline && <OfflineBanner />}
      <div className="flex min-h-0 flex-1">
        <IconRail />
        <Sidebar />
        <main className="min-w-0 flex-1 overflow-y-auto bg-canvas">
          <div className="mx-auto w-full max-w-6xl px-5 py-4">
            <div className="mb-3 flex items-center gap-3">
              <h1 className="text-lg font-semibold text-text">Statistics</h1>
              <div className="ml-auto">
                <PresetPills
                  options={[
                    { key: '7d', label: 'Last 7 days' },
                    { key: '30d', label: 'Last 30 days' },
                    { key: '90d', label: 'Last 90 days' },
                  ]}
                  value={range}
                  onChange={setRange}
                />
              </div>
            </div>
            {workspaceReady ? (
              <DashboardBody days={RANGE_DAYS[range]} />
            ) : (
              <p className="py-8 text-sm text-faint">Loading workspace…</p>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}
