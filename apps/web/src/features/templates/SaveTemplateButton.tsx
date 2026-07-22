import { BookmarkPlus, Check, X } from 'lucide-react';
import { useState } from 'react';

import type { Tag, Task } from '../../data/types';
import { useCreateTemplate } from './useTemplates';

/**
 * "Save as template" action for the DetailPanel: snapshots the open task's
 * title/description/priority/tags/subtasks/duration into an owner-scoped
 * template after prompting for a name. Subtasks are the task's child tasks
 * (captured as titles) and are recreated via parentTaskId on apply.
 */
export function SaveTemplateButton({ task, tags }: { task: Task; tags: Tag[] }) {
  const create = useCreateTemplate();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [saved, setSaved] = useState(false);

  const openForm = () => {
    setName(task.title);
    setSaved(false);
    setOpen(true);
  };

  const save = () => {
    const n = name.trim();
    if (!n) return;
    const tagNames = task.tagIds
      .map((id) => tags.find((t) => t.id === id)?.name)
      .filter((x): x is string => !!x);
    create.mutate(
      {
        name: n,
        payload: {
          title: task.title,
          descriptionMd: task.descriptionMd || undefined,
          priority: task.priority !== 'none' ? task.priority : undefined,
          tagNames: tagNames.length > 0 ? tagNames : undefined,
          subtasks:
            task.subtasks && task.subtasks.length > 0
              ? task.subtasks.map((s) => ({ title: s.title }))
              : undefined,
          durationMinutes: task.durationMinutes ?? undefined,
        },
      },
      {
        onSuccess: () => {
          setSaved(true);
          setOpen(false);
          setTimeout(() => setSaved(false), 1500);
        },
      },
    );
  };

  return (
    <span className="relative">
      <button
        onClick={openForm}
        className="flex items-center gap-1.5 rounded bg-surface-hover px-2.5 py-1.5 text-text hover:bg-selected"
      >
        {saved ? (
          <Check size={13} className="text-success" />
        ) : (
          <BookmarkPlus size={13} className="text-muted" />
        )}
        {saved ? 'Saved' : 'Save as template'}
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-30" onClick={() => setOpen(false)} aria-hidden />
          <div className="absolute bottom-full left-0 z-40 mb-1 w-64 rounded-lg border border-border bg-surface p-2 shadow-xl">
            <div className="mb-1.5 text-xs font-medium text-muted">Template name</div>
            <div className="flex items-center gap-1.5">
              <input
                autoFocus
                value={name}
                onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') save();
                  if (e.key === 'Escape') setOpen(false);
                }}
                className="h-8 min-w-0 flex-1 rounded bg-canvas px-2 text-sm text-text focus:outline-none"
              />
              <button
                onClick={save}
                disabled={create.isPending}
                className="rounded bg-accent px-2.5 py-1.5 text-xs text-white hover:bg-accent-hover disabled:opacity-60"
              >
                Save
              </button>
              <button
                aria-label="Cancel"
                onClick={() => setOpen(false)}
                className="text-muted hover:text-text"
              >
                <X size={14} />
              </button>
            </div>
          </div>
        </>
      )}
    </span>
  );
}
