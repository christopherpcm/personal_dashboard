import { Hash, Pencil, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import {
  useCreateTag,
  useDeleteTag,
  useSidebarCounts,
  useTags,
  useUpdateTag,
} from '../../data/hooks';
import type { Tag } from '../../data/types';
import {
  ColorSwatches,
  EmptyHint,
  fieldClass,
  Modal,
  ModalActions,
  RowActionButton,
  SectionHeader,
  SidebarRow,
} from './parts';

interface TagDraft {
  id?: string;
  name: string;
  color: string;
  parentTagId: string;
}

/** Sidebar "Tags" section: nested tags with CRUD + live counts. */
export function SidebarTags() {
  const { data: tags } = useTags();
  const { data: counts } = useSidebarCounts();
  const createTag = useCreateTag();
  const updateTag = useUpdateTag();
  const deleteTag = useDeleteTag();
  const navigate = useNavigate();

  const [draft, setDraft] = useState<TagDraft | null>(null);

  const allTags = useMemo(() => tags ?? [], [tags]);
  // Nested render order: parents first, children indented beneath.
  const ordered = useMemo(() => {
    const roots = allTags.filter(
      (t) => !t.parentTagId || !allTags.some((p) => p.id === t.parentTagId),
    );
    const out: { tag: Tag; depth: number }[] = [];
    const walk = (tag: Tag, depth: number) => {
      out.push({ tag, depth });
      for (const child of allTags.filter((t) => t.parentTagId === tag.id)) {
        walk(child, depth + 1);
      }
    };
    for (const root of roots) walk(root, 0);
    return out;
  }, [allTags]);

  const submit = () => {
    if (!draft || !draft.name.trim()) return;
    if (draft.id) {
      updateTag.mutate({
        id: draft.id,
        patch: {
          name: draft.name.trim(),
          color: draft.color,
          parentTagId: draft.parentTagId || null,
        },
      });
    } else {
      createTag.mutate({
        name: draft.name.trim(),
        color: draft.color,
        parentTagId: draft.parentTagId || undefined,
      });
    }
    setDraft(null);
  };

  return (
    <>
      <SectionHeader
        label="Tags"
        onAdd={() => setDraft({ name: '', color: '#4772FA', parentTagId: '' })}
        addLabel="Add tag"
      />
      {ordered.length === 0 && (
        <EmptyHint text={'Categorize your tasks with tags. Quickly select a tag by typing "#" when adding a task'} />
      )}
      {ordered.map(({ tag, depth }) => (
        <div key={tag.id} style={{ marginLeft: depth * 16 }}>
          <SidebarRow
            to={`/tag/${tag.id}`}
            icon={<Hash size={16} />}
            label={tag.name}
            colorDot={tag.color}
            count={counts?.perTag[tag.id] ?? 0}
            actions={
              <>
                <RowActionButton
                  label={`Edit ${tag.name}`}
                  onClick={() =>
                    setDraft({
                      id: tag.id,
                      name: tag.name,
                      color: tag.color,
                      parentTagId: tag.parentTagId ?? '',
                    })
                  }
                >
                  <Pencil size={13} />
                </RowActionButton>
                <RowActionButton
                  label={`Delete ${tag.name}`}
                  danger
                  onClick={() => {
                    if (window.confirm(`Delete tag "${tag.name}"? Tasks keep their other tags.`)) {
                      deleteTag.mutate(tag.id, { onSuccess: () => navigate('/today') });
                    }
                  }}
                >
                  <Trash2 size={13} />
                </RowActionButton>
              </>
            }
          />
        </div>
      ))}

      {draft && (
        <Modal title={draft.id ? 'Edit Tag' : 'Add Tag'} onClose={() => setDraft(null)}>
          <div className="flex flex-col gap-3">
            <input
              value={draft.name}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              placeholder="Tag name"
              aria-label="Tag name"
              autoFocus
              onKeyDown={(e) => {
                if (e.key === 'Enter' && draft.name.trim()) submit();
              }}
              className={fieldClass}
            />
            <ColorSwatches value={draft.color} onChange={(color) => setDraft({ ...draft, color })} />
            {allTags.filter((t) => t.id !== draft.id).length > 0 && (
              <select
                value={draft.parentTagId}
                onChange={(e) => setDraft({ ...draft, parentTagId: e.target.value })}
                aria-label="Parent tag"
                className={fieldClass}
              >
                <option value="">No parent tag</option>
                {allTags
                  .filter((t) => t.id !== draft.id)
                  .map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
              </select>
            )}
          </div>
          <ModalActions
            onCancel={() => setDraft(null)}
            onSubmit={submit}
            submitLabel={draft.id ? 'Save' : 'Add'}
            submitDisabled={!draft.name.trim()}
          />
        </Modal>
      )}
    </>
  );
}
