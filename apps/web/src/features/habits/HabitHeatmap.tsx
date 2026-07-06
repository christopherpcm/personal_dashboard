/**
 * Yearly heatmap: 53 week-columns × 7 weekday-rows of CSS-grid cells (no
 * chart lib). Intensity = accent color scaled by value ÷ quantity goal
 * (goal-less habits: any check-in is full intensity).
 */
import { addDays, format, parseISO, startOfWeek, subWeeks } from 'date-fns';

const WEEKS = 53;
const CELL = 11;

function cellColor(value: number | undefined, goal: number | null): string {
  if (value === undefined || value <= 0) return 'var(--surface)';
  const ratio = goal && goal > 0 ? Math.min(1, value / goal) : 1;
  const alpha = ratio >= 1 ? 0.95 : ratio >= 0.66 ? 0.65 : ratio >= 0.33 ? 0.4 : 0.22;
  return `rgba(71, 114, 250, ${alpha})`;
}

export function HabitHeatmap({
  heatmap,
  goal,
  endDate,
}: {
  heatmap: Record<string, number>;
  goal: number | null;
  endDate: string; // YYYY-MM-DD (today, local)
}) {
  const end = parseISO(endDate);
  // Column 0 starts 52 weeks before the week containing `endDate` (Mon start).
  const gridStart = subWeeks(startOfWeek(end, { weekStartsOn: 1 }), WEEKS - 1);

  const cells: { key: string; color: string; title: string; hidden: boolean }[] = [];
  for (let week = 0; week < WEEKS; week += 1) {
    for (let day = 0; day < 7; day += 1) {
      const date = addDays(gridStart, week * 7 + day);
      const iso = format(date, 'yyyy-MM-dd');
      const hidden = date > end;
      const value = heatmap[iso];
      cells.push({
        key: iso,
        hidden,
        color: cellColor(value, goal),
        title: value !== undefined ? `${iso} — ${value}${goal ? ` / ${goal}` : ''}` : iso,
      });
    }
  }

  return (
    <div className="overflow-x-auto pb-1">
      <div
        role="img"
        aria-label="Yearly check-in heatmap"
        style={{
          display: 'grid',
          gridAutoFlow: 'column',
          gridTemplateRows: `repeat(7, ${CELL}px)`,
          gridAutoColumns: `${CELL}px`,
          gap: 2,
          width: 'max-content',
        }}
      >
        {cells.map((c) => (
          <div
            key={c.key}
            title={c.hidden ? undefined : c.title}
            style={{
              borderRadius: 2,
              background: c.hidden ? 'transparent' : c.color,
            }}
          />
        ))}
      </div>
      <div className="mt-2 flex items-center gap-1.5 text-xs text-faint">
        <span>Less</span>
        {[undefined, 0.3, 0.6, 1].map((v, i) => (
          <span
            key={i}
            className="inline-block h-[11px] w-[11px] rounded-[2px]"
            style={{ background: cellColor(v, 1) }}
          />
        ))}
        <span>More</span>
      </div>
    </div>
  );
}
