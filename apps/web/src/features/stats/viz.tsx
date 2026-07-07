/**
 * Shared visualization primitives for the Phase 6 dashboards (§10.2 tokens).
 *
 * Chart color system (validated with the dataviz palette checker against the
 * dark card surface #242424):
 * - single-series marks ride the app accent (#4772FA);
 * - the 4-status CFD stack uses the CVD-validated set below in the exact
 *   stacking order done→review→in_progress→open (worst adjacent ΔE 41, all
 *   ≥3:1 on the surface);
 * - sequential magnitude (heatmap) is ONE hue: accent at stepped opacity with
 *   direct value labels for relief;
 * - text never wears series colors — labels stay in the text tokens.
 */
import type { ReactNode } from 'react';
import { ArrowDownRight, ArrowUpRight, Minus } from 'lucide-react';

// -- palette ---------------------------------------------------------------

export const CHART = {
  accent: '#4772FA',
  amber: '#c98500',
  grid: 'var(--border)',
  tick: 'var(--text-muted)',
  /** CFD statuses, validated as an ordered set on #242424. */
  cfd: {
    done: '#199e70',
    review: '#c98500',
    in_progress: '#3987e5',
    open: '#d55181',
  },
  /** committed (context) vs completed (data) for velocity bars. */
  committed: '#5c5c5c',
} as const;

/** Recharts axis-tick styling shared by every chart. */
export const AXIS_TICK = { fill: 'var(--text-muted)', fontSize: 11 } as const;

/** Recharts tooltip surface styled to the §10.2 popover tokens. */
export const TOOLTIP_STYLE = {
  contentStyle: {
    background: 'var(--surface)',
    border: '1px solid var(--border)',
    borderRadius: 8,
    fontSize: 12,
    color: 'var(--text)',
  },
  labelStyle: { color: 'var(--text-muted)', fontSize: 11 },
  itemStyle: { color: 'var(--text)', fontSize: 12 },
} as const;

// -- formatting ------------------------------------------------------------

export function fmtPct(rate: number): string {
  return `${Math.round(rate * 100)}%`;
}

export function fmtDurationSec(totalSec: number): string {
  const h = Math.floor(totalSec / 3600);
  const m = Math.round((totalSec % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

export function fmtHours(hours: number): string {
  if (hours >= 48) return `${(hours / 24).toFixed(1)}d`;
  if (hours >= 1) return `${hours.toFixed(1)}h`;
  return `${Math.round(hours * 60)}m`;
}

export function shortDay(dateKey: string): string {
  // 2026-07-04 -> "Jul 4"
  const d = new Date(`${dateKey}T00:00:00`);
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

// -- building blocks --------------------------------------------------------

export function TrendArrow({ now, prev }: { now: number; prev: number }) {
  if (prev === now)
    return (
      <span className="inline-flex items-center gap-0.5 text-xs text-faint">
        <Minus size={12} /> 0%
      </span>
    );
  const up = now > prev;
  const delta = prev > 0 ? Math.round(((now - prev) / prev) * 100) : 100;
  return (
    <span
      className={`inline-flex items-center gap-0.5 text-xs ${up ? 'text-success' : 'text-danger'}`}
      title={`vs prior period: ${prev}`}
    >
      {up ? <ArrowUpRight size={12} /> : <ArrowDownRight size={12} />}
      {Math.abs(delta)}%
    </span>
  );
}

export function StatTile({
  label,
  value,
  sub,
  trend,
}: {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  trend?: { now: number; prev: number };
}) {
  return (
    <div className="rounded bg-surface px-4 py-3">
      <div className="flex items-baseline gap-2">
        <span className="text-xl font-semibold text-text">{value}</span>
        {trend && <TrendArrow now={trend.now} prev={trend.prev} />}
      </div>
      <div className="mt-0.5 text-xs text-muted">{label}</div>
      {sub && <div className="mt-1 text-xs text-faint">{sub}</div>}
    </div>
  );
}

export function ChartCard({
  title,
  subtitle,
  children,
  className,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={`flex min-w-0 flex-col rounded bg-surface p-4 ${className ?? ''}`}>
      <div className="mb-3">
        <h3 className="text-sm font-semibold text-text">{title}</h3>
        {subtitle && <p className="mt-0.5 text-xs text-faint">{subtitle}</p>}
      </div>
      <div className="min-h-0 flex-1">{children}</div>
    </div>
  );
}

export function EmptyChart({ note }: { note: string }) {
  return (
    <div className="flex h-full min-h-[160px] items-center justify-center text-center text-xs text-faint">
      {note}
    </div>
  );
}

/**
 * HTML legend row (identity for >=2 series). Deliberately NOT recharts'
 * <Legend/>: inside a ResponsiveContainer that component triggers a
 * re-measure loop in grid layouts that collapses the svg to 10x10.
 */
export function ChartLegend({
  items,
}: {
  items: { label: string; color: string; dashed?: boolean }[];
}) {
  return (
    <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1">
      {items.map((i) => (
        <span key={i.label} className="inline-flex items-center gap-1.5 text-[11px] text-muted">
          {i.dashed ? (
            <span
              className="inline-block w-4 border-t-2 border-dashed"
              style={{ borderColor: i.color }}
            />
          ) : (
            <span
              className="inline-block h-2.5 w-2.5 rounded-sm"
              style={{ background: i.color }}
            />
          )}
          {i.label}
        </span>
      ))}
    </div>
  );
}

/** One row of preset pills (date ranges, filters). */
export function PresetPills<T extends string>({
  options,
  value,
  onChange,
}: {
  options: { key: T; label: string }[];
  value: T;
  onChange: (key: T) => void;
}) {
  return (
    <div className="flex gap-1 rounded bg-surface p-1">
      {options.map((o) => (
        <button
          key={o.key}
          onClick={() => onChange(o.key)}
          className={`h-7 rounded px-3 text-xs transition-colors ${
            value === o.key ? 'bg-accent text-white' : 'text-muted hover:text-text'
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** "cached 4m ago" chip + refresh action for the rollup cache. */
export function CacheChip({
  computedAt,
  onRefresh,
  refreshing,
}: {
  computedAt: string | null;
  onRefresh: () => void;
  refreshing: boolean;
}) {
  const age = computedAt
    ? Math.max(0, Math.round((Date.now() - new Date(computedAt).getTime()) / 60000))
    : null;
  return (
    <button
      onClick={onRefresh}
      disabled={refreshing}
      title="Recompute cached rollups now"
      className="flex h-7 items-center gap-1.5 rounded border border-border px-2.5 text-xs text-muted hover:bg-surface-hover hover:text-text disabled:opacity-50"
    >
      <span className={`h-1.5 w-1.5 rounded-full ${computedAt ? 'bg-success' : 'bg-faint'}`} />
      {refreshing ? 'Refreshing…' : age === null ? 'No rollup yet' : `Rollup ${age}m ago`}
    </button>
  );
}
