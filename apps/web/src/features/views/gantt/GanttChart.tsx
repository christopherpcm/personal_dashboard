/**
 * Gantt-lite day-grid (plan.md §6.3 Timeline + §7.4 Task Timeline): pure CSS
 * grid + pointer math — no chart library. Bars span start→end day cells;
 * dragging a bar moves it whole days, dragging an edge resizes it; a vertical
 * accent line marks today. Optional dependency connectors render as
 * informational SVG elbows between bars (not a scheduling solver).
 */
import { AlertTriangle } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { addDays, differenceInCalendarDays, format, isSameDay, startOfDay } from 'date-fns';

import { useBreakpoint } from '../../../lib/useBreakpoint';

export interface GanttItem {
  id: string;
  title: string;
  /** Day the bar starts (null → single-day bar at `end`). */
  start: Date | null;
  /** Day the bar ends (inclusive). Required to render a bar. */
  end: Date | null;
  color: string;
  done?: boolean;
  /** Render a warning marker (e.g. task outside the sprint window, §7.4). */
  flagged?: boolean;
  flagTitle?: string;
}

export interface GanttDependency {
  fromId: string;
  toId: string;
}

export type GanttCommit =
  | { kind: 'move'; startDay: Date | null; endDay: Date }
  | { kind: 'resize-start'; startDay: Date }
  | { kind: 'resize-end'; endDay: Date };

const DAY_W = 70;
const ROW_H = 36;
/** Sticky task-label column width — narrowed on phone (plan Phase 4, Task 4.3). */
const LABEL_W_DESKTOP = 220;
const LABEL_W_PHONE = 120;

interface DragState {
  itemId: string;
  mode: 'move' | 'resize-start' | 'resize-end';
  originX: number;
  /** Live day delta while dragging (rendered as a transform). */
  delta: number;
}

interface BarGeom {
  item: GanttItem;
  row: number;
  /** Day index of the bar start/end within the range (inclusive). */
  startIdx: number;
  endIdx: number;
  hasExplicitStart: boolean;
}

export function GanttChart({
  items,
  from,
  to,
  dependencies = [],
  onCommit,
  onOpen,
  onRemoveDependency,
  readOnlyIds,
}: {
  items: GanttItem[];
  /** Inclusive day range of the grid. */
  from: Date;
  to: Date;
  dependencies?: GanttDependency[];
  onCommit: (id: string, commit: GanttCommit) => void;
  onOpen?: (id: string) => void;
  /** When set, clicking a connector offers removal (project timeline). */
  onRemoveDependency?: (dep: GanttDependency) => void;
  readOnlyIds?: ReadonlySet<string>;
}) {
  const { isPhone } = useBreakpoint();
  const LABEL_W = isPhone ? LABEL_W_PHONE : LABEL_W_DESKTOP;
  const rangeStart = startOfDay(from);
  const dayCount = differenceInCalendarDays(startOfDay(to), rangeStart) + 1;
  const days = useMemo(
    () => Array.from({ length: dayCount }, (_, i) => addDays(rangeStart, i)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rangeStart.getTime(), dayCount],
  );
  const [drag, setDrag] = useState<DragState | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  const clampIdx = (i: number) => Math.max(0, Math.min(dayCount - 1, i));

  const geoms: BarGeom[] = useMemo(() => {
    return items
      .filter((it) => it.end !== null)
      .map((it, row) => {
        const endIdx = clampIdx(differenceInCalendarDays(startOfDay(it.end as Date), rangeStart));
        const startIdx = it.start
          ? clampIdx(differenceInCalendarDays(startOfDay(it.start), rangeStart))
          : endIdx;
        return {
          item: it,
          row,
          startIdx: Math.min(startIdx, endIdx),
          endIdx: Math.max(startIdx, endIdx),
          hasExplicitStart: it.start !== null,
        };
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, rangeStart.getTime(), dayCount]);

  const geomById = useMemo(() => new Map(geoms.map((g) => [g.item.id, g])), [geoms]);

  const today = new Date();
  const todayIdx = differenceInCalendarDays(startOfDay(today), rangeStart);
  const todayVisible = todayIdx >= 0 && todayIdx < dayCount;

  function beginDrag(
    e: ReactPointerEvent,
    itemId: string,
    mode: DragState['mode'],
  ) {
    if (readOnlyIds?.has(itemId)) return;
    e.preventDefault();
    e.stopPropagation();
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    setDrag({ itemId, mode, originX: e.clientX, delta: 0 });
  }

  function onPointerMove(e: ReactPointerEvent) {
    if (!drag) return;
    const delta = Math.round((e.clientX - drag.originX) / DAY_W);
    if (delta !== drag.delta) setDrag({ ...drag, delta });
  }

  function onPointerUp() {
    if (!drag) return;
    const g = geomById.get(drag.itemId);
    setDrag(null);
    if (!g || drag.delta === 0) return;

    if (drag.mode === 'move') {
      const endDay = days[clampIdx(g.endIdx + drag.delta)] as Date;
      const startDay = g.hasExplicitStart
        ? (days[clampIdx(g.startIdx + drag.delta)] as Date)
        : null;
      onCommit(g.item.id, { kind: 'move', startDay, endDay });
    } else if (drag.mode === 'resize-start') {
      const idx = clampIdx(Math.min(g.startIdx + drag.delta, g.endIdx));
      onCommit(g.item.id, { kind: 'resize-start', startDay: days[idx] as Date });
    } else {
      const idx = clampIdx(Math.max(g.endIdx + drag.delta, g.startIdx));
      onCommit(g.item.id, { kind: 'resize-end', endDay: days[idx] as Date });
    }
  }

  /** Live geometry for rendering (applies the in-flight drag delta). */
  function liveGeom(g: BarGeom): { startIdx: number; endIdx: number } {
    if (!drag || drag.itemId !== g.item.id) return g;
    if (drag.mode === 'move') {
      return {
        startIdx: clampIdx(g.startIdx + drag.delta),
        endIdx: clampIdx(g.endIdx + drag.delta),
      };
    }
    if (drag.mode === 'resize-start') {
      return { startIdx: clampIdx(Math.min(g.startIdx + drag.delta, g.endIdx)), endIdx: g.endIdx };
    }
    return { startIdx: g.startIdx, endIdx: clampIdx(Math.max(g.endIdx + drag.delta, g.startIdx)) };
  }

  const gridW = dayCount * DAY_W;
  const gridH = geoms.length * ROW_H;

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-md border border-border">
      {/* Height-bounded on phone so the grid scrolls inside itself rather than
          stretching the page when the flex parent has no definite height. */}
      <div
        ref={scrollRef}
        className={`min-h-0 flex-1 overflow-auto ${isPhone ? 'max-h-[70dvh]' : ''}`}
      >
        <div style={{ width: LABEL_W + gridW, minWidth: '100%' }}>
          {/* header: month row + day row */}
          <div className="sticky top-0 z-20 flex border-b border-border bg-canvas">
            <div
              className="sticky left-0 z-10 shrink-0 border-r border-border bg-canvas px-3 py-2 text-xs font-medium text-muted"
              style={{ width: LABEL_W }}
            >
              Task
            </div>
            <div className="relative" style={{ width: gridW }}>
              <div className="flex">
                {days.map((d, i) => {
                  const isToday = todayVisible && i === todayIdx;
                  const monthStart = d.getDate() === 1 || i === 0;
                  return (
                    <div
                      key={i}
                      className="flex flex-col items-center border-r border-border/40 py-1"
                      style={{ width: DAY_W }}
                    >
                      <span className="h-4 text-[10px] text-faint">
                        {monthStart ? format(d, 'MMM') : ''}
                      </span>
                      <span
                        className={`flex h-5 w-5 items-center justify-center rounded-full text-[11px] ${
                          isToday ? 'bg-accent font-semibold text-white' : 'text-muted'
                        }`}
                      >
                        {format(d, 'd')}
                      </span>
                      <span className="text-[9px] uppercase text-faint">{format(d, 'EEEEE')}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* body */}
          <div className="flex" onPointerMove={onPointerMove} onPointerUp={onPointerUp}>
            {/* label column */}
            <div
              className="sticky left-0 z-10 shrink-0 border-r border-border bg-canvas"
              style={{ width: LABEL_W }}
            >
              {geoms.map((g) => (
                <button
                  key={g.item.id}
                  onClick={() => onOpen?.(g.item.id)}
                  className="flex w-full items-center gap-1.5 border-b border-border/40 px-3 text-left text-[13px] hover:bg-surface-hover"
                  style={{ height: ROW_H }}
                >
                  <span
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ background: g.item.color }}
                  />
                  <span
                    className={`min-w-0 flex-1 truncate ${
                      g.item.done ? 'text-faint line-through' : 'text-text'
                    }`}
                  >
                    {g.item.title}
                  </span>
                  {g.item.flagged && (
                    <AlertTriangle
                      size={12}
                      className="shrink-0 text-warning"
                      aria-label={g.item.flagTitle ?? 'Outside range'}
                    />
                  )}
                </button>
              ))}
              {geoms.length === 0 && (
                <div className="flex h-24 items-center justify-center px-3 text-xs text-faint">
                  No scheduled tasks in this window
                </div>
              )}
            </div>

            {/* grid + bars */}
            <div className="relative" style={{ width: gridW, height: Math.max(gridH, 96) }}>
              {/* vertical day lines + weekend tint */}
              {days.map((d, i) => (
                <div
                  key={i}
                  className={`absolute top-0 border-r border-border/40 ${
                    d.getDay() === 0 || d.getDay() === 6 ? 'bg-surface/40' : ''
                  }`}
                  style={{ left: i * DAY_W, width: DAY_W, height: '100%' }}
                />
              ))}
              {/* row separators */}
              {geoms.map((_, r) => (
                <div
                  key={r}
                  className="absolute left-0 w-full border-b border-border/40"
                  style={{ top: (r + 1) * ROW_H }}
                />
              ))}
              {/* today line */}
              {todayVisible && (
                <div
                  className="pointer-events-none absolute top-0 z-10 w-px bg-accent"
                  style={{
                    left:
                      todayIdx * DAY_W +
                      Math.floor(
                        (DAY_W * (today.getTime() - startOfDay(today).getTime())) / 86400000,
                      ),
                    height: '100%',
                  }}
                />
              )}

              {/* dependency connectors */}
              {dependencies.length > 0 && (
                <svg
                  className="pointer-events-none absolute left-0 top-0 z-10"
                  width={gridW}
                  height={Math.max(gridH, 96)}
                >
                  {dependencies.map((dep) => {
                    const a = geomById.get(dep.fromId);
                    const b = geomById.get(dep.toId);
                    if (!a || !b) return null;
                    const la = liveGeom(a);
                    const lb = liveGeom(b);
                    const x1 = (la.endIdx + 1) * DAY_W - 4;
                    const y1 = a.row * ROW_H + ROW_H / 2;
                    const x2 = lb.startIdx * DAY_W + 4;
                    const y2 = b.row * ROW_H + ROW_H / 2;
                    const midX = x1 + Math.max(12, (x2 - x1) / 2);
                    const path = `M ${x1} ${y1} L ${midX} ${y1} L ${midX} ${y2} L ${x2 - 5} ${y2}`;
                    return (
                      <g key={`${dep.fromId}->${dep.toId}`}>
                        <path
                          d={path}
                          fill="none"
                          stroke="var(--text-faint)"
                          strokeWidth={1.25}
                          strokeDasharray="3 3"
                        />
                        <polygon
                          points={`${x2},${y2} ${x2 - 6},${y2 - 3.5} ${x2 - 6},${y2 + 3.5}`}
                          fill="var(--text-faint)"
                        />
                        {onRemoveDependency && (
                          <circle
                            cx={midX}
                            cy={(y1 + y2) / 2}
                            r={7}
                            fill="var(--surface)"
                            stroke="var(--border)"
                            className="pointer-events-auto cursor-pointer"
                            onClick={() => onRemoveDependency(dep)}
                          >
                            <title>Remove dependency</title>
                          </circle>
                        )}
                        {onRemoveDependency && (
                          <text
                            x={midX}
                            y={(y1 + y2) / 2 + 3}
                            textAnchor="middle"
                            fontSize={9}
                            fill="var(--text-muted)"
                            className="pointer-events-none select-none"
                          >
                            ×
                          </text>
                        )}
                      </g>
                    );
                  })}
                </svg>
              )}

              {/* bars */}
              {geoms.map((g) => {
                const lg = liveGeom(g);
                const x = lg.startIdx * DAY_W + 2;
                const w = (lg.endIdx - lg.startIdx + 1) * DAY_W - 4;
                const editable = !readOnlyIds?.has(g.item.id);
                const dragging = drag?.itemId === g.item.id;
                return (
                  <div
                    key={g.item.id}
                    className={`group absolute z-[5] flex items-center rounded ${
                      dragging ? 'ring-1 ring-accent' : ''
                    } ${editable ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'} ${
                      g.item.flagged ? 'ring-1 ring-warning' : ''
                    }`}
                    style={{
                      left: x,
                      top: g.row * ROW_H + 6,
                      width: Math.max(w, DAY_W - 4),
                      height: ROW_H - 12,
                      background: `color-mix(in srgb, ${g.item.color} 22%, transparent)`,
                      borderLeft: `3px solid ${g.item.color}`,
                    }}
                    onPointerDown={(e) => beginDrag(e, g.item.id, 'move')}
                    onClick={(e) => {
                      if (!dragging) {
                        e.stopPropagation();
                        onOpen?.(g.item.id);
                      }
                    }}
                    title={g.item.flagged ? g.item.flagTitle : g.item.title}
                  >
                    <span
                      className={`pointer-events-none min-w-0 flex-1 truncate px-1.5 text-[11px] ${
                        g.item.done ? 'text-faint line-through' : 'text-text'
                      }`}
                    >
                      {g.item.title}
                    </span>
                    {editable && (
                      <>
                        <span
                          className="absolute left-0 top-0 h-full w-2 cursor-ew-resize opacity-0 group-hover:opacity-100"
                          onPointerDown={(e) => beginDrag(e, g.item.id, 'resize-start')}
                        >
                          <span className="absolute left-0 top-1/2 h-3 w-1 -translate-y-1/2 rounded bg-text/60" />
                        </span>
                        <span
                          className="absolute right-0 top-0 h-full w-2 cursor-ew-resize opacity-0 group-hover:opacity-100"
                          onPointerDown={(e) => beginDrag(e, g.item.id, 'resize-end')}
                        >
                          <span className="absolute right-0 top-1/2 h-3 w-1 -translate-y-1/2 rounded bg-text/60" />
                        </span>
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
