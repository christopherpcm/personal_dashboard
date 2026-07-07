/**
 * Inline estimate-points editor (plan.md §7.3 estimate_points). Shows a small
 * badge; click to edit as a number, blur/Enter to commit. Empty clears (null).
 */
import { useEffect, useRef, useState } from 'react';

export function PointsEditor({
  value,
  onChange,
  disabled,
}: {
  value: number | null;
  onChange: (points: number | null) => void;
  disabled?: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const ref = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (editing) ref.current?.focus();
  }, [editing]);

  const commit = () => {
    setEditing(false);
    const trimmed = draft.trim();
    if (trimmed === '') {
      if (value !== null) onChange(null);
      return;
    }
    const n = Number(trimmed);
    if (!Number.isFinite(n) || n < 0 || n > 1000) return;
    if (n !== value) onChange(n);
  };

  if (editing) {
    return (
      <input
        ref={ref}
        type="number"
        min={0}
        max={1000}
        value={draft}
        onClick={(e) => e.stopPropagation()}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
          if (e.key === 'Escape') setEditing(false);
        }}
        className="h-6 w-12 rounded border border-accent bg-canvas px-1 text-center text-xs text-text outline-none"
      />
    );
  }

  return (
    <button
      type="button"
      disabled={disabled}
      title={disabled ? 'Estimate points' : 'Edit estimate points'}
      onClick={(e) => {
        e.stopPropagation();
        if (disabled) return;
        setDraft(value == null ? '' : String(value));
        setEditing(true);
      }}
      className={`inline-flex h-6 min-w-6 items-center justify-center rounded-full px-1.5 text-[11px] font-medium ${
        value == null
          ? 'border border-dashed border-border text-faint'
          : 'bg-accent-soft text-accent'
      } ${disabled ? 'cursor-default' : 'cursor-pointer hover:border-accent'}`}
    >
      {value == null ? 'pts' : value}
    </button>
  );
}
