/**
 * Manage a project's shared labels: list, create (name + optional color),
 * rename/recolor, delete. Only reachable from LabelSwitcher when the viewer
 * holds `project.labels.manage` — the backend enforces it either way.
 *
 * Deleting a label never deletes tasks: the FK is ON DELETE SET NULL, so its
 * tasks survive and become unlabeled (the confirm says so).
 */
import { Check, Pencil, Trash2, X } from 'lucide-react';
import { useState } from 'react';

import { ApiError } from '../../../lib/api/client';
import { useProjectLabelMutations } from '../hooks';
import type { ProjectLabel } from '../types';
import {
  GhostButton,
  LABEL_COLORS,
  LabelDot,
  Modal,
  PrimaryButton,
  inputClass,
  labelColorOf,
} from './ui';

function ColorPicker({
  value,
  onChange,
}: {
  value: string | null;
  onChange: (color: string | null) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {LABEL_COLORS.map((c) => (
        <button
          key={c}
          type="button"
          aria-label={`Color ${c}`}
          aria-pressed={value === c}
          onClick={() => onChange(c)}
          className={`h-5 w-5 rounded-full border ${
            value === c ? 'border-text' : 'border-transparent'
          }`}
          style={{ background: c }}
        />
      ))}
      <button
        type="button"
        aria-label="No color"
        aria-pressed={value === null}
        onClick={() => onChange(null)}
        className={`h-5 rounded-full border px-2 text-[11px] ${
          value === null ? 'border-text text-text' : 'border-border text-muted'
        }`}
      >
        None
      </button>
    </div>
  );
}

function LabelRow({
  projectId,
  label,
  onDeleted,
  onError,
}: {
  projectId: string;
  label: ProjectLabel;
  onDeleted: (id: string) => void;
  onError: (msg: string | null) => void;
}) {
  const { update, remove } = useProjectLabelMutations(projectId);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(label.name);
  const [color, setColor] = useState<string | null>(label.color);

  const save = () => {
    const trimmed = name.trim();
    if (!trimmed) return;
    onError(null);
    update.mutate(
      { labelId: label.id, patch: { name: trimmed, color } },
      {
        onSuccess: () => setEditing(false),
        onError: (err) =>
          onError(err instanceof ApiError ? err.message : 'Could not update label'),
      },
    );
  };

  const doDelete = () => {
    if (
      !window.confirm(
        `Delete label "${label.name}"?\n\nTasks are NOT deleted — any task using this label becomes unlabeled.`,
      )
    )
      return;
    onError(null);
    remove.mutate(label.id, {
      onSuccess: () => onDeleted(label.id),
      onError: (err) => onError(err instanceof ApiError ? err.message : 'Could not delete label'),
    });
  };

  if (editing) {
    return (
      <div className="flex flex-col gap-2 rounded border border-border px-2.5 py-2">
        <input
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') save();
            if (e.key === 'Escape') setEditing(false);
          }}
          maxLength={60}
          className={inputClass}
        />
        <ColorPicker value={color} onChange={setColor} />
        <div className="flex items-center justify-end gap-2">
          <button
            onClick={() => {
              setName(label.name);
              setColor(label.color);
              setEditing(false);
            }}
            aria-label="Cancel"
            className="rounded border border-border p-1 text-muted hover:text-text"
          >
            <X size={14} />
          </button>
          <button
            onClick={save}
            aria-label="Save label"
            disabled={!name.trim() || update.isPending}
            className="rounded border border-border p-1 text-accent hover:bg-surface-hover disabled:opacity-50"
          >
            <Check size={14} />
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="group flex h-9 items-center gap-2 rounded px-2.5 hover:bg-surface-hover">
      <LabelDot color={labelColorOf(label)} size={10} />
      <span className="min-w-0 flex-1 truncate text-sm text-text">{label.name}</span>
      <button
        onClick={() => setEditing(true)}
        aria-label={`Rename ${label.name}`}
        className="rounded p-1 text-muted hover:text-text"
      >
        <Pencil size={13} />
      </button>
      <button
        onClick={doDelete}
        aria-label={`Delete ${label.name}`}
        disabled={remove.isPending}
        className="rounded p-1 text-muted hover:text-danger disabled:opacity-50"
      >
        <Trash2 size={13} />
      </button>
    </div>
  );
}

export function LabelManagerDialog({
  projectId,
  labels,
  onClose,
  onDeleted,
}: {
  projectId: string;
  labels: ProjectLabel[];
  onClose: () => void;
  /** Lets the switcher fall back to "All tasks" when the active filter is deleted. */
  onDeleted?: (labelId: string) => void;
}) {
  const { create } = useProjectLabelMutations(projectId);
  const [name, setName] = useState('');
  const [color, setColor] = useState<string | null>(LABEL_COLORS[0] ?? null);
  const [error, setError] = useState<string | null>(null);

  const submit = () => {
    const trimmed = name.trim();
    if (!trimmed || create.isPending) return;
    setError(null);
    create.mutate(
      { name: trimmed, ...(color ? { color } : {}) },
      {
        onSuccess: () => setName(''),
        onError: (err) =>
          setError(err instanceof ApiError ? err.message : 'Could not create label'),
      },
    );
  };

  return (
    <Modal
      title="Manage labels"
      onClose={onClose}
      footer={<GhostButton onClick={onClose}>Done</GhostButton>}
    >
      <div className="mb-4">
        {labels.length === 0 ? (
          <p className="py-2 text-sm text-faint">
            No labels yet. Create one below to group this project&rsquo;s tasks.
          </p>
        ) : (
          <div className="flex flex-col gap-1">
            {labels.map((l) => (
              <LabelRow
                key={l.id}
                projectId={projectId}
                label={l}
                onDeleted={(id) => onDeleted?.(id)}
                onError={setError}
              />
            ))}
          </div>
        )}
      </div>

      <div className="border-t border-border pt-3">
        <span className="mb-1 block text-xs font-medium text-muted">New label</span>
        <div className="flex items-center gap-2">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') submit();
            }}
            maxLength={60}
            placeholder="e.g. Ingestion"
            className={inputClass}
          />
          <PrimaryButton onClick={submit} disabled={!name.trim() || create.isPending}>
            Add
          </PrimaryButton>
        </div>
        <div className="mt-2">
          <ColorPicker value={color} onChange={setColor} />
        </div>
      </div>

      {error && <p className="mt-3 text-xs text-danger">{error}</p>}
      <p className="mt-3 text-[11px] text-faint">
        Labels are shared with everyone on this project. Deleting one keeps its tasks — they just
        become unlabeled.
      </p>
    </Modal>
  );
}
