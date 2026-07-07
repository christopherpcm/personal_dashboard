/**
 * 14-day focus-time bar sparkline — hand-rolled SVG, no chart lib (plan.md
 * §6.7). Takes the day-bucketed stats trend, aligns it to the trailing 14
 * local days (gaps → zero), and draws one accent bar per day.
 */
import { format, subDays } from 'date-fns';

import type { FocusTrendPoint } from './types';

const DAYS = 14;
const W = 280;
const H = 64;
const GAP = 3;

export function FocusSparkline({ trend }: { trend: FocusTrendPoint[] }) {
  const byDate = new Map(trend.map((p) => [p.bucketStart, p.totalSec]));
  const today = new Date();

  const days = Array.from({ length: DAYS }, (_, i) => {
    const d = subDays(today, DAYS - 1 - i);
    const iso = format(d, 'yyyy-MM-dd');
    return { iso, label: format(d, 'd MMM'), sec: byDate.get(iso) ?? 0 };
  });

  const max = Math.max(1, ...days.map((d) => d.sec));
  const barW = (W - GAP * (DAYS - 1)) / DAYS;

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      width="100%"
      height={H}
      role="img"
      aria-label="Focus time, last 14 days"
      preserveAspectRatio="none"
    >
      {days.map((d, i) => {
        const h = d.sec > 0 ? Math.max(2, (d.sec / max) * (H - 6)) : 0;
        const x = i * (barW + GAP);
        const min = Math.round(d.sec / 60);
        return (
          <g key={d.iso}>
            <rect x={x} y={0} width={barW} height={H} fill="var(--surface)" rx={2} />
            {h > 0 && (
              <rect
                x={x}
                y={H - h}
                width={barW}
                height={h}
                fill="var(--accent)"
                rx={2}
              >
                <title>{`${d.label}: ${min} min`}</title>
              </rect>
            )}
          </g>
        );
      })}
    </svg>
  );
}
