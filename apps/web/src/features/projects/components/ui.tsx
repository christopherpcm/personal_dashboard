/**
 * Small presentational primitives for the projects UI, styled with the §10.2
 * dark-theme tokens (surface layering, blue accent, 8px radius). Kept local to
 * the feature so nothing outside features/projects is touched.
 */
import { X } from 'lucide-react';
import type { ReactNode } from 'react';
import { useEffect } from 'react';

import type { ProjectTaskPriority } from '../types';
import { initialsOf } from '../types';

// ---------------------------------------------------------------------------
// Modal dialog
// ---------------------------------------------------------------------------

export function Modal({
  title,
  onClose,
  children,
  footer,
  wide,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      onMouseDown={onClose}
    >
      <div
        role="dialog"
        aria-label={title}
        onMouseDown={(e) => e.stopPropagation()}
        className={`flex max-h-[85vh] w-full ${
          wide ? 'max-w-lg' : 'max-w-md'
        } flex-col rounded-lg border border-border bg-surface shadow-popover`}
      >
        <div className="flex h-12 shrink-0 items-center justify-between border-b border-border px-4">
          <h2 className="text-sm font-semibold text-text">{title}</h2>
          <button aria-label="Close" onClick={onClose} className="text-muted hover:text-text">
            <X size={16} />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">{children}</div>
        {footer && (
          <div className="flex shrink-0 items-center justify-end gap-2 border-t border-border px-4 py-3">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Buttons
// ---------------------------------------------------------------------------

export function PrimaryButton({
  children,
  disabled,
  onClick,
  type = 'button',
}: {
  children: ReactNode;
  disabled?: boolean;
  onClick?: () => void;
  type?: 'button' | 'submit';
}) {
  return (
    <button
      type={type}
      disabled={disabled}
      onClick={onClick}
      className="rounded bg-accent px-3.5 py-1.5 text-sm font-medium text-white hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-50"
    >
      {children}
    </button>
  );
}

export function GhostButton({
  children,
  onClick,
  disabled,
  danger,
}: {
  children: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  danger?: boolean;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={`rounded border border-border px-3.5 py-1.5 text-sm hover:bg-surface-hover disabled:cursor-not-allowed disabled:opacity-50 ${
        danger ? 'text-danger' : 'text-text'
      }`}
    >
      {children}
    </button>
  );
}

// ---------------------------------------------------------------------------
// Form fields
// ---------------------------------------------------------------------------

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="mb-3 block">
      <span className="mb-1 block text-xs font-medium text-muted">{label}</span>
      {children}
    </label>
  );
}

export const inputClass =
  'w-full rounded border border-border bg-canvas px-2.5 py-1.5 text-sm text-text outline-none placeholder:text-faint focus:border-accent';

// ---------------------------------------------------------------------------
// Avatar chip
// ---------------------------------------------------------------------------

/** Deterministic accent color per user id, so avatars stay stable. */
const AVATAR_COLORS = ['#8D6E63', '#5C6BC0', '#26A69A', '#EF6C99', '#66996a', '#B58A3D', '#7E57C2'];

export function avatarColor(id: string): string {
  let hash = 0;
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  return AVATAR_COLORS[hash % AVATAR_COLORS.length] as string;
}

export function Avatar({
  user,
  size = 22,
  title,
}: {
  user: { userId?: string; id?: string; displayName: string | null; email: string } | null;
  size?: number;
  title?: string;
}) {
  if (!user) {
    return (
      <span
        title={title ?? 'Unassigned'}
        className="inline-flex items-center justify-center rounded-full border border-dashed border-border text-faint"
        style={{ width: size, height: size, fontSize: size * 0.42 }}
      >
        ?
      </span>
    );
  }
  const uid = user.userId ?? user.id ?? user.email;
  return (
    <span
      title={title ?? user.displayName ?? user.email}
      className="inline-flex items-center justify-center rounded-full font-semibold text-white"
      style={{ width: size, height: size, fontSize: size * 0.4, background: avatarColor(uid) }}
    >
      {initialsOf(user)}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Priority ring (matches TaskRow's circular priority checkbox styling)
// ---------------------------------------------------------------------------

const PRIORITY_RING: Record<ProjectTaskPriority, string> = {
  high: 'border-p-high',
  med: 'border-p-med',
  low: 'border-p-low',
  none: 'border-[#4A4A4A]',
};

export const PRIORITY_LABEL: Record<ProjectTaskPriority, string> = {
  none: 'None',
  low: 'Low',
  med: 'Medium',
  high: 'High',
};

export function PriorityRing({ priority, size = 14 }: { priority: ProjectTaskPriority; size?: number }) {
  return (
    <span
      title={`Priority: ${PRIORITY_LABEL[priority]}`}
      className={`inline-block shrink-0 rounded-full border-[1.5px] ${PRIORITY_RING[priority]}`}
      style={{ width: size, height: size }}
    />
  );
}

// ---------------------------------------------------------------------------
// Project label chip (shared, project-scoped labels — NOT personal tags)
// ---------------------------------------------------------------------------

/** Palette offered by the label manager; also the fallback for an uncolored label. */
export const LABEL_COLORS = [
  '#5C6BC0',
  '#26A69A',
  '#66996a',
  '#B58A3D',
  '#EF6C99',
  '#7E57C2',
  '#8D6E63',
  '#42A5F5',
];

export const LABEL_FALLBACK_COLOR = '#6B7280';

export function labelColorOf(label: { color: string | null }): string {
  return label.color ?? LABEL_FALLBACK_COLOR;
}

export function LabelDot({ color, size = 8 }: { color: string; size?: number }) {
  return (
    <span
      aria-hidden
      className="inline-block shrink-0 rounded-full"
      style={{ width: size, height: size, background: color }}
    />
  );
}

/** Compact colored chip for a task's project label. */
export function LabelChip({
  label,
  className = '',
}: {
  label: { name: string; color: string | null };
  className?: string;
}) {
  const color = labelColorOf(label);
  return (
    <span
      title={`Label: ${label.name}`}
      className={`inline-flex h-5 max-w-28 items-center gap-1 rounded-full px-1.5 text-[11px] font-medium ${className}`}
      style={{ background: `${color}26`, color }}
    >
      <LabelDot color={color} size={6} />
      <span className="truncate">{label.name}</span>
    </span>
  );
}

export function PointsBadge({ points }: { points: number | null }) {
  if (points == null) return null;
  return (
    <span
      title={`${points} points`}
      className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-accent-soft px-1.5 text-[11px] font-medium text-accent"
    >
      {points}
    </span>
  );
}
