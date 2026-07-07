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
import type { Filter, FilterCondition, FilterRules, Priority } from '../../data/types';
import {
  EmptyHint,
  fieldClass,
  Modal,
  ModalActions,
  RowActionButton,
  SectionHeader,
  SidebarRow,
} from './parts';

const PRIORITIES: { value: Priority; label: string }[] = [
  { value: 'high', label: 'High' },
  { value: 'med', label: 'Medium' },
  { value: 'low', label: 'Low' },
  { value: 'none', label: 'None' },
];

const DATE_PRESETS = [
  { value: '', label: 'Any date' },
  { value: 'today', label: 'Today' },
  { value: 'tomorrow', label: 'Tomorrow' },
  { value: 'next7', label: 'Next 7 days' },
  { value: 'overdue', label: 'Overdue' },
  { value: 'nodate', label: 'No date' },
] as const;

interface FilterDraft {
  id?: string;
  name: string;
  combinator: 'and' | 'or';
  listId: string;
  tagId: string;
  priorities: Priority[];
  datePreset: '' | 'today' | 'tomorrow' | 'next7' | 'overdue' | 'nodate';
  keyword: string;
}

function emptyDraft(): FilterDraft {
  return {
    name: '',
    combinator: 'and',
    listId: '',
    tagId: '',
    priorities: [],
    datePreset: '',
    keyword: '',
  };
}

function draftToRules(d: FilterDraft): FilterRules {
  const conditions: FilterCondition[] = [];
  if (d.listId) conditions.push({ field: 'list', listIds: [d.listId] });
  if (d.tagId) conditions.push({ field: 'tag', tagIds: [d.tagId] });
  if (d.priorities.length > 0) conditions.push({ field: 'priority', priorities: d.priorities });
  if (d.datePreset) conditions.push({ field: 'date', preset: d.datePreset });
  if (d.keyword.trim()) conditions.push({ field: 'keyword', keyword: d.keyword.trim() });
  return { combinator: d.combinator, conditions };
}

function rulesToDraft(f: Filter): FilterDraft {
  const d: FilterDraft = { ...emptyDraft(), id: f.id, name: f.name, combinator: f.rules.combinator };
  for (const c of f.rules.conditions) {
    switch (c.field) {
      case 'list':
        d.listId = c.listIds[0] ?? '';
        break;
      case 'tag':
        d.tagId = c.tagIds[0] ?? '';
        break;
      case 'priority':
        d.priorities = c.priorities;
        break;
      case 'date':
        d.datePreset = c.preset;
        break;
      case 'keyword':
        d.keyword = c.keyword;
        break;
    }
  }
  return d;
}

/** Sidebar "Filters" section: saved custom smart lists (plan.md §6.2). */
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
    if (!draft || !draft.name.trim()) return;
    const payload = { name: draft.name.trim(), rules: draftToRules(draft) };
    if (draft.id) {
      updateFilter.mutate({ id: draft.id, patch: payload });
    } else {
      createFilter.mutate(payload);
    }
    setDraft(null);
  };

  const togglePriority = (p: Priority) => {
    if (!draft) return;
    setDraft({
      ...draft,
      priorities: draft.priorities.includes(p)
        ? draft.priorities.filter((x) => x !== p)
        : [...draft.priorities, p],
    });
  };

  return (
    <>
      <SectionHeader label="Filters" onAdd={() => setDraft(emptyDraft())} addLabel="Add filter" />
      {(filters ?? []).length === 0 && (
        <EmptyHint text="Display tasks filtered by list, date, priority, tag, and more" />
      )}
      {(filters ?? []).map((f) => (
        <SidebarRow
          key={f.id}
          to={`/filter/${f.id}`}
          icon={<FilterIcon size={16} />}
          label={f.name}
          actions={
            <>
              <RowActionButton label={`Edit ${f.name}`} onClick={() => setDraft(rulesToDraft(f))}>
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
          <div className="flex flex-col gap-3">
            <input
              value={draft.name}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              placeholder="Filter name"
              aria-label="Filter name"
              autoFocus
              className={fieldClass}
            />

            <div className="flex items-center gap-2 text-xs text-muted">
              Match
              <select
                value={draft.combinator}
                onChange={(e) => setDraft({ ...draft, combinator: e.target.value as 'and' | 'or' })}
                aria-label="Combinator"
                className="h-7 rounded border border-border bg-canvas px-1.5 text-xs text-text focus:border-accent focus:outline-none"
              >
                <option value="and">all conditions</option>
                <option value="or">any condition</option>
              </select>
            </div>

            <select
              value={draft.listId}
              onChange={(e) => setDraft({ ...draft, listId: e.target.value })}
              aria-label="List condition"
              className={fieldClass}
            >
              <option value="">Any list</option>
              {(lists ?? []).map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>

            <select
              value={draft.tagId}
              onChange={(e) => setDraft({ ...draft, tagId: e.target.value })}
              aria-label="Tag condition"
              className={fieldClass}
            >
              <option value="">Any tag</option>
              {(tags ?? []).map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>

            <select
              value={draft.datePreset}
              onChange={(e) =>
                setDraft({ ...draft, datePreset: e.target.value as FilterDraft['datePreset'] })
              }
              aria-label="Date condition"
              className={fieldClass}
            >
              {DATE_PRESETS.map((d) => (
                <option key={d.value} value={d.value}>
                  {d.label}
                </option>
              ))}
            </select>

            <div className="flex flex-wrap items-center gap-1.5">
              {PRIORITIES.map((p) => (
                <button
                  key={p.value}
                  onClick={() => togglePriority(p.value)}
                  className={`rounded-full px-2.5 py-0.5 text-xs ${
                    draft.priorities.includes(p.value)
                      ? 'bg-accent-soft text-accent'
                      : 'bg-surface-hover text-muted hover:text-text'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>

            <input
              value={draft.keyword}
              onChange={(e) => setDraft({ ...draft, keyword: e.target.value })}
              placeholder="Keyword (title or description)"
              aria-label="Keyword condition"
              className={fieldClass}
            />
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
