import { Plus } from 'lucide-react';
import { useState } from 'react';
import type { KeyboardEvent } from 'react';

import { useCreateTask } from '../../data/hooks';

/**
 * Quick-add bar. Wave 0: plain title → createTask into the target list
 * (local mock state only). Wave 2 adds chrono-node parsing + pickers.
 */
export function QuickAdd({ targetListId, targetListName }: { targetListId: string; targetListName: string }) {
  const [title, setTitle] = useState('');
  const [focused, setFocused] = useState(false);
  const createTask = useCreateTask();

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter' && title.trim()) {
      createTask.mutate({ title: title.trim(), listId: targetListId });
      setTitle('');
    }
  }

  return (
    <div
      className={`mb-3 flex h-11 items-center gap-2 rounded border px-3 transition-colors ${
        focused ? 'border-accent bg-canvas' : 'border-transparent bg-surface'
      }`}
    >
      <Plus size={16} className="shrink-0 text-muted" />
      <input
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={onKeyDown}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        placeholder={`Add task to "${targetListName}"`}
        className="h-full min-w-0 flex-1 bg-transparent text-sm text-text placeholder:text-faint focus:outline-none"
      />
    </div>
  );
}
