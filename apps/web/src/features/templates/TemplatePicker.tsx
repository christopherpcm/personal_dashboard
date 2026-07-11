import { FileText, Pencil, Search, Trash2, X } from 'lucide-react';
import { useMemo, useState } from 'react';

import { useUiStore } from '../../store/uiStore';
import {
  useDeleteTemplate,
  useInstantiateTemplate,
  useTemplates,
  useUpdateTemplate,
} from './useTemplates';
import type { TaskTemplate } from './templatesApi';

/** Summarise a template body for the row subtitle. */
function summary(t: TaskTemplate): string {
  const p = t.payload;
  const bits: string[] = [];
  if (p.subtasks?.length) bits.push(`${p.subtasks.length} subtask${p.subtasks.length === 1 ? '' : 's'}`);
  if (p.checklist?.length) bits.push(`${p.checklist.length} checklist`);
  if (p.tagNames?.length) bits.push(p.tagNames.map((n) => `#${n}`).join(' '));
  if (p.durationMinutes) bits.push(`${p.durationMinutes}m`);
  return bits.join(' · ');
}

/**
 * "Add from Template" popover (plan.md §10.4 reserved slot): search, pick to
 * instantiate into the current list, and manage (rename/delete) via hover
 * actions. Owner-scoped templates only.
 */
export function TemplatePicker({
  listId,
  listName,
  onClose,
}: {
  listId: string;
  listName: string;
  onClose: () => void;
}) {
  const { data: templates, isLoading } = useTemplates();
  const instantiate = useInstantiateTemplate();
  const rename = useUpdateTemplate();
  const remove = useDeleteTemplate();
  const selectTask = useUiStore((s) => s.selectTask);

  const [query, setQuery] = useState('');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [draft, setDraft] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = templates ?? [];
    return q ? list.filter((t) => t.name.toLowerCase().includes(q)) : list;
  }, [templates, query]);

  const pick = (t: TaskTemplate) => {
    if (renamingId) return;
    instantiate.mutate(
      { template: t, listId },
      {
        onSuccess: (task) => {
          selectTask(task.id);
          onClose();
        },
      },
    );
  };

  const commitRename = (id: string) => {
    const name = draft.trim();
    if (name) rename.mutate({ id, patch: { name } });
    setRenamingId(null);
  };

  return (
    <>
      <div className="fixed inset-0 z-30" onClick={onClose} aria-hidden />
      <div
        className="absolute left-0 top-full z-40 mt-1 w-72 overflow-hidden rounded-lg border border-border bg-surface shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 border-b border-border px-3 py-2">
          <Search size={14} className="text-faint" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search templates…"
            className="h-6 min-w-0 flex-1 bg-transparent text-sm text-text placeholder:text-faint focus:outline-none"
          />
        </div>

        <div className="max-h-64 overflow-y-auto py-1">
          {isLoading && <p className="px-3 py-2 text-xs text-faint">Loading…</p>}
          {!isLoading && filtered.length === 0 && (
            <p className="px-3 py-3 text-xs text-faint">
              {templates && templates.length > 0
                ? 'No templates match.'
                : 'No templates yet. Save one from a task’s Actions.'}
            </p>
          )}
          {filtered.map((t) => (
            <div
              key={t.id}
              className="group/tpl flex items-center gap-2 px-2 py-1.5 hover:bg-surface-hover"
            >
              {renamingId === t.id ? (
                <input
                  autoFocus
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') commitRename(t.id);
                    if (e.key === 'Escape') setRenamingId(null);
                  }}
                  onBlur={() => commitRename(t.id)}
                  className="h-7 min-w-0 flex-1 rounded bg-canvas px-2 text-sm text-text focus:outline-none"
                />
              ) : (
                <button
                  onClick={() => pick(t)}
                  disabled={instantiate.isPending}
                  className="flex min-w-0 flex-1 items-center gap-2 text-left"
                >
                  <FileText size={14} className="shrink-0 text-muted" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm text-text">{t.name}</span>
                    {summary(t) && (
                      <span className="block truncate text-[11px] text-faint">{summary(t)}</span>
                    )}
                  </span>
                </button>
              )}
              {renamingId !== t.id && (
                <span className="flex shrink-0 items-center gap-1.5 opacity-0 transition-opacity group-hover/tpl:opacity-100">
                  <button
                    aria-label={`Rename ${t.name}`}
                    title="Rename"
                    onClick={() => {
                      setRenamingId(t.id);
                      setDraft(t.name);
                    }}
                    className="text-faint hover:text-text"
                  >
                    <Pencil size={13} />
                  </button>
                  <button
                    aria-label={`Delete ${t.name}`}
                    title="Delete"
                    onClick={() => remove.mutate(t.id)}
                    className="text-faint hover:text-overdue"
                  >
                    <Trash2 size={13} />
                  </button>
                </span>
              )}
            </div>
          ))}
        </div>

        <div className="flex items-center justify-between border-t border-border px-3 py-1.5 text-[11px] text-faint">
          <span className="truncate">Adds to “{listName}”</span>
          <button onClick={onClose} aria-label="Close" className="hover:text-text">
            <X size={13} />
          </button>
        </div>
      </div>
    </>
  );
}
