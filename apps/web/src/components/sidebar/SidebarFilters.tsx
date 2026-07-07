import { Filter as FilterIcon, Pencil, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';

import {
  useCreateFilter,
  useDeleteFilter,
  useFilters,
  useLists,
  useTags,
  useUpdateFilter,
} from '../../data/hooks';
import type { Filter, FilterRules } from '../../data/types';
import { FilterBuilder, rulesComplete } from '../../features/views/FilterBuilder';
import {
  EmptyHint,
  fieldClass,
  Modal,
  ModalActions,
  RowActionButton,
  SectionHeader,
  SidebarRow,
} from './parts';

interface FilterDraft {
  id?: string;
  name: string;
  rules: FilterRules;
}

function emptyDraft(): FilterDraft {
  return { name: '', rules: { combinator: 'and', conditions: [] } };
}

/**
 * Sidebar "Filters" section: saved custom smart lists (plan.md §6.2), edited
 * through the full multi-condition AND/OR builder (§10.4 upgrade).
 */
export function SidebarFilters() {
  const { data: filters } = useFilters();
  const { data: lists } = useLists();
  const { data: tags } = useTags();
  const createFilter = useCreateFilter();
  const updateFilter = useUpdateFilter();
  const deleteFilter = useDeleteFilter();
  const navigate = useNavigate();

  const [draft, setDraft] = useState<FilterDraft | null>(null);

  const submit = () => {
    if (!draft || !draft.name.trim() || !rulesComplete(draft.rules)) return;
    const payload = { name: draft.name.trim(), rules: draft.rules };
    if (draft.id) {
      updateFilter.mutate({ id: draft.id, patch: payload });
    } else {
      createFilter.mutate(payload);
    }
    setDraft(null);
  };

  return (
    <>
      <SectionHeader label="Filters" onAdd={() => setDraft(emptyDraft())} addLabel="Add filter" />
      {(filters ?? []).length === 0 && (
        <EmptyHint text="Display tasks filtered by list, date, priority, tag, and more" />
      )}
      {(filters ?? []).map((f: Filter) => (
        <SidebarRow
          key={f.id}
          to={`/filter/${f.id}`}
          icon={<FilterIcon size={16} />}
          label={f.name}
          actions={
            <>
              <RowActionButton
                label={`Edit ${f.name}`}
                onClick={() => setDraft({ id: f.id, name: f.name, rules: f.rules })}
              >
                <Pencil size={13} />
              </RowActionButton>
              <RowActionButton
                label={`Delete ${f.name}`}
                danger
                onClick={() => {
                  if (window.confirm(`Delete filter "${f.name}"?`)) {
                    deleteFilter.mutate(f.id, { onSuccess: () => navigate('/today') });
                  }
                }}
              >
                <Trash2 size={13} />
              </RowActionButton>
            </>
          }
        />
      ))}

      {draft && (
        <Modal title={draft.id ? 'Edit Filter' : 'Add Filter'} onClose={() => setDraft(null)}>
          <div className="flex max-h-[70vh] flex-col gap-3 overflow-y-auto pr-0.5">
            <input
              value={draft.name}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              placeholder="Filter name"
              aria-label="Filter name"
              autoFocus
              className={fieldClass}
            />
            <FilterBuilder
              rules={draft.rules}
              lists={lists ?? []}
              tags={tags ?? []}
              onChange={(rules) => setDraft({ ...draft, rules })}
            />
          </div>
          <ModalActions
            onCancel={() => setDraft(null)}
            onSubmit={submit}
            submitLabel={draft.id ? 'Save' : 'Add'}
            submitDisabled={!draft.name.trim() || !rulesComplete(draft.rules)}
          />
        </Modal>
      )}
    </>
  );
}
