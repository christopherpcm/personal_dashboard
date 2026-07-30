import { Plus } from 'lucide-react';
import type { MouseEvent, ReactNode } from 'react';
import { NavLink } from 'react-router';

/** Shared primitives for the sidebar section components (Wave 1). */

export function SidebarRow({
  to,
  icon,
  label,
  count,
  colorDot,
  actions,
}: {
  to: string;
  icon: ReactNode;
  label: string;
  count?: number;
  colorDot?: string;
  /** Hover-revealed row actions (edit/delete buttons). */
  actions?: ReactNode;
}) {
  return (
    <NavLink
      to={to}
      className={({ isActive }) =>
        `group flex h-9 items-center gap-2.5 rounded px-2.5 text-sm ${
          isActive ? 'bg-selected text-text' : 'text-text hover:bg-surface-hover'
        }`
      }
    >
      <span className="text-muted">{icon}</span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {actions && (
        <span className="flex items-center gap-1 [@media(hover:hover)]:hidden [@media(hover:hover)]:group-hover:flex">{actions}</span>
      )}
      {colorDot && (
        <span className="h-2 w-2 shrink-0 rounded-full group-hover:hidden" style={{ background: colorDot }} />
      )}
      {count !== undefined && count > 0 && (
        <span className="text-xs text-faint group-hover:hidden">{count}</span>
      )}
    </NavLink>
  );
}

export function SectionHeader({
  label,
  onAdd,
  addLabel,
  extraActions,
}: {
  label: string;
  onAdd?: () => void;
  addLabel?: string;
  extraActions?: ReactNode;
}) {
  return (
    <div className="group mt-4 flex h-7 items-center gap-1.5 px-2.5 text-xs font-medium text-muted">
      <span className="flex-1">{label}</span>
      {/*
        MOBILE BUG FIX: this used to be `hidden group-hover:flex`, which needs a
        mouse. On a phone or tablet there IS no hover, so the Add-list and
        Add-folder buttons could never be revealed and there was no other way to
        create either (only the command palette, which nobody would guess).
        `flex` by default, hidden only where hover actually exists.
      */}
      <span className="flex items-center gap-1.5 [@media(hover:hover)]:hidden [@media(hover:hover)]:group-hover:flex">
        {extraActions}
        {onAdd && (
          <button
            aria-label={addLabel ?? `Add ${label}`}
            title={addLabel ?? `Add ${label}`}
            onClick={onAdd}
            className="text-muted hover:text-text"
          >
            <Plus size={14} />
          </button>
        )}
      </span>
    </div>
  );
}

export function EmptyHint({ text }: { text: string }) {
  return (
    <div className="mx-1 rounded bg-surface px-3 py-3 text-xs leading-relaxed text-faint">
      {text}
    </div>
  );
}

export function RowActionButton({
  label,
  onClick,
  children,
  danger,
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
  danger?: boolean;
}) {
  return (
    <button
      aria-label={label}
      title={label}
      onClick={(e: MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();
        onClick();
      }}
      className={`text-muted ${danger ? 'hover:text-overdue' : 'hover:text-text'}`}
    >
      {children}
    </button>
  );
}

/** Minimal centered modal (fancy dialogs are a later wave). */
export function Modal({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50"
      onClick={onClose}
      role="dialog"
      aria-label={title}
    >
      <div
        className="w-[340px] rounded-lg border border-border bg-surface p-4 shadow-lg"
        onClick={(e) => e.stopPropagation()}
      >
        <h3 className="mb-3 text-sm font-semibold text-text">{title}</h3>
        {children}
      </div>
    </div>
  );
}

export const LIST_COLORS = [
  '#D9534F',
  '#E8A33D',
  '#4CAF83',
  '#4772FA',
  '#9B7ED9',
  '#5BC8D9',
  '#8A8A8A',
];

export function ColorSwatches({
  value,
  onChange,
}: {
  value: string | undefined;
  onChange: (color: string) => void;
}) {
  return (
    <div className="flex items-center gap-2">
      {LIST_COLORS.map((c) => (
        <button
          key={c}
          aria-label={`Color ${c}`}
          onClick={() => onChange(c)}
          className={`h-5 w-5 rounded-full border-2 ${
            value === c ? 'border-white' : 'border-transparent'
          }`}
          style={{ background: c }}
        />
      ))}
    </div>
  );
}

export const fieldClass =
  'h-8 w-full rounded border border-border bg-canvas px-2 text-sm text-text placeholder:text-faint focus:border-accent focus:outline-none';

export function ModalActions({
  onCancel,
  onSubmit,
  submitLabel,
  submitDisabled,
}: {
  onCancel: () => void;
  onSubmit: () => void;
  submitLabel: string;
  submitDisabled?: boolean;
}) {
  return (
    <div className="mt-4 flex justify-end gap-2">
      <button
        onClick={onCancel}
        className="rounded border border-border px-3 py-1.5 text-xs text-muted hover:text-text"
      >
        Cancel
      </button>
      <button
        onClick={onSubmit}
        disabled={submitDisabled}
        className="rounded bg-accent px-3 py-1.5 text-xs font-medium text-white hover:bg-accent-hover disabled:opacity-50"
      >
        {submitLabel}
      </button>
    </div>
  );
}
